// What every container orca creates for a project has beyond its image: the folders from the
// Mac, its own network, its memory and CPUs, and what it's told about itself. Part of every
// container, so in effect whenever it runs. (container-features.md lists these with what the
// image and the creation features add; a test keeps it in step.) Each runtime's adapter gives a
// container these its own way (runtimes/).
import type { BoxSpec } from "./boxes";
import { dirname } from "node:path";
import { UP_MARK } from "./in-container";

/** Where the project folder and its home are inside every container */
export const WORKSPACE = "/workspace";
export const HOME = "/home/node";

/** The folders from the Mac in every container orca creates: the project folder and its own home; everything else is the image's */
export const mounts = (b: { folder: string; home: string }) => [
  { source: b.folder, target: WORKSPACE },
  { source: b.home, target: HOME },
];

/** What every container orca creates for a project has (the every-time features) */
export function features(b: BoxSpec) {
  return {
    mounts: mounts(b),
    // Its own network, which only the forwards proxy also joins
    network: b.network,
    // Its memory and CPUs (box settings): 8 GB and 4 unless set
    resources: b.resources,
    // Where `orca up` marks it to keep running; emptied on every start, so a stop ends it
    scratch: dirname(UP_MARK),
    // The project's name, for terminal titles, and for naming its Remote Control sessions
    // (otherwise the container's random hostname)
    env: [
      ["ORCA_PROJECT", b.project],
      ["CLAUDE_REMOTE_CONTROL_SESSION_NAME_PREFIX", b.project],
    ] as [string, string][],
  };
}
