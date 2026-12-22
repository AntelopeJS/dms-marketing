const assert = require("node:assert/strict");
const models = require("@antelopejs/interface-database-decorators/model");
const { MarketingEventsModel } = require("../dist/db");

/**
 * A test that leaves GetModel, or a method of the raw events' model, mocked
 * would hand its fake to every later test in the process, whatever file it
 * lives in. Runs as a root hook from the file
 * whose name sorts last, so the other files' root hooks restore their mocks
 * first.
 */
function assertModelsRestored() {
  assert.equal("mock" in models.GetModel, false, "GetModel is still mocked");
  const { constructor: _constructor, ...methods } =
    Object.getOwnPropertyDescriptors(MarketingEventsModel.prototype);
  assert.deepEqual(
    Object.keys(methods).filter((name) => "mock" in methods[name].value),
    [],
    "methods of MarketingEventsModel are still mocked",
  );
}

afterEach(assertModelsRestored);
