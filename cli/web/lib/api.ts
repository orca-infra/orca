import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ActionResult, BoxSettingsView, ProjectDetail, ProjectView } from "../../server/api";
import { pathOf, ROUTES, type Params, type RouteName, type Routes } from "../../shared/routes";
import { ApiFailure } from "./failure";
import { useNotify } from "./notice";
import type { Session } from "../../sessions";
import type { Terminal } from "../../terminals";

export type { BoxSettingsView, ProjectDetail, ProjectView, Session, Terminal };


/** Every request carries the header and JSON body the server requires of its own page. */
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "x-orca": "1", "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiFailure(data.error ?? res.statusText, res.status, data.fix);
  return data as T;
}

/** Calls a route of the server's (shared/routes.ts) */
const call = <K extends RouteName>(name: K, params: Params = {}, body?: Routes[K]["body"]) => request<Routes[K]["result"]>(ROUTES[name].method, pathOf(name, params), body);

const LIVE = { refetchInterval: 3000 };

export const useInfo = () => useQuery({ queryKey: ["info"], queryFn: () => call("info"), ...LIVE });
export const useProjects = () => useQuery({ queryKey: ["projects"], queryFn: () => call("projects"), ...LIVE });
export const useProject = (project: string) => useQuery({ queryKey: ["projects", project], queryFn: () => call("project", { project }), ...LIVE });
// Less often: docker stats, for what it uses, takes a second or two
export const useBoxSettings = (project: string) => useQuery({ queryKey: ["projects", project, "settings"], queryFn: () => call("settings", { project }), refetchInterval: 10000 });
export const useSessions = () => useQuery({ queryKey: ["sessions"], queryFn: () => call("sessions"), ...LIVE });

/** An action against the server: its outcome is reported (useNotify), and everything refreshes after it. */
export function useAction<V>(fn: (v: V) => Promise<ActionResult>) {
  const qc = useQueryClient();
  const notify = useNotify();
  return useMutation({ mutationFn: fn, onSuccess: notify.done, onError: notify.failed, onSettled: () => qc.invalidateQueries() });
}

export const actions = {
  create: (name: string) => call("create", {}, { name }),
  open: (v: { project: string; session?: string; terminal?: string }) => call("open", { project: v.project }, { session: v.session, terminal: v.terminal }),
  setBoxSettings: (v: { project: string; memory?: string; cpus?: string }) => call("setSettings", { project: v.project }, { memory: v.memory, cpus: v.cpus }),
  up: (project: string) => call("up", { project }),
  stop: (project: string) => call("stop", { project }),
  recreate: (project: string) => call("recreate", { project }),
  addForward: (v: { project: string; port: string; url?: string }) => call("addForward", { project: v.project }, { port: v.port, url: v.url }),
  /** A whole forward by its port, or one of its URLs */
  removeForward: (v: { project: string; port: number | string }) => call("removeForward", { project: v.project, arg: String(v.port) }),
  remove: (v: { project: string; confirm: string; home: boolean }) => call("remove", { project: v.project }, { confirm: v.confirm, home: v.home }),
};
