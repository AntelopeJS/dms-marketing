import type { MarketingSessionsModel, SessionActivityDelta } from "@/db";
import type { MarketingSession } from "@/db/tables/marketing_sessions.table";
import type { SessionStore } from "./sessionize";

/**
 * The sessions of one replayed day. A visitor's latest session is read once.
 * One stored before the day takes each batch that joins it at once. Those the
 * day opens stay in memory, counted by ingestion, until the import stores each
 * of them once.
 */
export class DaySessions implements SessionStore {
  private readonly latest = new Map<string, MarketingSession | undefined>();
  private readonly openedById = new Map<string, MarketingSession>();

  constructor(private readonly model: MarketingSessionsModel) {}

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
      this.latest.set(
        visitorId,
        await this.model.findLatestForVisitor(websiteId, visitorId),
      );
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
    await this.model.recordActivity(sessionId, delta);
  }
}
