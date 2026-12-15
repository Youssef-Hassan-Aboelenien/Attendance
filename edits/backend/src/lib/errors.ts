export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, message: string, details?: unknown) => new AppError(400, code, message, details);
export const unauthorized = (message = "Authentication required") => new AppError(401, "UNAUTHENTICATED", message);
export const forbidden = (code = "FORBIDDEN", message = "You do not have access to this resource") => new AppError(403, code, message);
export const notFound = (message = "Resource not found") => new AppError(404, "NOT_FOUND", message);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
export const tooMany = (retryAfterSeconds: number) =>
  new AppError(429, "RATE_LIMITED", "Too many requests. Please slow down and try again shortly.", { retry_after_seconds: retryAfterSeconds });
