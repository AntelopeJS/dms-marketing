import { check, pick, same } from "../../../packages/dms-marketing/tests/journeys/marketing.mjs";
import { open, stored as storedEvents, waitFor } from "./tracker-helpers.mjs";
import { stored } from "../../../packages/dms-marketing/tests/journeys/parts/snapshots-helpers.mjs";

/** @typedef {import("../../../packages/dms-marketing/tests/journeys/marketing.mjs").Ctx} Ctx */

const PAGE_SCRIPT = `
const input = document.createElement("input");
input.type = "text"; input.value = "typed-secret"; input.id = "field";
const masked = document.createElement("p");
masked.setAttribute("data-dms-marketing-mask", ""); masked.textContent = "private words here"; masked.id = "masked";
const blocked = document.createElement("div");
blocked.setAttribute("data-dms-marketing-block", ""); blocked.id = "blocked"; blocked.className = "keep-class"; blocked.textContent = "blocked content"; blocked.style.height = "30px";
const link = document.createElement("a");
link.id = "elsewhere"; link.href = "/elsewhere?token=abc#frag"; link.textContent = "elsewhere";
const heavyWidget = document.createElement("x-heavy-widget");
heavyWidget.id = "heavy-widget"; heavyWidget.textContent = "widget label";
const inside = document.createElement("p");
inside.hidden = true; inside.textContent = Array.from({ length: 300_000 }, () => Math.random().toString(36).slice(2)).join("");
heavyWidget.attachShadow({ mode: "open" }).append(inside);
masked.dataset.owner = "attribute-secret";
const style = document.createElement("style");
style.textContent = ':root{--styled:"variable-secret"}#masked::before{content:"styled-secret " attr(data-owner)}#masked::after{content:var(--styled)}#masked:hover::after{content:"hover-secret"}#elsewhere::after{content:"open words"}';
document.head.append(style);
document.getElementById("app").append(input, masked, blocked, link, heavyWidget);
`;

/** On a page whose website masks all text: a style writes a string, a variable of the element and an attribute. */
const WHOLE_PAGE_SCRIPT = `
const styled = document.createElement("p");
styled.id = "styled"; styled.textContent = "private words"; styled.dataset.owner = "attribute-secret"; styled.dataset.state = "open";
styled.style.setProperty("--styled", '"variable-secret"');
const style = document.createElement("style");
style.textContent = '#styled{font-family:"Page Font"}#styled::before{content:"styled-secret " attr(data-owner)}#styled::after{content:var(--styled)}';
document.head.append(style);
document.getElementById("app").append(styled);
`;

const STYLE_SECRETS = ["styled-secret", "variable-secret", "attribute-secret", "hover-secret"];

/**
 * The capture of a page, once the visitor's browser has sent it.
 *
 * @param {Ctx} ctx The journey
 * @param {import("../../../packages/dms-marketing/tests/journeys/site.mjs").Site} site The website
 * @param {string} path The page
 * @returns {ReturnType<typeof stored>} What is stored; its document is empty when none came
 */
async function captured(ctx, site, path) {
  const deadline = Date.now() + 45_000;
  let read = await stored(ctx, site, path);
  while (!read.html && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    read = await stored(ctx, site, path);
  }
  return read;
}

/** The tracker and the capture script in a real browser (9.tracking.md, 5.heatmaps.md). */
export const journeys = [
  {
    id: "a-sampled-visit-clicks-scrolls-and-captures-the-page-in-the-browser",
    title: "on a sampled visit a real click is stored with its element anchor, a scripted click is not, the depth is sent on leaving, and the capture masks form values, marked text and blocked elements and keeps link targets without query",
    entryPoint: "tracker.js, snapshot.js, POST /api/marketing/snapshot",
    async run(/** @type {Ctx} */ ctx) {
      const { createSite } = await import("../../../packages/dms-marketing/tests/journeys/site.mjs");
      const site = await createSite(ctx, { name: "Visitor site", domain: new URL(ctx.state.apiUrl).hostname, snapshotsEnabled: true });
      await ctx.verify("the website is the API's host", [check("created", site.id !== "", site.answer.body)], { critical: true });
      const tab = await open(ctx, site, "capture", { attrs: { "data-heatmap-sample": "1" }, js: PAGE_SCRIPT });
      await tab.page.setViewportSize({ width: 1280, height: 800 });
      await waitFor(ctx, site, "pageview", (found) => found.length >= 1);
      const pageview = (await storedEvents(ctx, site, "pageview"))[0];
      await tab.page.click("#buy");
      await tab.page.evaluate("document.getElementById('buy').click()");
      const clicks = await waitFor(ctx, site, "click", (found) => found.length >= 1);
      await ctx.verify("the click", [
        same("pageview declares the sampling rate", pick(pageview, "data"), { sample: 1 }),
        same("one click: the real one, not the scripted one", clicks.length, 1),
        same("anchored to the element it hit", [pick(clicks[0], "data", "selector"), pick(clicks[0], "data", "nth")], ["#buy", 0]),
        check("the position inside the element is a 0 to 1 offset", Number(pick(clicks[0], "data", "ox")) > 0 && Number(pick(clicks[0], "data", "ox")) < 1, pick(clicks[0], "data")),
      ]);
      const snapshot = await captured(ctx, site, "/e2e-marketing/site/capture");
      await ctx.verify("the capture of the page", [
        check("a capture was stored", snapshot.html !== "", pick(snapshot.answer.body, "snapshot", "url")),
        check("the page content", snapshot.html.includes("/e2e-marketing/site/capture") && snapshot.html.includes('id="buy"'), snapshot.html.slice(0, 200)),
        check("a shadow root heavier than an upload may be is left out, its host's own text kept", /id="heavy-widget"[^>]*>widget label</.test(snapshot.html), snapshot.html.length),
        same("the typed value never leaves the page", snapshot.html.includes("typed-secret"), false),
        same("marked text is masked, whitespace kept", [snapshot.html.includes("private words here"), /id="masked"[^>]*>\s*x{7} x{5} x{4}/.test(snapshot.html) || snapshot.html.includes("xxxxxxx")], [false, true]),
        same("the text a style writes in it is masked, elsewhere it stays", [STYLE_SECRETS.filter((secret) => snapshot.html.includes(secret)), snapshot.html.includes('"open words"')], [[], true]),
        same("a blocked element becomes an empty box that keeps its id and class", [snapshot.html.includes("blocked content"), /id="blocked"/.test(snapshot.html), /keep-class/.test(snapshot.html)], [false, true, true]),
        same("a link keeps its target without query or fragment", [snapshot.html.includes("token=abc"), snapshot.html.includes("#frag"), snapshot.html.includes("/elsewhere")], [false, false, true]),
        same("the stored page URL is the origin and the path", pick(snapshot.answer.body, "snapshot", "url"), `${new URL(ctx.state.apiUrl).origin}/e2e-marketing/site/capture`),
      ]);
      await tab.page.goto("about:blank");
      const scrolls = await waitFor(ctx, site, "scroll", (found) => found.length >= 1, 20_000);
      await ctx.verify("the depth is sent when the visitor leaves, scrolled or not", [same("one scroll event", scrolls.length, 1), check("a whole percent from 0 to 100", Number.isInteger(pick(scrolls[0], "data", "depth")), pick(scrolls[0], "data"))]);
    },
  },
  {
    id: "a-website-that-masks-all-text-masks-what-its-styles-write",
    title: "with Mask all text, the capture masks the strings, variables and attributes a style writes on the page, and keeps the other attributes and the fonts",
    entryPoint: "snapshot.js, POST /api/marketing/snapshot",
    async run(/** @type {Ctx} */ ctx) {
      const { createSite } = await import("../../../packages/dms-marketing/tests/journeys/site.mjs");
      const site = await createSite(ctx, { name: "Masked site", domain: new URL(ctx.state.apiUrl).hostname, snapshotsEnabled: true, snapshotMaskText: true });
      await ctx.verify("the website is the API's host", [check("created", site.id !== "", site.answer.body)], { critical: true });
      await open(ctx, site, "masked", { attrs: { "data-heatmap-sample": "1" }, js: WHOLE_PAGE_SCRIPT });
      const { html } = await captured(ctx, site, "/e2e-marketing/site/masked");
      await ctx.verify("the capture of the page", [
        check("the page was captured", html.includes('id="styled"'), html.slice(0, 200)),
        same("no text of the page or of its styles", ["private words", ...STYLE_SECRETS].filter((secret) => html.includes(secret)), []),
        same("the other attributes and the fonts stay", [html.includes('data-state="open"'), html.includes("Page Font")], [true, true]),
      ]);
    },
  },
];
