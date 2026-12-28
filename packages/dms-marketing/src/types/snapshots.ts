import { z } from "zod";
import {
  MAX_REPORTED_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_DOCUMENT_PX,
  MAX_SNAPSHOT_INFLATED_BYTES,
  MAX_SNAPSHOT_VIEWPORT_PX,
  MAX_URL_LENGTH,
  MAX_WEBSITE_ID_LENGTH,
} from "./constants";

const SNAPSHOT_TOKEN_MAX_LENGTH = 64;

/**
 * Layouts a page is captured for, widest first. The console renders them at
 * 1280, 768 and 390 px; a visitor's viewport is bucketed by `layoutOfWidth`.
 */
export const SNAPSHOT_LAYOUTS = ["desktop", "tablet", "phone"] as const;

export type SnapshotLayout = (typeof SNAPSHOT_LAYOUTS)[number];

const LAYOUT_MIN_WIDTHS: Record<SnapshotLayout, number> = {
  desktop: 1024,
  tablet: 600,
  phone: 0,
};

export function layoutOfWidth(width: number): SnapshotLayout {
  return (
    SNAPSHOT_LAYOUTS.find((layout) => width >= LAYOUT_MIN_WIDTHS[layout]) ??
    "phone"
  );
}

export function isSnapshotLayout(value: unknown): value is SnapshotLayout {
  return SNAPSHOT_LAYOUTS.some((layout) => layout === value);
}

const SNAPSHOT_COLOR_SCHEMES = ["light", "dark"] as const;

export type SnapshotColorScheme = (typeof SNAPSHOT_COLOR_SCHEMES)[number];

const dimensionSchema = (max: number) =>
  z.object({
    width: z.number().int().min(1).max(max),
    height: z.number().int().min(1).max(max),
  });

const snapshotPageSchema = z.object({
  website: z.string().min(1).max(MAX_WEBSITE_ID_LENGTH),
  /** Full location as the tracker sees it; the server keeps path and origin. */
  url: z.string().min(1).max(MAX_URL_LENGTH),
  viewport: dimensionSchema(MAX_SNAPSHOT_VIEWPORT_PX),
  colorScheme: z.enum(SNAPSHOT_COLOR_SCHEMES).optional(),
  /** Handed out by the negotiation (snapshot.js) to this visit alone. */
  token: z.string().min(1).max(SNAPSHOT_TOKEN_MAX_LENGTH),
});

/** Wire contract of the public snapshot upload (static/snapshot/). */
export const snapshotRequestSchema = z.union([
  snapshotPageSchema.extend({
    document: dimensionSchema(MAX_SNAPSHOT_DOCUMENT_PX),
    /** Bounded by the inflated cap: the upload cap applies to the wire. */
    html: z.string().min(1).max(MAX_SNAPSHOT_INFLATED_BYTES),
  }),
  snapshotPageSchema.extend({
    oversizeBytes: z.number().int().positive().max(MAX_REPORTED_SNAPSHOT_BYTES),
  }),
]);

/** What the request thread learns of an upload from the worker that reads it:
 * a page without its document, or an oversize report. */
const snapshotUploadSchema = z.union([
  snapshotPageSchema.extend({
    document: dimensionSchema(MAX_SNAPSHOT_DOCUMENT_PX),
    /** The document's size as received. */
    bytes: z.number(),
    /** Whether the document marks the inner container the page scrolls. */
    scrollRoot: z.boolean(),
  }),
  snapshotPageSchema.extend({ oversizeBytes: z.number() }),
]);

export type SnapshotUpload = z.infer<typeof snapshotUploadSchema>;

/** The first answer of the sanitizer's worker to an upload. */
export const snapshotUploadAnswerSchema = z.union([
  z.object({ upload: snapshotUploadSchema }),
  z.object({ refusal: z.object({ status: z.number(), message: z.string() }) }),
]);

export type SnapshotUploadAnswer = z.infer<typeof snapshotUploadAnswerSchema>;

/** What the sanitizer's worker is started with: a document to store or to mask,
 * or an upload's body as received. */
export const sanitizerJobSchema = z.discriminatedUnion("purpose", [
  z.object({ purpose: z.enum(["declaration", "mask"]), html: z.string() }),
  z.object({ purpose: z.literal("upload"), body: z.instanceof(Uint8Array) }),
]);

export type SanitizerJob = z.infer<typeof sanitizerJobSchema>;

/** A snapshot declared from code (EnsurePageSnapshot): an upload's page and
 * document, same limits, without the negotiation token. */
export const snapshotDeclarationSchema = snapshotPageSchema
  .omit({ website: true, token: true })
  .extend({
    websiteId: z.string().min(1),
    document: dimensionSchema(MAX_SNAPSHOT_DOCUMENT_PX),
    html: z.string().min(1).max(MAX_SNAPSHOT_BYTES),
  });
