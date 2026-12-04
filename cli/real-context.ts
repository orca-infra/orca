// The context as it really is: this Mac, its programs and terminal, and the runtime chosen (runtimes/).
import { createServer } from "node:net";
import { lookup } from "node:dns/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Boxes } from "./boxes";
import type { Context } from "./context";
import { realDocker } from "./docker";
import { OrcaError } from "./errors";
import { fileLog } from "./log";
import { chosenRuntime, openRuntime } from "./runtimes";
import { colorFor } from "./style";

export function realContext(): Context {
  const home = homedir();
  const orcaDir = process.env.ORCA_DIR ?? join(home, ".orca");
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const log = fileLog({ orcaDir, home });
  let boxes: Boxes | undefined;
  const ctx: Context = {
    // Opened when first used, so a command that needs no runtime never reads which one is chosen
    get boxes() {
      return (boxes ??= openRuntime(chosenRuntime(ctx).id, { cli: realDocker, host: ctx.host, log, places: ctx, platform: process.platform }));
    },
    log,
    orcaDir,
    home,
    say: (line = "") => console.log(line),
    // Set by the entry point, which has the command line's words (ui/words.ts)
    warn: () => {
      throw new Error("Warnings are shown by the entry point's context.");
    },
    ask: interactive ? (q) => Promise.resolve(prompt(q) ?? "") : null,
    // Set by the entry point, which has the terminal UI (ui/show.tsx), when there's a terminal
    choose: null,
    color: colorFor(process.stdout),
    launch: async (argv) => {
      const proc = Bun.spawn(argv, { stdio: ["ignore", "ignore", "pipe"] });
      if ((await proc.exited) !== 0) throw new OrcaError(`Couldn't open a terminal: ${(await new Response(proc.stderr).text()).trim()}`);
    },
    host: async (argv) => {
      try {
        // Detached from the terminal, as docker's runs are, so it doesn't take the window's title
        const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", detached: true });
        const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        return { code, stdout, stderr };
      } catch {
        return { code: 127, stdout: "", stderr: `${argv[0]}: command not found` };
      }
    },
    fetch: (url, init) => fetch(url, init),
    portFree: (port) =>
      new Promise((resolve) => {
        // Only "in use" means taken: ports below 1024 refuse an unprivileged listener on macOS,
        // yet Docker publishes them
        const server = createServer().once("error", (e: NodeJS.ErrnoException) => resolve(e.code !== "EADDRINUSE"));
        server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
      }),
    lookup: async (hostname) => {
      const timeout = new Promise<[]>((resolve) => setTimeout(() => resolve([]), 2000));
      const found = lookup(hostname, { all: true }).then((all) => all.map((a) => a.address), () => []);
      return Promise.race([found, timeout]);
    },
  };
  return ctx;
}
