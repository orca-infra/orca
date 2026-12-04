// What orca did, kept on the Mac so a failure can be traced afterwards: one line per event, in
// the project's own log when it concerns one project's container or network, else in the overall
// log. Only events from the list below are written, and each says exactly what it records:
// orca's own actions and Docker's answers, never what runs inside a container, its output, its
// ports or their traffic, and no words from Docker (its errors can repeat a container's command,
// or a port): those are shown when they happen.
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { Places } from "./context";
import { logFile, projectLogFile, recordDir } from "./state";
import { projectsNamed } from "./names";

export type LogEvent =
  /** An orca command ran: its name only (its arguments may hold paths or URLs), and how it ended */
  | { kind: "command"; command: string; ended: "ok" | "failed" }
  /** A docker call orca made that had to succeed, when it changed something or failed: its subcommand, the orca container or network it's for, how it ended and how long it took. Never what Docker said: its errors can repeat what runs in a container, or a port */
  | { kind: "docker"; sub: string; target: string | null; code: number; ms: number }
  /** The same, for a podman call orca makes where Podman's own command is the documented way (runtimes/podman.ts) */
  | { kind: "podman"; sub: string; target: string | null; code: number; ms: number }
  /** A readiness check of a running container: whether Docker could run a command in it, and which of the folders it mounts weren't there */
  | { kind: "ready"; target: string; ran: boolean; missing: string[] }
  /** What a run of orca doctor's checks found: each check's state, the project it's about, and its number where it has one */
  | { kind: "health"; checks: { check: string; project: string | null; status: "pass" | "warn" | "fail" | "not checked"; observed: number | null }[] };

/** Each kind as one line; adding a kind means adding its line here */
const LINES: { [K in LogEvent["kind"]]: (e: Extract<LogEvent, { kind: K }>) => string } = {
  command: (e) => `orca ${e.command} ${e.ended}`,
  docker: (e) => `docker ${e.sub}${e.target ? ` ${e.target}` : ""} exit ${e.code} ${e.ms}ms`,
  podman: (e) => `podman ${e.sub}${e.target ? ` ${e.target}` : ""} exit ${e.code} ${e.ms}ms`,
  ready: (e) => `ready ${e.target}: ${!e.ran ? "docker couldn't run a command in it" : e.missing.length ? `missing ${e.missing.join(", ")}` : "ok"}`,
  health: (e) => `health ${e.checks.map((c) => `${c.check}${c.project ? `[${c.project}]` : ""}=${c.status.replace(" ", "-")}${c.observed === null ? "" : `(${c.observed})`}`).join(" ")}`,
};

/** Each log is kept to two files of this size, the newest and the one before */
const MAX_BYTES = 1_000_000;

/** A logger writing to orca's logs under `places` */
export const fileLog = (places: Places) => (e: LogEvent) => {
  try {
    const project = "target" in e && e.target ? projectOf(places, e.target) : null;
    const file = project ? projectLogFile(places, project) : logFile(places);
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`);
    appendFileSync(file, `${new Date().toISOString()} ${(LINES[e.kind] as (e: LogEvent) => string)(e)}\n`);
  } catch {
    // A log that can't be written never stops orca
  }
};

/** The project a container or network is for, when it has a record; else none */
const projectOf = (places: Places, name: string) => projectsNamed(name).find((p) => existsSync(recordDir(places, p))) ?? null;
