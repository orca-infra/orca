// The box interface over Docker's API, through the docker command: what Docker Desktop and Podman
// (which serves the same API) share. Each of them is an entry (runtimes/index.ts) giving what's
// its own: where its engine is, what holds it, what it says when it isn't there.
import type { Boxes, Container, HolderState, OpenFiles, Plain, Ran } from "../boxes";
import type { Resources } from "../box-settings";
import type { Places } from "../context";
import { features, HOME, WORKSPACE } from "../container-spec";
import { attach, docker, dockerSaid, probe, type Docker, type DockerEngine, type Result } from "../docker";
import type { LogEvent } from "../log";
import type { OrcaError } from "../errors";
import { label } from "../names";
import type { RuntimeId } from "../shared/kinds";
import type { Boxes as BoxesOf } from "../boxes";
import { homeFiles } from "./home-files";

/** What an adapter is given: the docker command (a fake in tests), a way to run programs on the Mac, orca's log, and where things are on the Mac */
export type Deps = {
  cli: Docker;
  host: (argv: string[]) => Promise<Result>;
  log: (e: LogEvent) => void;
  places: Places;
  platform: NodeJS.Platform;
};

/** What a runtime that serves Docker's API has of its own */
export type EngineFacts = {
  runtime: RuntimeId;
  name: string;
  missingCommands: BoxesOf["missingCommands"];
  /** `ask` asks the docker command */
  limits: (ask: (args: string[]) => Promise<Result>) => ReturnType<BoxesOf["limits"]>;
  engine: string;
  command: string;
  /** The docker command, pointed at this engine */
  cli: Docker;
  notInstalled: DockerEngine["notInstalled"];
  down: DockerEngine["down"];
  /** What holds the engine, and its state; `ask` asks the docker command */
  holder: (ask: (args: string[]) => Promise<Result>) => Promise<HolderState>;
  openFiles: () => Promise<OpenFiles | null>;
  lowPorts: () => Promise<boolean>;
  /** Whether it takes a variable passed by name (-e NAME) that isn't set here; if not, only one that is set is passed */
  unsetEnv: boolean;
  /** What a project's network needs beyond Docker's defaults, so containers on different ones can't reach each other */
  networkOptions: (ask: (args: string[]) => Promise<Result>) => Promise<string[]>;
  /** Why it can't change an existing container's memory and CPUs so they last, if it can't; `ask` asks the docker command */
  cantUpdate: (ask: (args: string[]) => Promise<Result>) => Promise<OrcaError | null>;
  /** Changes them its own way, where the docker command's way doesn't do it all */
  update?: (container: string, r: Resources) => Promise<void>;
  /** Refuses, saying why, folders from the Mac it can't give a container */
  checkFolders: (folders: string[]) => Promise<void>;
};

type Inspected = {
  Name: string;
  State: { Running: boolean; StartedAt: string; OOMKilled?: boolean };
  Image: string;
  Config: { Labels: Record<string, string> | null };
  Mounts: { Source: string; Destination: string }[];
  NetworkSettings?: { Networks?: Record<string, unknown> | null };
  HostConfig?: { Memory?: number; NanoCpus?: number };
};

/** What `docker inspect` says about a container, reduced to what orca uses */
export function parseContainer(c: Inspected): Container {
  // Docker Desktop sometimes reports Mac folders from inside its VM, as /host_mnt/Users/…
  const mount = (dest: string) => c.Mounts.find((m) => m.Destination === dest)?.Source.replace(/^\/host_mnt(?=\/)/, "") ?? null;
  const started = Date.parse(c.State.StartedAt);
  return {
    name: c.Name.replace(/^\//, ""),
    running: c.State.Running,
    startedAt: Number.isNaN(started) || started < 0 ? 0 : started,
    image: c.Image,
    labels: c.Config.Labels ?? {},
    workspace: mount(WORKSPACE),
    home: mount(HOME),
    networks: Object.keys(c.NetworkSettings?.Networks ?? {}),
    memory: c.HostConfig?.Memory ?? 0,
    cpus: (c.HostConfig?.NanoCpus ?? 0) / 1e9,
    oomKilled: c.State.OOMKilled === true,
  };
}

/** Giving a container its resources, for run and update. Swap is twice the memory, Docker's own default */
export const resourceArgs = (r: Resources) => [`--memory=${r.memory}`, `--memory-swap=${r.memory * 2}`, `--cpus=${r.cpus}`];

/** A command line as a shell takes it, to paste */
const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

export function dockerEngine(f: EngineFacts, d: Deps): Boxes {
  const e: DockerEngine = { cli: f.cli, log: d.log, notInstalled: f.notInstalled, down: f.down };
  const must = (args: string[]) => docker(e, args);
  const ask = (args: string[]) => probe(e, args);
  const here = (args: string[]) => attach(e, args);
  const ran = (r: Result): Ran => ({ code: r.code, stdout: r.stdout, said: dockerSaid(r) });

  /** run/create arguments for a project's container: its name and project, then the every-time features, then its image */
  const made = async (b: Parameters<Boxes["make"]>[0]) => {
    const x = features(b);
    await f.checkFolders(x.mounts.map((m) => m.source));
    return [
      "--name", b.container,
      "--label", label("project", b.project),
      ...x.mounts.flatMap((m) => ["-v", `${m.source}:${m.target}`]),
      ...(x.network ? ["--network", x.network] : []),
      ...resourceArgs(x.resources),
      "--tmpfs", `${x.scratch}:mode=1777`,
      ...x.env.flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      b.image,
    ];
  };

  const plainArgs = (p: Plain) => ["-it", ...(p.name ? ["--name", p.name] : ["--rm"]), ...p.mounts.flatMap((m) => ["-v", `${m.source}:${m.target}`]), p.image, ...p.command];

  function plain(p: Plain, how: "here"): Promise<number>;
  function plain(p: Plain, how: "background"): Promise<void>;
  async function plain(p: Plain, how: "here" | "background"): Promise<number | void> {
    await f.checkFolders(p.mounts.map((m) => m.source));
    if (how === "here") return here(["run", ...plainArgs(p)]);
    await must(["run", "-d", ...plainArgs(p)]);
  }

  return {
    runtime: f.runtime,
    name: f.name,
    engine: f.engine,
    missingCommands: f.missingCommands,
    limits: () => f.limits(ask),
    command: f.command,

    async list() {
      const ids = await must(["ps", "-a", "-q"]);
      const list = ids.split("\n").filter(Boolean);
      if (list.length === 0) return [];
      return (JSON.parse(await must(["inspect", ...list])) as Inspected[]).map(parseContainer);
    },
    async make(b, how, main) {
      const args = await made(b);
      if (how === "stopped") return void (await must(["create", ...args]));
      await must(main ? ["run", "-d", "-it", ...args, ...main] : ["run", "-d", ...args]);
    },
    makeHere: async (b, main) => here(["run", "-it", ...(await made(b)), ...main]),
    start: async (c) => void (await must(["start", c])),
    stop: async (c) => void (await must(["stop", c])),
    remove: async (c, opts) => void (await must(["rm", ...(opts?.force ? ["-f"] : []), c])),
    async setResources(c, r) {
      const cant = await f.cantUpdate(ask);
      if (cant) throw cant;
      if (f.update) await f.update(c, r);
      else await must(["update", ...resourceArgs(r), c]);
    },

    run: async (c, x) => ran(await ask(["exec", c, ...x.args])),
    runOrFail: (c, x) => must(["exec", c, ...x.args]),
    terminal(c, name, command) {
      // A terminal type every modern terminal handles, rather than the Mac's own, which the
      // container may not know (e.g. Ghostty's) or may be unusable (CI); COLORTERM for full color
      const colorterm = f.unsetEnv || process.env.COLORTERM !== undefined ? ["-e", "COLORTERM"] : [];
      const exec = ["exec", "-it", "-e", "TERM=xterm-256color", ...colorterm, c, "tmux"];
      return here(command?.length ? [...exec, "new-session", "-s", name, "--", ...command] : [...exec, "new-session", "-A", "-s", name]);
    },
    shell: (c, command) => here(["exec", "-it", c, ...(command?.length ? command : ["bash"])]),
    resume: (c) => here(["start", "-ai", c]),
    // Its home is a folder on this Mac
    home: homeFiles(d.places),

    ensure: async () => void (await must(["version"])),
    holder: () => f.holder(ask),
    async engineFacts() {
      const r = await ask(["info", "--format", "{{json .}}"]);
      if (r.code !== 0) return { answers: false, version: null, memory: null, cpus: null };
      try {
        const i = JSON.parse(r.stdout) as { ServerVersion?: string; MemTotal?: number; NCPU?: number };
        return { answers: true, version: i.ServerVersion ?? null, memory: i.MemTotal ?? null, cpus: i.NCPU ?? null };
      } catch {
        return { answers: true, version: null, memory: null, cpus: null };
      }
    },
    async total() {
      const r = await ask(["info", "--format", "{{.MemTotal}} {{.NCPU}}"]);
      const [memory, cpus] = r.stdout.trim().split(" ").map(Number);
      return r.code === 0 && memory > 0 && cpus > 0 ? { memory, cpus } : null;
    },
    async memoryUse() {
      const r = await ask(["stats", "--no-stream", "--format", "{{.Name}}\t{{.MemUsage}}"]);
      if (r.code !== 0) return [];
      return r.stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [container, usage] = line.split("\t");
          return { container, used: usage?.split("/")[0].trim() ?? "" };
        });
    },
    async memoryUsed(c) {
      const r = await ask(["stats", "--no-stream", "--format", "{{.MemUsage}}", c]);
      return r.code === 0 ? r.stdout.split("/")[0].trim() || null : null;
    },
    openFiles: f.openFiles,
    lowPorts: f.lowPorts,

    pull: (ref) => here(["pull", ref]),
    tag: async (image, name) => void (await must(["tag", image, name])),
    async image(ref) {
      const r = await ask(["image", "inspect", ref]);
      if (r.code !== 0) return null;
      const [img] = JSON.parse(r.stdout) as { Id: string; Created: string; Config?: { Labels?: Record<string, string> | null } }[];
      return { id: img.Id, created: img.Created, labels: img.Config?.Labels ?? {} };
    },

    hasNetwork: async (n) => (await ask(["network", "inspect", n])).code === 0,
    makeNetwork: async (n, l) => void (await must(["network", "create", "--label", l, ...(await f.networkOptions(ask)), n])),
    removeNetwork: async (n) => void (await must(["network", "rm", n])),
    async networks(key) {
      const names = (await must(["network", "ls", "--filter", `label=${key}`, "--format", "{{.Name}}"])).split("\n").filter(Boolean);
      if (names.length === 0) return [];
      const nets = JSON.parse(await must(["network", "inspect", ...names])) as { Name: string; IPAM: { Config: { Subnet?: string }[] | null } }[];
      return nets.map((n) => ({ name: n.Name, subnets: (n.IPAM.Config ?? []).flatMap((c) => (c.Subnet ? [c.Subnet] : [])) }));
    },
    connect: async (n, c) => void (await must(["network", "connect", n, c])),
    disconnect: async (n, c) => void (await must(["network", "disconnect", n, c])),

    makeService: async (s) =>
      ran(
        await ask([
          "run", "-d",
          "--name", s.name,
          ...s.labels.flatMap((l) => ["--label", l]),
          ...s.ports.flatMap((p) => ["-p", `127.0.0.1:${p.mac}:${p.inner}`]),
          ...s.mounts.flatMap((m) => ["-v", `${m.source}:${m.target}${m.readOnly ? ":ro" : ""}`]),
          s.image,
        ]),
      ),
    plain,
    plainCommand: (p) => `${f.command} ${["run", ...plainArgs(p)].map(quote).join(" ")}`,
  };
}
