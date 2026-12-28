import { parentPort, workerData } from "node:worker_threads";
import { gzipSync } from "node:zlib";
import { IsHTTPResult } from "@antelopejs/interface-api";
import { MAX_SNAPSHOT_INFLATED_BYTES } from "@/types/constants";
import {
  sanitizerJobSchema,
  snapshotRequestSchema,
  type SnapshotUploadAnswer,
} from "@/types/snapshots";
import { inflateIfGzipped, parseJsonOr400 } from "./request-body";
import {
  hasScrollRoot,
  maskSnapshotHtml,
  sanitizeSnapshotHtml,
} from "./snapshot-html";

/** The sanitized document as a row stores it: gzipped, in base64. */
function rowDocument(html: string): string | null {
  const sanitized = sanitizeSnapshotHtml(html);
  return sanitized === null ? null : gzipSync(sanitized).toString("base64");
}

interface ReadUpload {
  /** What the request thread is told. */
  answer: SnapshotUploadAnswer;
  /** The document, which stays here. */
  html?: string;
}

/** An upload's body unpacked, parsed and validated. */
function readUpload(body: Uint8Array): ReadUpload {
  try {
    const input = parseJsonOr400(
      inflateIfGzipped(
        Buffer.from(body.buffer, body.byteOffset, body.byteLength),
        MAX_SNAPSHOT_INFLATED_BYTES,
      ),
      snapshotRequestSchema,
    );
    if (!("html" in input)) {
      return { answer: { upload: input } };
    }
    const { html, ...page } = input;
    const bytes = Buffer.byteLength(html);
    const upload = { ...page, bytes, scrollRoot: hasScrollRoot(html) };
    return { answer: { upload }, html };
  } catch (error) {
    if (IsHTTPResult(error)) {
      const refusal = {
        status: error.getStatus(),
        message: String(error.getBody()),
      };
      return { answer: { refusal } };
    }
    throw error;
  }
}

/** Answers the page first, then its document once the request thread, which
 * checks the page meanwhile, asks for it. */
function answerUpload(body: Uint8Array): void {
  const { answer, html } = readUpload(body);
  if (html !== undefined) {
    parentPort?.once("message", () => {
      parentPort?.postMessage(rowDocument(html));
    });
  }
  parentPort?.postMessage(answer);
}

const job = sanitizerJobSchema.parse(workerData);
if (job.purpose === "upload") {
  answerUpload(job.body);
} else {
  parentPort?.postMessage(
    job.purpose === "mask" ? maskSnapshotHtml(job.html) : rowDocument(job.html),
  );
}
