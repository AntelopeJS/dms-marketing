const { mock } = require("node:test");
const models = require("@antelopejs/interface-database-decorators/model");

/** Read while the files load, before any test has mocked it. */
const realGetModel = models.GetModel;

/** @typedef {Parameters<typeof models.GetModel>[0]} ModelClass */

/**
 * Makes GetModel answer with the fakes of a test, and with the real model for
 * every class it does not fake: the DMS runs in the same process and reads its
 * own models on timers, whatever test is running then.
 * @param {(Model: ModelClass, tenantId: string) => object | undefined} fakeOf
 * Undefined for a model the test does not fake
 */
function mockModels(fakeOf) {
  return mock.method(
    models,
    "GetModel",
    /**
     * @param {ModelClass} Model
     * @param {string} [tenantId]
     */
    (Model, tenantId) =>
      fakeOf(Model, tenantId) ?? realGetModel(Model, tenantId),
  );
}

module.exports = { mockModels };
