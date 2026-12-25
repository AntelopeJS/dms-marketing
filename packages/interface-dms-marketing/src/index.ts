import { InterfaceFunction } from "@antelopejs/interface-core";

/**
 * Where a click landed inside the element it hit — the anchor an overlay
 * should project from when it can resolve `selector` against the rendered
 * page. `ox`/`oy` are offsets within that element's box, 0-1.
 *
 * This exists because `x`/`y` are not a property of the page alone: they
 * divide by the document box, which on a page shorter than the visitor's
 * window IS the window, so the same element yields a different fraction on
 * every window size. The anchor is stable across window sizes; `x`/`y`
 * remain for consumers that cannot resolve a selector.
 */
export interface MarketingHeatmapAnchor {
  /** Short CSS selector of the clicked element, as the tracker recorded it. */
  selector: string;
  ox: number;
  oy: number;
  /** Index among the elements matching `selector`, for ambiguous selectors. */
  nth: number;
}

/** One aggregated cell of a click heatmap; coordinates are normalised 0-1. */
export interface MarketingHeatmapPoint {
  x: number;
  y: number;
  /** Clicks counted in the cell, not distinct visitors. */
  weight: number;
  /**
   * Absent on clicks captured before element anchoring, and on those whose
   * target was the document itself (a box that is the window, not the page).
   * Past 2,000 anchored cells, the lightest ones lose it too and join the
   * document grid with their weight. Consumers that cannot resolve it fall
   * back to `x`/`y`.
   */
  anchor?: MarketingHeatmapAnchor;
}

/**
 * Aggregated click heatmap for one page path. A read that found no click is a
 * success with no points.
 */
export interface MarketingHeatmapPayload {
  points: MarketingHeatmapPoint[];
  /** The highest cell weight, 0 without points. */
  maxWeight: number;
  /** Clicks behind all the points. */
  totalClicks: number;
  /**
   * True when the heatmap is partial. The module counts every click of the
   * window, and returns true when they fall in more distinct cells than one
   * read ranks: some of `points` then hold clicks that lost their anchor.
   */
  truncated: boolean;
}

/** Query for {@link GetClickHeatmap}. */
export interface MarketingHeatmapQuery {
  /** Tenant whose websites are read — pass an authenticated tenant id only. */
  tenantId: string;
  /** Page path exactly as tracked (e.g. "/pricing"). */
  path: string;
  /**
   * First and last instants of the days read, ISO 8601, as the `from`/`to`
   * of the marketing HTTP surface: each bound names the day it falls in. The
   * window keeps its 90 most recent days. A missing or invalid bound, or a
   * `to` before `from`, reads the last 7 days.
   */
  from?: string;
  to?: string;
  /**
   * Restrict to one website of the tenant; defaults to all of them. An unknown
   * website, or one of another tenant, reads as an empty heatmap.
   */
  websiteId?: string;
}

/**
 * Click heatmap of one page path across the tenant's websites, aggregated on
 * the implementer's grid. In a project that loads no implementing module, a
 * call through an optional dependency rejects at once. A call made before a
 * loaded module attaches waits for it; past 1,000 waiting calls, a new call
 * rejects with a `ProviderQueueFullError`. Storage failures reject too, so a
 * caller whose page works without a heatmap catches the rejection.
 */
export const GetClickHeatmap =
  InterfaceFunction<
    (query: MarketingHeatmapQuery) => Promise<MarketingHeatmapPayload>
  >();
export * from "./content";
