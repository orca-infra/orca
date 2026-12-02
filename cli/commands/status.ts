import type { Context, Message } from "../context";
import { health, type Health } from "../health";
import { formatMemory } from "../box-settings";
import { PROXY } from "../names";
import { logsAt } from "./recovery";

/** What's plainly true now, as lines; and what's down, each with the restart for its layer, the lowest layer first */
export type Report = { facts: string[]; problems: Message[] };

const RESTART_DOCKER = "Restart Docker Desktop: docker desktop restart, or quit it and open it again";

/** What orca status shows: each fact, and each problem with its fix. Below a layer that's down, nothing is judged: it can't be */
export async function report(ctx: Context): Promise<Report> {
  return describe(await health(ctx));
}

export function describe(h: Health): Report {
  const facts: string[] = [];
  const problems: Message[] = [];
  if (h.desktop) facts.push(`Docker Desktop: ${h.desktop}`);
  if (!h.engine.answers) {
    problems.push({ text: `Docker isn't answering${h.desktop ? ` (Docker Desktop says it's ${h.desktop})` : ""}.`, fix: RESTART_DOCKER });
    return { facts, problems };
  }
  const total = h.engine.memory ?? 0;
  facts.push(`Docker: ${h.engine.version ?? "answering"}${total ? `, ${formatMemory(total)} and ${h.engine.cpus} CPUs in all` : ""}`);
  const used = h.memory.reduce((n, m) => n + m.used, 0);
  facts.push(`Containers: ${h.memory.length} running, using ${formatMemory(used)}${total ? ` of ${formatMemory(total)}` : ""}`);
  const files = h.openFiles && "count" in h.openFiles ? h.openFiles : null;
  const n = (x: number) => x.toLocaleString("en-US");
  if (files) facts.push(`Docker's file sharing (${files.process}): ${n(files.count)} files open${files.max ? `, ${Math.round((100 * files.count) / files.max)}% of the ${n(files.max)} macOS allows a process` : ""}`);
  else if (h.openFiles && "unknown" in h.openFiles) facts.push(`Docker's file sharing: its open files can't be counted (${h.openFiles.unknown})`);

  // Folders from the Mac, as each running project's container sees them
  const broken = h.sharing.filter((s) => s.problem);
  facts.push(`Folders from this Mac: ${h.sharing.length === 0 ? "no project running" : broken.length === 0 ? `there in all ${h.sharing.length} running` : `missing in ${broken.length} of ${h.sharing.length} running`}`);
  if (files?.max && files.count >= files.max) problems.push({ text: `Docker's file sharing has as many files open as macOS allows a process (${files.max}).`, fix: RESTART_DOCKER });
  // When none can see the Mac's folders, it's file sharing itself, not the containers
  if (broken.length > 1 && broken.length === h.sharing.length)
    problems.push({ text: `No running container has its folders from this Mac: ${broken.map((s) => `${s.project}: ${s.problem}`).join("; ")}.`, fix: RESTART_DOCKER });
  else
    for (const s of broken)
      problems.push({ text: `${s.project} isn't ready: ${s.problem}.`, fix: `orca stop ${s.project}, then orca start in its folder. If it still isn't ready: ${RESTART_DOCKER}` });
  for (const p of h.outOfMemory) problems.push({ text: `A process in ${p}'s container ran out of memory.`, fix: `Give it more: orca settings ${p} --memory <amount>` });
  if (h.proxy.needed) {
    facts.push(`Forwards proxy: ${h.proxy.running ? "running" : "not running"}`);
    if (!h.proxy.running) problems.push({ text: "The forwards proxy isn't running, so no forward answers.", fix: `Start it: docker start ${PROXY}` });
  }
  return { facts, problems };
}

/** orca status: what's plainly true about Docker, the Mac's file sharing and orca's containers, and what's down */
export async function status(ctx: Context): Promise<Message> {
  const h = await health(ctx);
  const { facts, problems } = describe(h);
  ctx.log({
    kind: "health",
    facts: {
      dockerAnswers: h.engine.answers,
      desktop: h.desktop,
      running: h.memory.length,
      memoryUsed: h.memory.reduce((n, m) => n + m.used, 0),
      memoryTotal: h.engine.memory,
      openFiles: h.openFiles && "count" in h.openFiles ? h.openFiles.count : null,
      openFilesMax: h.openFiles && "count" in h.openFiles ? h.openFiles.max : null,
      notReady: h.sharing.filter((s) => s.problem).length,
      outOfMemory: h.outOfMemory.length,
      proxyDown: h.proxy.needed && !h.proxy.running,
    },
  });
  for (const f of facts) ctx.say(f);
  ctx.say();
  for (const p of problems) ctx.warn(p);
  return problems.length
    ? { text: `${problems.length === 1 ? "One thing is" : `${problems.length} things are`} down; fix the first listed first, then run orca status again.`, fix: `What happened: ${logsAt(ctx)}` }
    : { text: "Nothing is down." };
}
