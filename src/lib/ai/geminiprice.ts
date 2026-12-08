// Gemini list prices read from Google's pricing in December 2026, longest matching name first. A model not listed here shows no cost.
const GEMINI_PRICES: [string, [number, number]][] = [
  ["gemini-3.1-flash-lite", [0.25, 1.5]], ["gemini-3.1-pro", [2, 12]], ["gemini-3.5-flash", [1.5, 9]], ["gemini-3-flash", [0.5, 3]],
  ["gemini-2.5-flash-lite", [0.1, 0.4]], ["gemini-2.5-flash", [0.3, 2.5]], ["gemini-2.5-pro", [1.25, 10]],
];
/** USD per million tokens [in, out] for a Gemini model, or null when it is not one this table knows. */
export function geminiPrice(model: string, at = new Date()): [number, number] | null {
  const m = model.replace(/^models\//, "");
  // 3.7 and 3.8 Flash were launched at half price until the end of 2026
  if (/^gemini-3\.[78]-flash(?!-lite)/.test(m)) return at < new Date("2027-01-01T00:00:00Z") ? [0.75, 3.75] : [1.5, 7.5];
  // a "lite" model is a different, cheaper model: it is never priced as the full one it is named after
  return GEMINI_PRICES.filter(([k]) => m.startsWith(k) && !m.slice(k.length).startsWith("-lite")).sort((a, b) => b[0].length - a[0].length)[0]?.[1] ?? null;
}
