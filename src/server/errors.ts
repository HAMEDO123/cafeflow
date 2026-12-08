/**
 * Every expected failure in src/server/* is an AppError with a stable `code`.
 * Route handlers turn it into `{ error: { code, message, details } }` with `status`.
 * UIs should switch on `code` (and translate it), never on `message`.
 */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number = 400,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "AppError";
  }
}

export const notFound = (what: string, details?: Record<string, unknown>) =>
  new AppError(`${what}_not_found`, 404, `${what} not found`, details);

export const forbidden = (code = "forbidden", message = "Not allowed") => new AppError(code, 403, message);

export const unauthorized = (code = "unauthorized") => new AppError(code, 401, "Login required");

export const invalid = (code: string, message?: string, details?: Record<string, unknown>) =>
  new AppError(code, 422, message, details);

export const conflict = (code: string, message?: string, details?: Record<string, unknown>) =>
  new AppError(code, 409, message, details);

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
