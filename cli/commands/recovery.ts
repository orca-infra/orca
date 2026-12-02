import { tilde, type Places } from "../context";
import { logFile, projectLogFile } from "../state";

/**
 * What to try, in order, when orca's own machinery (Docker, a container) fails rather than the
 * request: restart the layer that's down, then refresh, then go back or work around it. Shown
 * after such a failure, on the command line and the dashboard, and in orca --help.
 */
export const recovery = (ctx: Places): string[] => [
  "To get going again, in order:",
  "  1. Restart what's down: orca status says which (Docker Desktop, its file sharing, the proxy, a container) and how; for file sharing, freeing its open files comes before restarting Docker Desktop",
  "  2. Refresh: orca update, then orca start --fresh in the project's folder (keeps the folder and the home)",
  "  3. Go back, or around: orca image use previous · orca self use previous · orca fallback (a plain container; open orca's own code in one to debug it)",
  `What happened: ${logsAt(ctx)}`,
];

/** Where orca's logs are, as the user would type them */
export const logsAt = (ctx: Places) => `${tilde(ctx, logFile(ctx))}, and each project's ${tilde(ctx, projectLogFile(ctx, "<project>"))}`;
