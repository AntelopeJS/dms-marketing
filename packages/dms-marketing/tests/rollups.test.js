const assert = require("node:assert/strict");
const test = it;
const { mergeDimension, rankEntries } = require("../dist/services/rollups");

test("a value named like a built-in is counted as any other", () => {
  const rows = [
    { topEvents: { constructor: 2 } },
    { topEvents: { constructor: 3, signup: 1 } },
  ];
  assert.deepEqual(
    rankEntries(
      mergeDimension(
        rows.map((tops) => ({ tops })),
        "topEvents",
      ),
    ),
    [
      { key: "constructor", value: 5 },
      { key: "signup", value: 1 },
    ],
  );
});
