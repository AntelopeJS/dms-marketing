import { GetModel } from "@antelopejs/interface-database-decorators";
import type { EventRetention } from "@antelopejs/interface-event-store";
import { getBaseConfig } from "@/config";
import { MS_PER_DAY } from "@/types/constants";
import { MarketingSettingsModel } from "../models/marketing_settings.model";

/**
 * The retention in force, read from the settings row itself: the copy
 * `getConfig()` holds is the deployment default until the row was loaded, and
 * a purge that ran on it would delete what a longer retention keeps.
 */
export async function retentionInForce(
  setting: "rawEventsRetention" | "statisticsRetention",
): Promise<Exclude<EventRetention, "forever">> {
  const settings = await GetModel(MarketingSettingsModel).getSingleton();
  const kept = settings?.[setting] ?? getBaseConfig()[setting];
  return { days: kept / MS_PER_DAY };
}
