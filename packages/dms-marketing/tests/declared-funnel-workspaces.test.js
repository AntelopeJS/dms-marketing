const assert = require("node:assert/strict");
const test = it;
const { z } = require("zod");
const { GetModel } = require("@antelopejs/interface-database-decorators");
const {
  createSession,
  generateAccessToken,
} = require("@antelopejs/interface-dms/auth");
const {
  SessionModel,
  UserModel,
} = require("@antelopejs/interface-dms/auth/db");
const { TenantMemberModel } = require("@antelopejs/interface-dms/db");
const { GetRegisteredHooks, Hook } = require("@antelopejs/interface-dms/hooks");
const {
  EnsureFunnel,
  EnsureWebsite,
} = require("@antelopejs/interface-dms-marketing");
const { PurgeWorkspace } = require("@antelopejs/interface-event-store");
const { FunnelsModel, WebsitesModel } = require("../dist/db");
const { eventStream } = require("./helpers/marketing-events");

const FIRST = "declared-funnels-a";
const SECOND = "declared-funnels-b";
const WORKSPACES = [FIRST, SECOND];
const FUNNEL_ID = "signup";
const OLDER_FUNNEL = "Stored under the declared id alone";
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const rowsSchema = z.object({
  results: z.array(z.object({ _id: z.string(), name: z.string() })),
});
const resultsSchema = z.object({
  id: z.string(),
  funnel: z.object({
    _id: z.string(),
    name: z.string(),
    steps: z.array(z.object({ kind: z.string(), value: z.string() })),
  }),
  computation: z.object({ steps: z.array(z.object({ sessions: z.number() })) }),
});

/** @type {Map<string, string>} */
const ownerTokens = new Map();

const websiteOf = (/** @type {string} */ tenantId) => `${tenantId}-site`;
const stepsOf = (/** @type {string} */ tenantId) => [
  { kind: /** @type {const} */ ("url"), value: `/${tenantId}` },
];
const visitsOf = (/** @type {string} */ tenantId) =>
  tenantId === FIRST ? 2 : 1;

/** @param {string} tenantId */
const declare = (tenantId) =>
  EnsureFunnel({
    id: FUNNEL_ID,
    tenantId,
    websiteId: websiteOf(tenantId),
    name: tenantId,
    steps: stepsOf(tenantId),
  });

/** @param {string} tenantId */
const storeOlderFunnel = (tenantId) =>
  GetModel(FunnelsModel, tenantId).insert({
    _id: FUNNEL_ID,
    websiteId: websiteOf(tenantId),
    name: OLDER_FUNNEL,
    steps: stepsOf(tenantId),
    conversionWindowMs: HOUR_MS,
    experiment: null,
  });

/**
 * @param {string} tenantId
 * @param {string} method
 * @param {string} path
 * @param {Record<string, unknown>} [body]
 * @returns {Promise<{ status: number, text: string }>}
 */
async function call(tenantId, method, path, body) {
  const response = await fetch(
    `${process.env.TEST_API_URL}/api/marketing${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${ownerTokens.get(tenantId)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  return { status: response.status, text: await response.text() };
}

/**
 * @param {string} tenantId
 * @param {string} id
 */
const report = (tenantId, id) =>
  call(tenantId, "GET", `/funnels/${encodeURIComponent(id)}/results`);

/**
 * @param {string} tenantId
 * @param {string} id
 */
async function readReport(tenantId, id) {
  const { status, text } = await report(tenantId, id);
  assert.equal(status, 200, text);
  return resultsSchema.parse(JSON.parse(text));
}

/** @param {string} tenantId */
async function listed(tenantId) {
  const { text } = await call(
    tenantId,
    "GET",
    `/funnels/rows?website=${websiteOf(tenantId)}`,
  );
  return rowsSchema.parse(JSON.parse(text)).results;
}

const namesOf = async (/** @type {string} */ tenantId) =>
  (await listed(tenantId)).map((row) => row.name);

/**
 * @param {string} tenantId
 * @param {string} id
 */
const rename = (tenantId, id) =>
  call(tenantId, "PUT", `/tables/funnels/edit?id=${encodeURIComponent(id)}`, {
    websiteId: websiteOf(tenantId),
    name: "Edited",
    steps: stepsOf(tenantId),
  });

/**
 * @param {string} tenantId
 * @param {string} id
 */
const remove = (tenantId, id) =>
  call(
    tenantId,
    "DELETE",
    `/tables/funnels/delete?id=${encodeURIComponent(id)}`,
  );

/** @param {string} tenantId */
async function openWorkspace(tenantId) {
  await EnsureWebsite({
    id: websiteOf(tenantId),
    tenantId,
    name: tenantId,
    domain: `${tenantId}.example.test`,
  });
  const timestamp = new Date(Date.now() - DAY_MS);
  await eventStream(tenantId).append(
    Array.from({ length: visitsOf(tenantId) }, (_, visit) => ({
      websiteId: websiteOf(tenantId),
      timestamp,
      day: Math.floor(+timestamp / DAY_MS) * DAY_MS,
      kind: "pageview",
      sessionId: `${tenantId}-${visit}`,
      visitorId: `${tenantId}-${visit}`,
      url: `/${tenantId}`,
    })),
  );
}

function useTwoWorkspaces() {
  /** @type {string} */
  let userId;

  before(async () => {
    const users = GetModel(UserModel);
    [userId] = await users.insert({
      email: "declared-funnels@example.test",
      name: "Owner",
      language: "en",
      owner: true,
      isValidated: true,
      authKey: "declared-funnels",
    });
    const user = await users.get(userId);
    assert.ok(user);
    const session = await createSession(
      GetModel(SessionModel),
      userId,
      "",
      "127.0.0.1",
    );
    for (const tenantId of WORKSPACES) {
      await GetModel(TenantMemberModel, tenantId).insert({
        userId,
        roleIds: [],
        isTenantOwner: true,
        joinedAt: new Date(),
        invitedBy: null,
      });
      const { token } = await generateAccessToken(tenantId, user, session);
      ownerTokens.set(tenantId, token);
      await openWorkspace(tenantId);
    }
  });

  afterEach(async () => {
    for (const tenantId of WORKSPACES)
      await GetModel(FunnelsModel, tenantId).table.delete().run();
  });

  after(async () => {
    for (const tenantId of WORKSPACES) {
      await GetModel(TenantMemberModel, tenantId).table.delete().run();
      await GetModel(WebsitesModel).deleteByTenant(tenantId);
      await PurgeWorkspace(tenantId);
    }
    await GetModel(UserModel).delete(userId);
  });
}

describe("one funnel id declared in two workspaces", () => {
  useTwoWorkspaces();

  test("each workspace declares it once and reads its own steps and events", async () => {
    for (const status of ["created", "kept"])
      for (const tenantId of WORKSPACES)
        assert.deepEqual(await declare(tenantId), { id: FUNNEL_ID, status });

    for (const tenantId of WORKSPACES) {
      const rows = await listed(tenantId);
      assert.deepEqual(
        rows.map((row) => row.name),
        [tenantId],
      );
      const [{ _id }] = rows;
      for (const id of [FUNNEL_ID, _id]) {
        const read = await readReport(tenantId, id);
        assert.deepEqual(
          [read.id, read.funnel._id, read.funnel.steps],
          [id, _id, stepsOf(tenantId)],
        );
        assert.equal(read.computation.steps[0].sessions, visitsOf(tenantId));
      }
    }
  });

  test("the id reads, edits and deletes the funnel of the caller's workspace alone", async () => {
    for (const tenantId of WORKSPACES) await declare(tenantId);

    const definition = await call(
      SECOND,
      "GET",
      `/tables/funnels/get?id=${FUNNEL_ID}`,
    );
    assert.match(definition.text, new RegExp(`"name":"${SECOND}"`));
    assert.equal((await rename(SECOND, FUNNEL_ID)).status, 200);
    assert.deepEqual(await namesOf(SECOND), ["Edited"]);
    assert.deepEqual(await namesOf(FIRST), [FIRST]);

    assert.equal((await remove(SECOND, FUNNEL_ID)).status, 200);
    assert.deepEqual(await namesOf(SECOND), []);
    assert.deepEqual(await namesOf(FIRST), [FIRST]);
  });

  test("a workspace reaches no funnel of another, by its declared or its stored id", async () => {
    await declare(FIRST);
    const [{ _id }] = await listed(FIRST);

    for (const id of [FUNNEL_ID, _id]) {
      const param = encodeURIComponent(id);
      const answers = [
        await report(SECOND, id),
        await call(SECOND, "GET", `/funnels/${param}/delete-confirmation`),
        await call(SECOND, "GET", `/tables/funnels/get?id=${param}`),
        await rename(SECOND, id),
      ];
      assert.deepEqual(
        answers.map(({ status }) => status),
        [404, 404, 404, 400],
      );
      await remove(SECOND, id);
    }
    assert.deepEqual(await namesOf(FIRST), [FIRST]);
  });

  test("erasing a workspace removes its funnels only", async () => {
    for (const tenantId of WORKSPACES) await declare(tenantId);
    const [purge] = GetRegisteredHooks(Hook.TENANT_DELETED).filter(
      ({ handler }) => handler.name === "purgeTenantMarketingData",
    );

    await purge.handler(FIRST);

    assert.equal((await report(FIRST, FUNNEL_ID)).status, 404);
    assert.equal((await readReport(SECOND, FUNNEL_ID)).funnel.name, SECOND);
  });
});

describe("a funnel stored under its declared id alone", () => {
  useTwoWorkspaces();

  test("keeps its links and is not declared again", async () => {
    await storeOlderFunnel(FIRST);

    assert.deepEqual(await declare(FIRST), { id: FUNNEL_ID, status: "kept" });
    assert.equal((await declare(SECOND)).status, "created");

    const read = await readReport(FIRST, FUNNEL_ID);
    assert.deepEqual(
      [read.funnel._id, read.funnel.name],
      [FUNNEL_ID, OLDER_FUNNEL],
    );
    assert.deepEqual(await namesOf(FIRST), [OLDER_FUNNEL]);
    assert.equal((await readReport(SECOND, FUNNEL_ID)).funnel.name, SECOND);
  });

  test("wins over a funnel stored under the workspace and the same id", async () => {
    await declare(FIRST);
    await storeOlderFunnel(FIRST);

    assert.equal(
      (await readReport(FIRST, FUNNEL_ID)).funnel.name,
      OLDER_FUNNEL,
    );
    await remove(FIRST, FUNNEL_ID);
    assert.deepEqual(await namesOf(FIRST), [FIRST]);
  });
});
