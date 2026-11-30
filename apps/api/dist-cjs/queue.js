"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeQueue = exports.defaultJobOptions = exports.QUEUE_NAME = void 0;
const bullmq_1 = require("bullmq");
exports.QUEUE_NAME = "peoplecore-jobs";
exports.defaultJobOptions = {
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
};
const makeQueue = (connection) => new bullmq_1.Queue(exports.QUEUE_NAME, { connection, defaultJobOptions: exports.defaultJobOptions, prefix: process.env.BULLMQ_PREFIX ?? "bull" });
exports.makeQueue = makeQueue;
