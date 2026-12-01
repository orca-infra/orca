// What the command line and the dashboard (in the browser) both say about projects. Pure: it
// imports nothing, so the browser can use it too (cli/shared/ is the layer both stand on).

/** One word-and-symbol state per project */
export type State = "running" | "stopped" | "no container" | "not migrated";
export const STATE_SYMBOL: Record<State, string> = { running: "●", stopped: "○", "no container": "–", "not migrated": "!" };

/** What a project name may be: it names its container, network and folder in ~/.orca */
export const PROJECT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
export const PROJECT_NAME_RULE = "letters, numbers, “.”, “_” or “-”, starting with a letter or number";

/** What a project's home (~) holds, and so what deleting it takes */
export const HOME_HOLDS = "logins, Claude memory and sessions, settings, installed tools";

/** What recreating a project's container (on another image) keeps, and what it resets */
export const RECREATING = {
  kept: `the project folder, ~ (${HOME_HOLDS})`,
  reset: "everything else in the container, such as system packages",
};

/** The command that moves a container from before project homes to one (orca-migrate.sh) */
export const migrateCommand = (folder: string | null) => `~/orca/orca-migrate.sh ${folder ?? "<folder>"}`;
