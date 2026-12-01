// The dashboard's API, as one table both sides use: the server answers through it (one handler
// per route, which the compiler requires) and the browser calls through it, so a route can't
// change on one side only. Pure, like the rest of shared/: only types come from elsewhere.
import type { ActionResult, BoxSettingsView, InfoView, ProjectDetail, ProjectView } from "../server/api";
import type { Session } from "../sessions";

type Route<M extends "GET" | "POST" | "DELETE", P extends string, Body, Result> = { method: M; path: P; body: Body; result: Result };

export type Routes = {
  info: Route<"GET", "/api/info", void, InfoView>;
  sessions: Route<"GET", "/api/sessions", void, Session[]>;
  projects: Route<"GET", "/api/projects", void, ProjectView[]>;
  /** Makes a project with its code in ~/.orca, and opens it in a terminal */
  create: Route<"POST", "/api/projects", { name: string }, ActionResult>;
  project: Route<"GET", "/api/projects/:project", void, ProjectDetail>;
  /** A new terminal; or attaches to one, or resumes a Claude session, in a new one */
  open: Route<"POST", "/api/projects/:project/open", { session?: string; terminal?: string }, ActionResult>;
  up: Route<"POST", "/api/projects/:project/up", void, ActionResult>;
  stop: Route<"POST", "/api/projects/:project/stop", void, ActionResult>;
  recreate: Route<"POST", "/api/projects/:project/recreate", void, ActionResult>;
  settings: Route<"GET", "/api/projects/:project/settings", void, BoxSettingsView>;
  setSettings: Route<"POST", "/api/projects/:project/settings", { memory?: string; cpus?: string }, ActionResult>;
  addForward: Route<"POST", "/api/projects/:project/forwards", { port: string; url?: string }, ActionResult>;
  /** A whole forward by its port, or one of its URLs */
  removeForward: Route<"DELETE", "/api/projects/:project/forwards/:arg", void, ActionResult>;
  remove: Route<"POST", "/api/projects/:project/delete", { confirm: string; home: boolean }, ActionResult>;
};
export type RouteName = keyof Routes;
/** What a route's path leaves open */
export type Params = { project?: string; arg?: string };

export const ROUTES: { [K in RouteName]: Pick<Routes[K], "method" | "path"> } = {
  info: { method: "GET", path: "/api/info" },
  sessions: { method: "GET", path: "/api/sessions" },
  projects: { method: "GET", path: "/api/projects" },
  create: { method: "POST", path: "/api/projects" },
  project: { method: "GET", path: "/api/projects/:project" },
  open: { method: "POST", path: "/api/projects/:project/open" },
  up: { method: "POST", path: "/api/projects/:project/up" },
  stop: { method: "POST", path: "/api/projects/:project/stop" },
  recreate: { method: "POST", path: "/api/projects/:project/recreate" },
  settings: { method: "GET", path: "/api/projects/:project/settings" },
  setSettings: { method: "POST", path: "/api/projects/:project/settings" },
  addForward: { method: "POST", path: "/api/projects/:project/forwards" },
  removeForward: { method: "DELETE", path: "/api/projects/:project/forwards/:arg" },
  remove: { method: "POST", path: "/api/projects/:project/delete" },
};

/** A route's path with its params filled in */
export const pathOf = (name: RouteName, params: Params = {}) =>
  ROUTES[name].path.replace(/:(project|arg)/g, (_, key: keyof Params) => encodeURIComponent(params[key] ?? ""));

/** The route a request is for, and its params; null when there's none */
export function matchRoute(method: string, pathname: string): { name: RouteName; params: Params } | null {
  const parts = pathname.split("/").filter(Boolean);
  for (const name of Object.keys(ROUTES) as RouteName[]) {
    const route = ROUTES[name];
    const want = route.path.split("/").filter(Boolean);
    if (route.method !== method || want.length !== parts.length) continue;
    const params: Params = {};
    const fits = want.every((w, i) => (w.startsWith(":") ? ((params[w.slice(1) as keyof Params] = decodeURIComponent(parts[i])), true) : w === parts[i]));
    if (fits) return { name, params };
  }
  return null;
}
