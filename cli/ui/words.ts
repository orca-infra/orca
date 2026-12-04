// What the command line says: every kind of outcome, warning and doctor's finding (shared/kinds.ts),
// worded for a terminal, terse and scannable, in records over the kinds, so the compiler refuses
// one left out. The dashboard words the same kinds its own way (web/lib/words.tsx). Color is
// applied here only, where lines are laid out, and only for meaning.
import { tilde, type CliWarning, type Console, type Mac, type Places } from "../context";
import { olderFor } from "../compat";
import { IMAGE_UPDATE, keptBy, stateOf, symbol, tone } from "../present";
import type { Project } from "../projects";
import type { ProxyState } from "../proxy";
import type { Activity } from "../terminals";
import { urlFor, type Forward } from "../forwards";
import type { CheckName, Finding, Outcome, RuntimeId, RuntimeLimit, Unready, Warning, Wording } from "../shared/kinds";
import type { CheckStatus } from "../shared/views";
import { describeResources, formatMemory } from "../box-settings";
import { HOME_HOLDS } from "../state";
import { DEPTH, SKIPPED } from "../workspace-file";
import { style, table, type Cell } from "../style";

/** Something the command line tells the user: plain text (it may span lines), and the command that fixes it, if any. Errors (OrcaError) have the same shape */
export type Message = { text: string; fix?: string };

const SOURCE = { project: "its own", defaults: "the defaults", orca: "orca's default" } as const;

/** What recreating a project's container (on another image) keeps, and what it resets */
export const RECREATING = { kept: `the project folder, ~ (${HOME_HOLDS})`, reset: "everything else in the container, such as system packages" };

/** What the workspace file search does, in words */
export const SEARCH = `looked for git repos up to ${DEPTH} levels down, skipping hidden folders and ${SKIPPED.join(", ")}`;

export const RESTART_DOCKER = "Restart Docker Desktop: docker desktop restart, or quit it and open it again";

/** Each runtime, as the command line names it and says how to fix what's its own */
export const RUNTIME_WORDS: Record<RuntimeId, { name: string; engine: string; command: string; restart: string; moreMemory: string; raise: string }> = {
  "docker-desktop": {
    name: "Docker Desktop",
    engine: "Docker",
    command: "docker",
    restart: RESTART_DOCKER,
    moreMemory: "give Docker Desktop more memory (Settings, Resources)",
    raise: "Raise it in Docker Desktop's Settings → Resources",
  },
  podman: {
    name: "Podman",
    engine: "Podman",
    command: "podman",
    restart: "Restart Podman's machine: podman machine stop, then podman machine start",
    moreMemory: "give Podman's machine more memory (podman machine stop, then podman machine set --memory <MB> and --cpus <n>)",
    raise: "Raise it: podman machine stop, then podman machine set --memory <MB> --cpus <n>",
  },
};
/** What orca relies on a runtime for, as a phrase */
export const LIMIT_WORDS: Record<RuntimeLimit, string> = {
  "networks-apart": "projects' networks kept apart",
  "live-resources": "changing a container's memory and CPUs so the change lasts",
  "default-network-apart": "boxes kept off containers on its own default network",
  "holder-state": "its own state in orca doctor",
};
const freeFiles = (free: string | null, runtime: RuntimeId = "docker-desktop") => (free ? `Free file sharing's open files: ${free}. If that doesn't help: ${RUNTIME_WORDS[runtime].restart}` : RUNTIME_WORDS[runtime].restart);

const forwardLine = (project: string, url: string, port: number) => `${url} → ${project}:${port}`;

const applied = (a: Extract<Outcome, { kind: "resources-set" | "resources-when-made" }>): Message =>
  a.kind === "resources-when-made"
    ? { text: `${a.project} gets ${describeResources(a.resources)} when its container is made.` }
    : { text: a.was ? `${a.project} now has ${describeResources(a.resources)} (was ${describeResources(a.was)}).` : `${a.project} already has ${describeResources(a.resources)}.` };

/** Each outcome, as the command line says it */
export const OUTCOMES: Wording<Outcome, Message> = {
  up: ({ project }) => ({ text: `${project} is up: it keeps running, with or without terminals, until orca stop ${project}.` }),
  stopped: ({ project }) => ({ text: `Stopped ${project}.` }),
  "not-running": ({ project }) => ({ text: `${project} isn't running.` }),
  "not-stopped": () => ({ text: "Not stopped." }),
  settings: ({ project, resources, from, used }) => ({ text: `${project}: ${formatMemory(resources.memory)} memory (${SOURCE[from.memory]}), ${resources.cpus} CPUs (${SOURCE[from.cpus]})${used ? `, using ${used}` : ""}` }),
  "resources-set": applied,
  "resources-when-made": applied,
  defaults: ({ resources, followed }) => ({ text: [`Defaults, for projects without their own: ${describeResources(resources)}`, ...followed.map((a) => applied(a).text)].join("\n") }),
  forwarded: ({ project, port, url, extra }) => ({ text: `Forwarded ${project}:${port} at ${[...(url ? [url] : []), ...(extra ? [`${extra} (paths go through as they are)`] : [])].join(" and ")}` }),
  "already-forwarded": ({ project, port, url }) => ({ text: `Already forwarded: ${forwardLine(project, url, port)}` }),
  "url-removed": ({ url, port, still }) => ({ text: `Removed ${url}; port ${port} is still forwarded at ${still}` }),
  "no-forward-at": ({ project, url }) => ({ text: `${project} has no forward at ${url}.` }),
  "forward-removed": ({ urls, proxyStopped }) => ({ text: `Removed ${urls.join(", ")}.${proxyStopped ? " There are no forwards left, so the proxy is stopped." : ""}` }),
  "no-forward-for": ({ project, port }) => ({ text: `${project} has no forward for port ${port}.` }),
  forwards: ({ project, forwards }) =>
    forwards.length
      ? { text: forwards.flatMap((f) => [f.url, ...f.urls].map((u) => forwardLine(project, u, f.port))).join("\n") }
      : { text: `${project} has no forwards.`, fix: "Add one: orca forward <port>" },
  deleted: ({ project }) => ({ text: `Deleted ${project}.` }),
  "nothing-to-delete": ({ project, home }) => ({ text: `${project} has no container${home ? "; its home stays unless you pass --home" : ""}. Nothing to delete.` }),
  "not-deleted": () => ({ text: "Nothing deleted." }),
  "opening-new-project": ({ folder }) => ({ text: `Opening ${folder} in a terminal.` }),
  "resuming-session": () => ({ text: "Resuming the session in a new terminal." }),
  "attaching-terminal": ({ terminal }) => ({ text: `Attaching to terminal ${terminal} in a window.` }),
  "opening-terminal": ({ project }) => ({ text: `Opening a new terminal in ${project}.` }),
  recreating: ({ project }) => ({ text: `Recreating ${project} in a terminal.` }),
};

/** Each warning, as the command line says it */
export const WARNINGS: Wording<Warning | CliWarning, Message> = {
  "memory-over-docker": ({ docker, runtime }) => {
    const r = RUNTIME_WORDS[runtime];
    return { text: `That's more memory than ${r.engine} has (${formatMemory(docker)}), so ${r.engine}'s limit applies.`, fix: `${r.raise}.` };
  },
  "forward-not-running": ({ project }) => ({ text: `${project} isn't running; the address works once it is.`, fix: "orca start" }),
  "host-elsewhere": ({ host, url }) => ({ text: `${host} doesn't point at this Mac, so ${url} won't open here yet.`, fix: `Point it here, e.g. with this line in /etc/hosts: 127.0.0.1 ${host}` }),
  "code-kept": ({ folder }) => ({ text: `The code stays in ${folder}.`, fix: "Remove it yourself if you don't need it." }),
  "older-container": ({ project, container, folder, generation, until }) => ({
    text: `${container} was made by an older orca (${generation}), supported until ${until}. Recreate it before then (keeps the folder and the home).`,
    fix: `orca stop ${project}, then orca start --fresh ${folder}`,
  }),
  "image-outdated": ({ project, folder, built }) => ({
    text: built ? `Not on the current image: this container's image was built ${built.container}, the current one ${built.current}.` : "Not on the current image: this container was made from another orca image.",
    fix: `To switch: orca stop ${project}, then orca start --fresh ${folder} (keeps ${RECREATING.kept}; resets ${RECREATING.reset})`,
  }),
  "image-without-terminals": () => ({ text: "This image has no terminals yet.", fix: "For them: orca update, then orca start --fresh" }),
  "container-without-terminals": ({ project }) => ({ text: `${project}'s container is from before terminals, so its shells end with their window.`, fix: "For terminals: orca start --fresh" }),
  "workspace-file-yours": ({ file, missing, notThere }) => {
    const parts = [missing.length && `doesn't list ${missing.join(", ")}`, notThere.length && `lists ${notThere.join(", ")}, which ${notThere.length === 1 ? "isn't" : "aren't"} in the folder`].filter(Boolean);
    return { text: `Workspace file: ${file} is yours (no orca mark), so it's left as it is; it ${parts.join(", and ")}.`, fix: `Edit it yourself, or delete it for orca to write one (orca ${SEARCH}).` };
  },
  "step-failed": ({ failed, error, fix }) => ({ text: `${failed}: ${error}`, fix }),
  "step-skipped": ({ skipping }) => ({ text: skipping }),
  "published-unread": ({ from }) => ({ text: `Published: couldn't be read from ${from} (offline?).` }),
  "not-remade": ({ project, error, fix }) => ({ text: `${project} wasn't remade: ${error}`, fix }),
  "no-browser": () => ({ text: "Couldn't open a browser; open the link yourself." }),
};

/** Each check's name, as its line starts */
export const CHECK_LABELS: Record<CheckName, string> = {
  "docker-desktop:status": "Docker Desktop",
  "podman:machine": "Podman machine",
  "podman:docker-command": "docker command",
  "docker:engine": "Docker",
  "runtime:version": "Runtime version",
  "file-sharing:open-files": "File sharing",
  "file-sharing:folders": "Folders from this Mac",
  "container:ready": "Containers",
  "memory:utilization": "Memory",
  "memory:oom-killed": "Out of memory",
  "proxy:running": "Forwards proxy",
};

const n = (x: number) => x.toLocaleString("en-US");

/** What a container lacks for a terminal, as a clause */
export const unready = (p: Unready, runtime: RuntimeId): string =>
  !p.ran
    ? `${RUNTIME_WORDS[runtime].engine} couldn't run a command in it (${p.said})`
    : `${p.missing.map((m) => `${m.target} (${m.source} on this Mac)`).join(" and ")} ${p.missing.length === 1 ? "isn't" : "aren't"} there inside it`;

/** Each finding, as the command line says it after what it's about; `about` names the line when it's about one project's */
export const FINDINGS: Wording<Finding, Message & { about?: string }> = {
  desktop: ({ state }) => (state === "running" ? { text: state } : { text: `it says it's ${state}`, fix: RESTART_DOCKER }),
  machine: ({ state }) => (state === "running" ? { text: state } : { text: `it says it's ${state}`, fix: "Start it: podman machine start" }),
  "command-missing": ({ command, runtime }) => ({ text: `it isn't installed, and orca talks to ${RUNTIME_WORDS[runtime].engine} through it`, fix: `Install the command alone: brew install ${command}` }),
  "command-present": () => ({ text: "installed" }),
  "runtime-limits": ({ runtime, version, minimum, supported, notHeld }) => ({
    about: RUNTIME_WORDS[runtime].name,
    text: `${version}${supported ? "" : ` is older than orca supports (${minimum}); and`} doesn't give ${notHeld.map((n) => `${LIMIT_WORDS[n.limit]} (from ${n.from})`).join(", or ")}`,
    fix: `Update ${RUNTIME_WORDS[runtime].name} to ${notHeld[notHeld.length - 1].from} or later`,
  }),
  "engine-down": ({ runtime }) => ({ about: RUNTIME_WORDS[runtime].engine, text: "it isn't answering", fix: RUNTIME_WORDS[runtime].restart }),
  engine: ({ runtime, version, memory, cpus }) => ({ about: RUNTIME_WORDS[runtime].engine, text: `${version ?? "answering"}${memory ? `, ${formatMemory(memory)}, ${cpus} CPUs` : ""}` }),
  "open-files-uncounted": ({ reason, free }) => ({ text: `open files can't be counted (${reason})`, fix: `If folders go missing in containers: ${freeFiles(free)}` }),
  "open-files": ({ process, count, max, free }) => {
    const full = max !== null && count >= max;
    return {
      text: `${n(count)} open files (${process})${max ? `, ${Math.round((100 * count) / max)}% of ${n(max)} max per process${full ? ": at the limit, it can't open more" : ""}` : ""}`,
      ...(full ? { fix: freeFiles(free) } : {}),
    };
  },
  "folders-missing": ({ projects, free, runtime }) => ({ text: `no running container has its folders (${projects.join(", ")})`, fix: freeFiles(free, runtime) }),
  folders: ({ running, asked, missing }) => ({
    text: running === 0 ? "no project running" : `${missing === 0 ? `present in ${asked}/${running}` : `missing in ${missing}/${running}`} running containers${asked < running ? `, ${running - asked} not answering` : ""}`,
  }),
  "container-unready": ({ project, problem, runtime }) => ({ about: `${project}'s container`, text: `isn't ready: ${unready(problem, runtime)}`, fix: `orca stop ${project}, then orca start in its folder. If it still isn't ready: ${RUNTIME_WORDS[runtime].restart}` }),
  "container-ready": ({ project }) => ({ about: `${project}'s container`, text: "ready for terminals" }),
  memory: ({ containers, used, total }) => ({ text: `${containers} running container${containers === 1 ? "" : "s"} (orca's and any others) use${containers === 1 ? "s" : ""} ${formatMemory(used)}${total ? ` / ${formatMemory(total)}` : ""}` }),
  "oom-killed": ({ project, running, runtime }) => ({
    about: `${project}'s memory`,
    text: `Linux killed a process in its container for lack of memory ${running ? "since the container started" : "during its last run"} (its own memory limit, or ${RUNTIME_WORDS[runtime].engine}'s memory as a whole)`,
    fix: `Give it more: orca settings ${project} --memory <amount>; if ${RUNTIME_WORDS[runtime].engine} as a whole ran short, ${RUNTIME_WORDS[runtime].moreMemory}`,
  }),
  "proxy-unneeded": () => ({ text: "not needed: no forwards" }),
  "proxy-running": () => ({ text: "running" }),
  "proxy-down": ({ proxy, runtime }) => ({ text: "it isn't running, so no forward answers", fix: `Start it: ${RUNTIME_WORDS[runtime].command} start ${proxy}` }),
  "not-checked": ({ below }) => ({ text: `not checked, as ${CHECK_LABELS[below]} isn't working` }),
};

/** What one check found, as the command line words it: what it's about, its text and fix */
export function worded(r: { check: CheckName; finding: Finding }): Required<Pick<Message, "text">> & { about: string; fix?: string } {
  const { about, text, fix } = (FINDINGS[r.finding.kind] as (f: Finding) => Message & { about?: string })(r.finding);
  return { about: about ?? CHECK_LABELS[r.check], text, ...(fix ? { fix } : {}) };
}

const MARK: Record<CheckStatus, string> = { pass: "✓", warn: "!", fail: "✗", "not checked": "-" };
const TONE = { pass: "green", warn: "yellow", fail: "red", "not checked": "dim" } as const;

/** Checks' results as the command line shows them: one line each, and under anything not passing, its detail and fix; with color, marks by status, not checked dim, fixes cyan */
export const checkLines = (results: { check: CheckName; status: CheckStatus; finding: Finding }[], color = false): string[] => {
  const paint = style(color);
  return results.flatMap((r) => {
    const { about, text, fix } = worded(r);
    const mark = paint(TONE[r.status], MARK[r.status]);
    if (r.status === "not checked") return [paint("dim", `${MARK[r.status]} ${about}: ${text}`)];
    if (r.status === "pass") return [`${mark} ${about}: ${text}`];
    return [`${mark} ${paint("bold", about)}`, `    ${text}`, ...(fix ? [`    ${paint("cyan", fix)}`] : [])];
  });
};

/** How a doctor's run ends: how many things are down and to look at, and where to see what happened */
export const doctorSummary = (down: number, look: number, logs: string): Message => {
  const toLook = look ? `${look} to look at (!)` : "";
  return down
    ? { text: `${down === 1 ? "One thing is" : `${down} things are`} down (✗)${toLook ? `, ${toLook}` : ""}: fix the first listed first, then run orca doctor again.`, fix: `What happened: ${logs}` }
    : { text: `Nothing is down${toLook ? `; ${toLook}` : ""}.` };
};

type Says = Pick<Console, "say"> & Partial<Pick<Console, "color">>;

/** A message as the command line shows it: its text, then its fix, indented (in cyan, with color) */
export function tell(ctx: Says, m: Message, mark = "") {
  ctx.say(`${mark}${m.text}`);
  if (m.fix) ctx.say(`  ${style(Boolean(ctx.color))("cyan", m.fix)}`);
}

/** An outcome, as the command line shows it: the last thing a command prints */
export const tellOutcome = (ctx: Says, o: Outcome) => tell(ctx, (OUTCOMES[o.kind] as (o: Outcome) => Message)(o));

/** A warning, as the command line shows it: marked (in yellow, with color), so it reads as one there as on the dashboard */
export const tellWarning = (ctx: Says, w: Warning | CliWarning) => tell(ctx, (WARNINGS[w.kind] as (w: Warning | CliWarning) => Message)(w), `${style(Boolean(ctx.color))("yellow", "!")} `);

/** orca list and orca status with no projects */
export const NO_PROJECTS = "No projects yet. Start one in a folder with `orca start`, or make a new one with `orca new <name>`.";

/** The projects as a table: name, state and what keeps it up, any extra columns (orca status's memory), folder, and anything to know (in yellow) */
export function projectLines(
  ctx: Places & Pick<Console, "color">,
  projects: Project[],
  live: Map<string, Activity>,
  extra: { header: string; cell: (p: Project) => string }[] = [],
): string[] {
  const rows = projects.map((p): Cell[] => {
    const kept = keptBy(live.get(p.name));
    const state = `${symbol[stateOf(p)]} ${stateOf(p)}${kept ? `, ${kept}` : ""}`;
    const t = tone[stateOf(p)];
    const notes = [p.outdated && IMAGE_UPDATE, p.container && olderFor(p.container).length && "made by an older orca"].filter(Boolean).join(", ");
    return [p.name, t ? { text: state, format: t } : state, ...extra.map((x) => x.cell(p)), p.folder ? tilde(ctx, p.folder) : "-", notes ? { text: notes, format: "yellow" } : ""];
  });
  return table(ctx.color, ["PROJECT", "STATE", ...extra.map((x) => x.header), "FOLDER", ""], rows);
}

/** The forwards as a table, under a line saying where the proxy listens and whether it runs (stopped in yellow) */
export function forwardLines(ctx: Places & Mac & Pick<Console, "color">, forwards: ({ project: string } & Forward)[], proxy: ProxyState): string[] {
  const at = `127.0.0.1:${[proxy.port, ...proxy.ports].join(", :")}`;
  const state = proxy.running ? "running" : style(ctx.color)("yellow", "stopped (starts with orca start or orca forward)");
  return [
    `Proxy: ${at}, ${state}`,
    ...table(
      ctx.color,
      ["ADDRESS", "TO"],
      forwards.flatMap((f) => [urlFor(ctx, f.port, f.project), ...f.urls].map((url) => [url, `${f.project}:${f.port}`])),
    ),
  ];
}

/** What orca status found: each project, what keeps it up and the memory it uses, the forwards and the proxy, and Docker's memory in all */
export type StatusReport = { projects: Project[]; live: Map<string, Activity>; used: Map<string, number>; forwards: ({ project: string } & Forward)[]; proxy: ProxyState; total: number | null; runtime: { id: RuntimeId; version: string | null } };

/** Which runtime runs the boxes, and its engine's version: "Docker Desktop (Docker 27.0.0)", "Podman 5.7.0" */
const runtimeLine = ({ id, version }: StatusReport["runtime"]) => {
  const { name, engine } = RUNTIME_WORDS[id];
  const v = version ? `${engine} ${version}` : `${engine} not answering`;
  return `Runtime: ${name === engine ? (version ? `${name} ${version}` : `${name}, not answering`) : `${name} (${v})`}`;
};

/** orca status, as the command line shows it: a line per project, then the forwards and the memory orca's running containers use */
export function statusLines(ctx: Places & Mac & Pick<Console, "color">, r: StatusReport): string[] {
  const running = r.projects.filter((p) => p.container?.running).length;
  const sum = [...r.used.values()].reduce((a, b) => a + b, 0);
  return [
    ...(r.projects.length ? projectLines(ctx, r.projects, r.live, [{ header: "MEMORY", cell: (p) => (r.used.get(p.name) ? formatMemory(r.used.get(p.name)!) : "-") }]) : [NO_PROJECTS]),
    "",
    ...(r.forwards.length ? forwardLines(ctx, r.forwards, r.proxy) : [`Forwards: none (the proxy is ${r.proxy.running ? "running" : "stopped"})`]),
    `Memory: orca's ${running} running container${running === 1 ? "" : "s"} use${running === 1 ? "s" : ""} ${formatMemory(sum)}${r.total ? ` / ${formatMemory(r.total)}` : ""}`,
    runtimeLine(r.runtime),
  ];
}
