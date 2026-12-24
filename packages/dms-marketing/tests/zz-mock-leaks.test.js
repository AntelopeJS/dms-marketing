const assert = require("node:assert/strict");
const { isProxy } = require("node:util").types;
const models = require("@antelopejs/interface-database-decorators/model");
const { MarketingCountsModel, MarketingEventsModel } = require("../dist/db");

/**
 * A test that leaves GetModel, or a method of a model over the event store,
 * mocked would hand its fake to every later test in the process, whatever file
 * it lives in. A mock of `node:test` is a proxy. Runs as a root hook from the
 * file whose name sorts last, so the other files' root hooks restore their
 * mocks first.
 */
function assertModelsRestored() {
  assert.equal(isProxy(models.GetModel), false, "GetModel is still mocked");
  for (const Model of [MarketingCountsModel, MarketingEventsModel]) {
    const { constructor: _constructor, ...methods } =
      Object.getOwnPropertyDescriptors(Model.prototype);
    assert.deepEqual(
      Object.keys(methods).filter((name) => isProxy(methods[name].value)),
      [],
      `methods of ${Model.name} are still mocked`,
    );
  }
}

afterEach(assertModelsRestored);
