#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { del } from "./commands/delete";
import { fallback, KINDS } from "./commands/fallback";
import { imageLs, imageUse } from "./commands/image";
import { selfLs, selfUse } from "./commands/self";
import { forward } from "./commands/forward";
import { list } from "./commands/list";
import { create } from "./commands/new";
import { pick } from "./commands/pick";
import { settings } from "./commands/settings";
import { keepRunning, start } from "./commands/start";
import { stop } from "./commands/stop";
import { update } from "./commands/update";
import { BUILT, VERSION } from "./release";
import { OrcaError, stuck } from "./errors";
import { status } from "./commands/status";
import { doctor, healthEvent, notPassing, underFailure } from "./commands/doctor";
import { recovery } from "./commands/recovery";
import { realContext } from "./real-context";
import type { Outcome } from "./shared/kinds";
import { checkLines, tellOutcome, tellWarning } from "./ui/words";
import { colorFor, style } from "./style";
import { optionalIds } from "./creation";
import { serve } from "./server/serve";
import { drawView, show, VIEW_COMMAND } from "./ui/show";
import { HOME_HOLDS, uiLogFile } from "./state";
import { projectAt } from "./records";

const HELP = `orca: each project in its own container, with its own home

Usage:
  orca                      pick a project and start it (interactive)
  orca start [folder]       open a terminal in a folder's container (default: this one),
                            starting or creating it. Terminals keep running when their
                            window closes; with any open, it asks which to attach to.
                            The container stops when its last terminal ends.
      --new                 open a new terminal without asking
      --terminal <name>     attach to that terminal (or open it under that name)
      --fresh               recreate the container, e.g. on a newer image (keeps the
                            folder and the home)
      --image <name>        make its container from that image, when this makes one
                            (new, or --fresh): names as for orca image use
      --without <feature>   leave out a feature: ${optionalIds.join(", ")}
      -- <command>          run a command in a new terminal instead of a shell,
                            e.g. -- claude --resume
  orca up [folder]          start a folder's container (creating it if need be) without a
                            terminal, to keep running until orca stop, with or without
                            terminals: for an editor attached to it, or a server
      --fresh, --image, --without  as for start
  orca stop [project]       stop a project's container (default: this folder's), after
                            listing the terminals that ends
      --yes                 don't ask to confirm
  orca settings [project]   show a project's box settings, its container's memory and CPUs
                            (default: this folder's), or change them, at once and without
                            recreating its container
      --memory <amount>     e.g. 12g or 512m; "default" for the defaults again
      --cpus <n>            e.g. 6 or 1.5; "default" for the defaults again
      --defaults            show or set the defaults instead, for every project without
                            its own (orca's are 8g and 4 CPUs)
  orca serve                open the dashboard: every project, forward and session
      --no-open             print its link instead of opening the browser
  orca new <name>           make a project, its code in ~/.orca/projects/<name>/workspace
      --without <feature>   as for start
  orca list [--json]        list projects and their state
  orca status               what orca has running: each project's state, its forwards
                            and the proxy, and the memory orca's containers use
  orca doctor               check orca and what it depends on (Docker Desktop, Docker, the
                            Mac's file sharing, each running container, the proxy), and
                            say how to fix what isn't working; exits 1 when something is down
      --json                as application/health+json (the IETF draft's format)
  orca delete <project>     delete a project's container
      --home                also delete its home (${HOME_HOLDS})
      --yes                 don't ask to confirm
  orca forward [port]       make a port in this project's container reachable from the Mac,
                            at http://<port>.<project>.localhost:7320 (no port: list them)
      --url <url>           serve it at this URL too, e.g. https://dev.myapp.com (an
                            OAuth callback's); its hostname must point at this Mac
      --remove <port|url>   stop forwarding a port, or serving it at one URL
      --project <name>      a project other than the one for this folder
  orca update               get the newest image, and the newest orca
  orca image ls             the current image (what new containers are made from), the
                            previous one, the published ones, and which projects use each
  orca image use <name>     make an image the current one, keeping the one it replaces:
                            previous, latest (the newest published), or a published
                            <yyyy-mm-dd>-<commit>. Containers switch when they're remade
  orca self ls              this orca's build, the previous one, and the published ones
  orca self use <build>     switch orca to a published build, latest, or previous
  orca fallback [folder]    work in a plain container, without orca's terminals, proxy or
                            networks, when orca's usual one doesn't work
      --kind <kind>         ${Object.keys(KINDS).join(", ")} (asks when not given)
      --image <name>        as for orca image use
      -- <command>          run a command instead of a shell

Every command:
      --no-color            plain output; also with NO_COLOR or TERM=dumb set, and when
                            the output isn't a terminal. --json output is never colored

Your code is never deleted. Projects are in ~/.orca/projects; settings in
~/.orca/config.json (e.g. {"proxyPort": 7320, "boxSettings": {"memory": "12g"}}). Projects
run with Docker Desktop, or with Podman: {"runtime": "podman"}.`;

/** This orca, for updating or switching itself */
const self = () => ({ version: VERSION, built: BUILT, execPath: process.execPath, fetch, platform: process.platform, arch: process.arch });

/** Runs the command: its exit code, or its outcome, which the caller prints (so none is dropped) */
async function main(all: string[]): Promise<number | Outcome> {
  if (all[0] === VIEW_COMMAND) return drawView(all[1]);
  // Everything after `--` is a command to run in the container: orca start . -- claude
  const dd = all.indexOf("--");
  const argv = dd < 0 ? all : all.slice(0, dd);
  const inner = dd < 0 ? undefined : all.slice(dd + 1);
  // Before parsing, so even a parse error is plain; NO_COLOR is what everything checks
  if (argv.includes("--no-color")) process.env.NO_COLOR = "1";
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      fresh: { type: "boolean" },
      new: { type: "boolean" },
      terminal: { type: "string" },
      without: { type: "string", multiple: true },
      json: { type: "boolean" },
      home: { type: "boolean" },
      yes: { type: "boolean" },
      remove: { type: "string" },
      url: { type: "string" },
      project: { type: "string" },
      memory: { type: "string" },
      cpus: { type: "string" },
      defaults: { type: "boolean" },
      "no-open": { type: "boolean" },
      image: { type: "string" },
      kind: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
      "no-color": { type: "boolean" },
    },
  });
  // What to do when something's wrong comes first: that's when help is looked for
  if (values.help) return say(HELP.replace("Usage:", `When something's wrong:\n${recovery(realContext()).map((l) => `  ${l}`).join("\n")}\n\nUsage:`));
  if (values.version) return say(VERSION);

  if (existsSync("/.dockerenv") || existsSync("/run/.containerenv")) {
    if (!process.env.ORCA_ALLOW_IN_CONTAINER)
      throw new OrcaError("orca manages containers from your Mac, and this is a container.", "Run it in a terminal on the Mac.");
  }

  const ctx = realContext();
  // Warnings in the command line's words
  ctx.warn = (w) => tellWarning(ctx, w);
  // Questions answered with the arrow keys, when there's a terminal to ask on
  if (ctx.ask) ctx.choose = (question, options) => show(uiLogFile(ctx), "choose", { question, options });
  const [command, ...args] = positionals;
  const one = (what: string) => {
    if (args.length !== 1) throw new OrcaError(`orca ${command} takes one ${what}.`, `orca ${command} <${what}>`);
    return args[0];
  };

  // Every command is logged by name, with how it ended (never its arguments, nor a name that isn't a command)
  let logged = command ?? "pick";
  try {
    const ended = await run();
    ctx.log({ kind: "command", command: logged, ended: "ok" });
    return ended;
  } catch (e) {
    ctx.log({ kind: "command", command: logged, ended: "failed" });
    throw e;
  }

  async function run(): Promise<number | Outcome> {
    switch (command) {
      case "status":
        return status(ctx);
      case "doctor":
        return doctor(ctx, { json: values.json });
      case undefined:
        return pick(ctx);
      case "start":
        if (inner && inner.length === 0) throw new OrcaError("Nothing after --.", "orca start [folder] -- <command>");
        return start(ctx, args[0] ?? ".", { fresh: values.fresh, command: inner, new: values.new, terminal: values.terminal, without: values.without, image: values.image });
      case "up":
        return keepRunning(ctx, args[0] ?? ".", { fresh: values.fresh, without: values.without, image: values.image });
      case "stop": {
        const project = args[0] ?? projectAt(ctx, process.cwd());
        if (!project) throw new OrcaError("This folder isn't in a project.", "orca stop <project>");
        return stop(ctx, project, { yes: values.yes });
      }
      case "settings":
        if (args.length > 1) throw new OrcaError("orca settings takes one project.", "orca settings <project> --memory 12g");
        return settings(ctx, args[0] ?? (values.defaults ? null : projectAt(ctx, process.cwd())), {
          memory: values.memory,
          cpus: values.cpus,
          defaults: values.defaults,
        });
      case "new":
        return create(ctx, one("name"), { without: values.without });
      case "list":
      case "ls":
        return list(ctx, { json: values.json }).then(() => 0);
      case "delete":
      case "rm":
        return del(ctx, one("project"), { home: values.home, yes: values.yes });
      case "forward": {
        const project = values.project ?? projectAt(ctx, process.cwd());
        if (!project) throw new OrcaError("This folder isn't in a project.", "Run it from a project folder, or pass --project <name>");
        const port = (s: string | undefined) => {
          if (s !== undefined && !/^\d+$/.test(s)) throw new OrcaError(`"${s}" isn't a port: use a number from 1 to 65535.`);
          return s === undefined ? undefined : Number(s);
        };
        if (args.length > 1) throw new OrcaError("orca forward takes one port.", "orca forward <port>");
        // --remove takes a port, or one of a port's URLs
        const remove = values.remove !== undefined && /^[a-z]+:/i.test(values.remove) ? values.remove : port(values.remove);
        return forward(ctx, { project, add: port(args[0]), url: values.url, remove });
      }
      case "serve":
        return serve(ctx, { open: !values["no-open"] });
      case "update":
        await update(ctx, { self: self() });
        return 0;
      case "image": {
        const [verb, name] = args;
        if (verb === "ls" && !name) return imageLs(ctx).then(() => 0);
        if (verb === "use" && name && args.length === 2) return imageUse(ctx, name).then(() => 0);
        throw new OrcaError(`orca image ${args.join(" ")}: not a command.`, "orca image ls, or orca image use <name>");
      }
      case "self": {
        const [verb, name] = args;
        if (verb === "ls" && !name) return selfLs(ctx, self()).then(() => 0);
        if (verb === "use" && name && args.length === 2) return selfUse(ctx, self(), name).then(() => 0);
        throw new OrcaError(`orca self ${args.join(" ")}: not a command.`, "orca self ls, or orca self use <build>");
      }
      case "fallback":
        if (args.length > 1) throw new OrcaError("orca fallback takes one folder.", "orca fallback [folder]");
        if (inner && inner.length === 0) throw new OrcaError("Nothing after --.", "orca fallback [folder] -- <command>");
        return fallback(ctx, args[0] ?? ".", { kind: values.kind, image: values.image, command: inner });
      default:
        logged = "unknown";
        throw new OrcaError(`There's no command "${command}".`, "See: orca --help");
    }
  }
}

function say(text: string) {
  console.log(text);
  return 0;
}

main(process.argv.slice(2)).then(
  // A command's outcome is the last thing it prints
  (ended) => process.exit(typeof ended === "number" ? ended : (tellOutcome({ say: (l = "") => console.log(l), color: colorFor(process.stdout) }, ended), 0)),
  async (err) => {
    const paint = style(colorFor(process.stderr));
    const red = (s: string) => paint("red", s);
    // Written as is: on a terminal, Bun colors all of console.error's output red
    const error = (s: string) => void process.stderr.write(`${s}\n`);
    if (err?.code?.startsWith?.("ERR_PARSE_ARGS")) {
      error(red(`✗ ${err.message}`));
      error("  See: orca --help");
      process.exit(1);
    }
    if (err instanceof OrcaError) {
      error(red(`✗ ${err.message}`));
      if (err.fix) error(`  ${paint("cyan", err.fix)}`);
    } else {
      error(red(`✗ ${err?.stack ?? err}`));
    }
    if (stuck(err)) {
      // What the doctor's checks find under it (and in its project's container), then what to try next
      const ctx = realContext();
      const found = await underFailure(ctx, err, { openFiles: true });
      if (found.length) ctx.log(healthEvent(found));
      const down = notPassing(found);
      if (down.length) error(`\norca doctor finds:\n${checkLines(down, colorFor(process.stderr)).join("\n")}`);
      error(`\n${recovery(ctx).join("\n")}`);
    }
    process.exit(1);
  },
);
