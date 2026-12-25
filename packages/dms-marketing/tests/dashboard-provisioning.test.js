const assert = require("node:assert/strict");
const { mock } = require("node:test");
const models = require("@antelopejs/interface-database-decorators/model");
const { getConfig, setConfig } = require("../dist/config");
const { WebsitesModel } = require("../dist/db");
const {
  DashboardTrackingController,
} = require("../dist/routes/dashboard-tracking");
const { dashboardWebsiteId } = require("../dist/services/dashboard-tracking");
const { MAX_EXTRA_DOMAINS } = require("../dist/types/constants");
const { useRealModels } = require("./helpers/funnel-checks");

const TENANT = "default";
const SITE_ID = dashboardWebsiteId(TENANT);
const MEMBER = { _id: "a-member" };
/** The host of the `clientBaseUrl` that `antelope.test.ts` configures. */
const CONFIGURED = "127.0.0.1";

/** @typedef {import("../dist/db/tables/websites.table").Website} Website */

/**
 * Opens the dashboard as a member who owns nothing.
 * @param {string} hostname
 * @returns {Promise<{ websiteId: string }>}
 */
const openFrom = (hostname) =>
  new DashboardTrackingController().provision(MEMBER, {
    rawRequest: { headers: { origin: `http://${hostname}` } },
  });

/**
 * Lets an owner save the site between the first read of it and what follows.
 * @param {InstanceType<typeof WebsitesModel>} websites
 * @param {Partial<Website>} edit
 */
async function editAfterFirstRead(websites, edit) {
  const stored = await websites.get(SITE_ID);
  const reads = mock.method(WebsitesModel.prototype, "get", async () => {
    reads.mock.restore();
    await websites.update(SITE_ID, edit);
    return stored;
  });
}

describe("opening the dashboard while its website is stored", () => {
  useRealModels();
  /** @type {ReturnType<typeof getConfig>} */
  let previous;
  /** @type {InstanceType<typeof WebsitesModel>} */
  let websites;

  beforeEach(async () => {
    previous = getConfig();
    setConfig({ dashboardTracking: { enabled: true, snapshots: true } });
    websites = models.GetModel(WebsitesModel);
    await websites.delete(SITE_ID);
  });
  afterEach(async () => {
    setConfig(previous);
    await websites.delete(SITE_ID);
  });

  /** @param {Partial<Website>} [fields] */
  const store = (fields = {}) =>
    websites.insert({
      _id: SITE_ID,
      tenantId: TENANT,
      name: "Dashboard",
      domain: "admin.example.com",
      extraDomains: ["old.example.com"],
      trackingEnabled: true,
      snapshotsEnabled: false,
      snapshotsSetBy: "config",
      snapshotMaskText: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...fields,
    });

  it("keeps what an owner saves at the same moment", async () => {
    await store();
    await editAfterFirstRead(websites, {
      trackingEnabled: false,
      extraDomains: ["new.example.com"],
      snapshotsEnabled: false,
      snapshotsSetBy: "owner",
    });
    await openFrom(CONFIGURED);
    const site = await websites.get(SITE_ID);
    assert.deepEqual(
      [
        site.trackingEnabled,
        site.snapshotsEnabled,
        site.snapshotsSetBy,
        site.extraDomains,
      ],
      [false, false, "owner", ["new.example.com", CONFIGURED]],
    );
  });

  it("adds no host past the cap an owner reaches at the same moment", async () => {
    await store();
    const full = Array.from(
      { length: MAX_EXTRA_DOMAINS },
      (_, index) => `host-${index}.test`,
    );
    await editAfterFirstRead(websites, { extraDomains: full });
    await openFrom(CONFIGURED);
    assert.deepEqual((await websites.get(SITE_ID)).extraDomains, full);
  });

  it("creates the site on the configured host for a member on another one", async () => {
    assert.deepEqual(await openFrom("elsewhere.test"), { websiteId: SITE_ID });
    const site = await websites.get(SITE_ID);
    assert.deepEqual([site.domain, site.extraDomains], [CONFIGURED, []]);
  });
});
