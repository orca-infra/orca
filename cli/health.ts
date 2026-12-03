// What is plainly true right now about Docker, orca's containers, and the Mac's file sharing:
// each fact is one call to something that already knows it (no scanning, no thresholds, no
// guessing). `orca doctor`'s checks (commands/doctor.ts) ask for them through `facts`, which
// makes each call at most once per run, however many checks need it.
import { readiness, type Readiness } from "./terminals";
import { listContainers, type Container } from "./containers";
import type { Mac, Places, Runtime } from "./context";
import { mounts } from "./container-spec";
import { probe } from "./docker";
import { LABELS, PROXY } from "./names";
import { allForwards } from "./forwards";
import { homeDir } from "./state";
import { readFolder } from "./records";

/** Whether Docker answers, and what it says it has */
export type Engine = { answers: boolean; version: string | null; memory: number | null; cpus: number | null };
/** How many files Docker Desktop's file-sharing process has open, and macOS's per-process maximum; or why it can't be counted */
export type OpenFiles = { process: string; count: number; max: number | null } | { unknown: string };
/** A project's container, by its project */
export type ProjectContainer = { project: string; container: Container };

/** The facts a run of checks can ask for, each gathered at most once in the run */
export type Facts = {
  engine: () => Promise<Engine>;
  /** Docker Desktop's own state, as it says it (`docker desktop status`); null where there's no Docker Desktop, or it doesn't say */
  desktop: () => Promise<string | null>;
  /** Memory each running container uses now, in bytes (`docker stats`) */
  memory: () => Promise<{ container: string; used: number }[]>;
  /** File sharing's open files; null off macOS, or when the run leaves them out (counting them takes a while) */
  openFiles: () => Promise<OpenFiles | null>;
  /** Every project's container, running or not */
  containers: () => Promise<ProjectContainer[]>;
  /** For a running project container: whether Docker can run a command in it, and which of its folders from the Mac aren't there */
  readiness: (c: ProjectContainer) => Promise<Readiness>;
  /** Whether there are forwards, which need the proxy, and whether it's running */
  proxy: () => Promise<{ needed: boolean; running: boolean }>;
};

export function facts(ctx: Runtime & Places & Mac, opts: { openFiles: boolean }): Facts {
  const all = once(() => listContainers(ctx).catch(() => []));
  const ready = new Map<string, Promise<Readiness>>();
  return {
    engine: once(() => dockerFacts(ctx)),
    desktop: once(() => desktopState(ctx)),
    memory: once(() => memoryUse(ctx)),
    openFiles: once(async () => (opts.openFiles ? filesOpen(ctx) : null)),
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

async function dockerFacts(ctx: Runtime): Promise<Engine> {
  const r = await probe(ctx, ["info", "--format", "{{json .}}"]);
  if (r.code !== 0) return { answers: false, version: null, memory: null, cpus: null };
  try {
    const i = JSON.parse(r.stdout) as { ServerVersion?: string; MemTotal?: number; NCPU?: number };
    return { answers: true, version: i.ServerVersion ?? null, memory: i.MemTotal ?? null, cpus: i.NCPU ?? null };
  } catch {
    return { answers: true, version: null, memory: null, cpus: null };
  }
}

async function desktopState(ctx: Runtime): Promise<string | null> {
  const r = await probe(ctx, ["desktop", "status"]);
  // Its status line, in its own words
  return r.code === 0 ? (/^\s*status\s+(.+)$/im.exec(r.stdout)?.[1].trim() ?? null) : null;
}

async function memoryUse(ctx: Runtime): Promise<{ container: string; used: number }[]> {
  const r = await probe(ctx, ["stats", "--no-stream", "--format", "{{.Name}}\t{{.MemUsage}}"]);
  if (r.code !== 0) return [];
  return r.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [container, usage] = line.split("\t");
      return { container, used: bytes(usage?.split("/")[0] ?? "") };
    });
}

/** Docker's sizes ("1.2GiB", "512MiB", "300kB") in bytes */
export function bytes(text: string): number {
  const m = /([\d.]+)\s*([kKMG]i?B|B)/.exec(text.trim());
  if (!m) return 0;
  const unit = { B: 1, kB: 1e3, KiB: 1024, MB: 1e6, MiB: 1024 ** 2, GB: 1e9, GiB: 1024 ** 3 }[m[2]] ?? 1;
  return Math.round(Number(m[1]) * unit);
}

/**
 * The process that serves the Mac's folders to Docker Desktop's VM, with its Apple Virtualization
 * framework (seen on a Mac: it holds the shared files open). Another VM using the framework is
 * another process of the same name, and then which is Docker's can't be told.
 */
const SHARING_PROCESS = "com.apple.Virtualization.VirtualMachine";

/** How many files Docker Desktop's file-sharing process has open, and macOS's per-process maximum; or why it can't be counted; null off macOS */
async function filesOpen(ctx: Mac): Promise<OpenFiles | null> {
  if (process.platform !== "darwin") return null;
  // By its program's path: macOS cuts process names to 16 characters
  const pids = (await ctx.host(["pgrep", "-f", `(^|/)${SHARING_PROCESS.replaceAll(".", "\\.")}( |$)`])).stdout.split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l));
  if (pids.length === 0) return { unknown: `${SHARING_PROCESS} isn't running` };
  if (pids.length > 1) return { unknown: `${pids.length} processes are ${SHARING_PROCESS}, so which is Docker's can't be told` };
  // Its file descriptors (lsof's lines whose FD is a number), without looking up names
  const [open, max] = await Promise.all([ctx.host(["sh", "-c", `lsof -n -P -p ${pids[0]} 2>/dev/null | awk '$4 ~ /^[0-9]/' | wc -l`]), ctx.host(["sysctl", "-n", "kern.maxfilesperproc"])]);
  return { process: SHARING_PROCESS, count: Number(open.stdout.trim()) || 0, max: max.code === 0 ? Number(max.stdout.trim()) || null : null };
}
