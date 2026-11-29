import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "./logger.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (req, _res, next) => next(new HttpError(404, "NOT_FOUND", `Route ${req.method} ${req.path} not found`));

// Consistent, safe error envelope: never leaks stack traces or internals.
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  void _next;
  const requestId = req.id;
  if (err instanceof ZodError) {
    res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: "Invalid input", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })), requestId },
    });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId } });
    return;
  }
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "BAD_JSON", message: "Malformed JSON body", requestId } });
    return;
  }
  logger.error({ err, requestId }, "unhandled error");
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong", requestId } });
};
