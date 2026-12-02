import { describe, expect, it } from "vitest";
import { cleanHtml, hasDesign, htmlToText, placeSignature, quoteBlock, textToHtml, wrapEmail } from "./mailhtml";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("cleaning a pasted or imported design", () => {
  it("keeps formatting, tables, links and pictures held inside the text", () => {
    const out = cleanHtml(`<table width="400"><tr><td style="color:#0a3d62;font-family:Georgia;font-size:14px"><b>Dereck Yasu</b><br><a href="https://confluxus.co.uk">confluxus.co.uk</a></td><td><img src="${PNG}" width="80" alt="logo"></td></tr></table>`);
    expect(out).toContain("<table"); expect(out).toContain("<b>Dereck Yasu</b>"); expect(out).toContain('href="https://confluxus.co.uk"');
    expect(out).toContain("color:#0a3d62"); expect(out).toContain("font-family:Georgia"); expect(out).toContain(`src="${PNG}"`);
  });
  it("removes anything that could run", () => {
    const out = cleanHtml(`<p onclick="steal()">Hi<script>alert(1)</script><iframe src="https://x.test"></iframe><a href="javascript:alert(1)">x</a><style>body{display:none}</style></p>`);
    expect(out).not.toMatch(/script|onclick|iframe|javascript|<style/i);
    expect(out).toContain("Hi");
  });
  it("removes styles that load from elsewhere or cover the page", () => {
    const out = cleanHtml(`<div style="position:fixed;top:0;left:0;z-index:9999;background:url(https://x.test/a.png);color:red">x</div>`);
    expect(out).not.toMatch(/position|z-index|url\(/i); expect(out).toContain("color:red");
  });
  it("drops a picture that is not really a picture, and one loaded over plain http", () => {
    expect(cleanHtml(`<img src="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PjwvcmlwdD4=">`)).toBe("");
    expect(cleanHtml(`<img src="data:text/html;base64,PGI+">`)).toBe("");
    expect(cleanHtml(`<img src="http://x.test/a.png">`)).not.toContain("x.test");
    expect(cleanHtml(`<img src="file:///C:/Users/a/logo.png">`)).not.toContain("file:");
  });
  it("keeps the marker around a quoted earlier message", () => {
    expect(cleanHtml(quoteBlock("On Monday, Sam wrote:", "Hello"))).toContain('data-quote="1"');
  });
});

describe("turning between plain words and a web page part", () => {
  it("never lets typed text become markup, and links web addresses", () => {
    const h = textToHtml("a <b> & c\nsee https://example.com/x.");
    expect(h).toContain("a &lt;b&gt; &amp; c<br>"); expect(h).toContain('<a href="https://example.com/x">https://example.com/x</a>.');
  });
  it("reads a designed signature back as plain lines", () => {
    expect(htmlToText(`<p><b>Dereck Yasu</b></p><p>Confluxus Technology<br>confluxus.co.uk</p><img src="x" alt="Confluxus logo">`)).toBe("Dereck Yasu\nConfluxus Technology\nconfluxus.co.uk\nConfluxus logo");
  });
  it("knows a plain signature from a designed one", () => {
    expect(hasDesign("Kind regards,<br>Dereck")).toBe(false); expect(hasDesign(`<p>x <img src="${PNG}"></p>`)).toBe(true); expect(hasDesign(null)).toBe(false);
  });
});

describe("where the signature goes", () => {
  it("sits under a new message", () => {
    expect(placeSignature("<div>Hello</div>", "<b>Sig</b>")).toMatch(/Hello<\/div><div[^>]*><b>Sig<\/b><\/div>$/);
  });
  it("sits above the quoted earlier message in a reply", () => {
    const out = placeSignature(`<div>Thanks</div>${quoteBlock("On Monday, Sam wrote:", "Hello")}`, "<b>Sig</b>");
    expect(out.indexOf("Sig")).toBeGreaterThan(out.indexOf("Thanks")); expect(out.indexOf("Sig")).toBeLessThan(out.indexOf("Sam wrote"));
  });
  it("adds nothing when there is no signature, and the opened marker only when asked", () => {
    expect(placeSignature("<div>x</div>", null)).toBe("<div>x</div>");
    expect(wrapEmail("x")).not.toContain("<img"); expect(wrapEmail("x", "https://a.ts.net:8443/o/t.gif").match(/<img /g)).toHaveLength(1);
  });
});
