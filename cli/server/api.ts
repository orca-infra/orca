import { del } from "../commands/delete";
import { start } from "../commands/start";
import { stop } from "../commands/stop";
import { forward } from "../commands/forward";
import { settings } from "../commands/settings";
import { makeRecord } from "../commands/new";
import { OrcaError } from "../errors";
import { tilde, type Context } from "../context";
import { stateOf } from "../present";
import { migrateCommand, type State } from "../shared/project";
import { lastUsed, loadProjects, type Project } from "../projects";
import { dockerTotal, effective, memoryUsed, readBoxSettings, type BoxSettings, type Effective, type Resources } from "../box-settings";
import { proxyState, trustCommand, type ProxyState } from "../proxy";
import { matchRoute, type BodyOf, type Params, type ResultOf, type RouteName } from "../shared/routes";
import { listSessions, type Session } from "../sessions";
import { openInTerminal } from "../terminal";
import { hasTerminals } from "../compat";
import { activities, activity, listTerminals, type Activity, type Terminal } from "../terminals";
import { inspectImage, latestImage } from "../images";
import { caFile, ownWorkspaceDir } from "../state";
import { allForwards, parseAddress, pointsHere, urlFor } from "../forwards";

/** What the dashboard shows for a project. */
export type ProjectView = {
  name: string;
  folder: string | null;
  state: State;
  imageUpdate: boolean;
  managed: boolean;
  /** Each forwarded port: its usual address, and any extra ones with whether the Mac sends their hostname to itself */
  forwards: { port: number; url: string; urls: { url: string; pointsHere: boolean }[] }[];
  /** How many terminals are open in its container */
  terminalCount: number;
  /** Started with orca up: it runs until stopped, terminals or not */
  keptUp: boolean;
  lastUsed: number;
};
export type ProjectDetail = ProjectView & {
  sessions: Session[];
  /** Open terminals; null when its container is from an image before terminals */
  terminals: Terminal[] | null;
  image: { container: string | null; newest: string | null };
};
/** A project's box settings: what its container gets and where each comes from, its own, what it uses, and what Docker has in all */
export type BoxSettingsView = Effective & { own: BoxSettings; used: string | null; total: Resources | null };
export type ActionResult = { messages: string[] };
/** Orca's certificate authority for HTTPS forwards, and the command that makes this Mac trust it (null where orca knows none) */
export type CertificateAuthority = { file: string; trust: string | null };
export type ApiError = { error: string; fix?: string };

/** What the dashboard shows in its header, and needs for new projects */
export type InfoView = {
  version: string;
  proxy: ProxyState;
  ca: CertificateAuthority;
  /** Where a new project's code goes, with <name> for its name */
  newProjectFolder: string;
};

/** A request to a route: what its path left open, and its body: the route's fields, each as sent (anything, until the handler checks it) */
type Request_<K extends RouteName> = { params: Params; body: BodyOf<K> extends object ? { [F in keyof BodyOf<K>]?: unknown } : Record<string, never> };

/** The dashboard's JSON API over the same core as the command line, answering the routes in shared/routes.ts. Requests are already guarded. */
export function createApi(ctx: Context, opts: { orca: string; version: string }) {
  /** One handler per route; the compiler requires each */
  const HANDLERS: { [K in RouteName]: (r: Request_<K>) => Promise<ResultOf<K>> } = {
    info: async () => ({
      version: opts.version,
      proxy: await proxyState(ctx),
      ca: { file: tilde(ctx, caFile(ctx)), trust: trustCommand(ctx) },
      newProjectFolder: tilde(ctx, ownWorkspaceDir(ctx, "<name>")),
    }),
    sessions: async () => (await loadProjects(ctx)).flatMap((p) => listSessions(ctx, p.name)).sort((a, b) => b.updated - a.updated).slice(0, 200),
    projects: async () => {
      const projects = await loadProjects(ctx);
      const live = await activities(ctx, projects);
      const points = await pointing();
      return projects.map((p) => view(p, points, live.get(p.name)));
    },
    create: async ({ body }) => {
      const workspace = makeRecord(ctx, String(body.name ?? ""));
      await openInTerminal(ctx, [opts.orca, "start", workspace]);
      return done(`Opening ${tilde(ctx, workspace)} in a terminal.`);
    },
    project: async ({ params }) => {
      const p = await project(params);
      const latest = await latestImage(ctx);
      const container = p.container ? ((await inspectImage(ctx, p.container.image))?.created ?? null) : null;
      const live = p.container?.running && hasTerminals(p.container) ? await activity(ctx, p.container.name) : undefined;
      const terminals = p.container && !hasTerminals(p.container) ? null : (live?.terminals ?? []);
      return { ...view(p, await pointing(), live), sessions: listSessions(ctx, p.name), terminals, image: { container, newest: latest?.created ?? null } };
    },
    open: async ({ params, body }) => {
      const p = await project(params);
      const folder = startable(p);
      const session = body.session;
      if (session !== undefined) {
        if (typeof session !== "string" || !listSessions(ctx, p.name).some((s) => s.id === session))
          throw new OrcaError(`${p.name} has no session ${String(session)}.`);
        await openInTerminal(ctx, [opts.orca, "start", folder, "--", "claude", "--resume", session]);
        return done(`Resuming the session in a new terminal.`);
      }
      const terminal = body.terminal;
      if (terminal !== undefined) {
        const open = p.container?.running ? await listTerminals(ctx, p.container.name) : [];
        if (typeof terminal !== "string" || !open.some((t) => t.name === terminal)) throw new OrcaError(`${p.name} has no open terminal ${String(terminal)}.`);
        await openInTerminal(ctx, [opts.orca, "start", folder, "--terminal", terminal]);
        return done(`Attaching to terminal ${terminal} in a window.`);
      }
      await openInTerminal(ctx, [opts.orca, "start", folder, "--new"]);
      return done(`Opening a new terminal in ${p.name}.`);
    },
    // Just the outcome: not what starting it printed on the way
    up: async ({ params }) => {
      const p = await project(params);
      return { messages: (await capture((c) => start(c, startable(p), { up: true }))).messages.slice(-1) };
    },
    // The page's confirmation already listed the terminals it ends: just the outcome
    stop: async ({ params }) => {
      const p = await project(params);
      return { messages: (await capture((c) => stop(c, p.name, { yes: true }))).messages.slice(-1) };
    },
    recreate: async ({ params }) => {
      const p = await project(params);
      const folder = startable(p);
      if (p.container?.running) throw new OrcaError(`${p.name} is running.`, "Stop it first, then recreate it.");
      await openInTerminal(ctx, [opts.orca, "start", "--fresh", folder]);
      return done(`Recreating ${p.name} in a terminal.`);
    },
    settings: async ({ params }) => {
      const p = await project(params);
      const used = p.container?.running ? await memoryUsed(ctx, p.container.name) : null;
      return { ...effective(ctx, p.name), own: readBoxSettings(ctx, p.name), used, total: await dockerTotal(ctx) };
    },
    setSettings: async ({ params, body }) => {
      const p = await project(params);
      const text = (v: unknown) => (v === undefined ? undefined : typeof v === "string" ? v : String(v));
      // The page shows what Docker has beside the form already
      const r = await capture((c) => settings(c, p.name, { memory: text(body.memory), cpus: text(body.cpus) }));
      return { messages: r.messages.filter((m) => !m.startsWith("Docker has")) };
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
      if (e instanceof OrcaError) return Response.json({ error: e.message, fix: e.fix } satisfies ApiError, { status: 400 });
      return Response.json({ error: String((e as Error)?.message ?? e) } satisfies ApiError, { status: 500 });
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
      state: stateOf(p),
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

  /** Runs a command, collecting what it would have printed. */
  async function capture(fn: (c: Context) => Promise<unknown>): Promise<ActionResult> {
    const messages: string[] = [];
    await fn({ ...ctx, print: (l = "") => messages.push(l), ask: null, choose: null });
    return { messages };
  }
}

const done = (message: string): ActionResult => ({ messages: [message] });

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
