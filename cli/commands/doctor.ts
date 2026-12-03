import { tell, tilde, type Context, type Message, type Places } from "../context";
import { style } from "../style";
import { facts, type Facts, type OpenFiles, type ProjectContainer } from "../health";
import { formatMemory } from "../box-settings";
import { CURRENT_IMAGE, PROXY } from "../names";
import type { Readiness } from "../terminals";
import type { LogEvent } from "../log";
import { concerns } from "../errors";
import { logsAt } from "./recovery";

export type Status = "pass" | "warn" | "fail";
/** What a check found: how it stands, a line of text, and (when not passing) the fix */
export type Finding = {
  status: Status;
  text: string;
  fix?: string;
  /** The project it's about, when it's about one; then `about` names the line instead of the check's label */
  project?: string;
  about?: string;
  /** A number it found, and its unit */
  observed?: { value: number; unit: string };
};
/** Which projects a run checks: every one, or those a failure concerns (none: only what's under every project) */
export type Scope = { projects: "all" | string[] };

/**
 * One check of orca or a system it depends on. Each says what it covers, which checks it stands
 * on, and how it judges the facts it asks for (health.ts): none of its own calls, no thresholds,
 * nothing watched over time.
 */
export type Check = {
  /** Its name as `orca doctor --json` keys it: the draft's "component:measurement" */
  name: string;
  /** What it covers, as its line starts */
  label: string;
  /** Checks below it: when one of them fails, this one isn't checked (it couldn't be judged) */
  needs: string[];
  /** What it finds; none when there's nothing here for it to check (say, no Docker Desktop) */
  run: (f: Facts, scope: Scope, ctx: Places) => Promise<Finding[]>;
};

export const RESTART_DOCKER = "Restart Docker Desktop: docker desktop restart, or quit it and open it again";
/**
 * Docker Desktop's file sharing keeps a Mac file open for every file its VM's Linux has cached
 * (Apple's virtualization framework does); dropping that cache closes them, without a restart
 */
export const FREE_OPEN_FILES = `Free file sharing's open files: docker run --rm --privileged --user root --entrypoint sh ${CURRENT_IMAGE} -c 'sync; echo 2 > /proc/sys/vm/drop_caches'`;
const FREE_FILES = `${FREE_OPEN_FILES}. If that doesn't help: ${RESTART_DOCKER}`;

const inScope = (scope: Scope, project: string) => scope.projects === "all" || scope.projects.includes(project);
const runningIn = async (f: Facts, scope: Scope) => (await f.containers()).filter((c) => c.container.running && inScope(scope, c.project));

/** The checks, lowest layer first */
export const CHECKS: Check[] = [
  {
    name: "docker-desktop:status",
    label: "Docker Desktop",
    needs: [],
    run: async (f) => {
      const desktop = await f.desktop();
      if (!desktop) return [];
      return [desktop === "running" ? { status: "pass", text: desktop } : { status: "fail", text: `it says it's ${desktop}`, fix: RESTART_DOCKER }];
    },
  },
  {
    name: "docker:engine",
    label: "Docker",
    needs: ["docker-desktop:status"],
    run: async (f) => {
      const e = await f.engine();
      if (!e.answers) return [{ status: "fail", text: "it isn't answering", fix: RESTART_DOCKER }];
      return [{ status: "pass", text: `${e.version ?? "answering"}${e.memory ? `, ${formatMemory(e.memory)}, ${e.cpus} CPUs` : ""}` }];
    },
  },
  {
    // The only limit judged: as many open files as macOS allows the process is all it can have
    name: "file-sharing:open-files",
    label: "File sharing",
    needs: ["docker-desktop:status"],
    run: async (f) => {
      const files = await f.openFiles();
      if (!files) return [];
      if (!("count" in files)) return [{ status: "warn", text: `open files can't be counted (${files.unknown})`, fix: `If folders go missing in containers: ${FREE_FILES}` }];
      const observed = { value: files.count, unit: "files" };
      return [atLimit(files) ? { status: "fail", text: openFiles(files), fix: FREE_FILES, observed } : { status: "pass", text: openFiles(files), observed }];
    },
  },
  {
    // None of several running containers having its folders is file sharing itself, not the containers
    name: "file-sharing:folders",
    label: "Folders from this Mac",
    needs: ["docker:engine", "file-sharing:open-files"],
    run: async (f) => {
      const running = (await f.containers()).filter((c) => c.container.running);
      const ready = await Promise.all(running.map(async (c) => ({ project: c.project, r: await f.readiness(c) })));
      const asked = ready.filter(({ r }) => r.ran).length;
      const missing = ready.filter(({ r }) => r.ran && r.missing.length);
      if (running.length > 1 && missing.length === running.length)
        return [{ status: "fail", text: `no running container has its folders (${missing.map((m) => m.project).join(", ")})`, fix: FREE_FILES }];
      return [{ status: "pass", text: running.length === 0 ? "no project running" : `${missing.length === 0 ? `present in ${asked}/${running.length}` : `missing in ${missing.length}/${running.length}`} running containers${asked < running.length ? `, ${running.length - asked} not answering` : ""}` }];
    },
  },
  {
    name: "container:ready",
    label: "Containers",
    needs: ["docker:engine", "file-sharing:folders"],
    run: async (f, scope, ctx) =>
      Promise.all(
        (await runningIn(f, scope)).map(async (c): Promise<Finding> => {
          const problem = notReady(ctx, await f.readiness(c));
          const about = `${c.project}'s container`;
          return problem
            ? { status: "fail", project: c.project, about, text: `isn't ready: ${problem}`, fix: `orca stop ${c.project}, then orca start in its folder. If it still isn't ready: ${RESTART_DOCKER}` }
            : { status: "pass", project: c.project, about, text: "ready for terminals" };
        }),
      ),
  },
  {
    name: "memory:utilization",
    label: "Memory",
    needs: ["docker:engine"],
    run: async (f, scope) => {
      const [e, memory, containers] = await Promise.all([f.engine(), f.memory(), f.containers()]);
      const used = memory.reduce((sum, m) => sum + m.used, 0);
      const total = e.memory ?? 0;
      const ran = containers.filter((c: ProjectContainer) => c.container.oomKilled && inScope(scope, c.project));
      return [
        { status: "pass", text: `${memory.length} running container${memory.length === 1 ? "" : "s"} (orca's and any others) use${memory.length === 1 ? "s" : ""} ${formatMemory(used)}${total ? ` / ${formatMemory(total)}` : ""}`, observed: { value: used, unit: "bytes" } },
        // Docker's flag: a process in the container was killed for lack of memory since the container last started.
        // The kernel counts kills by any OOM killer, so the cause is the container's own limit or Docker's memory as a whole.
        ...ran.map((c): Finding => ({
          status: "warn",
          project: c.project,
          about: `${c.project}'s memory`,
          text: `Linux killed a process in its container for lack of memory ${c.container.running ? "since the container started" : "during its last run"} (its own memory limit, or Docker's memory as a whole)`,
          fix: `Give it more: orca settings ${c.project} --memory <amount>; if Docker as a whole ran short, give Docker Desktop more memory (Settings, Resources)`,
        })),
      ];
    },
  },
  {
    name: "proxy:running",
    label: "Forwards proxy",
    needs: ["docker:engine"],
    run: async (f) => {
      const p = await f.proxy();
      if (!p.needed) return [{ status: "pass", text: "not needed: no forwards" }];
      return [p.running ? { status: "pass", text: "running" } : { status: "fail", text: "it isn't running, so no forward answers", fix: `Start it: docker start ${PROXY}` }];
    },
  },
];

/** A check's finding, or that it wasn't checked because a check it needs failed */
export type Outcome = { check: string; about: string; project?: string; observed?: Finding["observed"] } & ({ status: Status; text: string; fix?: string } | { status: "not checked"; text: string; fix?: undefined });

/** Runs the checks for a scope, lowest layer first; the dashboard's run leaves out the open-file count, which takes a while */
export async function checkup(ctx: Context, scope: Scope, opts: { openFiles: boolean }, f: Facts = facts(ctx, opts), checks: Check[] = CHECKS): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const check of checks) {
    // A check it needs that failed, or wasn't checked itself
    const below = checks.find((c) => check.needs.includes(c.name) && outcomes.some((o) => o.check === c.name && (o.status === "fail" || o.status === "not checked")));
    if (below) {
      outcomes.push({ check: check.name, about: check.label, status: "not checked", text: `not checked, as ${below.label} isn't working` });
      continue;
    }
    for (const x of await check.run(f, scope, ctx)) outcomes.push({ check: check.name, about: x.about ?? check.label, project: x.project, observed: x.observed, status: x.status, text: x.text, fix: x.fix });
  }
  return outcomes;
}

/**
 * The checks a stuck failure (orca's machinery's, not the request's) calls for: what's under
 * every project, and the container of the project it concerns. Run where every failure ends up:
 * the entry point's error handler, and the dashboard's error responses.
 */
export const underFailure = (ctx: Context, e: unknown, opts: { openFiles: boolean }): Promise<Outcome[]> => {
  const project = concerns(e);
  return checkup(ctx, { projects: project ? [project] : [] }, opts).catch(() => []);
};

/** What isn't passing */
export const notPassing = (outcomes: Outcome[]) => outcomes.filter((o) => o.status === "warn" || o.status === "fail");

const MARK: Record<Outcome["status"], string> = { pass: "✓", warn: "!", fail: "✗", "not checked": "-" };
const TONE = { pass: "green", warn: "yellow", fail: "red", "not checked": "dim" } as const;

/** Outcomes as the command line shows them: one line each, and under anything not passing, its detail and fix; with color, marks by status, not checked dim, fixes cyan */
export const lines = (outcomes: Outcome[], color = false): string[] => {
  const paint = style(color);
  return outcomes.flatMap((o) => {
    const mark = paint(TONE[o.status], MARK[o.status]);
    if (o.status === "not checked") return [paint("dim", `${MARK[o.status]} ${o.about}: ${o.text}`)];
    if (o.status === "pass") return [`${mark} ${o.about}: ${o.text}`];
    return [`${mark} ${paint("bold", o.about)}`, `    ${o.text}`, ...(o.fix ? [`    ${paint("cyan", o.fix)}`] : [])];
  });
};

/** What isn't passing, as messages */
export const findings = (outcomes: Outcome[]): Message[] => notPassing(outcomes).map((o) => ({ text: `${o.about}: ${o.text}.`, fix: o.fix }));

/** How the run stands as a whole: its worst finding */
export const overall = (outcomes: Outcome[]): Status => (outcomes.some((o) => o.status === "fail") ? "fail" : outcomes.some((o) => o.status === "warn") ? "warn" : "pass");

/**
 * The outcomes in the vocabulary of the IETF draft "Health Check Response Format for HTTP APIs"
 * (draft-inadarei-api-health-check, media type application/health+json): a top-level status,
 * and checks keyed "component:measurement", each a list of results with its status and output
 * (and observedValue/observedUnit for a number; componentId for the project it's about). Kept
 * simple: a fix goes on output's second line, and what wasn't checked is left out (its cause is in).
 */
export const healthJson = (outcomes: Outcome[]) => ({
  status: overall(outcomes),
  checks: Object.fromEntries(
    [...new Set(outcomes.map((o) => o.check))].map((check) => [
      check,
      outcomes
        .filter((o) => o.check === check && o.status !== "not checked")
        .map((o) => ({
          ...(o.project ? { componentId: o.project } : {}),
          status: o.status,
          output: o.fix ? `${o.text}\n${o.fix}` : o.text,
          ...(o.observed ? { observedValue: o.observed.value, observedUnit: o.observed.unit } : {}),
        })),
    ]).filter(([, results]) => results.length),
  ),
});

/** What a run found, as states and numbers for the log */
export const healthEvent = (outcomes: Outcome[]): LogEvent => ({
  kind: "health",
  checks: outcomes.map((o) => ({ check: o.check, project: o.project ?? null, status: o.status, observed: o.observed?.value ?? null })),
});

type Counted = Extract<OpenFiles, { count: number }>;
const n = (x: number) => x.toLocaleString("en-US");
const atLimit = (f: Counted) => f.max !== null && f.count >= f.max;

/** File sharing's open files: how many, of macOS's maximum per process */
const openFiles = (f: Counted) =>
  `${n(f.count)} open files (${f.process})${f.max ? `, ${Math.round((100 * f.count) / f.max)}% of ${n(f.max)} max per process${atLimit(f) ? ": at the limit, it can't open more" : ""}` : ""}`;

/** What a container lacks for a terminal, as a clause; null when nothing */
export const notReady = (ctx: Places, r: Readiness): string | null =>
  !r.ran
    ? `Docker couldn't run a command in it (${r.said})`
    : r.missing.length
      ? `${r.missing.map((m) => `${m.target} (${tilde(ctx, m.source)} on this Mac)`).join(" and ")} ${r.missing.length === 1 ? "isn't" : "aren't"} there inside it`
      : null;

/** orca doctor: checks orca and the systems it depends on, lowest layer first, and says how to fix what isn't working */
/** orca doctor: every check, its summary last; exits 1 when something is down (as brew and npm doctor do), so scripts can act on it */
export async function doctor(ctx: Context, opts: { json?: boolean }): Promise<number> {
  const outcomes = await checkup(ctx, { projects: "all" }, { openFiles: true });
  ctx.log(healthEvent(outcomes));
  const count = (s: Status) => outcomes.filter((o) => o.status === s).length;
  const [down, look] = [count("fail"), count("warn")];
  const exit = down ? 1 : 0;
  if (opts.json) {
    ctx.say(JSON.stringify(healthJson(outcomes), null, 2));
    return exit;
  }
  for (const l of lines(outcomes, ctx.color)) ctx.say(l);
  ctx.say();
  const toLook = look ? `${look} to look at (!)` : "";
  tell(
    ctx,
    down
      ? { text: `${down === 1 ? "One thing is" : `${down} things are`} down (✗)${toLook ? `, ${toLook}` : ""}: fix the first listed first, then run orca doctor again.`, fix: `What happened: ${logsAt(ctx)}` }
      : { text: `Nothing is down${toLook ? `; ${toLook}` : ""}.` },
  );
  return exit;
}
