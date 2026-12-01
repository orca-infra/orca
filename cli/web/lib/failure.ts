/** A request the server refused: what it said, its HTTP status, and the fix it gave */
export class ApiFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fix?: string,
  ) {
    super(message);
  }
}
