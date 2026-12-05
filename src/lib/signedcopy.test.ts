import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { buildSignedCopy, isPdf, sha256Hex } from "./signedcopy";

async function sample(pages = 2) {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([595, 842]).drawText(`Agreement page ${i + 1}`, { x: 60, y: 760, size: 14 });
  return d.save();
}
const about = { title: "Website care plan agreement", client: "Harare Logistics", company: "Acme Ltd", legal: "Acme Ltd, registered in England and Wales.", reference: "agr_1", originalSha: "ab".repeat(32) };
const sig = { typedName: "Tendai Moyo", signerEmail: "tendai@example.com", method: "app", signedAt: "2026-12-05T10:15:30.000Z", ip: "203.0.113.9", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36" };

describe("the signed copy", () => {
  it("keeps every original page and adds exactly one record page", async () => {
    const out = await buildSignedCopy(await sample(3), about, sig);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(4);
    expect(await isPdf(out)).toBe(true);
  });
  it("copes with names and words the built in font cannot write", async () => {
    const out = await buildSignedCopy(await sample(1), { ...about, client: "Łódź Care 北京 Ltd" }, { ...sig, typedName: "Zoë Nkósi — Director" });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });
  it("handles a signed copy uploaded by staff, with no address or browser", async () => {
    const out = await buildSignedCopy(await sample(1), about, { typedName: "Tendai Moyo", signerEmail: "", method: "uploaded", signedAt: "2026-12-05T10:15:30.000Z" });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });
  it("refuses a file that is not a PDF", async () => {
    expect(await isPdf(Buffer.from("hello, not a pdf"))).toBe(false);
    expect(await isPdf(Buffer.from("%PDF-1.7 but then rubbish"))).toBe(false);
    await expect(buildSignedCopy(Buffer.from("nope"), about, sig)).rejects.toThrow();
  });
  it("fingerprints bytes the standard way", () => { expect(sha256Hex(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"); });
});
