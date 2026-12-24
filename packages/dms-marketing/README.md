<div align="center">

# `@antelopejs/dms-marketing`

<a href="https://www.npmjs.com/package/@antelopejs/dms-marketing"><img data-illustration alt="npm" src="https://img.shields.io/npm/v/@antelopejs/dms-marketing?style=for-the-badge&labelColor=000000&color=000000"></a>
<a href="./LICENSE"><img data-illustration alt="License" src="https://img.shields.io/npm/l/@antelopejs/dms-marketing?style=for-the-badge&labelColor=000000&color=000000"></a>
<a href="https://discord.gg/g4pFt6eXqu"><img data-illustration alt="Discord" src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000"></a>
<a href="https://dms.antelopejs.com/docs/modules/marketing"><img data-illustration alt="Documentation" src="https://img.shields.io/badge/Docs-18181B?style=for-the-badge&color=000000"></a>

First-party marketing analytics for the AntelopeJS DMS: traffic, funnels, A/B splits and heatmaps.

</div>

![The Marketing overview of the Helio demo website over the last 30 days: the context bar, four KPI cards with their change and sparkline, the session-quality strip, the sessions chart against the previous period and the device split](./docs/images/captures/overview.webp)

## What it does

- Shows pageviews, sessions, new visitors and custom events against the previous period, with acquisition channels and UTM campaigns.
- Draws clicks and scroll depth over a snapshot of any tracked page, even on sites that refuse framing.
- Measures ordered conversion funnels with per-step drop-off, optionally split into server-assigned A/B variations.
- Stays first-party and cookieless. It calls no external service, stores no IP address or user agent, and keeps the data in the project's own database.

## Install

Run the AntelopeJS CLI from the root of a project that already loads `@antelopejs/dms`:

```bash
ajs project modules add @antelopejs/dms-marketing @antelopejs/event-store-database
```

`@antelopejs/event-store-database` keeps the raw events in the project's database. [Where the raw events live](https://dms.antelopejs.com/docs/modules/marketing/configuration#where-the-raw-events-live) shows how to keep them in ClickHouse instead.

## Quick start

Restart the backend, then the frontend, and open **Modules › Marketing**. Click **Add a website** on the **Websites** page. The install guide that opens gives the tracker snippet in HTML, Nuxt or Google Tag Manager form. The HTML form looks like this:

```html
<script defer src="https://<backend>/api/marketing/tracker.js"
        data-website-id="<website id>"></script>
```

Behind a reverse proxy, set the DMS `auth.trustedProxies` option. See [Installation](https://dms.antelopejs.com/docs/modules/marketing/installation).

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                                     | Supported | Tested with |
| ------------------------------------------- | --------- | ----------- |
| `@antelopejs/interface-api`                 | `~0.4.0`  | `0.4.0`     |
| `@antelopejs/interface-api-util`            | `~0.4.0`  | `0.4.0`     |
| `@antelopejs/interface-core`                | `~0.5.2`  | `0.5.5`     |
| `@antelopejs/interface-data-api`            | `~0.9.2`  | `0.9.2`     |
| `@antelopejs/interface-database`            | `~0.4.6`  | `0.4.6`     |
| `@antelopejs/interface-database-decorators` | `~0.6.0`  | `0.6.0`     |
| `@antelopejs/interface-dms`                 | `~0.22.0` | `0.22.0`    |
| `@antelopejs/interface-dms-marketing`       | `~0.9.4`  | `0.9.4`     |
| `@antelopejs/interface-event-store`         | `~0.1.0`  | `0.1.0`     |

<!-- antelopejs-docs-compat:end -->

The module also needs a DMS backend in a release that implements the `@antelopejs/interface-dms` range in the table above, and the `@antelopejs/dms-frontend` renderer in the range its frontend module declares in `engines["@antelopejs/dms-frontend"]` of `frontend-vue/package.json`. The `ajs dms` CLI refuses to build it with a renderer outside that range.

## Documentation

- [Introduction](https://dms.antelopejs.com/docs/modules/marketing/introduction)
- [Installation](https://dms.antelopejs.com/docs/modules/marketing/installation)
- [Configuration and settings](https://dms.antelopejs.com/docs/modules/marketing/configuration)
- [Traffic and acquisition](https://dms.antelopejs.com/docs/modules/marketing/traffic)
- [Heatmaps](https://dms.antelopejs.com/docs/modules/marketing/heatmaps)
- [Funnels](https://dms.antelopejs.com/docs/modules/marketing/funnels)
- [A/B tests](https://dms.antelopejs.com/docs/modules/marketing/ab-tests)
- [Websites](https://dms.antelopejs.com/docs/modules/marketing/websites)
- [Tracker and custom events](https://dms.antelopejs.com/docs/modules/marketing/tracking)
- [Extending and HTTP API](https://dms.antelopejs.com/docs/modules/marketing/extending)
- [Troubleshooting](https://dms.antelopejs.com/docs/modules/marketing/faq)

How the module is built and why is in [`docs/design`](https://github.com/AntelopeJS/dms-marketing/blob/main/packages/dms-marketing/docs/design/architecture.md).

The guide's sources live in [`packages/dms-marketing/docs`](https://github.com/AntelopeJS/dms-marketing/tree/main/packages/dms-marketing/docs). [`KNOWN-ISSUES.md`](https://github.com/AntelopeJS/dms-marketing/tree/main/packages/dms-marketing/KNOWN-ISSUES.md) lists the defects found end to end, how each was closed, and the two still open in the DMS core. The module ships the `dms-marketing` Claude Code skill in [`packages/dms-marketing/skills`](https://github.com/AntelopeJS/dms-marketing/tree/main/packages/dms-marketing/skills), declared under `antelopeJs.skills`.

## Contributing

This package lives in the [`AntelopeJS/dms-marketing`](https://github.com/AntelopeJS/dms-marketing) pnpm workspace, next to `@antelopejs/interface-dms-marketing`. Read [CONTRIBUTING.md](https://github.com/AntelopeJS/dms-marketing/blob/main/CONTRIBUTING.md) and the [repository README](https://github.com/AntelopeJS/dms-marketing#contributing) for the development commands.

## License

[Apache-2.0](./LICENSE)

## Requirements

<!-- antelopejs-docs-node:start -->

This package requires Node.js `>=24`.
<!-- antelopejs-docs-node:end -->
