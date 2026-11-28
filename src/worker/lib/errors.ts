/** An error with an HTTP status that is safe to show to the client. */
export class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 410 | 411 | 413 | 415 | 429 | 500 | 502,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, message);

/** Parse a JSON request body, turning malformed input into a 400 instead of a 500. */
export async function jsonBody<T>(req: { json<U>(): Promise<U> }): Promise<T> {
  try {
    const value = await req.json<T>();
    if (value === null || typeof value !== "object") throw new Error("not an object");
    return value;
  } catch {
    throw badRequest("Request body must be a JSON object.");
  }
}
