import type { Boxes } from "./boxes";
import type { Result } from "./docker";
import type { LogEvent } from "./log";
import type { Warning } from "./shared/kinds";

/**
 * What only the command line warns of: from commands the dashboard never runs (orca image,
 * orca self, orca serve, and a terminal in a container from before terminals, which orca up
 * refuses). Worded only there (ui/words.ts); the dashboard is sent only shared Warnings.
 */
export type CliWarning =
  | { kind: "container-without-terminals"; project: string }
  /** What's published couldn't be read, from where */
  | { kind: "published-unread"; from: string }
  /** orca image use couldn't remake a project's container: the failure's own words */
  | { kind: "not-remade"; project: string; error: string; fix?: string }
  | { kind: "no-browser" };
const CLI_ONLY: Record<CliWarning["kind"], true> = { "container-without-terminals": true, "published-unread": true, "not-remade": true, "no-browser": true };
/** Whether a warning is one only the command line gives */
export const cliOnly = (w: Warning | CliWarning): w is CliWarning => w.kind in CLI_ONLY;

/** One answer to a question asked with `choose`: what it shows, and what choosing it returns. */
export type Option = { label: string; value: string };

/**
 * Everything outside the code, in parts, so a function takes only the parts it uses and its
 * signature shows what it can reach. Commands, the server and the UI take the whole Context;
 * code below them takes parts (and never Console: only commands talk to the user). Tests replace any of it.
 */
export type Context = Runtime & Console & Mac & Web & Places;

/** What runs the boxes, through the box interface (boxes.ts); and orca's log of what it did (log.ts) */
export type Runtime = { boxes: Boxes; log: (e: LogEvent) => void };

/** Where things are on the Mac */
export type Places = {
  /** ~/.orca on the Mac (ORCA_DIR overrides it) */
  orcaDir: string;
  /** The user's home on the Mac, for showing paths as ~/... */
  home: string;
};

/**
 * The person at the terminal: what orca tells them, and asking them. A command's outcome isn't
 * said: the command returns it, a fact (shared/kinds.ts), and whoever ran it words it (the entry
 * point prints it; the dashboard's server sends it, and the page words it), so every command
 * that changes something has one.
 */
export type Console = {
  /** Context for whoever is at this terminal, as the command goes (none: a blank line); the dashboard doesn't show it */
  say: (line?: string) => void;
  /** Something the user should know even though it worked, as a fact; the command line words it, and the dashboard too when it's a shared Warning */
  warn: (w: Warning | CliWarning) => void;
  /** Asks a question on the terminal; null when there's no terminal to ask on. */
  ask: ((question: string) => Promise<string>) | null;
  /** Asks a question answered with the arrow keys; resolves to the chosen value, or null if the user quit. Null when there's no terminal. */
  choose: ((question: string, options: Option[]) => Promise<string | null>) | null;
  color: boolean;
};

/** The Mac itself: its programs, windows, hostnames and ports */
export type Mac = {
  /** Starts a program on the Mac without waiting for it (e.g. a terminal window) */
  launch: (argv: string[]) => Promise<void>;
  /** Runs a program on the Mac and captures its output (e.g. git config, for a new home) */
  host: (argv: string[]) => Promise<Result>;
  /** A hostname's addresses, looked up on the Mac as a browser there would; none if it doesn't resolve */
  lookup: (hostname: string) => Promise<string[]>;
  /** Whether a port on the Mac's 127.0.0.1 is free to publish: false only when something listens on it */
  portFree: (port: number) => Promise<boolean>;
};

/** The web, for what's published on GitHub (images, orca's builds) */
export type Web = {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
};

/** Shows a host path the way the user would type it. */
export function tilde(ctx: Places, path: string): string {
  return path === ctx.home || path.startsWith(ctx.home + "/") ? "~" + path.slice(ctx.home.length) : path;
}
