"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.errorHandler = exports.notFound = exports.HttpError = void 0;
const zod_1 = require("zod");
const logger_js_1 = require("./logger.js");
class HttpError extends Error {
    status;
    code;
    details;
    constructor(status, code, message, details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}
exports.HttpError = HttpError;
const notFound = (req, _res, next) => next(new HttpError(404, "NOT_FOUND", `Route ${req.method} ${req.path} not found`));
exports.notFound = notFound;
// Consistent, safe error envelope: never leaks stack traces or internals.
const errorHandler = (err, req, res, _next) => {
    void _next;
    const requestId = req.id;
    if (err instanceof zod_1.ZodError) {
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
    logger_js_1.logger.error({ err, requestId }, "unhandled error");
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong", requestId } });
};
exports.errorHandler = errorHandler;
