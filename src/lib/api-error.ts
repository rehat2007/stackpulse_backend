export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const notFound = (message = "Resource not found") =>
  new ApiError(404, "NOT_FOUND", message);
