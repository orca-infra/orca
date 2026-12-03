import type { CheckView } from "../../shared/views";

/** A request the server refused: what it said, its HTTP status, and the fix it gave */
export class ApiFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fix?: string,
    /** When orca's machinery failed rather than the request: what to try next, in order */
    readonly recover?: string[],
    /** And what the doctor's checks found not passing */
    readonly findings?: CheckView[],
  ) {
    super(message);
  }
}
