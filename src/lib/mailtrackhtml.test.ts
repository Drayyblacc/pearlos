import { describe, expect, it } from "vitest";
import { trackedHtml } from "./mailtrackhtml";

describe("the web page part of a tracked email", () => {
  const html = trackedHtml("Hi <b>Sam</b> & co,\nSee https://example.com/a?b=1&c=2.\nThanks", "https://box.ts.net:8443/o/abc.gif");
  it("keeps the words and never lets typed text become markup", () => {
    expect(html).toContain("Hi &lt;b&gt;Sam&lt;/b&gt; &amp; co,<br>");
    expect(html).not.toContain("<b>Sam");
  });
  it("turns a web address into a link without swallowing the full stop after it", () => {
    expect(html).toContain('<a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a>.');
  });
  it("carries exactly one image, the marker", () => {
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toContain('src="https://box.ts.net:8443/o/abc.gif"');
  });
});
