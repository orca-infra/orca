import type { Context, Message, Places } from "../context";
import { health, type Health } from "../health";
import { formatMemory } from "../box-settings";
import { CURRENT_IMAGE, PROXY } from "../names";
import { notReady } from "../terminals";
import type { LogEvent } from "../log";
import { logsAt } from "./recovery";

/** What's plainly true now, as lines; and what's down, each with the restart for its layer, the lowest layer first */
export type Report = { facts: string[]; problems: Message[] };

const RESTART_DOCKER = "Restart Docker Desktop: docker desktop restart, or quit it and open it again";
/**
 * Docker Desktop's file sharing keeps a Mac file open for every file its VM's Linux has cached
 * (Apple's virtualization framework does); dropping that cache closes them, without a restart
 */
const FREE_FILES = `Free its open files: docker run --rm --privileged --entrypoint sh ${CURRENT_IMAGE} -c 'sync; echo 2 > /proc/sys/vm/drop_caches'. If that doesn't help: ${RESTART_DOCKER}`;

/** Status's facts and problems; the dashboard's leave out the open-file count, which takes a while */
export async function report(ctx: Context, opts: { openFiles: boolean }): Promise<{ health: Health; report: Report }> {
  const h = await health(ctx, opts);
  return { health: h, report: describe(ctx, h) };
}

/** The facts as lines, and what's down with its fix. Above a layer that's down, nothing is judged: it can't be */
export function describe(ctx: Places, h: Health): Report {
  const facts: string[] = [];
  const problems: Message[] = [];
  if (h.desktop) facts.push(`Docker Desktop: ${h.desktop}`);
  if (!h.engine.answers) {
    problems.push({ text: `Docker isn't answering${h.desktop ? ` (Docker Desktop says it's ${h.desktop})` : ""}.`, fix: RESTART_DOCKER });
    return { facts, problems };
  }
  const total = h.engine.memory ?? 0;
  const n = (x: number) => x.toLocaleString("en-US");
  facts.push(`Docker: ${h.engine.version ?? "answering"}${total ? `, ${formatMemory(total)} and ${h.engine.cpus} CPUs in all` : ""}`);
  const used = h.memory.reduce((sum, m) => sum + m.used, 0);
  facts.push(`Docker's containers (orca's and any others): ${h.memory.length} running, using ${formatMemory(used)}${total ? ` of ${formatMemory(total)}` : ""}`);
  const files = h.openFiles && "count" in h.openFiles ? h.openFiles : null;
  if (files) facts.push(`Docker's file sharing (${files.process}): ${n(files.count)} files open${files.max ? `, ${Math.round((100 * files.count) / files.max)}% of the ${n(files.max)} macOS allows a process` : ""}`);
  else if (h.openFiles && "unknown" in h.openFiles) facts.push(`Docker's file sharing: its open files can't be counted (${h.openFiles.unknown})`);
  if (files?.max && files.count >= files.max) problems.push({ text: `Docker's file sharing has as many files open as macOS allows a process (${n(files.max)}).`, fix: FREE_FILES });

  // Each running project's container: whether Docker can run a command in it, and its folders from the Mac
  const running = h.sharing.length;
  const missing = h.sharing.filter((s) => s.readiness.ran && s.readiness.missing.length);
  facts.push(`Folders from this Mac: ${running === 0 ? "no project running" : missing.length === 0 ? `there in all ${running} running that could be asked` : `missing in ${missing.length} of ${running} running`}`);
  // None of several having its folders is file sharing itself, not the containers
  const sharingDown = running > 1 && missing.length === running;
  if (sharingDown) problems.push({ text: `No running container has its folders from this Mac (${missing.map((s) => s.project).join(", ")}).`, fix: FREE_FILES });
  for (const s of h.sharing) {
    const problem = notReady(ctx, s.readiness);
    if (problem && !(sharingDown && s.readiness.ran))
      problems.push({ text: `${s.project} isn't ready: ${problem}.`, fix: `orca stop ${s.project}, then orca start in its folder. If it still isn't ready: ${RESTART_DOCKER}` });
  }
  for (const p of h.outOfMemory) problems.push({ text: `A process in ${p}'s container ran out of memory in its last run.`, fix: `Give it more: orca settings ${p} --memory <amount>` });
  if (h.proxy.needed) {
    facts.push(`Forwards proxy: ${h.proxy.running ? "running" : "not running"}`);
    if (!h.proxy.running) problems.push({ text: "The forwards proxy isn't running, so no forward answers.", fix: `Start it: docker start ${PROXY}` });
  }
  return { facts, problems };
}

/** What status found, as numbers and states for the log */
export const healthEvent = (h: Health): LogEvent => ({
  kind: "health",
  dockerAnswers: h.engine.answers,
  desktop: h.desktop,
  running: h.memory.length,
  memoryUsed: h.memory.reduce((n, m) => n + m.used, 0),
  memoryTotal: h.engine.memory,
  openFiles: h.openFiles && "count" in h.openFiles ? h.openFiles.count : null,
  openFilesMax: h.openFiles && "count" in h.openFiles ? h.openFiles.max : null,
  couldntRun: h.sharing.filter((s) => !s.readiness.ran).length,
  foldersMissing: h.sharing.filter((s) => s.readiness.missing.length).length,
  outOfMemory: h.outOfMemory.length,
  proxyDown: h.proxy.needed && !h.proxy.running,
});

/** orca status: what's plainly true about Docker, the Mac's file sharing and orca's containers, and what's down */
export async function status(ctx: Context): Promise<Message> {
  const { health: h, report: r } = await report(ctx, { openFiles: true });
  ctx.log(healthEvent(h));
  for (const f of r.facts) ctx.say(f);
  ctx.say();
  for (const p of r.problems) ctx.warn(p);
  return r.problems.length
    ? { text: `${r.problems.length === 1 ? "One thing is" : `${r.problems.length} things are`} down; fix the first listed first, then run orca status again.`, fix: `What happened: ${logsAt(ctx)}` }
    : { text: "Nothing is down." };
}
