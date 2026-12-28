import { type FunnelEvent, MarketingEventsModel } from "@/db";
import type { Funnel, FunnelExperiment } from "@/db/tables/funnels.table";
import {
  type ExperimentResults,
  ExperimentTally,
} from "@/services/experiments/results";
import type { QueryWindow } from "@/services/period";
import { type FunnelComputation, FunnelTally } from "./compute";
import { type StepPathCondition, stepPathCondition } from "./step-path";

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
  now: number,
): EventWindow[] | null {
  if (experiment.status === "draft") {
    return null;
  }
  return experiment.runs.map((run) => ({
    since: run.startedAt,
    until: run.stoppedAt ?? now,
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
  now: number,
): EventWindow {
  const { since, until: last } = coveredWindow(runs);
  return {
    since,
    until: Math.min(last + funnel.conversionWindowMs, now),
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

/** One export of the period, and the funnels it feeds. */
interface SharedRead {
  tallies: FunnelTally[];
  /** What the paths to read meet, each condition once. */
  paths: ReadonlyMap<string, StepPathCondition>;
  names: ReadonlySet<string>;
}

function pathsToRead(steps: Funnel["steps"]): StepPathCondition[] {
  return steps.flatMap((step) =>
    step.kind === "url" ? [stepPathCondition(step.value)] : [],
  );
}

function namesToRead(steps: Funnel["steps"]): string[] {
  return steps.flatMap((step) => (step.kind === "custom" ? [step.value] : []));
}

function joined(a: SharedRead, b: SharedRead): SharedRead {
  return {
    tallies: [...a.tallies, ...b.tallies],
    paths: new Map([...a.paths, ...b.paths]),
    names: a.names.union(b.names),
  };
}

/**
 * Joins the reads of a period, so that the store goes through it once. Two that
 * would look for more than {@link MAX_FILTERED_PATHS} paths together stay
 * apart.
 */
function sharedReads(reads: readonly SharedRead[]): SharedRead[] {
  return reads.reduce<SharedRead[]>((shared, read) => {
    const index = shared.findIndex(
      (other) => joined(other, read).paths.size <= MAX_FILTERED_PATHS,
    );
    return index === -1
      ? [...shared, read]
      : shared.with(index, joined(shared[index], read));
  }, []);
}

interface CountedSteps {
  tally: FunnelTally;
  steps: number[];
}

type ExposureEvent = Extract<FunnelEvent, { kind: "exposure" }>;

/**
 * Adds each event to the tallies that count it. The steps it matches are found
 * once per path and event name of a page of events, so a funnel costs nothing on
 * the events of the others and memory holds no list of the paths of the period.
 */
async function tallyEvents(
  pages: AsyncIterable<Iterable<FunnelEvent>>,
  tallies: readonly FunnelTally[],
  onExposure?: (event: ExposureEvent) => void,
): Promise<void> {
  const stepsCounting = (event: FunnelEvent) =>
    tallies
      .map((tally) => ({ tally, steps: tally.stepsMatching(event) }))
      .filter(({ steps }) => steps.length > 0);
  for await (const page of pages) {
    const byPath = new Map<string, CountedSteps[]>();
    const byName = new Map<string | null, CountedSteps[]>();
    for (const event of page) {
      if (event.kind === "exposure") {
        onExposure?.(event);
        continue;
      }
      const [known, value] =
        event.kind === "pageview" ? [byPath, event.path] : [byName, event.name];
      let counted = known.get(value);
      if (!counted) {
        counted = stepsCounting(event);
        known.set(value, counted);
      }
      for (const { tally, steps } of counted) tally.add(event, steps);
    }
  }
}

/**
 * The results of funnels of one website over one period, in their order. They
 * share the exports of its events. Pass no started split:
 * {@link funnelResultsIn} reads it over its own runs.
 *
 * `computation.events` is the exact number of events of the period. With
 * `countLimit` it stops there, so a limit of 1 only tells whether there is one.
 */
export async function periodResults(
  funnels: readonly ReadableFunnel[],
  tenantId: string,
  { since, until }: Pick<QueryWindow, "since" | "until">,
  countLimit?: number,
): Promise<FunnelResults[]> {
  const [first] = funnels;
  if (!first) return [];
  const events = new MarketingEventsModel(tenantId);
  const query = { websiteIds: [first.websiteId], since, until };
  const tallies = funnels.map((funnel) => new FunnelTally(funnel));
  const reads = funnels.map(({ steps }, index): SharedRead => ({
    tallies: [tallies[index]],
    paths: new Map(
      pathsToRead(steps).map((path) => [`${path.op} ${path.value}`, path]),
    ),
    names: new Set(namesToRead(steps)),
  }));
  const [collected] = await Promise.all([
    events.countFunnelEvents(query, countLimit),
    ...sharedReads(reads).map(({ tallies, paths, names }) =>
      tallyEvents(
        events.funnelEvents({
          ...query,
          paths: [...paths.values()],
          names: [...names],
          withExposures: false,
        }),
        tallies,
      ),
    ),
  ]);
  return tallies.map((tally) => ({
    computation: tally.result(collected),
    experiment: undefined,
    window: { since: since.getTime(), until: until.getTime() },
  }));
}

/**
 * Read-time computation over the raw events of the period, so a definition
 * change re-reads history: precomputed counters could not. It counts what the
 * window holds and, at the same time, reads the events a step can match, page by
 * page. The two reads are not one snapshot: an event stored between them can be
 * in the count and not in the steps. One pass feeds the funnel and, when the row
 * carries a started experiment, the per-arm read; the window is then the
 * experiment's runs rather than the requested period, and the plain funnel
 * figure follows it (the pane shows the arms, not the merged funnel, as soon as
 * a split runs). `countLimit` is that of {@link periodResults}, the exposures of
 * a split counted beside it.
 */
export async function funnelResultsIn(
  funnel: ReadableFunnel,
  tenantId: string,
  window: Pick<QueryWindow, "since" | "until">,
  countLimit?: number,
): Promise<FunnelResults> {
  const now = Date.now();
  const experiment = funnel.experiment;
  const runs = experiment ? runWindows(experiment, now) : null;
  if (!experiment || !runs) {
    const [results] = await periodResults(
      [funnel],
      tenantId,
      window,
      countLimit,
    );
    return results;
  }
  const read = readWindow(runs, funnel, now);
  const events = new MarketingEventsModel(tenantId);
  const query = {
    websiteIds: [funnel.websiteId],
    since: new Date(read.since),
    until: new Date(read.until),
  };
  const plain = new FunnelTally(funnel);
  const arms = new ExperimentTally(experiment);
  let exposures = 0;
  const [collected] = await Promise.all([
    events.countFunnelEvents(query, countLimit),
    tallyEvents(
      events.funnelEvents({
        ...query,
        paths: pathsToRead(funnel.steps),
        names: namesToRead(funnel.steps),
        withExposures: true,
      }),
      [plain],
      (event) => {
        if (!isWithinRuns(event, runs)) return;
        arms.add(event);
        exposures++;
      },
    ),
  ]);
  return {
    computation: plain.result(collected + exposures),
    experiment: arms.result(plain, servedMs(runs)),
    window: coveredWindow(runs),
  };
}
