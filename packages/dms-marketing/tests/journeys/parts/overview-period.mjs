import { list, mkt, num, pick, same } from "../marketing.mjs";
import { declare } from "./funnels-helpers.mjs";
import { block, history, period, shop, utcDay } from "./overview-helpers.mjs";

/** @typedef {import("../marketing.mjs").Ctx} Ctx */

/** The default period and a 7-day window's edges (design/context-and-period.md). */
export const journeys = [
  {
    id: "a-read-without-a-period-covers-today-and-the-6-days-before",
    title: "with no period the Overview reads 7 days: a session 6 days ago counts, one 7 days ago does not; a 7-day window from the period scope reads the same days",
    entryPoint: "GET /api/marketing/stats/overview, GET /api/marketing/blocks/kpi",
    async run(/** @type {Ctx} */ ctx) {
      const site = await shop(ctx);
      await history(ctx, site, [
        { visitor: "day-6", daysAgo: 6, minutes: [0], paths: ["/a"] },
        { visitor: "day-7", daysAgo: 7, minutes: [0], paths: ["/a"] },
      ]);
      const unscoped = await mkt(ctx, "the overview with no period", "GET", `/stats/overview?website=${site.id}`);
      const week = await block(ctx, site, "/blocks/kpi?metric=pageviews", period(6, 0, "none"));
      await ctx.verify("the window edges", [
        same("no period: the session of 6 days ago only", num(unscoped.body, "totals", "pageviews"), 1),
        same("the last 7 days from the period scope: the session of 6 days ago only", num(week.body, "value"), 1),
      ]);
    },
  },
  {
    id: "a-period-running-past-today-reads-its-elapsed-days",
    title: "a period of 7 days whose last 3 are still to come reads its first 4 days, against the first 4 of its comparison",
    entryPoint: "GET /api/marketing/blocks/kpi, GET /api/marketing/blocks/traffic",
    async run(/** @type {Ctx} */ ctx) {
      const site = await shop(ctx);
      await history(ctx, site, [
        { visitor: "in", daysAgo: 2, minutes: [0], paths: ["/a"] },
        { visitor: "before", daysAgo: 5, minutes: [0, 1], paths: ["/a", "/b"] },
        { visitor: "compared", daysAgo: 9, minutes: [0, 1, 2], paths: ["/a", "/b", "/c"] },
      ]);
      const kpi = await block(ctx, site, "/blocks/kpi?metric=pageviews", period(3, -3));
      const traffic = await block(ctx, site, "/blocks/traffic?metric=pageviews", period(3, -3));
      await ctx.verify("the elapsed days of both windows", [
        same("the period: 2 days ago counts, 5 days ago is before it", num(kpi.body, "value"), 1),
        same("the comparison: 9 days ago counts, 5 days ago matches a day still to come", num(kpi.body, "previousValue"), 3),
        same("the chart draws 4 days, from 3 days ago to today", list(traffic.body, "series", 0, "data").map((point) => pick(point, "x")), [3, 2, 1, 0].map(utcDay)),
        same("and 4 days of the comparison", list(traffic.body, "comparisonSeries", 0, "data").map((point) => pick(point, "y")), [0, 3, 0, 0]),
      ]);
    },
  },
  {
    id: "a-period-still-to-come-shows-no-data",
    title: "every read of a period wholly in the future, one starting tomorrow included, answers with no data",
    entryPoint: "GET /api/marketing/blocks/*, GET /api/marketing/stats/*, GET /api/marketing/funnels/*",
    async run(/** @type {Ctx} */ ctx) {
      const site = await shop(ctx);
      await history(ctx, site, [
        { visitor: "recent", daysAgo: 1, minutes: [0, 1], paths: ["/a", "/b"], custom: ["signup"] },
        { visitor: "earlier", daysAgo: 4, minutes: [0, 1], paths: ["/a", "/b"], custom: ["signup"] },
      ]);
      const funnel = await declare(ctx, site, { id: "future-funnel", steps: [{ kind: "url", value: "/a" }, { kind: "custom", value: "signup" }] });
      await ctx.verify("the funnel is declared", [same("status", funnel.status, 200)], { critical: true });
      for (const [name, window] of [["starting tomorrow", period(-1, -6)], ["starting in 10 days", period(-10, -15)]]) {
        const read = (/** @type {string} */ path) => block(ctx, site, path, window);
        const kpi = await read("/blocks/kpi?metric=pageviews");
        const traffic = await read("/blocks/traffic?metric=pageviews");
        const top = await read("/blocks/top?dimension=topPages");
        const campaigns = await read("/blocks/campaigns/rows");
        const overview = await read("/stats/overview");
        const pages = await read("/stats/pages");
        const heatmap = await read("/stats/heatmap?path=/a");
        const scroll = await read("/stats/scroll?path=/a");
        const rows = await read("/funnels/rows");
        const results = await read("/funnels/future-funnel/results");
        const others = [];
        for (const path of ["/blocks/quality", "/blocks/devices", "/blocks/channels", "/blocks/tops?group=content", "/blocks/tops?group=acquisition", "/blocks/tops?group=audience", "/blocks/tops?group=events", "/blocks/campaigns/notice?kind=tagged", "/blocks/campaigns/notice?kind=missing", "/funnels/winner", "/funnels/templates"]) others.push([path, (await read(path)).status]);
        await ctx.verify(`a period ${name} holds nothing`, [
          same("no pageview, no previous value, no change, no sparkline", kpi.body, { value: 0, sparkline: [] }),
          same("a chart without a point", [traffic.status, num(traffic.body, "value"), list(traffic.body, "series").map((line) => pick(line, "data")), pick(traffic.body, "comparisonSeries")], [200, 0, [[]], undefined]),
          same("no page in the list", [top.status, pick(top.body, "items")], [200, []]),
          same("no campaign", [campaigns.status, num(campaigns.body, "total")], [200, 0]),
          same("no day in the overview", [overview.status, pick(overview.body, "days")], [200, []]),
          same("no visited page", [pages.status, pick(pages.body, "pages")], [200, []]),
          same("no click", [heatmap.status, num(heatmap.body, "totalClicks")], [200, 0]),
          same("no scroll", [scroll.status, num(scroll.body, "views")], [200, 0]),
          same("the funnel is listed", [rows.status, num(rows.body, "total")], [200, 1]),
          same("no session enters the funnel", [results.status, num(results.body, "computation", "steps", 0, "sessions")], [200, 0]),
          same("every other read answers", others.filter(([, status]) => status !== 200), []),
        ]);
      }
    },
  },
];
