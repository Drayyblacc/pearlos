import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { loadInvoice } from "./invoice";

// A browser already on the machine turns the printed page into a PDF. Nothing is downloaded by Pearl OS itself.
const PLACES = ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/snap/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"];

/** The browser used to make PDFs, or null when none is installed. PEARL_CHROME names one elsewhere. */
export function pdfEngine(): string | null {
  const named = process.env.PEARL_CHROME;
  if (named) return existsSync(named) ? named : null;
  return PLACES.find((p) => existsSync(p)) ?? null;
}

const secret = () => createHash("sha256").update(`print|${process.env.ENCRYPTION_KEY || process.env.SESSION_SECRET || ""}`).digest();
const sign = (id: string, minute: number) => createHmac("sha256", secret()).update(`${id}|${minute}`).digest("base64url");

/** A pass that opens one invoice's printed page for the next couple of minutes. It is how the PDF maker gets in without a person's sign in. */
export const printKey = (id: string) => sign(id, Math.floor(Date.now() / 60_000));
export function validPrintKey(id: string, key: string | undefined) {
  if (!key || (process.env.ENCRYPTION_KEY || process.env.SESSION_SECRET || "").length < 32) return false;
  const now = Math.floor(Date.now() / 60_000);
  return [now, now - 1, now - 2].some((m) => { const want = Buffer.from(sign(id, m)), got = Buffer.from(key); return want.length === got.length && timingSafeEqual(want, got); });
}

/**
 * The invoice as a PDF, exactly as the printed page shows it: the same page is opened by the browser on this
 * machine and saved. Returns the file and the name it should carry.
 */
export async function invoicePdf(id: string): Promise<{ file: Buffer; name: string }> {
  const bin = pdfEngine();
  if (!bin) throw new Error("No browser is installed on the server to make PDFs with. On the server run: sudo apt install -y chromium");
  const inv = await loadInvoice(id);
  if (!inv) throw new Error("That invoice no longer exists.");
  const url = `http://127.0.0.1:${process.env.PORT || 4600}/print/invoice/${encodeURIComponent(id)}?key=${printKey(id)}`;
  const { chromium } = await import("playwright-core");
  const open = (sandbox: boolean) => chromium.launch({ executablePath: bin, headless: true, chromiumSandbox: sandbox, timeout: 30_000 });
  let browser: Awaited<ReturnType<typeof open>> | null = null;
  try {
    // some servers do not let a browser build its own sandbox. The only page opened is this server's own invoice, so it is then run without one
    try { browser = await open(true); } catch { browser = await open(false); }
    // the browser signs in to nothing and reaches nothing but this server
    const page = await browser.newPage({ javaScriptEnabled: true });
    await page.route("**/*", (r) => (new URL(r.request().url()).hostname === "127.0.0.1" || r.request().url().startsWith("data:") ? r.continue() : r.abort()));
    const res = await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 });
    if (!res || !res.ok() || !(await page.locator(".inv-page").count())) throw new Error("the invoice page did not open");
    // the page's own typeface has to be in before it is saved, or the PDF comes out in a stand in font
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const file = Buffer.from(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true }));
    if (file.length < 1000 || file.subarray(0, 5).toString() !== "%PDF-") throw new Error("the browser did not produce a PDF");
    const who = (inv.client?.company || inv.client?.name || "").replace(/[\\/:*?"<>|\r\n]+/g, " ").trim();
    return { file, name: `${inv.i.kind === "quote" ? "Quote" : "Invoice"} ${inv.i.number}${who ? ` - ${who}` : ""}.pdf` };
  } catch (e) {
    throw new Error(`The PDF could not be made: ${(e as Error).message.split("\n")[0]}`);
  } finally { await browser?.close().catch(() => {}); }
}
