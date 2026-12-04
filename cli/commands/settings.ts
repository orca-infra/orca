import { OrcaError } from "../errors";
import { type Context } from "../context";
import type { Applied, Outcome } from "../shared/kinds";
import { applySettings, defaultResources, runtimeTotal, effective, formatMemory, memorySetting, memoryUsed, parseCpus, readBoxSettings, readDefaultSettings, writeBoxSettings, writeDefaultSettings, type BoxSettings, type Resources } from "../box-settings";
import { loadProjects, type Project } from "../projects";
import { RUNTIME_WORDS } from "../ui/words";

/** `memory`, `cpus`: a new value, or "default" to go back to the defaults */
export type SettingsOptions = { memory?: string; cpus?: string; defaults?: boolean };

/** Shows or changes a project's box settings, or (with `defaults`) every project's defaults; its outcome. */
export async function settings(ctx: Context, project: string | null, opts: SettingsOptions): Promise<Outcome> {
  const changes = parseChanges(opts);
  const projects = await loadProjects(ctx);
  const total = await runtimeTotal(ctx);
  if (changes.cpus !== undefined && total && changes.cpus > total.cpus)
    throw new OrcaError(`${ctx.boxes.engine} has ${total.cpus} CPUs, so a container can't have ${changes.cpus}.`, `${RUNTIME_WORDS[ctx.boxes.runtime].raise}, or use fewer.`);

  if (opts.defaults) {
    if (project) throw new OrcaError("--defaults is for every project, so it takes no project.", "orca settings --defaults --memory 12g");
    if (!changed(changes)) return defaults(ctx);
    const was = new Map(projects.map((p) => [p.name, effective(ctx, p.name)]));
    writeDefaultSettings(ctx, { ...readDefaultSettings(ctx), ...changes });
    // Projects that follow the defaults get them now
    const followed: Applied[] = [];
    for (const p of projects) {
      const now = effective(ctx, p.name);
      if (!same(now, was.get(p.name)!)) followed.push(await apply(ctx, p, now));
    }
    warn(ctx, defaultResources(ctx), total);
    return defaults(ctx, followed);
  }

  if (!project) throw new OrcaError("This folder isn't in a project.", "orca settings <project>, or for every project's defaults: orca settings --defaults");
  const p = projects.find((x) => x.name === project);
  if (!p) throw new OrcaError(`There's no project named "${project}".`, `Projects: ${projects.map((x) => x.name).join(", ") || "none yet"}`);

  let outcome: Outcome;
  if (changed(changes)) {
    writeBoxSettings(ctx, p.name, { ...readBoxSettings(ctx, p.name), ...changes });
    outcome = await apply(ctx, p, effective(ctx, p.name));
  } else {
    const e = effective(ctx, p.name);
    const used = p.container?.running ? await memoryUsed(ctx, p.container.name) : null;
    outcome = { kind: "settings", project: p.name, resources: { memory: e.memory, cpus: e.cpus }, from: e.from, used };
  }
  if (total) ctx.say(`${ctx.boxes.engine}: ${formatMemory(total.memory)}, ${total.cpus} CPUs, shared by all containers`);
  warn(ctx, effective(ctx, p.name), total);
  return outcome;
}

/** The options as changes: a key left out stays as it is; one set to undefined goes back to the default. */
function parseChanges(opts: SettingsOptions): BoxSettings {
  const out: BoxSettings = {};
  if (opts.memory !== undefined) out.memory = opts.memory === "default" ? undefined : memorySetting(opts.memory);
  if (opts.cpus !== undefined) out.cpus = opts.cpus === "default" ? undefined : parseCpus(opts.cpus);
  return out;
}

const changed = (c: BoxSettings) => Object.keys(c).length > 0;
const same = (a: Resources, b: Resources) => a.memory === b.memory && a.cpus === b.cpus;
const resources = (r: Resources): Resources => ({ memory: r.memory, cpus: r.cpus });

async function apply(ctx: Context, p: Project, r: Resources): Promise<Applied> {
  if (!p.container) return { kind: "resources-when-made", project: p.name, resources: resources(r) };
  const old = await applySettings(ctx, p.container, r);
  return { kind: "resources-set", project: p.name, resources: resources(r), was: old && resources(old) };
}

const defaults = (ctx: Context, followed: Applied[] = []): Outcome => ({ kind: "defaults", resources: resources(defaultResources(ctx)), followed });

/** More memory than the runtime has is allowed, but its own limit still applies */
function warn(ctx: Context, r: { memory: number }, total: { memory: number } | null) {
  if (total && r.memory > total.memory)
    ctx.warn({ kind: "memory-over-docker", docker: total.memory, runtime: ctx.boxes.runtime });
}
