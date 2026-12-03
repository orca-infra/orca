// The dashboard's API, as one table both sides use: the server answers through it (one handler
// per route, which the compiler requires) and the browser calls through it, so a route can't
// change on one side only. Pure, like the rest of shared/; its shapes are views.ts's.
import type { ActionResult, BoxSettingsView, DoctorView, InfoView, ProjectDetail, ProjectView, SessionView } from "./views";

type Method = "GET" | "POST" | "DELETE";
/** A route: its method and path, and (as types only) its body and result */
type Route<Body, Result> = { method: Method; path: string; types?: { body: Body; result: Result } };
/** A route with its body and result types, then its method and path */
const route =
  <Body, Result>() =>
  (method: Method, path: string): Route<Body, Result> => ({ method, path });

export const ROUTES = {
  info: route<void, InfoView>()("GET", "/api/info"),
  /** The light checks (no command in a container, no open-file count), for every project: what's down under all of them, and each one's own; cheap enough to ask often */
  health: route<void, DoctorView>()("GET", "/api/health"),
  /** What's under every project, up to a command in each running container (are its folders there: file sharing itself): less often */
  sharing: route<void, DoctorView>()("GET", "/api/health/sharing"),
  /** Every check, as orca doctor makes them, the open-file count included: on request, as it takes a while */
  doctor: route<void, DoctorView>()("GET", "/api/doctor"),
  sessions: route<void, SessionView[]>()("GET", "/api/sessions"),
  projects: route<void, ProjectView[]>()("GET", "/api/projects"),
  /** Makes a project with its code in ~/.orca, and opens it in a terminal */
  create: route<{ name: string }, ActionResult>()("POST", "/api/projects"),
  project: route<void, ProjectDetail>()("GET", "/api/projects/:project"),
  /** A new terminal; or attaches to one, or resumes a Claude session, in a new one */
  open: route<{ session?: string; terminal?: string }, ActionResult>()("POST", "/api/projects/:project/open"),
  up: route<void, ActionResult>()("POST", "/api/projects/:project/up"),
  stop: route<void, ActionResult>()("POST", "/api/projects/:project/stop"),
  recreate: route<void, ActionResult>()("POST", "/api/projects/:project/recreate"),
  /** The checks for one project, up to running a command in its container: while its page is open */
  projectHealth: route<void, DoctorView>()("GET", "/api/projects/:project/health"),
  settings: route<void, BoxSettingsView>()("GET", "/api/projects/:project/settings"),
  setSettings: route<{ memory?: string; cpus?: string }, ActionResult>()("POST", "/api/projects/:project/settings"),
  addForward: route<{ port: string; url?: string }, ActionResult>()("POST", "/api/projects/:project/forwards"),
  /** A whole forward by its port, or one of its URLs */
  removeForward: route<void, ActionResult>()("DELETE", "/api/projects/:project/forwards/:arg"),
  remove: route<{ confirm: string; home: boolean }, ActionResult>()("POST", "/api/projects/:project/delete"),
};

export type RouteName = keyof typeof ROUTES;
type Types<K extends RouteName> = NonNullable<(typeof ROUTES)[K]["types"]>;
export type BodyOf<K extends RouteName> = Types<K>["body"];
export type ResultOf<K extends RouteName> = Types<K>["result"];
/** The routes that change something: each answers with what it did */
export type ActionName = { [K in RouteName]: ResultOf<K> extends ActionResult ? K : never }[RouteName];
/** What a route's path leaves open */
export type Params = { project?: string; arg?: string };

/** A route's path with its params filled in; a param it needs and wasn't given is a mistake, not an empty segment */
export const pathOf = (name: RouteName, params: Params = {}) =>
  ROUTES[name].path.replace(/:(\w+)/g, (_, key: string) => {
    const value = params[key as keyof Params];
    if (value === undefined) throw new Error(`The ${name} route needs ${key}.`);
    return encodeURIComponent(value);
  });

/** The route a request is for, and its params; null when there's none (or the path can't be read) */
export function matchRoute(method: string, pathname: string): { name: RouteName; params: Params } | null {
  const parts = pathname.split("/").filter(Boolean);
  for (const name of Object.keys(ROUTES) as RouteName[]) {
    const { method: m, path } = ROUTES[name];
    const want = path.split("/").filter(Boolean);
    if (m !== method || want.length !== parts.length) continue;
    const params: Record<string, string> = {};
    try {
      if (want.every((w, i) => (w.startsWith(":") ? ((params[w.slice(1)] = decodeURIComponent(parts[i])), true) : w === parts[i]))) return { name, params };
    } catch {
      return null; // a malformed %-escape: no route
    }
  }
  return null;
}
