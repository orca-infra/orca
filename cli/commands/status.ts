import type { Context } from "../context";
import { loadProjects } from "../projects";
import { activities } from "../terminals";
import { proxyState } from "../proxy";
import { allForwards } from "../forwards";
import { memoryUsed } from "../box-settings";
import { bytes } from "../health";
import { statusLines } from "../ui/words";

/** orca status: what orca has running: each project's state, its forwards and the proxy, and the memory orca's containers use of Docker's. Whether it all works is orca doctor's */
export async function status(ctx: Context): Promise<number> {
  const projects = await loadProjects(ctx);
  const running = projects.filter((p) => p.container?.running);
  const [live, proxy, total, used] = await Promise.all([
    activities(ctx, projects),
    proxyState(ctx),
    ctx.boxes.engineFacts(),
    Promise.all(running.map(async (p) => [p.name, bytes((await memoryUsed(ctx, p.container!.name)) ?? "")] as const)).then((all) => new Map(all)),
  ]);
  for (const line of statusLines(ctx, { projects, live, used, forwards: allForwards(ctx), proxy, total: total.memory, runtime: { id: ctx.boxes.runtime, version: total.version } })) ctx.say(line);
  return 0;
}
