// Containers, as orca sees them, from the box interface (boxes.ts).
import { type Runtime } from "./context";
import type { Container } from "./boxes";

export type { Container } from "./boxes";

export const listContainers = (ctx: Runtime): Promise<Container[]> => ctx.boxes.list();
