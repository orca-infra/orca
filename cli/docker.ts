// The docker command, which the runtimes that speak Docker's API (runtimes/) call, each pointing it
// at its own engine; nothing else calls it. docker() for what must succeed, probe() for questions,
// attach() for a terminal; tests replace the command with a fake.
import type { LogEvent } from "./log";
import { OrcaError } from "./errors";

export type Result = { code: number; stdout: string; stderr: string };

export interface Docker {
  /** Runs docker and captures its output; `env` adds to its environment (where its engine is) */
  run(args: string[], env?: Record<string, string>): Promise<Result>;
  /** Runs docker attached to this terminal (for interactive shells); returns the exit code. */
  attach(args: string[], env?: Record<string, string>): Promise<number>;
}

const environment = (env?: Record<string, string>) => (env ? { ...process.env, ...env } : undefined);

export const realDocker: Docker = {
  async run(args, env) {
    try {
      // Detached from the terminal (its own session), so the terminal's title stays orca's: a
      // terminal titles its window after the program in front, and orca serve runs these often
      const proc = Bun.spawn(["docker", ...args], { stdout: "pipe", stderr: "pipe", detached: true, env: environment(env) });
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
  async attach(args, env) {
    const proc = Bun.spawn(["docker", ...args], { stdio: ["inherit", "inherit", "inherit"], env: environment(env) });
    const code = await proc.exited;
    // Resets the terminal modes tmux turns on (mouse reporting, focus events, a hidden cursor),
    // which a tmux ended with its container can't turn off itself; harmless when it did
    if (process.stdout.isTTY) process.stdout.write("\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?25h");
    return code;
  },
};

/** The docker command pointed at one engine, and what its runtime says when that engine isn't there */
export type DockerEngine = {
  cli: Docker;
  log: (e: LogEvent) => void;
  /** The command isn't installed (what was said, e.g. "docker: command not found") */
  notInstalled: (said: string) => OrcaError;
  /** The engine doesn't answer (what it said, its first line) */
  down: (said: string) => Promise<OrcaError>;
};

/**
 * Runs a docker command that must succeed, returning its output. A failure always carries what
 * Docker said; when the engine itself doesn't answer, its runtime says that instead.
 */
export async function docker(e: DockerEngine, args: string[]): Promise<string> {
  const began = Date.now();
  const r = await e.cli.run(args);
  // What changed something, and any call that failed; a question answered isn't news
  if (r.code !== 0 || !asks(args))
    e.log({ kind: "docker", sub: args[0], target: args.find((a) => a.startsWith("orca-") && !a.includes("=")) ?? null, code: r.code, ms: Date.now() - began });
  if (r.code === 0) return r.stdout;
  if (r.code === 127) throw e.notInstalled(dockerSaid(r).split("\n")[0]);
  if (!(await answers(e))) throw await e.down(dockerSaid(r).split("\n")[0]);
  throw new OrcaError(`docker ${args[0]} failed: ${dockerSaid(r)}`, undefined, { stuck: true });
}

/** What Docker said about a failure: on stderr, or for some (an exec it couldn't start) on stdout. */
export const dockerSaid = (r: Result) => r.stderr.trim() || r.stdout.trim() || `exit ${r.code}`;

/** Runs a docker command whose result is the answer to a question (is it there?); never throws. */
export const probe = (e: DockerEngine, args: string[]): Promise<Result> => e.cli.run(args);

/** Runs docker attached to this terminal (an interactive shell), returning its exit code. */
export const attach = (e: DockerEngine, args: string[]): Promise<number> => e.cli.attach(args);

/** Whether the engine answers at all. */
const answers = async (e: DockerEngine) => (await e.cli.run(["info", "--format", "{{.ServerVersion}}"])).code === 0;

/** Docker calls that only ask (what's there, what it's like), so they're logged only when they fail */
const asks = (args: string[]) => ["ps", "inspect", "info", "version", "stats"].includes(args[0]) || ["inspect", "ls"].includes(args[1]);
