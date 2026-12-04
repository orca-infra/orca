// What the dashboard says: every kind of outcome, warning and doctor's finding (shared/kinds.ts),
// worded for the page, as sentences that point at the page's own controls and link what can be
// opened, in records over the kinds, so the compiler refuses one left out. The command line
// words the same kinds its own way.
import type { ReactNode } from "react";
import type { CheckName, Finding, Outcome, Resources, RuntimeId, RuntimeLimit, Unready, Warning, Wording } from "../../shared/kinds";
import type { CheckView } from "../../shared/views";

/** Something the page tells the user: what happened, and what to do about it, if anything (a command to run is shown as code) */
export type Said = { text: ReactNode; fix?: ReactNode };

const GB = 1024 ** 3;
/** Bytes, as the page shows memory */
export const memory = (bytes: number) => (bytes >= GB ? `${+(bytes / GB).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);
const resources = (r: Resources) => `${memory(r.memory)} of memory and ${r.cpus} CPU${r.cpus === 1 ? "" : "s"}`;
const SOURCE = { project: "its own", defaults: "the defaults", orca: "orca's default" } as const;

/** A command to run in a terminal on the Mac */
const Code = ({ children }: { children: ReactNode }) => <code className="font-mono">{children}</code>;
/** An address that opens in a new tab */
const Url = ({ url }: { url: string }) => (
  <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
    {url}
  </a>
);
const and = (items: ReactNode[]) => items.flatMap((x, i) => (i === 0 ? [x] : [i === items.length - 1 ? " and " : ", ", x]));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const applied = (a: Extract<Outcome, { kind: "resources-set" | "resources-when-made" }>): string =>
  a.kind === "resources-when-made"
    ? `${a.project} gets ${resources(a.resources)} when its container is made.`
    : a.was
      ? `${a.project} now has ${resources(a.resources)}, instead of ${resources(a.was)}.`
      : `${a.project} already has ${resources(a.resources)}.`;

/** Each outcome, as the page says it */
export const OUTCOMES: Wording<Outcome, Said> = {
  up: ({ project }) => ({ text: `${project} is up: it keeps running, with or without terminals, until you stop it.` }),
  stopped: ({ project }) => ({ text: `Stopped ${project}.` }),
  "not-running": ({ project }) => ({ text: `${project} isn't running.` }),
  "not-stopped": ({ project }) => ({ text: `${project} wasn't stopped.` }),
  settings: ({ project, resources: r, from, used }) => ({ text: `${project} has ${memory(r.memory)} of memory (${SOURCE[from.memory]}) and ${r.cpus} CPUs (${SOURCE[from.cpus]})${used ? `, and uses ${used}` : ""}.` }),
  "resources-set": (a) => ({ text: applied(a) }),
  "resources-when-made": (a) => ({ text: applied(a) }),
  defaults: ({ resources: r, followed }) => ({ text: [`Projects without their own settings get ${resources(r)}.`, ...followed.map(applied)].join(" ") }),
  forwarded: ({ project, port, url, extra }) => ({
    text: (
      <>
        Port {port} of {project} opens at {and([...(url ? [<Url key="url" url={url} />] : []), ...(extra ? [<Url key="extra" url={extra} />] : [])])}.
      </>
    ),
    ...(extra ? { fix: "Paths go through as they are." } : {}),
  }),
  "already-forwarded": ({ project, port, url }) => ({
    text: (
      <>
        Port {port} of {project} already opens at <Url url={url} />.
      </>
    ),
  }),
  "url-removed": ({ url, port, still }) => ({
    text: (
      <>
        {url} no longer opens port {port}; it still opens at <Url url={still} />.
      </>
    ),
  }),
  "no-forward-at": ({ project, url }) => ({ text: `${project} has no forward at ${url}.` }),
  "forward-removed": ({ project, port, proxyStopped }) => ({ text: `Port ${port} of ${project} is no longer forwarded.${proxyStopped ? " That was the last forward, so the proxy has stopped." : ""}` }),
  "no-forward-for": ({ project, port }) => ({ text: `${project} has no forward for port ${port}.` }),
  forwards: ({ project, forwards }) => ({ text: forwards.length ? `${project} has ${plural(forwards.length, "forward")}.` : `${project} has no forwards.` }),
  deleted: ({ project }) => ({ text: `Deleted ${project}.` }),
  "nothing-to-delete": ({ project, home }) => ({ text: `${project} has no container${home ? ", and its home stays unless you delete it too" : ""}: there was nothing to delete.` }),
  "not-deleted": ({ project }) => ({ text: `${project} wasn't deleted.` }),
  "opening-new-project": ({ folder }) => ({ text: `Opening ${folder} in a terminal.` }),
  "resuming-session": () => ({ text: "Resuming the session in a new terminal." }),
  "attaching-terminal": ({ terminal }) => ({ text: `Attaching to terminal ${terminal} in a window.` }),
  "opening-terminal": ({ project }) => ({ text: `Opening a new terminal in ${project}.` }),
  recreating: ({ project }) => ({ text: `Recreating ${project} in a terminal.` }),
};

/** Each warning, as the page says it */
export const WARNINGS: Wording<Warning, Said> = {
  "memory-over-docker": ({ docker, runtime }) => ({ text: `That's more memory than ${RUNTIMES[runtime].engine} has (${memory(docker)}), so ${RUNTIMES[runtime].engine}'s limit applies.`, fix: RUNTIMES[runtime].moreMemory }),
  "forward-not-running": ({ project }) => ({ text: `${project} isn't running; the address works once it is.`, fix: "Open a terminal in it, or keep it running." }),
  "host-elsewhere": ({ host, url }) => ({
    text: `${host} doesn't point at this Mac, so ${url} won't open here yet.`,
    fix: (
      <>
        Point it here, e.g. with this line in /etc/hosts: <Code>127.0.0.1 {host}</Code>
      </>
    ),
  }),
  "code-kept": ({ folder }) => ({ text: `Its code stays in ${folder}.`, fix: "Remove it yourself if you don't need it." }),
  "older-container": ({ project, container, folder, generation, until }) => ({
    text: `${container} was made by an older orca (${generation}), supported until ${until}. Recreate it before then; that keeps the folder and the home.`,
    fix: (
      <Code>
        orca stop {project}, then orca start --fresh {folder}
      </Code>
    ),
  }),
  "image-outdated": ({ built }) => ({
    text: built ? `Not on the current image: this container's image was built ${built.container}, the current one ${built.current}.` : "Not on the current image: this container was made from another orca image.",
    fix: "Recreate it from its page to switch.",
  }),
  "image-without-terminals": () => ({ text: "This image has no terminals yet.", fix: <Code>orca update, then orca start --fresh</Code> }),
  "workspace-file-yours": ({ file, missing, notThere }) => ({
    text: `${file} is your own workspace file, so orca leaves it as it is${missing.length ? `; it doesn't list ${missing.join(", ")}` : ""}${notThere.length ? `; it lists ${notThere.join(", ")}, not in the folder` : ""}.`,
    fix: "Edit it yourself, or delete it for orca to write one.",
  }),
  "step-failed": ({ failed, error, fix }) => ({ text: `${failed}: ${error}`, ...(fix ? { fix: <Code>{fix}</Code> } : {}) }),
  "step-skipped": ({ skipping }) => ({ text: skipping }),
};

/** What each of the doctor's checks is about */
export const CHECKS: Record<CheckName, string> = {
  "docker-desktop:status": "Docker Desktop",
  "podman:machine": "Podman machine",
  "podman:docker-command": "The docker command",
  "docker:engine": "Docker",
  "runtime:version": "The runtime's version",
  "file-sharing:open-files": "File sharing",
  "file-sharing:folders": "Folders from this Mac",
  "container:ready": "Containers",
  "memory:utilization": "Memory",
  "memory:oom-killed": "Out of memory",
  "proxy:running": "Forwards proxy",
};

/** Each runtime, as the page names it and says how to fix what's its own */
const RUNTIMES: Record<RuntimeId, { engine: string; command: string; name: string; restart: ReactNode; moreMemory: ReactNode }> = {
  "docker-desktop": {
    engine: "Docker",
    command: "docker",
    name: "Docker Desktop",
    restart: (
      <>
        Restart Docker Desktop: <Code>docker desktop restart</Code>, or quit it and open it again.
      </>
    ),
    moreMemory: "Give Docker more in Docker Desktop's Settings → Resources.",
  },
  podman: {
    engine: "Podman",
    command: "podman",
    name: "Podman's machine",
    restart: (
      <>
        Restart Podman's machine: <Code>podman machine stop</Code>, then <Code>podman machine start</Code>.
      </>
    ),
    moreMemory: (
      <>
        Give Podman's machine more: <Code>podman machine stop</Code>, then <Code>podman machine set --memory &lt;MB&gt;</Code>.
      </>
    ),
  },
};
const restart = RUNTIMES["docker-desktop"].restart;
const TITLES: Record<RuntimeId, string> = { "docker-desktop": "Docker Desktop", podman: "Podman" };
const LIMITS: Record<RuntimeLimit, string> = {
  "networks-apart": "keeping projects' networks apart",
  "live-resources": "changing a container's memory and CPUs so the change lasts",
  "default-network-apart": "keeping boxes off containers on its own default network",
  "holder-state": "showing its own state here",
};
const freeFiles = (free: string) => (
  <>
    Free file sharing's open files: <Code>{free}</Code>. If that doesn't help, restart Docker Desktop.
  </>
);
const n = (x: number) => x.toLocaleString("en-US");
const unready = (p: Unready, runtime: RuntimeId) =>
  !p.ran ? `${RUNTIMES[runtime].engine} couldn't run a command in it (${p.said})` : `${and(p.missing.map((m) => `${m.target} (${m.source} on this Mac)`)).join("")} ${p.missing.length === 1 ? "isn't" : "aren't"} there inside it`;

/** Each finding, as the page says it after what it's about; `about` names it when it's about one project's */
export const FINDINGS: Wording<Finding, Said & { about?: string }> = {
  desktop: ({ state }) => (state === "running" ? { text: "running" } : { text: `it says it's ${state}`, fix: restart }),
  machine: ({ state }) => (state === "running" ? { text: "running" } : { text: `it says it's ${state}`, fix: <>Start it: <Code>podman machine start</Code></> }),
  "command-missing": ({ command, runtime }) => ({
    text: `it isn't installed, and orca talks to ${RUNTIMES[runtime].engine} through it`,
    fix: (
      <>
        Install the command alone: <Code>brew install {command}</Code>
      </>
    ),
  }),
  "command-present": () => ({ text: "installed" }),
  "runtime-limits": ({ runtime, version, minimum, supported, notHeld }) => ({
    about: TITLES[runtime],
    text: `version ${version}${supported ? "" : ` is older than orca supports (${minimum}), and`} doesn't give ${notHeld.map((n) => `${LIMITS[n.limit]} (from ${n.from})`).join(", or ")}`,
    fix: `Update ${TITLES[runtime]} to ${notHeld[notHeld.length - 1].from} or later.`,
  }),
  "engine-down": ({ runtime }) => ({ about: RUNTIMES[runtime].engine, text: "it isn't answering", fix: RUNTIMES[runtime].restart }),
  engine: ({ runtime, version, memory: m, cpus }) => ({ about: RUNTIMES[runtime].engine, text: `${version ? `version ${version}` : "answering"}${m ? `, with ${memory(m)} and ${cpus} CPUs in all` : ""}` }),
  "open-files-uncounted": ({ reason, free }) => ({ text: `its open files can't be counted (${reason})`, fix: <>If folders go missing in containers: {freeFiles(free)}</> }),
  "open-files": ({ process, count, max, free }) => {
    const full = max !== null && count >= max;
    return {
      text: `${n(count)} files open (${process})${max ? `, ${Math.round((100 * count) / max)}% of the ${n(max)} macOS allows a process${full ? ": at the limit, so it can't open more" : ""}` : ""}`,
      ...(full ? { fix: freeFiles(free) } : {}),
    };
  },
  "folders-missing": ({ projects, free, runtime }) => ({ text: `no running container has its folders (${projects.join(", ")})`, fix: free ? freeFiles(free) : RUNTIMES[runtime].restart }),
  folders: ({ running, asked, missing }) => ({
    text: running === 0 ? "no project running" : `${missing === 0 ? `there in all ${asked}` : `missing in ${missing} of ${running}`} running containers${asked < running ? `; ${running - asked} didn't answer` : ""}`,
  }),
  "container-unready": ({ project, problem, runtime }) => ({
    about: `${project}'s container`,
    text: `isn't ready: ${unready(problem, runtime)}`,
    fix: (
      <>
        Stop {project}, then open a terminal in it again. If it still isn't ready, restart {RUNTIMES[runtime].name}.
      </>
    ),
  }),
  "container-ready": ({ project }) => ({ about: `${project}'s container`, text: "ready for terminals" }),
  memory: ({ containers, used, total }) => ({ text: `${plural(containers, "running container")} (orca's and any others) use ${memory(used)}${total ? ` of ${memory(total)}` : ""}` }),
  "oom-killed": ({ project, running, runtime }) => ({
    about: `${project}'s memory`,
    text: `Linux killed a process in its container for lack of memory ${running ? "since the container started" : "during its last run"}: its own memory limit, or ${RUNTIMES[runtime].engine}'s memory as a whole, ran short`,
    fix:
      runtime === "docker-desktop" ? (
        "Give it more memory in its box settings; if Docker as a whole ran short, give Docker Desktop more (Settings → Resources)."
      ) : (
        <>Give it more memory in its box settings; if {RUNTIMES[runtime].engine} as a whole ran short: {RUNTIMES[runtime].moreMemory}</>
      ),
  }),
  "proxy-unneeded": () => ({ text: "not needed, with no forwards" }),
  "proxy-running": () => ({ text: "running" }),
  "proxy-down": ({ proxy, runtime }) => ({
    text: "it isn't running, so no forward answers",
    fix: (
      <>
        Start it: <Code>{RUNTIMES[runtime].command} start {proxy}</Code>
      </>
    ),
  }),
  "not-checked": ({ below }) => ({ text: `not checked, as ${CHECKS[below]} isn't working` }),
};

/** An outcome, a warning, a finding: as the page words it */
export const outcome = (o: Outcome): Said => (OUTCOMES[o.kind] as (o: Outcome) => Said)(o);
export const warning = (w: Warning): Said => (WARNINGS[w.kind] as (w: Warning) => Said)(w);
export function finding(c: CheckView): Said & { about: string } {
  const { about, ...said } = (FINDINGS[c.finding.kind] as (f: Finding) => Said & { about?: string })(c.finding);
  return { about: about ?? CHECKS[c.check], ...said };
}
