import type { Warning } from "./shared/kinds";

/**
 * What only the command line warns of: from commands the dashboard never runs (orca image,
 * orca self, orca serve, and a terminal in a container from before terminals, which orca up
 * refuses). Worded only there (ui/words.ts); the dashboard is sent only shared Warnings.
 */
export type CliWarning =
  | { kind: "container-without-terminals"; project: string }
  /** What's published couldn't be read, from where */
  | { kind: "published-unread"; from: string }
  /** orca image use couldn't remake a project's container: the failure's own words */
  | { kind: "not-remade"; project: string; error: string; fix?: string }
  | { kind: "no-browser" };
const CLI_ONLY: Record<CliWarning["kind"], true> = { "container-without-terminals": true, "published-unread": true, "not-remade": true, "no-browser": true };
/** Whether a warning is one only the command line gives */
export const cliOnly = (w: Warning | CliWarning): w is CliWarning => w.kind in CLI_ONLY;
import { colorFor } from "./style";
import { createServer } from "node:net";
import { OrcaError } from "./errors";
import { lookup } from "node:dns/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { realDocker, type Docker, type Result } from "./docker";
import { fileLog, type LogEvent } from "./log";

/** One answer to a question asked with `choose`: what it shows, and what choosing it returns. */
export type Option = { label: string; value: string };

/**
 * Everything outside the code, in parts, so a function takes only the parts it uses and its
 * signature shows what it can reach. Commands, the server and the UI take the whole Context;
 * code below them takes parts (and never Console: only commands talk to the user). Tests replace any of it.
 */
export type Context = Runtime & Console & Mac & Web & Places;

/** Docker, called only through docker.ts; and orca's log of what it did (log.ts) */
export type Runtime = { docker: Docker; log: (e: LogEvent) => void };

/** Where things are on the Mac */
export type Places = {
  /** ~/.orca on the Mac (ORCA_DIR overrides it) */
  orcaDir: string;
  /** The user's home on the Mac, for showing paths as ~/... */
  home: string;
};

/**
 * The person at the terminal: what orca tells them, and asking them. A command's outcome isn't
 * said: the command returns it, a fact (shared/kinds.ts), and whoever ran it words it (the entry
 * point prints it; the dashboard's server sends it, and the page words it), so every command
 * that changes something has one.
 */
export type Console = {
  /** Context for whoever is at this terminal, as the command goes (none: a blank line); the dashboard doesn't show it */
  say: (line?: string) => void;
  /** Something the user should know even though it worked, as a fact; the command line words it, and the dashboard too when it's a shared Warning */
  warn: (w: Warning | CliWarning) => void;
  /** Asks a question on the terminal; null when there's no terminal to ask on. */
  ask: ((question: string) => Promise<string>) | null;
  /** Asks a question answered with the arrow keys; resolves to the chosen value, or null if the user quit. Null when there's no terminal. */
  choose: ((question: string, options: Option[]) => Promise<string | null>) | null;
  color: boolean;
};

/** The Mac itself: its programs, windows, hostnames and ports */
export type Mac = {
  /** Starts a program on the Mac without waiting for it (e.g. a terminal window) */
  launch: (argv: string[]) => Promise<void>;
  /** Runs a program on the Mac and captures its output (e.g. git config, for a new home) */
  host: (argv: string[]) => Promise<Result>;
  /** A hostname's addresses, looked up on the Mac as a browser there would; none if it doesn't resolve */
  lookup: (hostname: string) => Promise<string[]>;
  /** Whether a port on the Mac's 127.0.0.1 is free to publish: false only when something listens on it */
  portFree: (port: number) => Promise<boolean>;
};

/** The web, for what's published on GitHub (images, orca's builds) */
export type Web = {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
};

export function realContext(): Context {
  const home = homedir();
  const orcaDir = process.env.ORCA_DIR ?? join(home, ".orca");
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  return {
    docker: realDocker,
    log: fileLog({ orcaDir, home }),
    orcaDir,
    home,
    say: (line = "") => console.log(line),
    // Set by the entry point, which has the command line's words (ui/words.ts)
    warn: () => {
      throw new Error("Warnings are shown by the entry point's context.");
    },
    ask: interactive ? (q) => Promise.resolve(prompt(q) ?? "") : null,
    // Set by the entry point, which has the terminal UI (ui/show.tsx), when there's a terminal
    choose: null,
    color: colorFor(process.stdout),
    launch: async (argv) => {
      const proc = Bun.spawn(argv, { stdio: ["ignore", "ignore", "pipe"] });
      if ((await proc.exited) !== 0) throw new OrcaError(`Couldn't open a terminal: ${(await new Response(proc.stderr).text()).trim()}`);
    },
    host: async (argv) => {
      try {
        // Detached from the terminal, as docker's runs are, so it doesn't take the window's title
        const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", detached: true });
        const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        return { code, stdout, stderr };
      } catch {
        return { code: 127, stdout: "", stderr: `${argv[0]}: command not found` };
      }
    },
    fetch: (url, init) => fetch(url, init),
    portFree: (port) =>
      new Promise((resolve) => {
        // Only "in use" means taken: ports below 1024 refuse an unprivileged listener on macOS,
        // yet Docker publishes them
        const server = createServer().once("error", (e: NodeJS.ErrnoException) => resolve(e.code !== "EADDRINUSE"));
        server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
      }),
    lookup: async (hostname) => {
      const timeout = new Promise<[]>((resolve) => setTimeout(() => resolve([]), 2000));
      const found = lookup(hostname, { all: true }).then((all) => all.map((a) => a.address), () => []);
      return Promise.race([found, timeout]);
    },
  };
}


/** Shows a host path the way the user would type it. */
export function tilde(ctx: Places, path: string): string {
  return path === ctx.home || path.startsWith(ctx.home + "/") ? "~" + path.slice(ctx.home.length) : path;
}
