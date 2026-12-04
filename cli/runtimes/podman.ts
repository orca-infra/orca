// Podman: a second runtime, free and open source. orca keeps the docker command and points it at
// Podman's Docker-compatible API, on the socket Podman says it serves (never the user's default
// Docker context). On a Mac the engine runs in a Podman machine (a VM), which shares only the
// folders it was made with (the user's home by default), and runs containers rootless, so they can't publish ports
// below 1024. Each is said plainly here when it's what stands in the way.
import { OrcaError } from "../errors";
import { dockerEngine, resourceArgs, type Deps } from "./engine";
import type { RuntimeLimit } from "../shared/kinds";
import { older } from "./versions";

/** The oldest Podman orca supports, and from which version each thing orca relies on holds (RUNTIMES.md) */
const MINIMUM = "5.0";
const FROM: Record<Exclude<RuntimeLimit, "holder-state">, string> = {
  // Seen lost on 4.9.3 after a restart (no upstream issue); held on 5.7 in CI
  "networks-apart": "5.0",
  // podman update's changes persist across restarts (release notes, 5.1.0)
  "live-resources": "5.1",
  // isolate=strict, which also walls off Podman's own default network (podman-network-create; Netavark 2, Podman 6)
  "default-network-apart": "6.0",
};

const INSTALL = "Install Podman: https://podman.io/docs/installation, or go back to Docker Desktop: remove \"runtime\" from ~/.orca/config.json";

export function podman(d: Deps) {
  const mac = d.platform === "darwin";
  // The engine's version, as its API says it: asked once it answers
  let version: string | undefined;
  const engineVersion = async (ask: (args: string[]) => Promise<{ code: number; stdout: string }>) => {
    if (version === undefined) {
      const r = await ask(["version", "--format", "{{.Server.Version}}"]);
      if (r.code === 0 && r.stdout.trim()) version = r.stdout.trim();
    }
    return version ?? null;
  };
  const podmanSays = (args: string[]) => d.host(["podman", ...args]);
  /** One line of what podman printed, or null when it failed or printed nothing */
  const line = async (args: string[]) => {
    const r = await podmanSays(args);
    return r.code === 0 ? (r.stdout.split("\n").map((l) => l.trim()).find(Boolean) ?? null) : null;
  };

  // Where its API is, asked once: the machine's socket on a Mac, the user's own socket elsewhere
  let socket: Promise<{ host: string } | { said: string; code: number }> | undefined;
  const reach = () =>
    (socket ??= (async () => {
      const r = await podmanSays(mac ? ["machine", "inspect", "--format", "{{.ConnectionInfo.PodmanSocket.Path}}"] : ["info", "--format", "{{.Host.RemoteSocket.Path}}"]);
      if (r.code === 127) return { said: "podman: command not found", code: 127 };
      const path = r.code === 0 ? r.stdout.split("\n").map((l) => l.trim()).find(Boolean) : undefined;
      if (!path) return { said: (r.stderr.trim() || "Podman didn't say where its API is").split("\n")[0], code: 1 };
      return { host: path.startsWith("unix://") ? path : `unix://${path}` };
    })());

  return dockerEngine(
    {
      runtime: "podman",
      name: "Podman",
      // orca talks to Podman through the docker command
      missingCommands: async () => ((await d.cli.run(["--version"])).code === 127 ? ["docker"] : []),
      async limits(ask) {
        const version = await engineVersion(ask);
        if (!version) return null;
        const notHeld = (Object.keys(FROM) as (keyof typeof FROM)[]).filter((l) => older(version, FROM[l])).map((limit) => ({ limit, from: FROM[limit] }));
        return notHeld.length ? { version, minimum: MINIMUM, supported: !older(version, MINIMUM), notHeld } : null;
      },
      engine: "Podman",
      command: "podman",
      cli: {
        async run(args) {
          const at = await reach();
          return "host" in at ? d.cli.run(args, { DOCKER_HOST: at.host }) : { code: at.code, stdout: "", stderr: at.said };
        },
        async attach(args) {
          const at = await reach();
          if ("host" in at) return d.cli.attach(args, { DOCKER_HOST: at.host });
          // Said as the docker command would have said it, before the failure orca explains
          console.error(at.said);
          return at.code;
        },
      },
      notInstalled: (said) =>
        said.startsWith("podman")
          ? new OrcaError("Podman isn't installed.", INSTALL)
          : new OrcaError("orca talks to Podman with the docker command, which isn't installed.", mac ? "Install the command alone: brew install docker" : "Install Docker's command line (the docker CLI package for this system)"),
      async down(said) {
        if (!mac) return new OrcaError("Podman isn't answering.", `Start its API: systemctl --user start podman.socket (Podman said: ${said})`, { stuck: true });
        const state = await line(["machine", "inspect", "--format", "{{.State}}"]);
        return state && state !== "running"
          ? new OrcaError(`Podman's machine is ${state}.`, "Start it: podman machine start", { stuck: true })
          : new OrcaError("Podman isn't answering.", `Restart its machine: podman machine stop, then podman machine start. (Podman said: ${said})`, { stuck: true });
      },
      // Its machine, on a Mac; elsewhere there's none
      async holder() {
        if (!mac) return null;
        const state = await line(["machine", "inspect", "--format", "{{.State}}"]);
        return state ? { runtime: "podman", state } : null;
      },
      // Whether its file sharing holds the Mac's files open isn't documented, so nothing is counted
      openFiles: async () => null,
      // Rootless (the default), it can't publish ports below 1024
      lowPorts: async () => (mac ? (await line(["machine", "inspect", "--format", "{{.Rootful}}"])) === "true" : (await line(["info", "--format", "{{.Host.Security.Rootless}}"])) === "false"),
      // Before 5.1, Podman's Docker-compatible API has no update, and podman update's changes are
      // lost when the container restarts (its release notes; 4.9 seen in CI): so orca doesn't
      // change them in place, and says so
      async cantUpdate(ask) {
        const version = (await engineVersion(ask)) ?? "";
        if (!older(version, FROM["live-resources"])) return null;
        return new OrcaError(
          `Podman ${version} can't change an existing container's memory and CPUs so they last (Podman 5.1 can).`,
          "Update Podman, or remake the container with them (keeps the folder and the home): orca stop <project>, then orca start --fresh in its folder",
        );
      },
      // Through its Docker-compatible API, update changes the memory but leaves the CPUs (seen on
      // 5.7), so podman's own command does it, as Podman documents
      async update(container, r) {
        const began = Date.now();
        const said = await podmanSays(["update", ...resourceArgs(r), container]);
        d.log({ kind: "podman", sub: "update", target: container, code: said.code, ms: Date.now() - began });
        if (said.code === 127) throw new OrcaError("Podman isn't installed.", INSTALL);
        if (said.code !== 0) throw new OrcaError(`podman update failed: ${said.stderr.trim() || said.stdout.trim() || `exit ${said.code}`}`, undefined, { stuck: true });
      },
      // Its API refuses a variable passed by name that isn't set ("badly formed, must be key=value")
      unsetEnv: false,
      // Podman's networks reach each other unless made isolated (podman network create's isolate
      // option): strict, which also walls off Podman's own default network, from 6.0; before it,
      // true, which keeps apart only networks that are isolated too
      networkOptions: async (ask) => {
        const version = await engineVersion(ask);
        return ["--opt", `isolate=${version && !older(version, FROM["default-network-apart"]) ? "strict" : "true"}`];
      },
      // A Podman machine shares the folders it was made with: the user's home unless others were given
      async checkFolders(folders) {
        if (!mac) return;
        const shared = (await line(["machine", "inspect", "--format", "{{range .Mounts}}{{.Source}}:{{end}}"]))?.split(":").filter(Boolean) ?? [d.places.home];
        const outside = folders.find((f) => !shared.some((s) => f === s || f.startsWith(s.replace(/\/$/, "") + "/")));
        if (outside)
          throw new OrcaError(
            `Podman's machine doesn't share ${outside} (it shares ${shared.join(", ")}).`,
            `Move the project into a folder it shares, or make a machine that shares it: podman machine init --volume ${outside}:${outside}`,
          );
      },
    },
    d,
  );
}
