// What is plainly true right now about the runtime, orca's containers, and the Mac's file sharing:
// each fact is one call to something that already knows it (no scanning, no thresholds, no
// guessing). `orca doctor`'s checks (commands/doctor.ts) ask for them through `facts`, which
// makes each call at most once per run, however many checks need it.
import { readiness, type Readiness } from "./terminals";
import { listContainers, type Container } from "./containers";
import type { Mac, Places, Runtime } from "./context";
import { mounts } from "./container-spec";
import type { Boxes, Engine, HolderState, OpenFiles } from "./boxes";
import type { RuntimeId } from "./shared/kinds";
import { LABELS, PROXY } from "./names";
import { allForwards } from "./forwards";
import { homeDir } from "./state";
import { readFolder } from "./records";

export type { Engine, OpenFiles } from "./boxes";
/** A project's container, by its project */
export type ProjectContainer = { project: string; container: Container };

/** The facts a run of checks can ask for, each gathered at most once in the run */
export type Facts = {
  /** Which runtime the facts are of */
  runtime: RuntimeId;
  engine: () => Promise<Engine>;
  /** Commands the runtime needs that aren't installed */
  missingCommands: () => Promise<string[]>;
  /** Whether a version of the runtime is supported, and if not, what isn't known to hold there */
  support: Boxes["support"];
  /** The state of what holds the engine (Docker Desktop, a Podman machine), as it says it; null where there's none, or it doesn't say */
  holder: () => Promise<HolderState>;
  /** Memory each running container uses now, in bytes */
  memory: () => Promise<{ container: string; used: number }[]>;
  /** File sharing's open files; null off macOS, or when the run leaves them out (counting them takes a while) */
  openFiles: () => Promise<OpenFiles | null>;
  /** Every project's container, running or not */
  containers: () => Promise<ProjectContainer[]>;
  /** For a running project container: whether the runtime can run a command in it, and which of its folders from the Mac aren't there */
  readiness: (c: ProjectContainer) => Promise<Readiness>;
  /** Whether there are forwards, which need the proxy, and whether it's running */
  proxy: () => Promise<{ needed: boolean; running: boolean }>;
};

export function facts(ctx: Runtime & Places & Mac, opts: { openFiles: boolean }): Facts {
  const all = once(() => listContainers(ctx).catch(() => []));
  const ready = new Map<string, Promise<Readiness>>();
  return {
    runtime: ctx.boxes.runtime,
    engine: once(() => ctx.boxes.engineFacts()),
    missingCommands: once(() => ctx.boxes.missingCommands()),
    support: (v) => ctx.boxes.support(v),
    holder: once(() => ctx.boxes.holder()),
    memory: once(async () => (await ctx.boxes.memoryUse()).map((m) => ({ container: m.container, used: bytes(m.used) }))),
    openFiles: once(async () => (opts.openFiles ? ctx.boxes.openFiles() : null)),
    containers: once(async () => (await all()).filter((c) => c.labels[LABELS.project]).map((container) => ({ project: container.labels[LABELS.project], container }))),
    readiness: ({ project, container }) => {
      if (!ready.has(container.name)) ready.set(container.name, readiness(ctx, container.name, mounts({ folder: readFolder(ctx, project) ?? container.workspace ?? "", home: homeDir(ctx, project) })));
      return ready.get(container.name)!;
    },
    proxy: once(async () => ({ needed: allForwards(ctx).length > 0, running: (await all()).some((c) => c.name === PROXY && c.running) })),
  };
}

/** A call made the first time it's asked for, its answer kept for every later ask */
function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => (p ??= f());
}

/** The runtime's sizes ("1.2GiB", "512MiB", "300kB") in bytes */
export function bytes(text: string): number {
  const m = /([\d.]+)\s*([kKMG]i?B|B)/.exec(text.trim());
  if (!m) return 0;
  const unit = { B: 1, kB: 1e3, KiB: 1024, MB: 1e6, MiB: 1024 ** 2, GB: 1e9, GiB: 1024 ** 3 }[m[2]] ?? 1;
  return Math.round(Number(m[1]) * unit);
}
