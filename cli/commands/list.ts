import { generation, olderFor } from "../compat";
import { tilde, type Console, type Context, type Mac, type Places } from "../context";
import { style } from "../style";
import { IMAGE_UPDATE, keptBy, stateOf, symbol, tone } from "../present";
import { loadProjects, type Project } from "../projects";
import { proxyState, type ProxyState } from "../proxy";
import { activities, type Activity } from "../terminals";
import { allForwards, urlFor, type Forward } from "../forwards";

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

export const NO_PROJECTS = "No projects yet. Start one in a folder with `orca start`, or make a new one with `orca new <name>`.";

/** Each project on a line: its name, state and what keeps it up, folder, and anything to know */
export function projectLines(ctx: Places & Pick<Console, "color">, projects: Project[], live: Map<string, Activity>, extra: (p: Project) => string = () => ""): string[] {
  const width = Math.max(...projects.map((p) => p.name.length));
  const label = (p: Project) => {
    const kept = keptBy(live.get(p.name));
    return `${symbol[stateOf(p)]} ${stateOf(p)}${kept ? `, ${kept}` : ""}${extra(p)}`;
  };
  const stateWidth = Math.max(...projects.map((p) => label(p).length));
  const paint = style(ctx.color);
  return projects.map((p) => {
    const folder = p.folder ? tilde(ctx, p.folder) : "";
    const older = p.container && olderFor(p.container).length ? "  made by an older orca" : "";
    const t = tone[stateOf(p)];
    const state = t ? paint(t, label(p).padEnd(stateWidth)) : label(p).padEnd(stateWidth);
    return `${p.name.padEnd(width)}  ${state}  ${folder}${p.outdated ? `  ${paint("yellow", IMAGE_UPDATE)}` : ""}${older}`.trimEnd();
  });
}

/** The forwards, under a line saying where the proxy listens and whether it runs */
export function forwardLines(ctx: Places & Mac & Pick<Console, "color">, forwards: ({ project: string } & Forward)[], proxy: ProxyState): string[] {
  const ports = [proxy.port, ...proxy.ports].join(", :");
  return [
    `${style(ctx.color)("bold", "Forwards")} (proxy on 127.0.0.1:${ports}, ${proxy.running ? "running" : "stopped: starts with orca start or orca forward"}):`,
    ...forwards.flatMap((f) => [urlFor(ctx, f.port, f.project), ...f.urls].map((url) => `  ${url} → ${f.project}:${f.port}`)),
  ];
}
