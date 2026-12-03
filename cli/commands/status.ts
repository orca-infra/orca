import type { Context } from "../context";
import { loadProjects } from "../projects";
import { activities } from "../terminals";
import { proxyState } from "../proxy";
import { allForwards } from "../forwards";
import { dockerTotal, formatMemory, memoryUsed } from "../box-settings";
import { bytes } from "../health";
import { forwardLines, NO_PROJECTS, projectLines } from "./list";

/** orca status: what orca has running: each project's state, its forwards and the proxy, and the memory orca's containers use of Docker's. Whether it all works is orca doctor's */
export async function status(ctx: Context): Promise<number> {
  const projects = await loadProjects(ctx);
  const running = projects.filter((p) => p.container?.running);
  const [live, proxy, total, used] = await Promise.all([
    activities(ctx, projects),
    proxyState(ctx),
    dockerTotal(ctx),
    Promise.all(running.map(async (p) => [p.name, bytes((await memoryUsed(ctx, p.container!.name)) ?? "")] as const)).then((all) => new Map(all)),
  ]);
  const uses = (name: string) => (used.get(name) ? `, using ${formatMemory(used.get(name)!)}` : "");
  if (projects.length === 0) ctx.say(NO_PROJECTS);
  else for (const line of projectLines(ctx, projects, live, (p) => uses(p.name))) ctx.say(line);
  ctx.say();
  const forwards = allForwards(ctx);
  if (forwards.length) for (const line of forwardLines(ctx, forwards, proxy)) ctx.say(line);
  else ctx.say(`Forwards: none (the proxy is ${proxy.running ? "running" : "stopped"})`);
  const sum = [...used.values()].reduce((a, b) => a + b, 0);
  ctx.say(`Memory: orca's ${running.length} running container${running.length === 1 ? "" : "s"} use${running.length === 1 ? "s" : ""} ${formatMemory(sum)}${total ? ` of the ${formatMemory(total.memory)} Docker has in all` : ""}`);
  return 0;
}
