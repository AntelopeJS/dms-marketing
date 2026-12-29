import { collect, pageview } from "../site.mjs";
import { same } from "../marketing.mjs";
import { edit } from "../store.mjs";
import { site, storedSessions } from "./collect-helpers.mjs";

/** @typedef {import("../marketing.mjs").Ctx} Ctx */

const MINUTE_MS = 60_000;

/** @type {{ id: string, title: string, run: (ctx: Ctx) => Promise<void> }[]} */
export const journeys = [
  {
    id: "the-default-session-idle-timeout-is-30-minutes",
    title: "with no configuration, a visitor back after 29 minutes is in the same session and after 31 minutes in a new one",
    async run(ctx) {
      const shop = await site(ctx);
      for (const idle of [29, 31]) {
        const ua = `Mozilla/5.0 Chrome/130 idle-${idle}`;
        const first = await collect(ctx, `first visit of the ${idle}-minute visitor`, shop, [pageview(shop, `/first-${idle}`)], { ua });
        await ctx.verify(`${idle}: the first visit opens a session`, [same("accepted", first.accepted, 1)], { critical: true });
        const before = (await storedSessions(ctx, shop)).length;
        const stale = new Date(Date.now() - idle * MINUTE_MS);
        await edit(ctx, "marketing_sessions", { entryUrl: `/first-${idle}` }, { lastSeenAt: stale, startedAt: stale });
        await ctx.restartBackend();
        const again = await collect(ctx, `second visit after ${idle} minutes`, shop, [pageview(shop, `/second-${idle}`)], { ua });
        await ctx.verify(`${idle} minutes of silence`, [same("accepted", again.accepted, 1), same("sessions added by the second visit", (await storedSessions(ctx, shop)).length - before, idle < 30 ? 0 : 1)]);
      }
    },
  },
];
