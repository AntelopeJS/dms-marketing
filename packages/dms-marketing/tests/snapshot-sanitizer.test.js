const assert = require("node:assert/strict");
const test = it;
const { sanitizeSnapshotHtml } = require("../dist/services/snapshot-html");

test("a stored snapshot carries nothing executable and no form value", () => {
  const html = sanitizeSnapshotHtml(
    '<!DOCTYPE html><html><head><script>alert(1)</script><meta http-equiv="refresh" content="0;url=https://evil.example"></head>' +
      '<body><img src="x.png" onerror="alert(2)"><a href="javascript:alert(3)">x</a>' +
      '<input value="secret"><textarea>typed</textarea><li value="3">kept</li></body></html>',
  );
  assert.match(
    html,
    /^<!DOCTYPE html><meta http-equiv="Content-Security-Policy"/,
  );
  assert.doesNotMatch(html, /alert|secret|typed|refresh/);
  assert.match(html, /<img src="x.png" \/>/);
  assert.match(html, /<li value="3">kept<\/li>/);
});

test("the snapshot sanitizer is not bypassed by parser tricks", () => {
  const html = sanitizeSnapshotHtml(
    '<img/onerror=alert(1) src="a.png"><svg/onload=alert(2)></svg>' +
      '<a href="&#106;avascript:alert(3)">a</a>' +
      '<a href="&#x6A;&#x61;vascript&colon;alert(4)">b</a>' +
      '<a href="java&#x09;script:alert(5)">c</a>' +
      '<a href=" JaVaScRiPt:alert(6)">d</a>' +
      '<svg><a xlink:href="javascript:alert(7)"><text>e</text></a></svg>' +
      '<img srcset="javascript:alert(8) 1x, b.png 2x">' +
      '<form action="javascript:alert(9)"><button formaction="javascript:alert(10)">f</button></form>' +
      '<div title="</div><script>steal()</script>">g</div>' +
      "<p>open <script>alert(12)",
  );
  assert.doesNotMatch(html, /alert|javascript|onerror|onload|<script/i);
  assert.match(html, /<img src="a.png" \/>/);
  assert.match(html, /<img srcset="b.png 2x" \/>/);
  assert.match(html, /<a>a<\/a><a>b<\/a><a>c<\/a><a>d<\/a>/);
  assert.match(html, /<div title="&lt;\/div&gt;&lt;script&gt;.*">g<\/div>/);
});

test("a sanitized snapshot keeps what renders the page", () => {
  const html = sanitizeSnapshotHtml(
    '<html><head><link rel="stylesheet" href="https://example.com/a.css" media="screen">' +
      "<style>.card > p { color: red }</style></head>" +
      '<body class="home" style="margin:0;background:url(&quot;https://example.com/bg.png&quot;)">' +
      '<nav hidden data-state="closed"><a href="#top">Top</a><a href="mailto:a@example.com">Mail</a></nav>' +
      '<img src="data:image/png;base64,AAAA" alt=""><br><wbr>' +
      '<svg viewBox="0 0 10 10"><use xlink:href="#icon"/></svg>' +
      '<my-widget theme="dark">x &amp; y &lt;z&gt;</my-widget>' +
      '<select><option selected value="v">Shown</option></select></body></html>',
  );
  assert.match(
    html,
    /<link rel="stylesheet" href="https:\/\/example.com\/a.css" media="screen" \/>/,
  );
  assert.match(html, /<style>\.card > p \{ color: red \}<\/style>/);
  assert.match(
    html,
    /<body class="home" style="margin:0;background:url\(&quot;https:\/\/example.com\/bg.png&quot;\)">/,
  );
  assert.match(
    html,
    /<nav hidden data-state="closed"><a href="#top">Top<\/a><a href="mailto:a@example.com">Mail<\/a><\/nav>/,
  );
  assert.match(
    html,
    /<img src="data:image\/png;base64,AAAA" alt="" \/><br \/><wbr \/>/,
  );
  assert.match(html, /<use xlink:href="#icon"><\/use>/);
  assert.match(
    html,
    /<my-widget theme="dark">x &amp; y &lt;z&gt;<\/my-widget>/,
  );
  assert.match(html, /<select><option>Shown<\/option><\/select>/);
  assert.doesNotMatch(html, /<\/(br|img|wbr)>/);
});

test("a document made of elements to strip is refused before it costs more than a page", () => {
  const stripped = [
    "<base>",
    "<meta>",
    "<script></script>",
    "<template></template>",
    "<iframe></iframe>",
    "<style><a</style>",
  ];
  for (const element of stripped) {
    const row = `<p>${"text ".repeat(20)}</p>${element}`;
    assert.equal(sanitizeSnapshotHtml(row.repeat(8000)), null, element);
    assert.equal(
      sanitizeSnapshotHtml(row.repeat(1000))?.match(/<p>/g)?.length,
      1000,
      element,
    );
  }
});

test("a document with more markup than a page is refused, one with as much is kept", () => {
  assert.equal(
    sanitizeSnapshotHtml("<b></b>".repeat(500_000))?.match(/<b>/g)?.length,
    500_000,
  );
  assert.equal(sanitizeSnapshotHtml("<b></b>".repeat(500_001)), null);
  assert.equal(sanitizeSnapshotHtml("&".repeat(1_000_001)), null);
});

test("styles buried under open elements are refused before they cost more than a page", () => {
  const sheet = `<svg><style>${".a{width:calc(1px &lt; 2px)} ".repeat(20)}</style></svg>`;
  const page = `${"<div>".repeat(60)}${sheet.repeat(200)}`;
  assert.equal(sanitizeSnapshotHtml(page)?.match(/<style>/g)?.length, 200);

  const buried = "<div>".repeat(900);
  assert.equal(
    sanitizeSnapshotHtml(`${buried}<svg><style>${"< ".repeat(200_000)}`),
    null,
  );
  assert.equal(
    sanitizeSnapshotHtml(`${buried}${"<style>a</style>".repeat(20_000)}`),
    null,
  );
});

test("a stylesheet survives a < that opens no markup, never one that does", () => {
  const tailwind =
    "@media (width < 48rem){.a{display:none}}.b:has(> p){margin:0}";
  assert.match(
    sanitizeSnapshotHtml(`<style>${tailwind}</style>`),
    /<style>@media \(width < 48rem\)\{\.a\{display:none\}\}\.b:has\(> p\)\{margin:0\}<\/style>/,
  );
  const breakouts = [
    '<style>a{content:"</style><script>alert(1)</script>"}</style>',
    "<style>a{}</STYLE ><img src=x onerror=alert(2)></style>",
    "<svg><style><img src=x onerror=alert(3)></style></svg>",
    "<math><style><!--</style><img src=x onerror=alert(4)>--></style></math>",
  ];
  for (const breakout of breakouts) {
    assert.doesNotMatch(
      sanitizeSnapshotHtml(breakout),
      /alert|onerror|<script/i,
    );
  }
});
