// Builds the signed copy of an agreement: the exact pages that were signed, followed by one page recording
// who signed, when and how. No database or network here, so it is tested on its own.
import { createHash } from "node:crypto";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type SignatureRecord = { typedName: string; signerEmail: string; method: string; signedAt: string; ip?: string; userAgent?: string; documentSha256?: string };

export const sha256Hex = (bytes: Uint8Array | Buffer) => createHash("sha256").update(bytes).digest("hex");

/** True when the bytes are a PDF a reader can open. */
export async function isPdf(bytes: Uint8Array) {
  if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") return false;
  // the reader is forgiving and will open rubbish as an empty document, so a real file must also have a page
  try { return (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount() > 0; } catch { return false; }
}

// the built in fonts only know Western European letters; anything else is written without its accent, or as "?"
const plain = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, ", ").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const uk = d.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return `${uk} UK time (${d.toISOString().replace(/\.\d{3}Z$/, "Z")} UTC)`;
};

export const METHODS: Record<string, string> = {
  app: "Signed while signed in to the client area",
  link: "Signed through a one time link sent by email",
  uploaded: "Signed copy received and uploaded by staff",
};

/**
 * The signed copy. `originalSha` is the fingerprint of the file that was offered; the record page prints it so the
 * signed copy can always be tied back to that exact file.
 */
export async function buildSignedCopy(original: Uint8Array, a: { title: string; client: string; company: string; legal: string; reference: string; originalSha: string; linkSentTo?: string | null }, sig: SignatureRecord): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595.28, 841.89]); // A4
  const ink = rgb(0.106, 0.102, 0.18), soft = rgb(0.42, 0.416, 0.494), accent = rgb(0.42, 0.357, 1), line = rgb(0.886, 0.878, 0.949);
  const left = 56, width = 595.28 - 112;
  let y = 780;
  const wrap = (text: string, f: typeof font, size: number, max: number) => {
    const out: string[] = []; let cur = "";
    for (const word of plain(text).split(/\s+/)) {
      // a single word longer than the line (a fingerprint, a browser string) is broken to fit
      let w = word;
      while (f.widthOfTextAtSize(w, size) > max) { let n = w.length; while (n > 1 && f.widthOfTextAtSize(w.slice(0, n), size) > max) n--; if (cur) { out.push(cur); cur = ""; } out.push(w.slice(0, n)); w = w.slice(n); }
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > max && cur) { out.push(cur); cur = w; } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  const write = (text: string, f: typeof font, size: number, color = ink, gap = 5) => { for (const l of wrap(text, f, size, width)) { page.drawText(l, { x: left, y, size, font: f, color }); y -= size + gap; } };
  const row = (label: string, value: string) => {
    page.drawText(plain(label), { x: left, y, size: 9, font: bold, color: soft });
    const lines = wrap(value || "not recorded", font, 10.5, width - 150);
    lines.forEach((l, i) => page.drawText(l, { x: left + 150, y: y - i * 15, size: 10.5, font, color: ink }));
    y -= Math.max(1, lines.length) * 15 + 7;
    page.drawLine({ start: { x: left, y: y + 4 }, end: { x: left + width, y: y + 4 }, thickness: 0.6, color: line });
    y -= 8;
  };

  page.drawText("SIGNATURE RECORD", { x: left, y, size: 9, font: bold, color: accent }); y -= 26;
  write(a.title, bold, 18, ink, 6); y -= 6;
  write(`Between ${a.company} and ${a.client}`, font, 11, soft); y -= 14;

  row("Signed by", sig.typedName);
  // a link proves who it was sent to, not who opened it, so that is what is recorded for a signature by link
  if (sig.method === "link" && !sig.signerEmail) row("Link sent to", a.linkSentTo ?? "");
  else if (sig.method !== "uploaded") row("Email", sig.signerEmail);
  row("On behalf of", a.client);
  row("Date and time", when(sig.signedAt));
  row("How", METHODS[sig.method] ?? sig.method);
  if (sig.method !== "uploaded") {
    row("Statement agreed", `I have read this agreement and I agree to it on behalf of ${a.client}.`);
    row("Internet address", sig.ip ?? "");
    row("Browser", sig.userAgent ?? "");
  }
  row("Document fingerprint", `SHA-256 ${a.originalSha}`);
  row("Reference", a.reference);

  y -= 8;
  write(sig.method === "uploaded"
    ? "The pages before this one are the signed agreement as it was received. This page was added by Pearl OS to record when it was filed."
    : "The pages before this one are the agreement exactly as it was shown to the signer. The fingerprint above is of that file: any change to it, however small, gives a different fingerprint. The signer typed their full name and ticked the statement above, and the client area recorded the time and the address it came from.", font, 9.5, soft, 4.5);

  for (const [i, l] of wrap(a.legal, font, 8, width).entries()) page.drawText(l, { x: left, y: 52 - i * 11, size: 8, font, color: soft });
  doc.setTitle(plain(`${a.title}, signed copy`)); doc.setProducer("Pearl OS"); doc.setCreator("Pearl OS");
  return doc.save();
}
