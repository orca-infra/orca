import { OrcaError } from "./errors";
import { LABELS } from "./names";
import { type Container } from "./containers";

/**
 * Containers made by older orca versions, by generation: the one place orca tells them apart,
 * so supporting one can be deprecated with a date and then removed on purpose (as Node does its
 * deprecations). Images carry their generation (`orca.generation`); older ones are known by what
 * they lack. Every check for an older container goes through generation(), never a label.
 *
 * This list is the deprecations' source: what orca says about them comes from it.
 * To deprecate one: set its status to { deprecated: "yyyy-mm-dd" }; `orca start` then says to
 * recreate such containers before that date. To remove one: set it to "removed", delete its
 * files and the helpers below for it (beforeHomes, migrateCommand; hasTerminals, imageHasTerminals); the compiler finds
 * every caller.
 * compat.test.ts checks the list is well formed.
 */

/** Containers with their home on the Mac (~/.orca/projects/<project>/home) */
export const HOMES = 1;
/** Images whose terminals are tmux sessions that outlive their window, and that orca up can keep running */
export const TERMINALS = 2;
/** What orca makes now; the Dockerfile's orca.generation label */
export const CURRENT = TERMINALS;

export type Status = "supported" | { deprecated: string } | "removed";

export type Older = {
  /** Containers below this generation */
  below: number;
  id: string;
  /** What supporting them means */
  what: string;
  /** Files that exist only for them, removed with them (compat.test.ts checks they exist) */
  files: string[];
  status: Status;
};

export const OLDER: Older[] = [
  {
    below: HOMES,
    id: "before-homes",
    what: "containers from before project homes, whose home is inside the container: orca-migrate.sh copies it out",
    files: ["orca-migrate.sh", "orca-legacy.sh", "migrate"],
    status: "supported",
  },
  {
    below: TERMINALS,
    id: "before-terminals",
    what: "containers from images before terminals: their shells end with their window",
    files: [],
    status: "supported",
  },
];

/**
 * How a container from before project homes moves to one: orca-migrate.sh, from orca's repo where
 * it was developed. Removed with the before-homes generation, which no one else ever had.
 */
export const migrateCommand = (folder: string | null) => `~/orca/orca-migrate.sh ${folder ?? "<folder>"}`;

/** A generation from labels: the label itself, or, on images before it, what they have. */
export function labelGeneration(labels: Record<string, string>): number {
  const g = Number(labels[LABELS.generation]);
  if (Number.isInteger(g) && g > 0) return g;
  if (labels[LABELS.terminals] === "1") return TERMINALS;
  return HOMES;
}

/** The generation a container is (a container takes its image's labels). */
export const generation = (c: Container) => (c.home ? labelGeneration(c.labels) : 0);

export const beforeHomes = (c: Container) => generation(c) < HOMES;
export const hasTerminals = (c: Container) => generation(c) >= TERMINALS;
/** The same for an image, before a container is made from it */
export const imageHasTerminals = (image: { generation: number }) => image.generation >= TERMINALS;

/** The older generations a container belongs to, oldest first. */
export const olderFor = (c: Container) => OLDER.filter((o) => generation(c) < o.below);

/**
 * Refuses a container in any removed generation; otherwise returns the deprecated ones it's in,
 * each with the date its support ends (none: fully supported). `recreate` is the command that
 * makes it current, for the refusal; the caller words the rest.
 */
export function checkSupported(c: Container, recreate: string): { id: string; until: string }[] {
  const older = olderFor(c);
  const removed = older.find((o) => o.status === "removed");
  if (removed)
    throw new OrcaError(`${c.name} was made by an older orca (${removed.id}: ${removed.what}), which this one no longer supports.`, `Recreate it (keeps the folder and the home): ${recreate}`);
  return older.flatMap((o) => (typeof o.status === "object" ? [{ id: o.id, until: o.status.deprecated }] : []));
}
