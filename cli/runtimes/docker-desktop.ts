// Docker Desktop: orca's first runtime, and the default. The docker command reaches its engine as
// it is; Docker Desktop says its own state (`docker desktop status`), and its file sharing is a
// process on the Mac whose open files orca can count.
import type { OpenFiles } from "../boxes";
import { OrcaError } from "../errors";
import { dockerEngine, type Deps } from "./engine";
import { older } from "./versions";

const MINIMUM = "4.37";

export const dockerDesktop = (d: Deps) =>
  dockerEngine(
    {
      runtime: "docker-desktop",
      name: "Docker Desktop",
      // A missing docker command is Docker Desktop not installed, which the engine's check says
      missingCommands: async () => [],
      // 4.37 and later: the first with docker desktop status, which orca doctor reads (RUNTIMES.md).
      // Docker Engine without Docker Desktop (Linux, CI) has no version of it to judge
      async limits(ask) {
        const platform = (await ask(["version", "--format", "{{.Server.Platform.Name}}"])).stdout;
        const version = /Docker Desktop (\d+\.\d+\.\d+)/.exec(platform)?.[1];
        if (!version || !older(version, MINIMUM)) return null;
        return { version, minimum: MINIMUM, supported: false, notHeld: [{ limit: "holder-state", from: MINIMUM }] };
      },
      engine: "Docker",
      command: "docker",
      cli: d.cli,
      notInstalled: () => new OrcaError("Docker isn't installed.", "Install Docker Desktop: https://docs.docker.com/desktop/"),
      down: async (said) => new OrcaError("Docker isn't running.", `Start Docker Desktop, then try again. (Docker said: ${said})`, { stuck: true }),
      async holder(ask) {
        const r = await ask(["desktop", "status"]);
        // Its status line, in its own words; none where there's no Docker Desktop, or it doesn't say
        const state = r.code === 0 ? (/^\s*status\s+(.+)$/im.exec(r.stdout)?.[1].trim() ?? null) : null;
        return state ? { runtime: "docker-desktop", state } : null;
      },
      openFiles: () => filesOpen(d),
      lowPorts: async () => true,
      unsetEnv: true,
      cantUpdate: async () => null,
      // Docker keeps its networks apart already
      networkOptions: async () => [],
      // Docker Desktop shares what its settings say, and says so itself when a folder isn't
      checkFolders: async () => {},
    },
    d,
  );

/**
 * The process that serves the Mac's folders to Docker Desktop's VM, with its Apple Virtualization
 * framework (seen on a Mac: it holds the shared files open). Another VM using the framework is
 * another process of the same name, and then which is Docker's can't be told.
 */
const SHARING_PROCESS = "com.apple.Virtualization.VirtualMachine";

/** How many files Docker Desktop's file-sharing process has open, and macOS's per-process maximum; or why it can't be counted; null off macOS */
async function filesOpen(d: Deps): Promise<OpenFiles | null> {
  if (d.platform !== "darwin") return null;
  // By its program's path: macOS cuts process names to 16 characters
  const pids = (await d.host(["pgrep", "-f", `(^|/)${SHARING_PROCESS.replaceAll(".", "\\.")}( |$)`])).stdout.split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l));
  if (pids.length === 0) return { unknown: `${SHARING_PROCESS} isn't running` };
  if (pids.length > 1) return { unknown: `${pids.length} processes are ${SHARING_PROCESS}, so which is Docker's can't be told` };
  // Its file descriptors (lsof's lines whose FD is a number), without looking up names
  const [open, max] = await Promise.all([d.host(["sh", "-c", `lsof -n -P -p ${pids[0]} 2>/dev/null | awk '$4 ~ /^[0-9]/' | wc -l`]), d.host(["sysctl", "-n", "kern.maxfilesperproc"])]);
  return { process: SHARING_PROCESS, count: Number(open.stdout.trim()) || 0, max: max.code === 0 ? Number(max.stdout.trim()) || null : null };
}
