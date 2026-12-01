import { generation, olderFor } from "../compat";
import { tilde, type Context } from "../context";
import { IMAGE_UPDATE, keptBy, stateOf, symbol } from "../present";
import { loadProjects } from "../projects";
import { proxyState } from "../proxy";
import { activities } from "../terminals";
import { allForwards, urlFor } from "../forwards";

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
    ctx.say("outcome", JSON.stringify(rows, null, 2));
    return;
  }
  if (projects.length === 0) {
    ctx.say("outcome", "No projects yet. Start one in a folder with `orca start`, or make a new one with `orca new <name>`.");
    return;
  }
  const width = Math.max(...projects.map((p) => p.name.length));
  const label = (p: (typeof projects)[number]) => {
    const kept = keptBy(live.get(p.name));
    return `${symbol[stateOf(p)]} ${stateOf(p)}${kept ? `, ${kept}` : ""}`;
  };
  const stateWidth = Math.max(...projects.map((p) => label(p).length));
  for (const p of projects) {
    const state = label(p);
    const folder = p.folder ? tilde(ctx, p.folder) : "";
    const older = p.container && olderFor(p.container).length ? "  made by an older orca" : "";
    ctx.say("outcome", `${p.name.padEnd(width)}  ${state.padEnd(stateWidth)}  ${folder}${p.outdated ? `  ${IMAGE_UPDATE}` : ""}${older}`.trimEnd());
  }

  const forwards = allForwards(ctx);
  if (forwards.length) {
    const proxy = await proxyState(ctx);
    ctx.say("detail");
    const ports = [proxy.port, ...proxy.ports].join(", :");
    ctx.say("outcome", `Forwards (proxy on 127.0.0.1:${ports}, ${proxy.running ? "running" : "stopped: starts with orca start or orca forward"}):`);
    for (const f of forwards) for (const url of [urlFor(ctx, f.port, f.project), ...f.urls]) ctx.say("outcome", `  ${url} → ${f.project}:${f.port}`);
  }
}
