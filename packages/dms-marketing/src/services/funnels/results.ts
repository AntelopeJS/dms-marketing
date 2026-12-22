import { type FunnelEvent, MarketingEventsModel } from "@/db";
import type { Funnel, FunnelExperiment } from "@/db/tables/funnels.table";
import {
  type ExperimentResults,
  ExperimentTally,
} from "@/services/experiments/results";
import type { QueryWindow } from "@/services/period";
import { type FunnelComputation, FunnelTally } from "./compute";
import { stepPathMatcher } from "./step-path";

/** Past this many paths, a read takes every pageview and sifts them here. */
const MAX_FILTERED_PATHS = 500;

export interface FunnelResults {
  computation: FunnelComputation;
  /** Present when the funnel carries an experiment past draft. */
  experiment?: ExperimentResults;
  /** The window the numbers cover, epoch milliseconds: the requested period
   * on a plain funnel, else the experiment's first start to its last stop —
   * a pause inside it counts for nothing. The read itself reaches one
   * conversion window past the last stop, so a session exposed just before
   * it still counts its goal. */
  window: { since: number; until: number };
}

/** What a result read needs of a funnel, so a draft that is not saved reads too. */
export type ReadableFunnel = Pick<
  Funnel,
  "websiteId" | "steps" | "conversionWindowMs" | "experiment"
>;

interface EventWindow {
  since: number;
  until: number;
}

/**
 * The stretches of time a split served traffic. An experiment is read over
 * its own runs and not over the pane's period: stopping ends assignment, so
 * anything exposed past a stop is what the stop cannot reach (a page loaded
 * before it, a hand-rolled `dmsMarketing.exposure()` call, a forged beacon),
 * and a finished test whose numbers moved with whatever period the pane
 * happens to show would never be final. A split stopped and started again
 * has several runs, and the pause between them belongs to neither.
 *
 * Null while the split has never served traffic — a draft has no results,
 * only the plain funnel underneath it. Every other status has been through
 * `running`, which appends a run, so the list is never empty here.
 */
function runWindows(
  experiment: FunnelExperiment,
  until: number,
): EventWindow[] | null {
  if (experiment.status === "draft") {
    return null;
  }
  return experiment.runs.map((run) => ({
    since: run.startedAt,
    until: run.stoppedAt ?? until,
  }));
}

/**
 * One read covering every run, plus the tail the last one's exposed sessions
 * may still be converting in: a session exposed a minute before the stop has
 * the funnel's whole conversion window to reach the goal, and cutting the
 * read at the stop would drop those conversions — and move the numbers at the
 * moment of stopping, which is the opposite of freezing them.
 */
function readWindow(
  runs: EventWindow[],
  funnel: ReadableFunnel,
  until: number,
): EventWindow {
  const { since, until: last } = coveredWindow(runs);
  return {
    since,
    until: Math.min(last + funnel.conversionWindowMs, until),
  };
}

function isWithinRuns({ at }: FunnelEvent, runs: EventWindow[]): boolean {
  return runs.some((run) => at >= run.since && at <= run.until);
}

/** What the numbers cover, end to end: the pause inside is the price of one
 * line instead of a list the pane would have to explain. */
function coveredWindow(runs: EventWindow[]): EventWindow {
  return {
    since: Math.min(...runs.map((run) => run.since)),
    until: Math.max(...runs.map((run) => run.until)),
  };
}

/** How long the runs served traffic: the pauses between them count for nothing. */
function servedMs(runs: EventWindow[]): number {
  return runs.reduce((sum, run) => sum + Math.max(0, run.until - run.since), 0);
}

/** The paths of the window a page step matches, or undefined past the limit. */
function pathsToRead(
  steps: Funnel["steps"],
  viewed: readonly string[],
): string[] | undefined {
  const matchers = steps
    .filter((step) => step.kind === "url")
    .map((step) => stepPathMatcher(step.value));
  const paths = viewed.filter((path) =>
    matchers.some((matches) => matches(path)),
  );
  return paths.length > MAX_FILTERED_PATHS ? undefined : paths;
}

/**
 * Read-time computation over the raw events of the period, so a definition
 * change re-reads history: precomputed counters could not. It counts what the
 * window holds, then reads only the events a step matches. One pass feeds the
 * funnel and, when the row carries a started experiment, the per-arm read; the
 * window is then the experiment's runs rather than the requested period, and
 * the plain funnel figure follows it (the pane shows the arms, not the merged
 * funnel, as soon as a split runs).
 */
export async function funnelResultsIn(
  funnel: ReadableFunnel,
  tenantId: string,
  window: Pick<QueryWindow, "since" | "until">,
): Promise<FunnelResults> {
  const until = window.until.getTime();
  const experiment = funnel.experiment;
  const runs = experiment ? runWindows(experiment, until) : null;
  const read = runs
    ? readWindow(runs, funnel, until)
    : { since: window.since.getTime(), until };
  const events = new MarketingEventsModel(tenantId);
  const query = {
    websiteIds: [funnel.websiteId],
    since: new Date(read.since),
    until: new Date(read.until),
  };
  const traffic = await events.countFunnelTraffic(query);
  const plain = new FunnelTally(funnel);
  const arms = runs && experiment ? new ExperimentTally(experiment) : null;
  let exposures = 0;
  for await (const event of events.funnelEvents({
    ...query,
    paths: pathsToRead(funnel.steps, traffic.paths),
    names: funnel.steps.flatMap((step) =>
      step.kind === "custom" ? [step.value] : [],
    ),
    withExposures: runs !== null,
  })) {
    if (event.kind !== "exposure") {
      plain.add(event);
    } else if (runs && isWithinRuns(event, runs)) {
      arms?.add(event);
      exposures++;
    }
  }
  return {
    computation: plain.result(traffic.events + exposures),
    experiment: runs && arms ? arms.result(plain, servedMs(runs)) : undefined,
    window: runs ? coveredWindow(runs) : read,
  };
}
