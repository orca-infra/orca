// The box interface: everything orca asks of what runs its boxes, in orca's terms. Each runtime is
// an adapter to it (runtimes/), an entry in RUNTIMES; code above them never builds a runtime's
// commands, so a runtime of another kind (a VM over SSH, a sandbox product) is another adapter.
// Only what orca uses today is here.
import type { Resources } from "./box-settings";
import type { InContainer } from "./in-container";
import type { RuntimeId, RuntimeLimit } from "./shared/kinds";

/** A box's container, as orca sees it */
export type Container = {
  name: string;
  running: boolean;
  startedAt: number; // ms since epoch, 0 if never started
  image: string; // image id
  labels: Record<string, string>;
  workspace: string | null; // host folder mounted at /workspace
  home: string | null; // host folder mounted at /home/node
  networks: string[];
  /** Its resources: memory in bytes and CPUs, 0 for no limit */
  memory: number;
  cpus: number;
  /** A process in it was killed for lack of memory since it last started (the runtime's own flag) */
  oomKilled: boolean;
};

/** What a project's container is made with (container-spec.ts says what each part is for) */
export type BoxSpec = {
  container: string;
  project: string;
  image: string;
  folder: string;
  home: string;
  network: string | null;
  resources: Resources;
};

/** What ran in a box: its exit code and output, and, when it failed or didn't run, what was said about it */
export type Ran = { code: number; stdout: string; said: string };

/** Whether the engine answers, and what it says it has */
export type Engine = { answers: boolean; version: string | null; memory: number | null; cpus: number | null };

/** The state of what holds the engine (Docker Desktop's, a Podman machine's), in its own words; null where there's none to ask */
export type HolderState = { runtime: RuntimeId; state: string } | null;

/** How many files the Mac's file sharing has open, and macOS's per-process maximum; or why it can't be counted */
export type OpenFiles = { process: string; count: number; max: number | null } | { unknown: string };

/** An image, as orca reads it */
export type ImageInfo = { id: string; created: string; labels: Record<string, string> };

/** A long-running helper container of orca's own (the forwards proxy): ports on the Mac's loopback, folders and volumes, labels as key=value */
export type Service = { name: string; labels: string[]; ports: { mac: number; inner: number }[]; mounts: { source: string; target: string; readOnly?: boolean }[]; image: string };

/** A plain container (orca fallback): kept by name, or removed when it exits; folders from the Mac; its command */
export type Plain = { name: string | null; mounts: { source: string; target: string }[]; image: string; command: string[] };

/** A file in a box's home */
export type HomeFile = { name: string; modified: number; size: number };

export interface Boxes {
  /** Which runtime this is (runtimes/ lists them) */
  readonly runtime: RuntimeId;
  /** Its name: Docker Desktop, Podman */
  readonly name: string;
  /** Its engine's name, as the command line says it: Docker, Podman */
  readonly engine: string;
  /** The command a person types for it, for commands orca prints to paste */
  readonly command: string;

  // Boxes
  list(): Promise<Container[]>;
  /** Makes a project's container: stopped, or running in the background (with `main` as its main process, on a terminal of its own) */
  make(b: BoxSpec, how: "stopped" | "background", main?: string[]): Promise<void>;
  /** Makes and runs a project's container attached to this window, `main` as its main process; its exit code */
  makeHere(b: BoxSpec, main: string[]): Promise<number>;
  start(container: string): Promise<void>;
  stop(container: string): Promise<void>;
  /** Removes a container; `force` removes it running */
  remove(container: string, opts?: { force?: boolean }): Promise<void>;
  /** Changes a container's memory and CPUs, running or not */
  setResources(container: string, r: Resources): Promise<void>;

  // In a box
  /** Runs one of orca's commands in a running container (in-container.ts); never throws */
  run(container: string, c: InContainer): Promise<Ran>;
  /** The same, for a command that must succeed; its output */
  runOrFail(container: string, c: InContainer): Promise<string>;
  /** Attaches this window to a terminal (tmux) in it, by name, made (running `command`) if need be; its exit code */
  terminal(container: string, name: string, command?: string[]): Promise<number>;
  /** A shell (or `command`) in it, attached to this window */
  shell(container: string, command?: string[]): Promise<number>;
  /** Starts it attached to its main process, in this window */
  resume(container: string): Promise<number>;
  /** A project's home, read: the files in one of its folders (none when it isn't there), and the start or end of a file; paths are within the home */
  home: {
    list(project: string, folder: string): Promise<HomeFile[]>;
    read(project: string, file: string, part: { from: "start" | "end"; bytes: number }): Promise<string>;
  };

  // The engine: whether it answers, its activity and resources
  /** Throws, saying why and what to do, unless the engine answers */
  ensure(): Promise<void>;
  holder(): Promise<HolderState>;
  engineFacts(): Promise<Engine>;
  /** What the engine has in all, shared by every container */
  total(): Promise<Resources | null>;
  /** Memory each running container uses now, as the runtime reports it (e.g. "2.1GiB") */
  memoryUse(): Promise<{ container: string; used: string }[]>;
  memoryUsed(container: string): Promise<string | null>;
  /** The Mac's file sharing's open files, where this runtime's file sharing is one orca knows to count; null otherwise */
  openFiles(): Promise<OpenFiles | null>;
  /** Commands it needs on the Mac that aren't installed */
  missingCommands(): Promise<string[]>;
  /** For a version of its engine older than orca supports: the oldest it supports, and what orca relies on that isn't known to hold there; null when supported */
  support(version: string): { minimum: string; notHeld: RuntimeLimit[] } | null;
  /** Whether it can publish a port below 1024 on the Mac */
  lowPorts(): Promise<boolean>;

  // Images
  /** Downloads an image, its progress in this window; its exit code */
  pull(ref: string): Promise<number>;
  tag(image: string, name: string): Promise<void>;
  image(ref: string): Promise<ImageInfo | null>;

  // Networks: each project's own, which only the proxy also joins
  hasNetwork(name: string): Promise<boolean>;
  makeNetwork(name: string, label: string): Promise<void>;
  removeNetwork(name: string): Promise<void>;
  /** The networks with a label, and their subnets */
  networks(labelKey: string): Promise<{ name: string; subnets: string[] }[]>;
  connect(network: string, container: string): Promise<void>;
  disconnect(network: string, container: string): Promise<void>;

  // orca's own helpers, and plain containers
  /** Makes and runs a service in the background; never throws */
  makeService(s: Service): Promise<Ran>;
  /** Runs a plain container attached to this window, or (background) its shell in the background */
  plain(p: Plain, how: "here"): Promise<number>;
  plain(p: Plain, how: "background"): Promise<void>;
  /** The command that runs a plain container, to paste */
  plainCommand(p: Plain): string;
}
