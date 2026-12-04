// The runtimes orca can run boxes with, one entry each: what it's called and how its adapter to
// the box interface (boxes.ts) is made. The user picks one with "runtime" in ~/.orca/config.json
// (or ORCA_RUNTIME, for one command); Docker Desktop when neither says.
import type { Boxes } from "../boxes";
import { readConfig } from "../config";
import { tilde, type Places } from "../context";
import { OrcaError } from "../errors";
import { configFile } from "../state";
import type { RuntimeId } from "../shared/kinds";
import { dockerDesktop } from "./docker-desktop";
import type { Deps } from "./engine";
import { podman } from "./podman";

export type { Deps } from "./engine";

/** A runtime: its id (as config.json names it), its name, and its adapter */
export type RuntimeEntry = { id: RuntimeId; name: string; open: (d: Deps) => Boxes };

export const RUNTIMES: RuntimeEntry[] = [
  { id: "docker-desktop", name: "Docker Desktop", open: dockerDesktop },
  { id: "podman", name: "Podman", open: podman },
];

export const DEFAULT_RUNTIME: RuntimeId = "docker-desktop";

/** Which runtime orca uses, and what said so */
export type Chosen = { id: RuntimeId; from: "default" | "config" | "env" };

/** The runtime the environment, else config.json, names; Docker Desktop when neither does */
export function chosenRuntime(ctx: Places, env: Record<string, string | undefined> = process.env): Chosen {
  const named = (value: unknown, where: string): RuntimeId => {
    const entry = RUNTIMES.find((r) => r.id === value);
    if (!entry) throw new OrcaError(`${where} names a runtime orca doesn't know: ${JSON.stringify(value)}.`, `Use one of: ${RUNTIMES.map((r) => r.id).join(", ")}`);
    return entry.id;
  };
  if (env.ORCA_RUNTIME) return { id: named(env.ORCA_RUNTIME, "ORCA_RUNTIME"), from: "env" };
  const runtime = readConfig(ctx).runtime;
  return runtime === undefined ? { id: DEFAULT_RUNTIME, from: "default" } : { id: named(runtime, `runtime in ${tilde(ctx, configFile(ctx))}`), from: "config" };
}

export const runtimeEntry = (id: RuntimeId) => RUNTIMES.find((r) => r.id === id)!;

/** The box interface, through the chosen runtime */
export const openRuntime = (id: RuntimeId, d: Deps): Boxes => runtimeEntry(id).open(d);
