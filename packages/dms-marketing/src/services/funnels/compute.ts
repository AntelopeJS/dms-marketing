import type { FunnelEvent } from "@/db";
import type { Funnel, FunnelStep } from "@/db/tables/funnels.table";
import { stepPathMatcher } from "./step-path";

/** What the counting core needs of a funnel. */
export type FunnelDefinition = Pick<Funnel, "steps" | "conversionWindowMs">;

interface FunnelStepSessions {
  step: FunnelStep;
  sessions: number;
  conversionRate: number;
}

/** How far a group of sessions went, step by step. */
export interface FunnelProgress {
  totalSessions: number;
  steps: FunnelStepSessions[];
}

interface FunnelStepResult extends FunnelStepSessions {
  /** Events of the window matching the step, in order or not: 0 means the
   * site never sent it, and no rate past it is worth reading. */
  matches: number;
}

export interface FunnelComputation {
  totalSessions: number;
  /** Events of the window: 0 means the site sent nothing over it at all. */
  events: number;
  steps: FunnelStepResult[];
}

type StepMatcher = (event: FunnelEvent) => boolean;

interface SessionProgress {
  reached: number;
  readonly enteredAt: number;
}

/**
 * A page step matches its path whatever was pasted around it (see
 * normalizeStepPath), ignoring the case and a trailing slash, or as a prefix
 * when it ends in `*`; an event step matches its name exactly.
 */
function stepMatcher(step: FunnelStep): StepMatcher {
  if (step.kind === "custom") {
    return (event) => event.kind === "custom" && event.name === step.value;
  }
  const matchesPath = stepPathMatcher(step.value);
  return (event) => event.kind === "pageview" && matchesPath(event.path);
}

/**
 * The counting core as a fold over events, oldest first: per step, the events
 * that matched it, and per session that entered, how far it went. Memory holds
 * one entry per session that matched the first step.
 */
export class FunnelTally {
  readonly #funnel: FunnelDefinition;
  readonly #matchers: StepMatcher[];
  readonly #matches: number[];
  readonly #sessions = new Map<string, SessionProgress>();

  constructor(funnel: FunnelDefinition) {
    this.#funnel = funnel;
    this.#matchers = funnel.steps.map(stepMatcher);
    this.#matches = funnel.steps.map(() => 0);
  }

  /** The steps an event matches: the same for all those of a path or a name. */
  stepsMatching(event: FunnelEvent): number[] {
    return this.#matchers.flatMap((matches, i) => (matches(event) ? [i] : []));
  }

  /**
   * Counts one event, no older than the ones before it in its session.
   *
   * @param steps What {@link stepsMatching} says of the event
   */
  add(event: FunnelEvent, steps = this.stepsMatching(event)): void {
    for (const step of steps) this.#matches[step]++;
    const session = this.#sessions.get(event.sessionId);
    if (!session) {
      if (steps.includes(0)) {
        this.#sessions.set(event.sessionId, {
          reached: 1,
          enteredAt: event.at,
        });
      }
      return;
    }
    const inTime =
      event.at - session.enteredAt <= this.#funnel.conversionWindowMs;
    if (inTime && steps.includes(session.reached)) session.reached++;
  }

  /** The progress of the sessions of `ids`, each once. */
  progressOf(ids: Iterable<string>): FunnelProgress {
    const { steps } = this.#funnel;
    const reached = steps.map(() => 0);
    for (const id of ids) {
      const steps = this.#sessions.get(id)?.reached ?? 0;
      for (let i = 0; i < steps; i++) reached[i]++;
    }
    const entered = reached[0] ?? 0;
    return {
      totalSessions: entered,
      steps: steps.map((step, i) => ({
        step,
        sessions: reached[i],
        conversionRate: entered > 0 ? reached[i] / entered : 0,
      })),
    };
  }

  /**
   * @param events How many events the window holds, those no step matches
   * included, as far as the caller counted
   */
  result(events: number): FunnelComputation {
    const { totalSessions, steps } = this.progressOf(this.#sessions.keys());
    return {
      totalSessions,
      events: steps.length > 0 ? events : 0,
      steps: steps.map((step, i) => ({ ...step, matches: this.#matches[i] })),
    };
  }
}
