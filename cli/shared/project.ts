// Rules about projects that the command line and the dashboard (in the browser) both apply.
// Pure: it imports nothing, so the browser can use it too (cli/shared/ is the layer both stand on).
// Rules, not wording: each side says things its own way.

/** One word-and-symbol state per project */
export type State = "running" | "stopped" | "no container";
export const STATE_SYMBOL: Record<State, string> = { running: "●", stopped: "○", "no container": "–" };

/** What a project name may be: it names its container, network and folder in ~/.orca */
export const PROJECT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
export const PROJECT_NAME_RULE = "letters, numbers, “.”, “_” or “-”, starting with a letter or number";

/** The project a finding (or any kind) is about, if it's about one: where the dashboard shows it, and whose it is in the log */
export const projectOf = (x: { kind: string }): string | undefined => ("project" in x && typeof x.project === "string" ? x.project : undefined);
