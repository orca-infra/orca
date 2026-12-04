import { tilde, type Context, type Places } from "../context";
import { facts, type Facts } from "../health";
import { CURRENT_IMAGE, PROXY } from "../names";
import type { Readiness } from "../terminals";
import type { LogEvent } from "../log";
import type { CheckName, Finding, Unready } from "../shared/kinds";
import type { CheckView } from "../shared/views";
import { checkLines, doctorSummary, tell, worded } from "../ui/words";
import { concerns } from "../errors";
import { projectOf } from "../shared/project";
import { logsAt } from "./recovery";

export type Status = "pass" | "warn" | "fail";
/** What a check found (a kind and its data, which each side words: shared/kinds.ts), how it stands, and any number it found, with its unit */
export type Found = { status: Status; finding: Finding; observed?: { value: number; unit: string } };
/**
 * What a check costs to run: light asks only what Docker, Docker Desktop and orca already say
 * (their state, the container listing), cheap enough for a page that looks every few seconds;
 * each runs a command in every running container in the scope; moderate runs one in every
 * running container, whatever the scope; heavy counts file sharing's open files, or asks
 * docker stats, which take a while.
 */
export type Cost = "light" | "each" | "moderate" | "heavy";
const COSTS: Cost[] = ["light", "each", "moderate", "heavy"];
/**
 * Which checks a run makes: for which projects (every one, or those named: none for only what's
 * under every project), and up to what cost (every check when not said, as `orca doctor`)
 */
export type Scope = { projects: "all" | string[]; cost?: Cost };

/**
 * One check of orca or a system it depends on. Each says what it covers, which checks it stands
 * on, and how it judges the facts it asks for (health.ts): none of its own calls, no thresholds,
 * nothing watched over time.
 */
export type Check = {
  /** Its name as `orca doctor --json` keys it: the draft's "component:measurement" */
  name: CheckName;
  /** Checks below it: when one of them fails, this one isn't checked (it couldn't be judged) */
  needs: CheckName[];
  /** What running it costs: which runs make it */
  cost: Cost;
  /** What it finds; none when there's nothing here for it to check (say, no Docker Desktop) */
  run: (f: Facts, scope: Scope, ctx: Places) => Promise<Found[]>;
};

/**
 * Docker Desktop's file sharing keeps a Mac file open for every file its VM's Linux has cached
 * (Apple's virtualization framework does); dropping that cache closes them, without a restart.
 * Run as root: orca's image runs as an unprivileged user, and --privileged doesn't change that
 */
export const FREE_OPEN_FILES = `docker run --rm --privileged --user root --entrypoint sh ${CURRENT_IMAGE} -c 'sync; echo 2 > /proc/sys/vm/drop_caches'`;

const inScope = (scope: Scope, project: string) => scope.projects === "all" || scope.projects.includes(project);
const runningIn = async (f: Facts, scope: Scope) => (await f.containers()).filter((c) => c.container.running && inScope(scope, c.project));

/** The checks, lowest layer first */
export const CHECKS: Check[] = [
  {
    name: "docker-desktop:status",
    cost: "light",
    needs: [],
    run: async (f) => {
      const h = await f.holder();
      if (h?.runtime !== "docker-desktop") return [];
      return [{ status: h.state === "running" ? "pass" : "fail", finding: { kind: "desktop", state: h.state } }];
    },
  },
  {
    name: "podman:machine",
    cost: "light",
    needs: [],
    run: async (f) => {
      const h = await f.holder();
      if (h?.runtime !== "podman") return [];
      return [{ status: h.state === "running" ? "pass" : "fail", finding: { kind: "machine", state: h.state } }];
    },
  },
  {
    // orca talks to Podman through the docker command
    name: "podman:docker-command",
    cost: "light",
    needs: [],
    run: async (f) => {
      if (f.runtime !== "podman") return [];
      const missing = (await f.missingCommands()).includes("docker");
      return [missing ? { status: "fail", finding: { kind: "command-missing", command: "docker", runtime: f.runtime } } : { status: "pass", finding: { kind: "command-present", command: "docker" } }];
    },
  },
  {
    name: "docker:engine",
    cost: "light",
    needs: ["docker-desktop:status", "podman:machine", "podman:docker-command"],
    run: async (f) => {
      const e = await f.engine();
      if (!e.answers) return [{ status: "fail", finding: { kind: "engine-down", runtime: f.runtime } }];
      return [{ status: "pass", finding: { kind: "engine", runtime: f.runtime, version: e.version, memory: e.memory, cpus: e.cpus } }];
    },
  },
  {
    // A version older than orca supports: what orca relies on that isn't known to hold there
    name: "podman:version",
    cost: "light",
    needs: ["docker:engine"],
    run: async (f) => {
      const { version } = await f.engine();
      const unsupported = version ? f.support(version) : null;
      return unsupported && version ? [{ status: "warn", finding: { kind: "runtime-unsupported", runtime: f.runtime, version, ...unsupported } }] : [];
    },
  },
  {
    // The only limit judged: as many open files as macOS allows the process is all it can have
    name: "file-sharing:open-files",
    cost: "heavy",
    needs: ["docker-desktop:status", "podman:machine"],
    run: async (f) => {
      const files = await f.openFiles();
      if (!files) return [];
      if (!("count" in files)) return [{ status: "warn", finding: { kind: "open-files-uncounted", reason: files.unknown, free: FREE_OPEN_FILES } }];
      const atLimit = files.max !== null && files.count >= files.max;
      return [{ status: atLimit ? "fail" : "pass", finding: { kind: "open-files", process: files.process, count: files.count, max: files.max, free: FREE_OPEN_FILES }, observed: { value: files.count, unit: "files" } }];
    },
  },
  {
    // None of several running containers having its folders is file sharing itself, not the containers
    name: "file-sharing:folders",
    cost: "moderate",
    needs: ["docker:engine", "file-sharing:open-files"],
    run: async (f) => {
      const running = (await f.containers()).filter((c) => c.container.running);
      const ready = await Promise.all(running.map(async (c) => ({ project: c.project, r: await f.readiness(c) })));
      const asked = ready.filter(({ r }) => r.ran).length;
      const missing = ready.filter(({ r }) => r.ran && r.missing.length);
      if (running.length > 1 && missing.length === running.length)
        return [{ status: "fail", finding: { kind: "folders-missing", projects: missing.map((m) => m.project), free: f.runtime === "docker-desktop" ? FREE_OPEN_FILES : null, runtime: f.runtime } }];
      return [{ status: "pass", finding: { kind: "folders", running: running.length, asked, missing: missing.length } }];
    },
  },
  {
    name: "container:ready",
    cost: "each",
    needs: ["docker:engine", "file-sharing:folders"],
    run: async (f, scope, ctx) =>
      Promise.all(
        (await runningIn(f, scope)).map(async (c): Promise<Found> => {
          const problem = unready(ctx, await f.readiness(c));
          return problem ? { status: "fail", finding: { kind: "container-unready", project: c.project, problem, runtime: f.runtime } } : { status: "pass", finding: { kind: "container-ready", project: c.project } };
        }),
      ),
  },
  {
    name: "memory:utilization",
    needs: ["docker:engine"],
    // docker stats takes a second or two
    cost: "heavy",
    run: async (f) => {
      const [e, memory] = await Promise.all([f.engine(), f.memory()]);
      const used = memory.reduce((sum, m) => sum + m.used, 0);
      return [{ status: "pass", finding: { kind: "memory", containers: memory.length, used, total: e.memory }, observed: { value: used, unit: "bytes" } }];
    },
  },
  {
    // Docker's flag: a process in the container was killed for lack of memory since the container last started.
    // The kernel counts kills by any OOM killer, so the cause is the container's own limit or Docker's memory as a whole.
    name: "memory:oom-killed",
    needs: ["docker:engine"],
    cost: "light",
    run: async (f, scope) =>
      (await f.containers()).filter((c) => c.container.oomKilled && inScope(scope, c.project)).map((c): Found => ({ status: "warn", finding: { kind: "oom-killed", project: c.project, running: c.container.running, runtime: f.runtime } })),
  },
  {
    name: "proxy:running",
    cost: "light",
    needs: ["docker:engine"],
    run: async (f) => {
      const p = await f.proxy();
      if (!p.needed) return [{ status: "pass", finding: { kind: "proxy-unneeded" } }];
      return [p.running ? { status: "pass", finding: { kind: "proxy-running" } } : { status: "fail", finding: { kind: "proxy-down", proxy: PROXY, runtime: f.runtime } }];
    },
  },
];

/** A check's finding, or that it wasn't checked because a check it needs failed: as the dashboard's contract has it, and any number it found */
export type Result = CheckView & { observed?: Found["observed"] };

export { projectOf };

/** The checks a scope makes: those that cost no more than it allows */
export const checksFor = (scope: Scope, checks: Check[] = CHECKS): Check[] => checks.filter((c) => COSTS.indexOf(c.cost) <= COSTS.indexOf(scope.cost ?? "heavy"));

/** Runs the checks for a scope, lowest layer first; a failure's run leaves out the open-file count, which takes a while */
export async function checkup(ctx: Context, scope: Scope, opts: { openFiles: boolean }, f: Facts = facts(ctx, opts), checks: Check[] = CHECKS): Promise<Result[]> {
  const results: Result[] = [];
  for (const check of checksFor(scope, checks)) {
    // A check it needs that failed, or wasn't checked itself
    const below = checks.find((c) => check.needs.includes(c.name) && results.some((r) => r.check === c.name && (r.status === "fail" || r.status === "not checked")));
    if (below) {
      results.push({ check: check.name, status: "not checked", finding: { kind: "not-checked", below: below.name } });
      continue;
    }
    for (const x of await check.run(f, scope, ctx)) results.push({ check: check.name, status: x.status, finding: x.finding, ...(x.observed ? { observed: x.observed } : {}) });
  }
  return results;
}

/**
 * The checks a stuck failure (orca's machinery's, not the request's) calls for: what's under
 * every project, and the container of the project it concerns. Run where every failure ends up:
 * the entry point's error handler, and the dashboard's error responses.
 */
export const underFailure = (ctx: Context, e: unknown, opts: { openFiles: boolean }): Promise<Result[]> => {
  const project = concerns(e);
  return checkup(ctx, { projects: project ? [project] : [] }, opts).catch(() => []);
};

/** What isn't passing */
export const notPassing = (results: Result[]) => results.filter((r) => r.status === "warn" || r.status === "fail");

/** Results as the dashboard's contract sends them: what each found, not how the command line words it */
export const checkViews = (results: Result[]): CheckView[] => results.map(({ check, status, finding }) => ({ check, status, finding }));

/** How the run stands as a whole: its worst finding */
export const overall = (results: Result[]): Status => (results.some((r) => r.status === "fail") ? "fail" : results.some((r) => r.status === "warn") ? "warn" : "pass");

/**
 * The results in the vocabulary of the IETF draft "Health Check Response Format for HTTP APIs"
 * (draft-inadarei-api-health-check, media type application/health+json): a top-level status,
 * and checks keyed "component:measurement", each a list of results with its status and output
 * (and observedValue/observedUnit for a number; componentId for the project it's about). Kept
 * simple: output is the command line's words, a fix on its second line, and what wasn't checked is left out (its cause is in).
 */
export const healthJson = (results: Result[]) => ({
  status: overall(results),
  checks: Object.fromEntries(
    [...new Set(results.map((r) => r.check))].map((check) => [
      check,
      results
        .filter((r) => r.check === check && r.status !== "not checked")
        .map((r) => {
          const { text, fix } = worded(r);
          const project = projectOf(r.finding);
          return {
            ...(project ? { componentId: project } : {}),
            status: r.status,
            output: fix ? `${text}\n${fix}` : text,
            ...(r.observed ? { observedValue: r.observed.value, observedUnit: r.observed.unit } : {}),
          };
        }),
    ]).filter(([, results]) => results.length),
  ),
});

/** What a run found, as states and numbers for the log */
export const healthEvent = (results: Result[]): LogEvent => ({
  kind: "health",
  checks: results.map((r) => ({ check: r.check, project: projectOf(r.finding) ?? null, status: r.status, observed: r.observed?.value ?? null })),
});

/** What a container lacks for a terminal; null when nothing */
export const unready = (ctx: Places, r: Readiness): Unready | null =>
  !r.ran ? { ran: false, said: r.said ?? "" } : r.missing.length ? { ran: true, missing: r.missing.map((m) => ({ target: m.target, source: tilde(ctx, m.source) })) } : null;

/** orca doctor: every check, its summary last; exits 1 when something is down (as brew and npm doctor do), so scripts can act on it */
export async function doctor(ctx: Context, opts: { json?: boolean }): Promise<number> {
  const results = await checkup(ctx, { projects: "all" }, { openFiles: true });
  ctx.log(healthEvent(results));
  const count = (s: Status) => results.filter((r) => r.status === s).length;
  const down = count("fail");
  const exit = down ? 1 : 0;
  if (opts.json) {
    ctx.say(JSON.stringify(healthJson(results), null, 2));
    return exit;
  }
  for (const l of checkLines(results, ctx.color)) ctx.say(l);
  ctx.say();
  tell(ctx, doctorSummary(down, count("warn"), logsAt(ctx)));
  return exit;
}
