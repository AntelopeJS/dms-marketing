import {
  defineLocaleChecks,
  type LocaleChecks,
} from "@antelopejs/tooling-configs/locales";

/**
 * A `t("…")` call of a component and a `$…` key of the backend each name one
 * message. The built-in scan also accepts a group of messages for `i18n.t(…)`,
 * a key ending with a dot and a backend constant.
 */
const namingOneMessage: NonNullable<LocaleChecks["keys"]> = [
  {
    in: "frontend-vue/app",
    pattern: /t\('(page\.marketing\.[\w.-]+)'/g,
    keys: (key) => [key],
  },
  {
    in: "src",
    pattern: /\$(page\.marketing\.[\w.]+)/g,
    keys: (key) => (key.endsWith(".") ? [] : [key]),
  },
];

export default defineLocaleChecks({
  namespaces: [
    "context",
    "overview",
    "acquisition",
    "pages",
    "funnels",
    "funnel",
    "experiment",
    "builder",
    "websites",
    "install",
    "settings",
    "blocks",
    "errors",
  ].map((name) => `page.marketing.${name}`),
  keys: [
    ...namingOneMessage,
    {
      in: "src/pages",
      pattern:
        /(?:MarketingBlock\(\s*"\w+",\s*|blockMeta\(\s*)[`"]([\w.-]+)[`"]/g,
      keys: (block) =>
        ["name", "description"].map(
          (field) => `page.marketing.blocks.${block}.${field}`,
        ),
      atLeast: 21,
    },
  ],
});
