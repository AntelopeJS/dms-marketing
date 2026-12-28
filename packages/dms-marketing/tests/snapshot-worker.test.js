const assert = require("node:assert/strict");
const { gunzipSync, gzipSync } = require("node:zlib");
const test = it;
const { SnapshotController } = require("../dist/routes/snapshot");
const {
  receiveUpload,
  sanitizeInWorker,
  SnapshotSanitizerError,
  stopSnapshotSanitizer,
} = require("../dist/services/snapshot-sanitizer");
const constants = require("../dist/types/constants");
const { longestHold } = require("./helpers/event-loop");

const {
  MAX_SNAPSHOT_INFLATED_BYTES,
  MAX_SNAPSHOT_SANITIZER_HEAP_MB,
  MAX_WAITING_SNAPSHOT_UPLOADS,
} = constants;
/** Seconds of work, so a test that passes sooner did not wait for it. */
const SLOW = "<i>".repeat(985) + "</p>".repeat(900_000);

/** @typedef {import("../dist/types/snapshots").SnapshotUpload} SnapshotUpload */

/** @param {string} html */
function bodyOf(html) {
  const capture = {
    website: "no-such-website",
    url: "https://unknown.example.com/",
    viewport: { width: 1280, height: 800 },
    document: { width: 1280, height: 2400 },
    token: "t",
    html,
  };
  return gzipSync(JSON.stringify(capture));
}

/** @param {string} [html] */
function upload(html = "<p>Page</p>") {
  return receiveUpload(bodyOf(html), (_page, sanitize) => sanitize());
}

/** @param {Buffer} body */
function post(body) {
  return new SnapshotController().upload({ rawRequest: { headers: {} } }, body);
}

/** @param {string | null} document */
function unpacked(document) {
  return gunzipSync(Buffer.from(document ?? "", "base64")).toString();
}

describe("the snapshot sanitizer's worker", () => {
  afterEach(async () => {
    constants.MAX_SNAPSHOT_SANITIZER_HEAP_MB = MAX_SNAPSHOT_SANITIZER_HEAP_MB;
    await stopSnapshotSanitizer();
  });

  test("answers the row's document, or the page with its text masked", async () => {
    const html = "<p>Jane</p><script>x()</script>";
    const [stored, declared, masked] = await Promise.all([
      upload(html),
      sanitizeInWorker({ purpose: "declaration", html }),
      sanitizeInWorker({ purpose: "mask", html }),
    ]);
    assert.match(unpacked(stored), /<p>Jane<\/p>$/);
    assert.equal(declared, stored);
    assert.match(masked ?? "", /<p>xxxx<\/p>$/);
  });

  test("tells of an upload all but its document, and leaves it unsanitized unless asked", async () => {
    const html = "<main data-marketing-scroll-root>é</main>";
    /** @type {SnapshotUpload | undefined} */
    let received;
    const answer = await receiveUpload(bodyOf(html), async (page) => {
      received = page;
      return "refused";
    });
    assert.equal(answer, "refused");
    assert.deepEqual(received, {
      website: "no-such-website",
      url: "https://unknown.example.com/",
      viewport: { width: 1280, height: 800 },
      document: { width: 1280, height: 2400 },
      token: "t",
      bytes: Buffer.byteLength(html),
      scrollRoot: true,
    });
  });

  test("unpacks and parses an upload without holding up other requests", async () => {
    const body = bodyOf("x".repeat(MAX_SNAPSHOT_INFLATED_BYTES - 1000));
    const held = await longestHold(() =>
      assert.rejects(post(body), (error) => error.getStatus() === 404),
    );
    assert.ok(held < 0.5, `the upload held ${held} of its time`);
  });

  test("refuses a body that unpacks past its cap, or is no upload", async () => {
    const bomb = gzipSync(Buffer.alloc(MAX_SNAPSHOT_INFLATED_BYTES + 1, 0x20));
    await assert.rejects(post(bomb), (error) => error.getStatus() === 413);
    for (const text of ["{not json", "{}"]) {
      await assert.rejects(
        post(Buffer.from(text)),
        (error) => error.getStatus() === 400,
      );
    }
  });

  test("runs one document at a time, few uploads waiting behind the other calls", async () => {
    /** @type {string[]} */
    const done = [];
    const first = upload().then(() => done.push("first"));
    const uploads = Array.from({ length: MAX_WAITING_SNAPSHOT_UPLOADS }, () =>
      upload().then(() => done.push("upload")),
    );
    assert.deepEqual(await post(bodyOf("<p>Page</p>")), { accepted: false });
    assert.deepEqual(done, []);
    const calls = [
      sanitizeInWorker({ purpose: "declaration", html: "<p>Page</p>" }),
      sanitizeInWorker({ purpose: "mask", html: "<p>Page</p>" }),
    ].map((call) => call.then(() => done.push("call")));
    await Promise.all([first, ...uploads, ...calls]);
    assert.deepEqual(done, [
      "first",
      "call",
      "call",
      ...uploads.map(() => "upload"),
    ]);
  });

  test("drops a document that needs more memory than its share", async () => {
    constants.MAX_SNAPSHOT_SANITIZER_HEAP_MB = 32;
    await assert.rejects(upload(SLOW), SnapshotSanitizerError);
    constants.MAX_SNAPSHOT_SANITIZER_HEAP_MB = MAX_SNAPSHOT_SANITIZER_HEAP_MB;
    assert.ok(await upload());
  });

  test("stops with the module, and works again after a restart", async () => {
    const jobs = Promise.allSettled([
      upload(SLOW),
      upload(),
      sanitizeInWorker({ purpose: "declaration", html: "<p>Page</p>" }),
    ]);
    const start = performance.now();
    await stopSnapshotSanitizer();
    const took = performance.now() - start;
    assert.ok(took < 1_000, `the stop took ${took} ms`);
    for (const job of await jobs) assert.equal(job.status, "rejected");
    assert.ok(await upload());
  });
});
