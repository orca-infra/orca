// What is plainly true right now about Docker, orca's containers, and the Mac's file sharing:
// each fact is one call to something that already knows it (no scanning, no thresholds, no
// guessing), gathered in one place for `orca status` and the dashboard.
import { readiness } from "./terminals";
import { listContainers } from "./containers";
import type { Mac, Places, Runtime } from "./context";
import { mounts } from "./container-spec";
import { probe } from "./docker";
import { LABELS, PROXY } from "./names";
import { allForwards } from "./forwards";
import { homeDir } from "./state";
import { readFolder } from "./records";

export type Health = {
  /** Whether Docker answers, and what it says it has */
  engine: { answers: boolean; version: string | null; memory: number | null; cpus: number | null; running: number | null };
  /** Docker Desktop's own state, as it says it (`docker desktop status`); null where there's no Docker Desktop, or it doesn't say */
  desktop: string | null;
  /** Memory each running container uses now, in bytes (`docker stats`) */
  memory: { container: string; used: number }[];
  /** Projects whose container had a process run out of memory (Docker's own flag) */
  outOfMemory: string[];
  /** Whether there are forwards, which need the proxy, and whether it's running */
  proxy: { needed: boolean; running: boolean };
  /** Each running project container: what it lacks for a terminal, or null (its folders from the Mac are there) */
  sharing: { project: string; problem: string | null }[];
  /** How many files Docker Desktop's file-sharing process has open, and macOS's per-process maximum; or why it can't be counted; null off macOS */
  openFiles: { process: string; count: number; max: number | null } | { unknown: string } | null;
};

/**
 * The processes Docker Desktop may serve the Mac's folders from, as far as known; the first
 * running one is counted. Unconfirmed: `orca status` says which it found.
 */
const SHARING_PROCESSES = ["com.apple.Virtualization.VirtualMachine", "com.docker.krun", "com.docker.virtualization"];

export async function health(ctx: Runtime & Places & Mac): Promise<Health> {
  const [engine, desktop, memory, containers, openFiles] = await Promise.all([dockerFacts(ctx), desktopState(ctx), memoryUse(ctx), listContainers(ctx).catch(() => []), filesOpen(ctx)]);
  const projects = containers.filter((c) => c.labels[LABELS.project]);
  const sharing = await Promise.all(
    projects
      .filter((c) => c.running)
      .map(async (c) => {
        const project = c.labels[LABELS.project];
        const folder = readFolder(ctx, project) ?? c.workspace ?? "";
        return { project, problem: await readiness(ctx, c.name, mounts({ folder, home: homeDir(ctx, project) })) };
      }),
  );
  const proxy = { needed: allForwards(ctx).length > 0, running: containers.some((c) => c.name === PROXY && c.running) };
  return { engine, desktop, memory, outOfMemory: projects.filter((c) => c.oomKilled).map((c) => c.labels[LABELS.project]), proxy, sharing, openFiles };
}

async function dockerFacts(ctx: Runtime): Promise<Health["engine"]> {
  const r = await probe(ctx, ["info", "--format", "{{json .}}"]);
  if (r.code !== 0) return { answers: false, version: null, memory: null, cpus: null, running: null };
  try {
    const i = JSON.parse(r.stdout) as { ServerVersion?: string; MemTotal?: number; NCPU?: number; ContainersRunning?: number };
    return { answers: true, version: i.ServerVersion ?? null, memory: i.MemTotal ?? null, cpus: i.NCPU ?? null, running: i.ContainersRunning ?? null };
  } catch {
    return { answers: true, version: null, memory: null, cpus: null, running: null };
  }
}

async function desktopState(ctx: Runtime): Promise<string | null> {
  const r = await probe(ctx, ["desktop", "status"]);
  // Its status line, in its own words
  return r.code === 0 ? (/^\s*status\s+(.+)$/im.exec(r.stdout)?.[1].trim() ?? null) : null;
}

async function memoryUse(ctx: Runtime): Promise<Health["memory"]> {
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

async function filesOpen(ctx: Mac): Promise<Health["openFiles"]> {
  if (process.platform !== "darwin") return null;
  for (const name of SHARING_PROCESSES) {
    // By its program's path: macOS cuts process names to 16 characters
    const pids = (await ctx.host(["pgrep", "-f", `(^|/)${name.replaceAll(".", "\\.")}( |$)`])).stdout.split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l));
    if (pids.length === 0) continue;
    if (pids.length > 1) return { unknown: `${pids.length} processes are ${name}, so which is Docker's can't be told` };
    const pid = pids[0];
    const [open, max] = await Promise.all([ctx.host(["sh", "-c", `lsof -p ${pid} 2>/dev/null | wc -l`]), ctx.host(["sysctl", "-n", "kern.maxfilesperproc"])]);
    // lsof's first line is its header
    const count = Math.max(0, Number(open.stdout.trim()) - 1);
    return { process: name, count, max: max.code === 0 ? Number(max.stdout.trim()) || null : null };
  }
  return { unknown: `none of ${SHARING_PROCESSES.join(", ")} is running` };
}
