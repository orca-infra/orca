import type { Context, Message } from "../context";
import { OrcaError } from "../errors";

/**
 * A step of a command, over the command's state `S`. Every step says whether the command needs
 * it: a needed step's failure stops the command; an optional one's is reported with what going
 * on without it means, and the user chooses. A step can't be added without saying which.
 * A step that returns a number or a message ends the command with it (its exit code, or its outcome). A needed step's failure
 * that orca didn't foresee (not an OrcaError) is reported with the step's name.
 */
export type Step<S> = {
  name: string;
  /** Only when this holds (unset: always) */
  when?: (s: S) => boolean;
  run: (s: S) => Promise<number | Message | void> | number | Message | void;
} & ({ needed: true } | { optional: { failed: (s: S) => string; skipping: (s: S) => string; question?: (s: S) => string } });

/** Runs the steps in order; the exit code of the step that ended it, or undefined. */
export async function runSteps<S>(ctx: Context, steps: Step<S>[], s: S): Promise<number | Message | undefined> {
  for (const step of steps) {
    if (step.when && !step.when(s)) continue;
    let code: number | Message | void;
    try {
      code = await step.run(s);
    } catch (e) {
      // A failure orca didn't foresee still says where it happened (an optional step's message names it already)
      if ("needed" in step) throw e instanceof OrcaError ? e : new OrcaError(`${step.name}: ${e instanceof Error ? e.message : String(e)}`);
      await goOnWithout(ctx, e, step.optional.failed(s), step.optional.skipping(s), step.optional.question?.(s) ?? "Go on without it?");
      continue;
    }
    if (code !== undefined) return code;
  }
  return undefined;
}

/** Says what failed and what going on without it means, and asks; with no one to ask, or a no, the failure stands. */
async function goOnWithout(ctx: Context, e: unknown, failed: string, skipping: string, question: string) {
  if (!ctx.ask) throw e;
  ctx.warn({ text: `${failed}: ${e instanceof Error ? e.message : String(e)}`, fix: e instanceof OrcaError ? e.fix : undefined });
  ctx.warn({ text: skipping });
  if (!/^(y(es)?)?$/i.test((await ctx.ask(`${question} [Y/n] `)).trim())) throw e;
  ctx.say();
}
