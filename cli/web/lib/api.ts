import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ActionResult } from "../../shared/views";
import { pathOf, ROUTES, type ActionName, type BodyOf, type Params, type ResultOf, type RouteName } from "../../shared/routes";
import { ApiFailure } from "./failure";
import { useNotify } from "./notice";


/** Every request carries the header and JSON body the server requires of its own page. */
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "x-orca": "1", "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiFailure(data.error ?? res.statusText, res.status, data.fix, data.recover, data.findings);
  return data as T;
}

/** Calls a route of the server's (shared/routes.ts); only this file does */
const call = <K extends RouteName>(name: K, params: Params = {}, body?: BodyOf<K>) => request<ResultOf<K>>(ROUTES[name].method, pathOf(name, params), body);

const LIVE = { refetchInterval: 3000 };

export const useInfo = () => useQuery({ queryKey: ["info"], queryFn: () => call("info"), ...LIVE });
export const useProjects = () => useQuery({ queryKey: ["projects"], queryFn: () => call("projects"), ...LIVE });
export const useProject = (project: string) => useQuery({ queryKey: ["projects", project], queryFn: () => call("project", { project }), ...LIVE });
// Less often: docker stats, for what it uses, takes a second or two
export const useBoxSettings = (project: string) => useQuery({ queryKey: ["projects", project, "settings"], queryFn: () => call("settings", { project }), refetchInterval: 10000 });
// Less often: it asks each running container whether its folders are there
export const useDoctor = () => useQuery({ queryKey: ["doctor"], queryFn: () => call("doctor"), refetchInterval: 30000 });
export const useSessions = () => useQuery({ queryKey: ["sessions"], queryFn: () => call("sessions"), ...LIVE });

/** What an action is given: its route's params and its body's fields, together */
type ActionInput<K extends ActionName> = Params & (BodyOf<K> extends object ? BodyOf<K> : unknown);

/**
 * An action against the server, by its route: the only way the page changes anything. Its outcome
 * is reported (useNotify) and everything refreshes after it.
 */
export function useAction<K extends ActionName>(name: K) {
  const qc = useQueryClient();
  const notify = useNotify();
  return useMutation({
    mutationFn: ({ project, arg, ...body }: ActionInput<K>) => call(name, { project, arg }, body as BodyOf<K>) as Promise<ActionResult>,
    onSuccess: notify.done,
    onError: notify.failed,
    onSettled: () => qc.invalidateQueries(),
  });
}
