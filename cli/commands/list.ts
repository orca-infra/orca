import { generation } from "../compat";
import { type Context } from "../context";
import { stateOf } from "../present";
import { loadProjects } from "../projects";
import { proxyState } from "../proxy";
import { activities } from "../terminals";
import { allForwards, urlFor } from "../forwards";
import { forwardLines, NO_PROJECTS, projectLines } from "../ui/words";

export async function list(ctx: Context, opts: { json?: boolean }): Promise<void> {
  const projects = await loadProjects(ctx);
  const live = await activities(ctx, projects);
  if (opts.json) {
    const forwards = allForwards(ctx);
    const rows = projects.map((p) => ({
      name: p.name,
      folder: p.folder,
      state: stateOf(p),
      imageUpdate: p.outdated,
      container: p.container?.name ?? null,
      // Which orca made it (compat.ts); older ones are supported until they're deprecated
      generation: p.container ? generation(p.container) : null,
      terminals: live.get(p.name)?.terminals ?? [],
      keptUp: live.get(p.name)?.up ?? false,
      forwards: forwards.filter((f) => f.project === p.name).map((f) => ({ port: f.port, url: urlFor(ctx, f.port, p.name), urls: f.urls })),
    }));
    ctx.say(JSON.stringify(rows, null, 2));
    return;
  }
  if (projects.length === 0) return void ctx.say(NO_PROJECTS);
  for (const line of projectLines(ctx, projects, live)) ctx.say(line);
  const forwards = allForwards(ctx);
  if (forwards.length) {
    ctx.say();
    for (const line of forwardLines(ctx, forwards, await proxyState(ctx))) ctx.say(line);
  }
}
