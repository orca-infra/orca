import type { Project } from "./projects";
import type { Activity } from "./terminals";
import { STATE_SYMBOL, type State } from "./shared/project";


/**
 * A project's state as the command line shows it: the shared ones, and for a folder still on a
 * container from before project homes, "not migrated" (with that generation, compat.ts).
 */
export type ProjectState = State | "not migrated";

export function stateOf(p: Project): ProjectState {
  if (p.container) return p.container.running ? "running" : "stopped";
  return p.legacy ? "not migrated" : "no container";
}


/** As the dashboard knows it (shared/): a folder still on an older container is one without its container yet */
export const sharedState = (p: Project): State => {
  const s = stateOf(p);
  return s === "not migrated" ? "no container" : s;
};

export const symbol: Record<ProjectState, string> = { ...STATE_SYMBOL, "not migrated": "!" };

/** What color each state means: green is running, yellow needs the user's action. */
export const tone: Record<ProjectState, "green" | "yellow" | "dim" | undefined> = {
  running: "green",
  stopped: undefined,
  "no container": "dim",
  "not migrated": "yellow",
};

export const IMAGE_UPDATE = "⬆ image update";

/** What keeps a running project up, after its state: "kept up, 2 terminals" (empty if nothing). */
export function keptBy(a: Activity | undefined): string {
  const n = a?.terminals.length ?? 0;
  return [a?.up ? "kept up" : "", n ? `${n} terminal${n === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
}
