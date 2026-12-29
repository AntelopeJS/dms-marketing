import type { MarketingSessionsModel, SessionActivityDelta } from "@/db";
import type {
  MarketingSession,
  SessionBeforeImport,
} from "@/db/tables/marketing_sessions.table";
import type { SessionStore } from "./sessionize";

/**
 * The sessions of one replayed day. A visitor's latest session is read once.
 * One stored before the day takes each batch that joins it at once, with what
 * it held before the day. Those the day opens stay in memory, counted by ingestion, until the import stores each
 * of them once.
 */
export class DaySessions implements SessionStore {
  private readonly latest = new Map<string, MarketingSession | undefined>();
  private readonly openedById = new Map<string, MarketingSession>();
  private readonly beforeDay = new Map<string, SessionBeforeImport>();

  constructor(
    private readonly model: MarketingSessionsModel,
    private readonly importId: string,
    private readonly day: number,
  ) {}

  /** The sessions to store, each with the counters of the batches it took. */
  get opened(): MarketingSession[] {
    return [...this.openedById.values()];
  }

  hasOpened(session: MarketingSession): boolean {
    return this.openedById.has(session._id);
  }

  async findLatestForVisitor(
    websiteId: string,
    visitorId: string,
  ): Promise<MarketingSession | undefined> {
    if (!this.latest.has(visitorId)) {
      const stored = await this.model.findLatestForVisitor(
        websiteId,
        visitorId,
      );
      this.latest.set(visitorId, stored);
      if (stored) {
        this.beforeDay.set(stored._id, {
          importId: this.importId,
          day: this.day,
          pageviewsCount: stored.pageviewsCount,
          eventsCount: stored.eventsCount,
          lastSeenAt: stored.lastSeenAt.getTime(),
          exitUrl: stored.exitUrl,
        });
      }
    }
    return this.latest.get(visitorId);
  }

  async insert(session: MarketingSession): Promise<string[]> {
    this.openedById.set(session._id, session);
    const known = this.latest.get(session.visitorId);
    if (!known || known.startedAt <= session.startedAt) {
      this.latest.set(session.visitorId, session);
    }
    return [session._id];
  }

  async recordActivity(
    sessionId: string,
    delta: SessionActivityDelta,
  ): Promise<void> {
    if (this.openedById.has(sessionId)) return;
    await this.model.recordActivity(sessionId, {
      ...delta,
      beforeImport: this.beforeDay.get(sessionId),
    });
  }
}
