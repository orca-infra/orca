/** A failure the user can act on: what happened, and the command that fixes it. */
export class OrcaError extends Error {
  constructor(
    message: string,
    readonly fix?: string,
    /**
     * stuck: orca's own machinery failed (Docker, a container), not the request, so the doctor's
     * checks of what it concerns, and what to try next, are shown with it. project: the project
     * it concerns, so that project's container is checked too
     */
    readonly opts: { stuck?: boolean; project?: string } = {},
  ) {
    super(message);
  }
}

/** Whether a failure is orca's machinery's (or unforeseen) rather than the request's, so the ways to get going again apply */
export const stuck = (e: unknown) => !(e instanceof OrcaError) || e.opts.stuck === true;

/** The project a failure concerns, if it says */
export const concerns = (e: unknown) => (e instanceof OrcaError ? (e.opts.project ?? null) : null);
