import * as assert from "assert";
import { commitMessageHtml, commitTooltipHtml } from "../../utils/commitMarkdown";

suite("commitMarkdown", () => {
  test("the body renders as markdown, the subject inline", () => {
    const { subject, body } = commitMessageHtml("Fix `cart` totals\n\nThe total ignored **coupons**.\n\n- one\n- two");
    assert.strictEqual(subject, "Fix <code>cart</code> totals");
    assert.match(body, /<strong>coupons<\/strong>/);
    assert.match(body, /<ul>\n<li>one<\/li>/);
  });

  test("hard-wrapped body lines join into one paragraph", () => {
    assert.strictEqual(commitMessageHtml("S\n\nfirst line\nsecond line").body, "<p>first line\nsecond line</p>\n");
  });

  test("raw HTML, links and images from a message never become live markup", () => {
    const { subject, body } = commitMessageHtml("<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n[go](javascript:alert(1)) ![x](http://evil/p.png)");
    assert.doesNotMatch(subject + body, /<(img|script|a)\b/);
    assert.match(subject, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(body, /<span class="link" title="javascript:alert\(1\)">go<\/span>/);
  });

  test("generic types in prose stay visible", () => {
    assert.match(commitMessageHtml("Use Vec<String> for names").subject, /Vec&lt;String&gt;/);
  });

  test("'open' makes only http(s) and mailto links clickable", () => {
    const { body } = commitMessageHtml("S\n\n[a](https://x.test/1) [b](javascript:alert(1)) <me@x.test>", "open");
    assert.match(body, /<a href="https:\/\/x\.test\/1">a<\/a>/);
    assert.match(body, /<a href="mailto:me@x\.test">me@x\.test<\/a>/);
    assert.match(body, /<span class="link" title="javascript:alert\(1\)">b<\/span>/);
  });

  test("a closing trailer block keeps one line per trailer", () => {
    const { body } = commitMessageHtml("S\n\nWrapped\nbody.\n\nFixes #42\nCo-Authored-By: bo <bo@x.test>");
    assert.match(body, /<p>Wrapped\nbody\.<\/p>/);
    assert.match(body, /<p>Fixes #42<br>Co-Authored-By: bo <span class="link" title="mailto:bo@x\.test">bo@x\.test<\/span><\/p>/);
  });

  test("a closing paragraph with no trailer still joins its lines", () => {
    assert.strictEqual(commitMessageHtml("S\n\nfirst\nsecond").body, "<p>first\nsecond</p>\n");
  });

  test("a subject alone has no body", () => {
    assert.deepStrictEqual(commitMessageHtml("Only a subject"), { subject: "Only a subject", body: "" });
  });

  test("the VS Code tooltip is one HTML block: no newline, so a blank line in a code block can't end it", () => {
    const tip = commitTooltipHtml("Commit: abc\nAuthor: <Ada>", "Subject\n\n```\na\n\nb\n```");
    assert.ok(!tip.includes("\n"));
    assert.match(tip, /^<div><p>Commit: abc<br>Author: &lt;Ada&gt;<\/p><p><strong>Subject<\/strong><\/p><pre>/);
    assert.match(tip, /a&#10;&#10;b/);
  });
});
