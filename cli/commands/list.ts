import { generation, olderFor } from "../compat";
import { tilde, type Console, type Context, type Mac, type Places } from "../context";
import { style, table, type Cell } from "../style";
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

/** The projects as a table: name, state and what keeps it up, any extra columns (orca status's memory), folder, and anything to know (in yellow) */
export function projectLines(
  ctx: Places & Pick<Console, "color">,
  projects: Project[],
  live: Map<string, Activity>,
  extra: { header: string; cell: (p: Project) => string }[] = [],
): string[] {
  const rows = projects.map((p): Cell[] => {
    const kept = keptBy(live.get(p.name));
    const state = `${symbol[stateOf(p)]} ${stateOf(p)}${kept ? `, ${kept}` : ""}`;
    const t = tone[stateOf(p)];
    const notes = [p.outdated && IMAGE_UPDATE, p.container && olderFor(p.container).length && "made by an older orca"].filter(Boolean).join(", ");
    return [p.name, t ? { text: state, format: t } : state, ...extra.map((x) => x.cell(p)), p.folder ? tilde(ctx, p.folder) : "-", notes ? { text: notes, format: "yellow" } : ""];
  });
  return table(ctx.color, ["PROJECT", "STATE", ...extra.map((x) => x.header), "FOLDER", ""], rows);
}

/** The forwards as a table, under a line saying where the proxy listens and whether it runs (stopped in yellow) */
export function forwardLines(ctx: Places & Mac & Pick<Console, "color">, forwards: ({ project: string } & Forward)[], proxy: ProxyState): string[] {
  const at = `127.0.0.1:${[proxy.port, ...proxy.ports].join(", :")}`;
  const state = proxy.running ? "running" : style(ctx.color)("yellow", "stopped (starts with orca start or orca forward)");
  return [
    `Proxy: ${at}, ${state}`,
    ...table(
      ctx.color,
      ["ADDRESS", "TO"],
      forwards.flatMap((f) => [urlFor(ctx, f.port, f.project), ...f.urls].map((url) => [url, `${f.project}:${f.port}`])),
    ),
  ];
}
