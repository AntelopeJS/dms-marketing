import type { FunnelEvent } from "@/db";
import type { FunnelExperiment } from "@/db/tables/funnels.table";
import type { FunnelProgress, FunnelTally } from "@/services/funnels/compute";
import {
  MIN_DECISION_CONVERSIONS,
  MIN_DECISION_DAYS,
  MS_PER_DAY,
} from "@/types/constants";
import { normalizedWeights } from "./assign";
import {
  comparisonAlpha,
  liftInterval,
  type SrmCheck,
  sampleRatioCheck,
  twoProportionTest,
} from "./stats";

interface VariationResult {
  key: string;
  /** The arm's denominator: sessions exposed to it, converted or not. */
  exposedSessions: number;
  computation: FunnelProgress;
  /** Last step over exposedSessions — entering the funnel is an outcome the
   * variation influences, so the funnel's own entered-based rates are not
   * comparable across arms. */
  conversionRate: number;
  /** Exposed sessions that reached the goal. */
  conversions: number;
  /** Relative to the control's conversion; null on the control itself. */
  uplift: number | null;
  /** Bounds of `uplift` at the test's level; null wherever the p-value is. */
  upliftLow: number | null;
  upliftHigh: number | null;
  pValue: number | null;
  significant: boolean | null;
}

/** Whether a verdict may be acted on yet, and what it still waits for. */
interface ExperimentDecision {
  /** Days the split has served traffic, pauses left out. */
  days: number;
  minDays: number;
  minConversions: number;
  /** A full week served and every arm that gets traffic past the conversions floor. */
  ready: boolean;
}

export interface ExperimentResults {
  control: string;
  /** Level each challenger is tested at (Bonferroni past two arms that get traffic). */
  alpha: number;
  variations: VariationResult[];
  srm: SrmCheck;
  decision: ExperimentDecision;
}

/** Sentinel for sessions seen under two variations (salt rotation, edits):
 * excluded from every arm rather than counted twice. */
const MIXED = null;

interface ArmCount {
  key: string;
  exposed: number;
  conversions: number;
  computation: FunnelProgress;
}

/**
 * The per-arm read of a split, as a fold over exposures: each session is
 * mapped to an arm by its own exposure events (the recorded exposure is the
 * authority, never a re-derived assignment). Holds one entry per exposed
 * session.
 *
 * Every exposure handed in counts. Bounding them to the split's runs is the
 * loader's job (services/funnels/results), which owns the dates.
 */
export class ExperimentTally {
  readonly #experiment: FunnelExperiment;
  readonly #armOf = new Map<string, string | typeof MIXED>();

  constructor(experiment: FunnelExperiment) {
    this.#experiment = experiment;
  }

  add(event: FunnelEvent): void {
    if (
      event.kind !== "exposure" ||
      event.experiment !== this.#experiment.key ||
      !this.#experiment.variations.some(({ key }) => key === event.variation)
    ) {
      return;
    }
    const arm = this.#armOf.get(event.sessionId);
    this.#armOf.set(
      event.sessionId,
      arm === undefined || arm === event.variation ? event.variation : MIXED,
    );
  }

  /**
   * Rates, uplifts and tests per arm, the sample ratio check and the
   * decision rule.
   *
   * @param goal How far each session went in the funnel
   * @param servedMs How long the split served traffic
   */
  result(goal: FunnelTally, servedMs: number): ExperimentResults {
    const exposed = Map.groupBy(this.#armOf, ([, arm]) => arm);
    const counts: ArmCount[] = this.#experiment.variations.map(({ key }) => {
      const sessions = (exposed.get(key) ?? []).map(([sessionId]) => sessionId);
      const computation = goal.progressOf(sessions);
      return {
        key,
        exposed: sessions.length,
        conversions: computation.steps.at(-1)?.sessions ?? 0,
        computation,
      };
    });
    const weights = normalizedWeights(this.#experiment.variations);
    const control = counts[0];
    const compared = counts.filter(
      (arm, index) => arm === control || weights[index] > 0,
    );
    const alpha = comparisonAlpha(compared.length);
    const days = servedMs / MS_PER_DAY;
    return {
      control: control.key,
      alpha,
      variations: counts.map((arm, index) =>
        variationResult(arm, control, index === 0, alpha),
      ),
      decision: {
        days,
        minDays: MIN_DECISION_DAYS,
        minConversions: MIN_DECISION_CONVERSIONS,
        ready:
          days >= MIN_DECISION_DAYS &&
          compared.every((arm) => arm.conversions >= MIN_DECISION_CONVERSIONS),
      },
      srm: sampleRatioCheck(
        counts.map((arm) => arm.exposed),
        weights,
      ),
    };
  }
}

function variationResult(
  arm: ArmCount,
  control: ArmCount,
  untested: boolean,
  alpha: number,
): VariationResult {
  const controlRate =
    control.exposed > 0 ? control.conversions / control.exposed : 0;
  const rate = arm.exposed > 0 ? arm.conversions / arm.exposed : 0;
  const isControl = arm === control;
  const test = untested
    ? { pValue: null, significant: null }
    : twoProportionTest(
        control.conversions,
        control.exposed,
        arm.conversions,
        arm.exposed,
        alpha,
      );
  const interval =
    test.pValue === null || controlRate === 0
      ? null
      : liftInterval(
          control.conversions,
          control.exposed,
          arm.conversions,
          arm.exposed,
          alpha,
        );
  return {
    key: arm.key,
    exposedSessions: arm.exposed,
    computation: arm.computation,
    conversionRate: rate,
    conversions: arm.conversions,
    uplift:
      isControl || controlRate === 0
        ? null
        : (rate - controlRate) / controlRate,
    upliftLow: interval?.low ?? null,
    upliftHigh: interval?.high ?? null,
    pValue: test.pValue,
    significant: test.significant,
  };
}
