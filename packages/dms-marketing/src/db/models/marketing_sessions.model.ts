import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  MarketingSession,
  marketingSessionsTableName,
  type SessionBeforeImport,
} from "../tables/marketing_sessions.table";
import type { MarketingEvent } from "../tables/marketing_events.table";
import { deleteExpiredRows, EPOCH_LOWER_BOUND } from "./retention";

export interface SessionActivityDelta {
  pageviews: number;
  events: number;
  /** Absent when the batch joined an expired session it must not revive. */
  lastSeenAt?: Date;
  exitUrl?: string;
  beforeImport?: SessionBeforeImport;
}

export class MarketingSessionsModel extends BasicDataModel(
  MarketingSession,
  marketingSessionsTableName,
) {
  /**
   * Run on every collect batch that misses the session cache: getAll serves
   * the websiteId prefix of the compound index natively, the residual
   * visitorId filter and the sort walk the narrowed set.
   */
  async findLatestForVisitor(
    websiteId: string,
    visitorId: string,
  ): Promise<MarketingSession | undefined> {
    const results = await this.table
      .getAll(websiteId, "websiteId")
      .filter((doc) => doc.key("visitorId").eq(visitorId))
      .orderBy("startedAt", "desc")
      .slice(0, 1)
      .run();
    return results[0];
  }

  /**
   * One top-1 read per website, served by the `websiteId_lastSeenAt` index: a
   * group-max would fetch every retained session of every site. Websites with
   * no session are absent.
   */
  async getLastActivityByWebsites(
    websiteIds: string[],
  ): Promise<Map<string, number>> {
    const latest = await Promise.all(
      websiteIds.map(async (websiteId) => {
        const rows = await this.table
          .getAll(websiteId, "websiteId")
          .orderBy("lastSeenAt", "desc")
          .slice(0, 1)
          .pluck("lastSeenAt")
          .run();
        return [websiteId, rows[0]?.lastSeenAt] as const;
      }),
    );
    const activity = new Map<string, number>();
    for (const [websiteId, lastSeenAt] of latest) {
      if (lastSeenAt != null) {
        activity.set(websiteId, new Date(lastSeenAt).getTime());
      }
    }
    return activity;
  }

  /**
   * Fold one collect batch into the session's counters as a single native
   * update with server-side increments: concurrent batches (parallel beacons,
   * other instances) each add their own delta instead of overwriting the row
   * with whatever stale copy they hold.
   */
  async recordActivity(
    sessionId: string,
    delta: SessionActivityDelta,
  ): Promise<void> {
    await this.table
      .get(sessionId)
      .update((doc) => ({
        pageviewsCount: doc.key("pageviewsCount").add(delta.pageviews),
        eventsCount: doc.key("eventsCount").add(delta.events),
        ...(delta.lastSeenAt !== undefined && {
          lastSeenAt: delta.lastSeenAt,
        }),
        ...(delta.exitUrl !== undefined && { exitUrl: delta.exitUrl }),
        ...(delta.beforeImport && { beforeImport: delta.beforeImport }),
      }))
      .run();
  }

  /** The most recent session of a website, for the install check. */
  async getLatest(websiteId: string): Promise<MarketingSession | undefined> {
    const rows = await this.table
      .getAll(websiteId, "websiteId")
      .orderBy("lastSeenAt", "desc")
      .slice(0, 1)
      .run();
    return rows[0];
  }

  /**
   * Deletes the sessions last seen before `cutoff`: in one statement up to
   * `renewableFrom`, one by one after it. A database may delete the rows of a
   * selection by the date they had when the statement started, so only sessions
   * that no renewal brings past `cutoff` meanwhile are deleted that way.
   */
  async deleteOlderThan(cutoff: Date, renewableFrom: Date): Promise<number> {
    const longExpired = await this.table
      .between("lastSeenAt", EPOCH_LOWER_BOUND, renewableFrom)
      .delete()
      .run();
    const justExpired = await deleteExpiredRows(
      this.table,
      "lastSeenAt",
      EPOCH_LOWER_BOUND,
      cutoff,
    );
    return longExpired + justExpired;
  }

  async deleteByWebsite(websiteId: string): Promise<number> {
    return this.table.getAll([websiteId], "websiteId").delete().run();
  }

  /** Deletes the sessions of a website dated before `cutoff`. */
  async deleteByWebsiteBefore(websiteId: string, cutoff: Date): Promise<void> {
    await this.table
      .getAll([websiteId], "websiteId")
      .filter((doc) => doc.key("lastSeenAt").lt(cutoff))
      .delete()
      .run();
  }

  /**
   * Sets a session's counters to what `events`, oldest first, add up to. An
   * event other than a pageview that came once the session had expired counts,
   * and leaves it expired. No events left to count from, as past the raw events'
   * retention, leaves the session unchanged.
   */
  async restoreActivity(
    sessionId: string,
    events: Pick<MarketingEvent, "kind" | "url" | "timestamp">[],
    sessionIdleTimeoutMs: number,
  ): Promise<void> {
    const [first] = events;
    if (!first) return;
    let lastSeenAt = first.timestamp;
    for (const { kind, timestamp } of events) {
      const gap = timestamp.getTime() - lastSeenAt.getTime();
      if (kind === "pageview" || gap < sessionIdleTimeoutMs) {
        lastSeenAt = timestamp;
      }
    }
    const pageviews = events.filter((event) => event.kind === "pageview");
    const exit = pageviews.at(-1);
    await this.update(sessionId, {
      pageviewsCount: pageviews.length,
      eventsCount: events.length,
      lastSeenAt,
      ...(exit && { exitUrl: exit.url }),
    });
  }

  /** The sessions an import opened. Only read to resume a stopped import. */
  async listImported(
    websiteId: string,
    importId: string,
  ): Promise<MarketingSession[]> {
    return this.table
      .getAll([websiteId], "websiteId")
      .filter((doc) => doc.key("importId").eq(importId))
      .run();
  }

  /** What the sessions an import last counted a day in held before that day. */
  async listBeforeImport(
    websiteId: string,
    importId: string,
  ): Promise<Map<string, SessionBeforeImport>> {
    const sessions = await this.table
      .getAll([websiteId], "websiteId")
      .filter((doc) =>
        doc
          .key("beforeImport")
          .cast<SessionBeforeImport>()
          .key("importId")
          .eq(importId),
      )
      .run();
    return new Map(
      sessions.flatMap(({ _id, beforeImport }) =>
        beforeImport ? [[_id, beforeImport]] : [],
      ),
    );
  }

  async deleteMany(sessionIds: string[]): Promise<number> {
    if (sessionIds.length === 0) return 0;
    return this.table.getAll(sessionIds).delete().run();
  }
}
