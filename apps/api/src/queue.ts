import { Queue } from "bullmq";
import type { Redis } from "ioredis";

export const QUEUE_NAME = "peoplecore-jobs";
export const defaultJobOptions = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 1000 },
  removeOnComplete: 500,
  removeOnFail: 1000,
};
export const makeQueue = (connection: Redis) => new Queue(QUEUE_NAME, { connection, defaultJobOptions, prefix: process.env.BULLMQ_PREFIX ?? "bull" });
