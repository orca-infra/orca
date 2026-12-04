import { del } from "../commands/delete";
import { keepRunning } from "../commands/start";
import { stop } from "../commands/stop";
import { forward } from "../commands/forward";
import { settings } from "../commands/settings";
import { makeRecord } from "../commands/new";
import { OrcaError, stuck } from "../errors";
import { checkup, checkViews, healthEvent, notPassing, overall, underFailure, type Scope } from "../commands/doctor";
import { recovery } from "../commands/recovery";
import { cliOnly, tilde, type Context } from "../context";
import type { Outcome, Warning } from "../shared/kinds";
import { sharedState } from "../present";
import { lastUsed, loadProjects, type Project } from "../projects";
import { runtimeTotal, effective, memoryUsed, readBoxSettings } from "../box-settings";
import { proxyState, trustCommand } from "../proxy";
import { matchRoute, type BodyOf, type Params, type ResultOf, type RouteName } from "../shared/routes";
import { listSessions, type Session } from "../sessions";
import type { ActionResult, ApiError, DoctorView, ProjectView, SessionView, TerminalView } from "../shared/views";
import { openInTerminal } from "../terminal";
import { hasTerminals, migrateCommand } from "../compat";
import { activities, activity, listTerminals, type Activity, type Terminal } from "../terminals";
import { inspectImage, latestImage } from "../images";
import { caFile, ownWorkspaceDir } from "../state";
import { allForwards, parseAddress, pointsHere, urlFor } from "../forwards";

/** A request to a route: what its path left open, and its body: the route's fields, each as sent (anything, until the handler checks it) */
type Request_<K extends RouteName> = { params: Params; body: BodyOf<K> extends object ? { [F in keyof BodyOf<K>]?: unknown } : Record<string, never> };

/** The dashboard's JSON API over the same core as the command line, answering the routes in shared/routes.ts. Requests are already guarded. */
export function createApi(ctx: Context, opts: { orca: string; version: string }) {
  /** What each kind of run last found down (by the run: the light one, a project's, every check), so each logs only when that changes */
  const lastDown = new Map<string, string>();
  /** Runs the checks for a scope, as the dashboard's contract sends them, logging what they found when what's down changed since this kind of run last looked */
  async function checks(run: string, scope: Scope): Promise<DoctorView> {
    const results = await checkup(ctx, scope, { openFiles: true });
    const down = JSON.stringify(checkViews(notPassing(results)));
    if (down !== lastDown.get(run)) ctx.log(healthEvent(results));
    lastDown.set(run, down);
    return { status: overall(results), checks: checkViews(results) };
  }
  /** One handler per route; the compiler requires each */
  const HANDLERS: { [K in RouteName]: (r: Request_<K>) => Promise<ResultOf<K>> } = {
    info: async () => ({
      version: opts.version,
      proxy: (({ port, ports, running }) => ({ port, ports, running }))(await proxyState(ctx)),
      ca: { file: tilde(ctx, caFile(ctx)), trust: trustCommand(ctx) },
      newProjectFolder: tilde(ctx, ownWorkspaceDir(ctx, "<name>")),
    }),
    health: () => checks("light", { projects: "all", cost: "light" }),
    sharing: () => checks("sharing", { projects: [], cost: "moderate" }),
    doctor: () => checks("all", { projects: "all" }),
    sessions: async () => (await Promise.all((await loadProjects(ctx)).map((p) => listSessions(ctx, p.name)))).flat().map(sessionView).sort((a, b) => b.updated - a.updated).slice(0, 200),
    projects: async () => {
      const projects = await loadProjects(ctx);
      const live = await activities(ctx, projects);
      const points = await pointing();
      return projects.map((p) => view(p, points, live.get(p.name)));
    },
    create: async ({ body }) => {
      const workspace = makeRecord(ctx, String(body.name ?? ""));
      await openInTerminal(ctx, [opts.orca, "start", workspace]);
      return done({ kind: "opening-new-project", folder: tilde(ctx, workspace) });
    },
    project: async ({ params }) => {
      const p = await project(params);
      const latest = await latestImage(ctx);
      const container = p.container ? ((await inspectImage(ctx, p.container.image))?.created ?? null) : null;
      const live = p.container?.running && hasTerminals(p.container) ? await activity(ctx, p.container.name) : undefined;
      const terminals = p.container && !hasTerminals(p.container) ? null : (live?.terminals ?? []).map(terminalView);
      return {
        ...view(p, await pointing(), live),
        sessions: (await listSessions(ctx, p.name)).map(sessionView),
        terminals,
        image: { container, newest: latest?.created ?? null },
      };
    },
    open: async ({ params, body }) => {
      const p = await project(params);
      const folder = startable(p);
      const session = body.session;
      if (session !== undefined) {
        if (typeof session !== "string" || !(await listSessions(ctx, p.name)).some((s) => s.id === session))
          throw new OrcaError(`${p.name} has no session ${String(session)}.`);
        await openInTerminal(ctx, [opts.orca, "start", folder, "--", "claude", "--resume", session]);
        return done({ kind: "resuming-session", project: p.name });
      }
      const terminal = body.terminal;
      if (terminal !== undefined) {
        const open = p.container?.running ? await listTerminals(ctx, p.container.name) : [];
        if (typeof terminal !== "string" || !open.some((t) => t.name === terminal)) throw new OrcaError(`${p.name} has no open terminal ${String(terminal)}.`);
        await openInTerminal(ctx, [opts.orca, "start", folder, "--terminal", terminal]);
        return done({ kind: "attaching-terminal", project: p.name, terminal });
      }
      await openInTerminal(ctx, [opts.orca, "start", folder, "--new"]);
      return done({ kind: "opening-terminal", project: p.name });
    },
    up: async ({ params }) => {
      const p = await project(params);
      return capture((c) => keepRunning(c, startable(p)));
    },
    stop: async ({ params }) => {
      const p = await project(params);
      return capture((c) => stop(c, p.name, { yes: true }));
    },
    recreate: async ({ params }) => {
      const p = await project(params);
      const folder = startable(p);
      if (p.container?.running) throw new OrcaError(`${p.name} is running.`, "Stop it first, then recreate it.");
      await openInTerminal(ctx, [opts.orca, "start", "--fresh", folder]);
      return done({ kind: "recreating", project: p.name });
    },
    projectHealth: async ({ params }) => {
      const p = await project(params);
      return checks(`project ${p.name}`, { projects: [p.name], cost: "each" });
    },
    settings: async ({ params }) => {
      const p = await project(params);
      const used = p.container?.running ? await memoryUsed(ctx, p.container.name) : null;
      const { memory, cpus, from } = effective(ctx, p.name);
      const own = readBoxSettings(ctx, p.name);
      const total = await runtimeTotal(ctx);
      return { memory, cpus, from, own: { memory: own.memory, cpus: own.cpus }, used, total: total && { memory: total.memory, cpus: total.cpus } };
    },
    setSettings: async ({ params, body }) => {
      const p = await project(params);
      const text = (v: unknown) => (v === undefined ? undefined : typeof v === "string" ? v : String(v));
      return capture((c) => settings(c, p.name, { memory: text(body.memory), cpus: text(body.cpus) }));
    },
    addForward: async ({ params, body }) => {
      const p = await project(params);
      const url = typeof body.url === "string" && body.url.trim() ? body.url.trim() : undefined;
      return capture((c) => forward(c, { project: p.name, add: port(body.port), url }));
    },
    // A port, or one of its URLs
    removeForward: async ({ params }) => {
      const p = await project(params);
      const arg = params.arg ?? "";
      return capture((c) => forward(c, { project: p.name, remove: /^\d+$/.test(arg) ? port(arg) : arg }));
    },
    remove: async ({ params, body }) => {
      const p = await project(params);
      if (body.confirm !== p.name) throw new OrcaError(`Type ${p.name} to confirm deleting it.`);
      return capture((c) => del(c, p.name, { home: body.home === true, yes: true }));
    },
  };

  return async (req: Request): Promise<Response | null> => {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/") && url.pathname !== "/api") return null;
    try {
      const route = matchRoute(req.method, url.pathname);
      if (!route) throw new NotFound("No such API.");
      const body = req.method === "GET" ? {} : await json(req);
      const handle = HANDLERS[route.name] as (r: { params: Params; body: Record<string, unknown> }) => Promise<unknown>;
      return Response.json(await handle({ params: route.params, body }));
    } catch (e) {
      if (e instanceof NotFound) return Response.json({ error: e.message, fix: e.fix } satisfies ApiError, { status: 404 });
      // As on the command line: what the doctor's checks find under it, then what to try next
      const help = stuck(e) ? { findings: checkViews(notPassing(await underFailure(ctx, e, { openFiles: false }))), recover: recovery(ctx) } : {};
      if (e instanceof OrcaError) return Response.json({ error: e.message, fix: e.fix, ...help } satisfies ApiError, { status: 400 });
      return Response.json({ error: String((e as Error)?.message ?? e), ...help } satisfies ApiError, { status: 500 });
    }
  };

  /** The project a route names */
  async function project(params: Params): Promise<Project> {
    const projects = await loadProjects(ctx);
    const p = projects.find((x) => x.name === params.project);
    if (!p) throw new NotFound(`There's no project named "${params.project}".`, `Projects: ${projects.map((x) => x.name).join(", ") || "none yet"}`);
    return p;
  }

  /** Whether each extra address's hostname points at this Mac, looked up once for every project */
  async function pointing(): Promise<Map<string, boolean>> {
    const hosts = [...new Set(allForwards(ctx).flatMap((f) => f.urls.map((u) => parseAddress(u).host)))];
    return new Map(await Promise.all(hosts.map(async (h) => [h, await pointsHere(ctx, h)] as const)));
  }

  function view(p: Project, points: Map<string, boolean>, live?: Activity): ProjectView {
    return {
      name: p.name,
      folder: p.folder ? tilde(ctx, p.folder) : null,
      state: sharedState(p),
      imageUpdate: p.outdated,
      managed: p.managed,
      forwards: allForwards(ctx)
        .filter((f) => f.project === p.name)
        .map((f) => ({ port: f.port, url: urlFor(ctx, f.port, p.name), urls: f.urls.map((url) => ({ url, pointsHere: points.get(parseAddress(url).host) ?? true })) })),
      terminalCount: live?.terminals.length ?? 0,
      keptUp: live?.up ?? false,
      lastUsed: lastUsed(p),
    };
  }

  /** The folder to start, or why it can't be started from here. */
  function startable(p: Project): string {
    if (!p.container && p.legacy)
      throw new OrcaError(`${p.name} still has its container from before project homes, ${p.legacy.name}.`, `Migrate it first: ${migrateCommand(p.folder && tilde(ctx, p.folder))}`);
    if (!p.folder) throw new OrcaError(`${p.name} has no project folder on record.`);
    return p.folder;
  }

  /** Runs a command: its outcome, and the warnings it gave on the way (what it says for a terminal stays there) */
  async function capture(fn: (c: Context) => Promise<Outcome>): Promise<ActionResult> {
    const warnings: Warning[] = [];
    const outcome = await fn({ ...ctx, say: () => {}, // A command the dashboard runs gives only shared warnings; the command line's own never come here
      warn: (w) => void (cliOnly(w) || warnings.push(w)), ask: null, choose: null });
    return { outcome, warnings };
  }
}

const done = (outcome: Outcome): ActionResult => ({ outcome, warnings: [] });

/** The core's session and terminal, as the contract (shared/views.ts) sends them */
const sessionView = ({ project, id, title, updated }: Session): SessionView => ({ project, id, title, updated });
const terminalView = ({ name, attached, active, command, title }: Terminal): TerminalView => ({ name, attached, active, command, title });

function port(v: unknown): number {
  const s = String(v);
  if (!/^\d+$/.test(s)) throw new OrcaError(`"${s}" isn't a port: use a number from 1 to 65535.`);
  return Number(s);
}

async function json(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch {
    throw new OrcaError("The request body isn't valid JSON.");
  }
}

class NotFound extends Error {
  constructor(
    message: string,
    readonly fix?: string,
  ) {
    super(message);
  }
}
