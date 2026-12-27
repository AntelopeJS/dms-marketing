const assert = require("node:assert/strict");
const { mock } = require("node:test");
const models = require("@antelopejs/interface-database-decorators/model");
const {
  funnelResultsIn,
  funnelTemplates,
} = require("../../dist/services/funnels");
const { WINDOWS } = require("./funnel-fixture");
const { eventStream } = require("./marketing-events");
const {
  referenceFunnelResults,
  referenceTemplates,
} = require("./raw-funnel-reference");

/** @typedef {Awaited<ReturnType<typeof import("./funnel-fixture").seedFixture>>} Fixture */

const realGetModel = models.GetModel;

/**
 * Mocking an already mocked GetModel stacks the two, and `restoreAll` then
 * puts the inner mock back instead of the original.
 */
function mockRealModels() {
  if (!models.GetModel.mock) {
    mock.method(models, "GetModel", realGetModel);
  }
}

function useRealModels() {
  before(mockRealModels);
  beforeEach(mockRealModels);
  afterEach(() => {
    mock.restoreAll();
  });
}

/**
 * @param {string} tenantId
 * @param {Fixture} site
 */
async function assertSameAsReference(tenantId, site) {
  const events = eventStream(tenantId);
  const now = Date.now();
  const { mock: clock } = mock.method(Date, "now", () => now);
  for (const funnel of site.funnels) {
    for (const window of WINDOWS) {
      assert.deepEqual(
        await funnelResultsIn(funnel, tenantId, window),
        await referenceFunnelResults(events, funnel, window),
        `${funnel.name} over ${window.name}`,
      );
    }
  }
  for (const window of WINDOWS) {
    assert.deepEqual(
      await funnelTemplates(site.website, window),
      await referenceTemplates(events, site.website, window),
      `templates over ${window.name}`,
    );
  }
  clock.restore();
}

module.exports = {
  assertSameAsReference,
  useRealModels,
};
