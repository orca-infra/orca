// Everything orca keeps on the Mac, under ~/.orca (ORCA_DIR): plain files a person can read and
// remove. Every path is made here and nowhere else.
import { join } from "node:path";
import { type Places } from "./context";

/** orca's settings: ports, terminal, box settings defaults, features to leave out */
export const configFile = (ctx: Places) => join(ctx.orcaDir, "config.json");
/** The dashboard's (orca serve) token; kept out of containers */
export const serveTokenFile = (ctx: Places) => join(ctx.orcaDir, "serve-token");
/** What the interactive picker and questions log while they run */
export const uiLogFile = (ctx: Places) => join(ctx.orcaDir, "logs", "ui.log");

/** One folder per project: its record */
/** orca's overall log, of what concerns more than one project (Docker itself, the proxy, images) */
export const logFile = (ctx: Places) => join(ctx.orcaDir, "logs", "orca.log");
/** A project's own log, of its container and network; it goes with the project's record */
export const projectLogFile = (ctx: Places, project: string) => join(recordDir(ctx, project), "orca.log");

export const projectsDir = (ctx: Places) => join(ctx.orcaDir, "projects");
export const recordDir = (ctx: Places, project: string) => join(projectsDir(ctx), project);
/** What a project's home holds, as orca says it (so what deleting it takes) */
export const HOME_HOLDS = "logins, Claude memory and sessions, settings, installed tools";
/** The project's home, mounted as ~: logins, Claude's memory and sessions, installed tools */
export const homeDir = (ctx: Places, project: string) => join(recordDir(ctx, project), "home");
/** The folder mounted as /workspace, one line */
export const projectPathFile = (ctx: Places, project: string) => join(recordDir(ctx, project), "project-path");
/** The code of a project made with orca new, when it has no folder of its own */
export const ownWorkspaceDir = (ctx: Places, project: string) => join(recordDir(ctx, project), "workspace");
/** Its forwarded ports, and the extra addresses each has */
export const forwardsFile = (ctx: Places, project: string) => join(recordDir(ctx, project), "forwards");
/** Its memory and CPUs, when it has its own (orca settings) */
export const boxSettingsFile = (ctx: Places, project: string) => join(recordDir(ctx, project), "box-settings.json");
/** What orca last said about the user's own workspace file, so it says it once */
export const workspaceNoticeFile = (ctx: Places, project: string) => join(recordDir(ctx, project), "workspace-file-notice");
/** Written by orca-migrate.sh once the home it copied from an older container checks out */
export const migratedFile = (ctx: Places, project: string) => join(recordDir(ctx, project), "migrated-from");

/** The forwards proxy's config, mounted into it, and the certificate authority's certificate */
export const proxyDir = (ctx: Places) => join(ctx.orcaDir, "proxy");
export const proxyConfigFile = (ctx: Places) => join(proxyDir(ctx), "Caddyfile");
export const caFile = (ctx: Places) => join(proxyDir(ctx), "orca-ca.crt");
