const assert = require("node:assert/strict");
const { IncomingMessage, ServerResponse } = require("node:http");
const { Socket } = require("node:net");
const { mock } = require("node:test");
const test = it;
const { GetModel } = require("@antelopejs/interface-database-decorators");
const { GetRegisteredHooks, Hook } = require("@antelopejs/interface-dms/hooks");
const { HTTPResult } = require("@antelopejs/interface-api");
const { User } = require("@antelopejs/interface-dms/auth/db");
const requestTenant = require("@antelopejs/interface-dms/request-tenant");
const { MarketingPreferencesModel, WebsitesModel } = require("../dist/db");
const {
  loadMarketingContext,
  selectContextWebsite,
} = require("../dist/services/context");

const WORKSPACES = ["preferences-a", "preferences-b"];
const [FIRST_WORKSPACE] = WORKSPACES;
/** A workspace the user picked in and was removed from since. */
const LEFT_WORKSPACE = "preferences-left";

/** The first website of a workspace is the one no user picked by default. */
const websiteIdsOf = (/** @type {string} */ tenantId) => [
  `${tenantId}-default`,
  `${tenantId}-picked`,
];

/**
 * A request of a workspace, named by its host: the mock below reads it back.
 *
 * @param {string} tenantId
 */
function requestOf(tenantId) {
  const rawRequest = new IncomingMessage(new Socket());
  return {
    rawRequest,
    rawResponse: new ServerResponse(rawRequest),
    url: new URL(`http://${tenantId}`),
    routeParameters: {},
    response: new HTTPResult(),
  };
}

const userOf = (/** @type {string} */ _id) =>
  Object.assign(new User(), { _id });

/**
 * @param {string} tenantId
 * @param {string} userId
 * @returns {Promise<string | null>} The website a reload of the pages opens on
 */
async function selectedAfterReload(tenantId, userId) {
  const context = await loadMarketingContext(
    requestOf(tenantId),
    userOf(userId),
  );
  return context.selectedId;
}

/**
 * @param {string} userId
 * @param {string} tenantId
 */
function pick(userId, tenantId) {
  return selectContextWebsite(
    requestOf(tenantId),
    userOf(userId),
    websiteIdsOf(tenantId)[1],
  );
}

/** @param {string} tenantId */
const rowsOf = (tenantId) =>
  GetModel(MarketingPreferencesModel, tenantId).table.run();

describe("member preferences", () => {
  beforeEach(() => {
    mock.method(
      requestTenant,
      "getRequestTenantId",
      (/** @type {{ url: URL }} */ context) => context.url.hostname,
    );
  });

  before(async () => {
    for (const tenantId of WORKSPACES) {
      for (const [age, _id] of websiteIdsOf(tenantId).entries()) {
        await GetModel(WebsitesModel).insert({
          _id,
          tenantId,
          name: _id,
          domain: `${_id}.test`,
          createdAt: new Date(Date.now() - age),
          updatedAt: new Date(),
        });
      }
    }
  });

  after(async () => {
    mock.restoreAll();
    for (const tenantId of WORKSPACES) {
      await GetModel(WebsitesModel).deleteByTenant(tenantId);
      await GetModel(MarketingPreferencesModel, tenantId).table.delete().run();
    }
    await GetModel(MarketingPreferencesModel, LEFT_WORKSPACE)
      .table.delete()
      .run();
  });

  test("keeps one user's website in each of two workspaces", async () => {
    const userId = "two-workspaces-user";
    for (const tenantId of WORKSPACES) await pick(userId, tenantId);
    for (const tenantId of WORKSPACES) {
      assert.equal(
        await selectedAfterReload(tenantId, userId),
        websiteIdsOf(tenantId)[1],
      );
    }
  });

  test("reads a choice stored under the user id alone, until the next pick", async () => {
    const userId = "earlier-release-user";
    const [first, second] = websiteIdsOf(FIRST_WORKSPACE);
    await GetModel(MarketingPreferencesModel, FIRST_WORKSPACE)
      .table.insert({ _id: userId, websiteId: second, updatedAt: new Date() })
      .run();
    assert.equal(await selectedAfterReload(FIRST_WORKSPACE, userId), second);

    await selectContextWebsite(
      requestOf(FIRST_WORKSPACE),
      userOf(userId),
      first,
    );
    assert.equal(await selectedAfterReload(FIRST_WORKSPACE, userId), first);
  });

  test("erases a deleted user's rows in every workspace, a left one included", async () => {
    const userId = "erased-user";
    const kept = `other-${userId}`;
    for (const tenantId of WORKSPACES) {
      await pick(userId, tenantId);
      await pick(kept, tenantId);
    }
    await GetModel(MarketingPreferencesModel, LEFT_WORKSPACE)
      .table.insert({ _id: userId, websiteId: "old", updatedAt: new Date() })
      .run();
    const [forget] = GetRegisteredHooks(Hook.USER_DELETED).filter(
      ({ handler }) => handler.name === "forgetUserPreferences",
    );

    await forget.handler({
      userId,
      email: "erased@example.test",
      tenantIds: [FIRST_WORKSPACE],
      reason: "self",
    });

    for (const tenantId of [...WORKSPACES, LEFT_WORKSPACE]) {
      const ids = (await rowsOf(tenantId)).map((row) => row._id);
      assert.deepEqual(
        ids.filter((id) => id.endsWith(userId) && !id.endsWith(kept)),
        [],
        tenantId,
      );
    }
    for (const tenantId of WORKSPACES) {
      assert.equal(
        await selectedAfterReload(tenantId, kept),
        websiteIdsOf(tenantId)[1],
      );
    }
  });
});
