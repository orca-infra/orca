// Every call to the container runtime goes through here, as `docker` commands with flags
// Podman also accepts, so the runtime stays swappable and tests can use a fake. Commands use
// docker() for what must succeed and probe() for questions; nothing calls ctx.docker.run itself.
import { type Runtime } from "./context";
import { OrcaError } from "./errors";

export type Result = { code: number; stdout: string; stderr: string };

export interface Docker {
  /** Runs docker and captures its output. */
  run(args: string[]): Promise<Result>;
  /** Runs docker attached to this terminal (for interactive shells); returns the exit code. */
  attach(args: string[]): Promise<number>;
}

export const realDocker: Docker = {
  async run(args) {
    try {
      // Detached from the terminal (its own session), so the terminal's title stays orca's: a
      // terminal titles its window after the program in front, and orca serve runs these often
      const proc = Bun.spawn(["docker", ...args], { stdout: "pipe", stderr: "pipe", detached: true });
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { code, stdout, stderr };
    } catch {
      return { code: 127, stdout: "", stderr: "docker: command not found" };
    }
  },
  async attach(args) {
    const proc = Bun.spawn(["docker", ...args], { stdio: ["inherit", "inherit", "inherit"] });
    const code = await proc.exited;
    // Resets the terminal modes tmux turns on (mouse reporting, focus events, a hidden cursor),
    // which a tmux ended with its container can't turn off itself; harmless when it did
    if (process.stdout.isTTY) process.stdout.write("\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?25h");
    return code;
  },
};

/**
 * Runs a docker command that must succeed, returning its output. A failure always carries what
 * Docker said; when Docker itself doesn't answer, it says that instead.
 */
export async function docker(ctx: Runtime, args: string[]): Promise<string> {
  const began = Date.now();
  const r = await ctx.docker.run(args);
  // What changed something, and any call that failed; a question answered isn't news
  if (r.code !== 0 || !asks(args))
    ctx.log({ kind: "docker", sub: args[0], target: args.find((a) => a.startsWith("orca-") && !a.includes("=")) ?? null, code: r.code, ms: Date.now() - began });
  if (r.code === 0) return r.stdout;
  if (r.code === 127) throw new OrcaError("Docker isn't installed.", "Install Docker Desktop: https://docs.docker.com/desktop/");
  if (!(await answers(ctx))) throw new OrcaError("Docker isn't running.", `Start Docker Desktop, then try again. (Docker said: ${dockerSaid(r).split("\n")[0]})`, { stuck: true });
  throw new OrcaError(`docker ${args[0]} failed: ${dockerSaid(r)}`, undefined, { stuck: true });
}

/** What Docker said about a failure: on stderr, or for some (an exec it couldn't start) on stdout. */
export const dockerSaid = (r: Result) => r.stderr.trim() || r.stdout.trim() || `exit ${r.code}`;

/** Runs a docker command whose result is the answer to a question (is it there?); never throws. */
export const probe = (ctx: Runtime, args: string[]): Promise<Result> => ctx.docker.run(args);

/** Runs docker attached to this terminal (an interactive shell), returning its exit code. */
export const attach = (ctx: Runtime, args: string[]): Promise<number> => ctx.docker.attach(args);

/** Whether the Docker engine answers at all. */
const answers = async (ctx: Runtime) => (await ctx.docker.run(["info", "--format", "{{.ServerVersion}}"])).code === 0;

/** Docker calls that only ask (what's there, what it's like), so they're logged only when they fail */
const asks = (args: string[]) => ["ps", "inspect", "info", "version", "stats"].includes(args[0]) || ["inspect", "ls"].includes(args[1]);
