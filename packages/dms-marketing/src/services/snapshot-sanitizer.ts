import path from "node:path";
import { Worker } from "node:worker_threads";
import { HTTPResult } from "@antelopejs/interface-api";
import { Logging } from "@antelopejs/interface-core/logging";
import { z } from "zod";
import {
  MAX_SNAPSHOT_SANITIZE_MS,
  MAX_SNAPSHOT_SANITIZER_HEAP_MB,
  MAX_WAITING_SNAPSHOT_UPLOADS,
} from "@/types/constants";
import {
  type SanitizerJob,
  type SnapshotUpload,
  snapshotUploadAnswerSchema,
} from "@/types/snapshots";
import { isModulesStopping } from "./modules-stopping";

const WORKER_FILE = path.join(__dirname, "snapshot-worker.js");
const documentSchema = z.string().nullable();

/** The worker did not do its job: too many uploads wait, or it ran out of time
 * or memory, or was stopped. */
export class SnapshotSanitizerError extends Error {}

/** The worker's next answer, parsed. */
type NextAnswer = <T>(schema: z.ZodType<T>) => Promise<T>;

/** Answers an upload's document as a row stores it, gzipped and in base64, or
 * null when it has more to sanitize than a page ever has. */
export type SanitizeUpload = () => Promise<string | null>;

let stopping = new AbortController();
let running = false;
let lastExit: Promise<void> = Promise.resolve();
const waitingUploads: Array<() => void> = [];
const waitingCalls: Array<() => void> = [];

async function takeTurn(purpose: SanitizerJob["purpose"]): Promise<void> {
  if (!running) {
    running = true;
    return;
  }
  const waiting = purpose === "upload" ? waitingUploads : waitingCalls;
  await new Promise<void>((resolve) => {
    waiting.push(resolve);
  });
}

function endTurn(): void {
  const next = waitingCalls.shift() ?? waitingUploads.shift();
  if (next) {
    next();
  } else {
    running = false;
  }
}

function startWorker(job: SanitizerJob, stopped: AbortSignal): Worker {
  try {
    stopped.throwIfAborted();
    return new Worker(WORKER_FILE, {
      workerData: job,
      execArgv: [],
      resourceLimits: {
        maxOldGenerationSizeMb: MAX_SNAPSHOT_SANITIZER_HEAP_MB,
      },
    });
  } catch (error) {
    endTurn();
    throw notSanitized(error, stopped);
  }
}

function notSanitized(
  cause: unknown,
  stopped: AbortSignal,
): SnapshotSanitizerError {
  if (!stopped.aborted) {
    Logging.Warn("[dms-marketing] a page snapshot was not sanitized:", cause);
  }
  return new SnapshotSanitizerError("the snapshot was not sanitized", {
    cause,
  });
}

/**
 * Runs `use` with a worker of its own once its turn comes. The turn ends with
 * the worker, within its time limit, whatever `use` still does.
 */
async function withWorker<T>(
  job: SanitizerJob,
  use: (worker: Worker, nextAnswer: NextAnswer) => Promise<T>,
): Promise<T> {
  const { signal: stopped } = stopping;
  await takeTurn(job.purpose);
  const worker = startWorker(job, stopped);
  const end = () => void worker.terminate();
  const timer = setTimeout(end, MAX_SNAPSHOT_SANITIZE_MS);
  stopped.addEventListener("abort", end);
  const failure = new Promise<never>((_resolve, reject) => {
    worker.on("error", reject);
    worker.once("exit", () => {
      reject(new Error(`no answer within ${MAX_SNAPSHOT_SANITIZE_MS} ms`));
    });
  });
  failure.catch(() => undefined);
  lastExit = new Promise((resolve) => {
    worker.once("exit", () => {
      clearTimeout(timer);
      stopped.removeEventListener("abort", end);
      resolve();
      endTurn();
    });
  });
  const nextAnswer: NextAnswer = async (schema) => {
    try {
      const answer = await Promise.race([
        failure,
        new Promise<unknown>((resolve) => {
          worker.once("message", resolve);
        }),
      ]);
      return schema.parse(answer);
    } catch (error) {
      throw notSanitized(error, stopped);
    }
  };
  try {
    return await use(worker, nextAnswer);
  } finally {
    end();
  }
}

/**
 * Sanitizes a document in a thread of its own, so a costly one holds no
 * request up. One runs at a time, under a limit of time and of memory. A
 * declaration or a preview always waits, and goes ahead of the uploads.
 *
 * @returns null for a document with more to sanitize than a page ever has;
 * for a `declaration`, the document as a row stores it, gzipped and in base64
 * @throws SnapshotSanitizerError when the document was not sanitized
 */
export function sanitizeInWorker(
  job: Exclude<SanitizerJob, { purpose: "upload" }>,
): Promise<string | null> {
  return withWorker(job, (_worker, nextAnswer) => nextAnswer(documentSchema));
}

/**
 * Unpacks, parses and validates an upload's body in the same worker, then
 * hands `receive` the page without its document, and the way to have that
 * document sanitized once the page is accepted. Few uploads may wait.
 *
 * @throws HTTPResult 413 for a body that unpacks past its cap, 400 for one that
 * is no valid upload
 * @throws SnapshotSanitizerError when the body was not read
 */
export async function receiveUpload<T>(
  body: Buffer,
  receive: (upload: SnapshotUpload, sanitize: SanitizeUpload) => Promise<T>,
): Promise<T> {
  if (
    isModulesStopping() ||
    (running && waitingUploads.length >= MAX_WAITING_SNAPSHOT_UPLOADS)
  ) {
    throw new SnapshotSanitizerError("too many snapshots wait");
  }
  const job = { purpose: "upload" as const, body: new Uint8Array(body) };
  return withWorker(job, async (worker, nextAnswer) => {
    const answer = await nextAnswer(snapshotUploadAnswerSchema);
    if ("refusal" in answer) {
      throw new HTTPResult(answer.refusal.status, answer.refusal.message);
    }
    return receive(answer.upload, () => {
      const document = nextAnswer(documentSchema);
      worker.postMessage("sanitize");
      return document;
    });
  });
}

/** Ends the running worker, refuses what waits, and returns once no worker is left. */
export async function stopSnapshotSanitizer(): Promise<void> {
  stopping.abort();
  stopping = new AbortController();
  await lastExit;
}
