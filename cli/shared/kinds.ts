// What orca tells the user, as facts: every outcome, warning and doctor's finding is a kind and
// its data, listed here once. No wording: the command line (cli/ui/words.ts) and the dashboard
// (cli/web/lib/words.tsx) each word every kind their own way, in a record over these kinds, so
// the compiler refuses a kind left unworded on either side. Types only, like the rest of shared/.
// Paths in them are as the user would type them (~/...); memory is in bytes.

/** A container's memory (bytes) and CPUs */
export type Resources = { memory: number; cpus: number };
/** Where a box setting comes from */
export type SettingSource = "project" | "defaults" | "orca";

/** What changing a project's box settings did: it has them now (was: what it had, null if it had them already), or gets them when its container is made */
export type Applied = { kind: "resources-set"; project: string; resources: Resources; was: Resources | null } | { kind: "resources-when-made"; project: string; resources: Resources };

/** What a command the dashboard runs did: its outcome */
export type Outcome =
  // orca up
  | { kind: "up"; project: string }
  // orca stop
  | { kind: "stopped"; project: string }
  | { kind: "not-running"; project: string }
  /** The user at the terminal said no */
  | { kind: "not-stopped"; project: string }
  // orca settings
  | { kind: "settings"; project: string; resources: Resources; from: { memory: SettingSource; cpus: SettingSource }; used: string | null }
  | Applied
  /** The defaults, and what each project that follows them got when they changed */
  | { kind: "defaults"; resources: Resources; followed: Applied[] }
  // orca forward
  /** url: its usual address, when the port is newly forwarded; extra: the address added for it */
  | { kind: "forwarded"; project: string; port: number; url: string | null; extra: string | null }
  | { kind: "already-forwarded"; project: string; port: number; url: string }
  | { kind: "url-removed"; project: string; url: string; port: number; still: string }
  | { kind: "no-forward-at"; project: string; url: string }
  /** proxyStopped: that was the last forward, so the proxy stopped */
  | { kind: "forward-removed"; project: string; port: number; urls: string[]; proxyStopped: boolean }
  | { kind: "no-forward-for"; project: string; port: number }
  | { kind: "forwards"; project: string; forwards: { port: number; url: string; urls: string[] }[] }
  // orca delete
  | { kind: "deleted"; project: string }
  /** home: it has a home, kept without --home */
  | { kind: "nothing-to-delete"; project: string; home: boolean }
  | { kind: "not-deleted"; project: string }
  // The dashboard's own, each opening a terminal window on the Mac
  | { kind: "opening-new-project"; folder: string }
  | { kind: "resuming-session"; project: string }
  | { kind: "attaching-terminal"; project: string; terminal: string }
  | { kind: "opening-terminal"; project: string }
  | { kind: "recreating"; project: string };

/** Something to know even though it worked, from the commands the dashboard runs (those only the command line runs warn in cli/context.ts's CliWarning) */
export type Warning =
  | { kind: "memory-over-docker"; docker: number; runtime: RuntimeId }
  | { kind: "forward-not-running"; project: string }
  /** host doesn't point at this Mac, so url won't open here */
  | { kind: "host-elsewhere"; host: string; url: string }
  /** orca delete --home left the project's code, in folder */
  | { kind: "code-kept"; folder: string }
  /** generation: the older orca's (compat.ts), supported until `until` */
  | { kind: "older-container"; project: string; container: string; folder: string; generation: string; until: string }
  /** The container's image and the current one, by when each was built (null when that doesn't tell them apart) */
  | { kind: "image-outdated"; project: string; folder: string; built: { container: string; current: string } | null }
  | { kind: "image-without-terminals" }
  /** The user's own workspace file, left as it is: the repos it doesn't list, and those it lists that aren't there */
  | { kind: "workspace-file-yours"; file: string; missing: string[]; notThere: string[] }
  /** An optional step failed (failed: what, as the step says it; error, fix: the failure's own) … */
  | { kind: "step-failed"; failed: string; error: string; fix?: string }
  /** … and what going on without it means */
  | { kind: "step-skipped"; skipping: string };

/** What runs the boxes on this Mac (cli/runtimes/ has each) */
export type RuntimeId = "docker-desktop" | "podman";

/** What orca relies on a runtime for, that an older version of it isn't known to give */
export type RuntimeLimit = "networks-apart" | "live-resources" | "default-network-apart" | "holder-state";

/** What a runtime's version doesn't give that orca relies on, each with the version that does (oldest first); and whether the version is one orca supports at all */
export type RuntimeLimits = { version: string; minimum: string; supported: boolean; notHeld: { limit: RuntimeLimit; from: string }[] };

/** orca doctor's checks, by their names in `orca doctor --json` (the draft's "component:measurement"), lowest layer first */
export type CheckName = "docker-desktop:status" | "podman:machine" | "podman:docker-command" | "docker:engine" | "runtime:version" | "file-sharing:open-files" | "file-sharing:folders" | "container:ready" | "memory:utilization" | "memory:oom-killed" | "proxy:running";

/** What a container lacks for a terminal: the runtime couldn't run a command in it (what it said), or folders orca mounts aren't there (where they are on the Mac) */
export type Unready = { ran: false; said: string } | { ran: true; missing: { target: string; source: string }[] };

/**
 * What one of the doctor's checks found. Names only orca knows come with it: the command that
 * frees file sharing's open files (`free`, which names orca's image), the proxy's container;
 * and, where the way to fix it is the runtime's, which runtime it is.
 */
export type Finding =
  /** Docker Desktop's state, as it says it */
  | { kind: "desktop"; state: string }
  /** A Podman machine's state, as it says it */
  | { kind: "machine"; state: string }
  | { kind: "engine-down"; runtime: RuntimeId }
  /** A command the runtime needs (orca talks to Podman through docker), there or not */
  | { kind: "command-missing"; command: string; runtime: RuntimeId }
  | { kind: "command-present"; command: string }
  /** What orca relies on that the runtime's version doesn't give (and whether orca supports that version at all) */
  | ({ kind: "runtime-limits"; runtime: RuntimeId } & RuntimeLimits)
  | { kind: "engine"; runtime: RuntimeId; version: string | null; memory: number | null; cpus: number | null }
  | { kind: "open-files-uncounted"; reason: string; free: string }
  /** How many files file sharing (process) has open, of macOS's maximum per process */
  | { kind: "open-files"; process: string; count: number; max: number | null; free: string }
  /** No running container has its folders: file sharing itself (free: how to free its open files, where that's known) */
  | { kind: "folders-missing"; projects: string[]; free: string | null; runtime: RuntimeId }
  /** Of the running containers, how many were asked and answered, and in how many folders were missing */
  | { kind: "folders"; running: number; asked: number; missing: number }
  | { kind: "container-unready"; project: string; problem: Unready; runtime: RuntimeId }
  | { kind: "container-ready"; project: string }
  /** What every running container (orca's and any others) uses, of what Docker has */
  | { kind: "memory"; containers: number; used: number; total: number | null }
  /** Linux killed a process in its container for lack of memory: since it started (running), or during its last run */
  | { kind: "oom-killed"; project: string; running: boolean; runtime: RuntimeId }
  | { kind: "proxy-unneeded" }
  | { kind: "proxy-running" }
  /** The proxy (its container's name) isn't running */
  | { kind: "proxy-down"; proxy: string; runtime: RuntimeId }
  /** Not checked, as the check it needs (below) isn't working */
  | { kind: "not-checked"; below: CheckName };

/** A record that words every kind of T: the compiler refuses one left out */
export type Wording<T extends { kind: string }, R> = { [K in T["kind"]]: (x: Extract<T, { kind: K }>) => R };
