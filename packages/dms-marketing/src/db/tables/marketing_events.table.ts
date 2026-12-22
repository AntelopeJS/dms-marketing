import { GetModel } from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import {
  EventField,
  type EventRetention,
  Filterable,
  type NewEvent,
  RegisterEventStream,
  TimeField,
  WorkspaceEvent,
} from "@antelopejs/interface-event-store";
import { getBaseConfig } from "@/config";
import type { EventKind } from "@/types";
import { MS_PER_DAY } from "@/types/constants";
import type { TrackedEventInput } from "@/types/events";
import { MarketingSettingsModel } from "../models/marketing_settings.model";

/**
 * The retention in force, read from the settings row itself: the copy
 * `getConfig()` holds is the deployment default until the row was loaded, and
 * a purge that ran on it would delete what a longer retention keeps.
 */
async function rawEventsRetention(): Promise<EventRetention> {
  const settings = await GetModel(MarketingSettingsModel).getSingleton();
  const kept =
    settings?.rawEventsRetention ?? getBaseConfig().rawEventsRetention;
  return { days: kept / MS_PER_DAY };
}

/**
 * Raw event stream: the source funnels, retention cohorts and heatmaps are
 * computed from. Deliberately thin (no headers, no IP, no user agent:
 * identity is the anonymous visitor hash) and short-lived: the event store
 * purges it once a day by `rawEventsRetention`, dashboards read the daily
 * rollup.
 *
 * `storedIn` names the schema of a table called like the stream, which can hold
 * rows older than the stream: every column it has is declared here, with its
 * type, or reads would leave it out.
 *
 * `websiteId` is the one field with an index. Reads that filter start from a
 * website, and the other fields only sift its events: an index on each would
 * tax the module's heaviest write path.
 */
@RegisterEventStream("marketing_events", {
  retention: rawEventsRetention,
  storedIn: { schema: TENANT_SCHEMA_NAME },
})
export class MarketingEvent extends WorkspaceEvent {
  @Filterable()
  @EventField("string")
  declare websiteId: string;

  @TimeField()
  declare timestamp: Date;

  /** Timestamp at midnight UTC (ms). */
  @EventField("number")
  declare day: number;

  @Filterable({ index: false })
  @EventField("string")
  declare kind: EventKind;

  @Filterable({ index: false })
  @EventField("string")
  declare sessionId: string;

  @EventField("string")
  declare visitorId: string;

  /** Path only: query strings are dropped at ingestion so stray PII in URLs
   * never reaches storage (UTM fields are extracted onto the session). */
  @Filterable({ index: false })
  @EventField("string")
  declare url: string;

  @EventField("string")
  declare referrerDomain?: string;

  /** Custom event name, or experiment key for "exposure" events. */
  @EventField("string")
  declare name?: string;

  /** The import that wrote this event; absent on live traffic. */
  @Filterable({ index: false })
  @EventField("string")
  declare importId?: string;

  /** Kind-specific payload: a click's, a scroll's or a pageview's, an exposure's experiment and variation, or custom. */
  @Filterable()
  @EventField("json")
  declare data?: TrackedEventInput["data"];
}

/** An event to append: only an import gives it its `_id`. */
export type NewMarketingEvent = NewEvent<MarketingEvent>;
