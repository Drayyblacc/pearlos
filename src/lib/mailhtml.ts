import sanitizeHtml from "sanitize-html";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// values that cannot load anything from elsewhere or run anything
const SAFE = /^(?!.*(?:url|expression|javascript|import|behavior))[-\w\s#.,%'"()!\/+]*$/i;
const STYLES = ["color", "background-color", "background", "font", "font-size", "font-family", "font-weight", "font-style", "font-variant", "text-align", "text-decoration", "text-transform", "text-indent",
  "line-height", "letter-spacing", "white-space", "vertical-align", "width", "height", "max-width", "min-width", "max-height",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border", "border-top", "border-right", "border-bottom", "border-left", "border-color", "border-style", "border-width", "border-collapse", "border-spacing", "border-radius", "list-style-type"];
const PICTURE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i;

/**
 * Keeps the formatting, tables, links and pictures of an email or signature and removes everything that could run,
 * load from elsewhere without being seen, or cover the page. Pictures may be held inside the text, or be https addresses.
 */
export function cleanHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "div", "span", "br", "b", "strong", "i", "em", "u", "s", "strike", "sub", "sup", "small", "font", "center", "a", "img", "hr",
      "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "colgroup", "col"],
    allowedAttributes: {
      "*": ["style", "align", "valign", "dir"],
      a: ["href", "title"], img: ["src", "alt", "title", "width", "height", "border"],
      table: ["width", "height", "border", "cellpadding", "cellspacing", "bgcolor"], td: ["width", "height", "colspan", "rowspan", "bgcolor"], th: ["width", "height", "colspan", "rowspan", "bgcolor"],
      tr: ["bgcolor", "height"], col: ["width", "span"], font: ["color", "face", "size"], div: ["data-quote"], blockquote: ["data-quote"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["data", "https", "cid"] },
    allowedStyles: { "*": Object.fromEntries(STYLES.map((p) => [p, [SAFE]])) },
    // a picture held inside the text must really be a picture: no drawings that can carry scripts, nothing else dressed up as one
    exclusiveFilter: (f) => f.tag === "img" && (!f.attribs.src || (f.attribs.src.startsWith("data:") && !PICTURE.test(f.attribs.src))),
    disallowedTagsMode: "discard",
  }).trim();
}

/** True when the design is more than plain lines of words, so it is worth sending as a designed email. */
export const hasDesign = (html: string | null | undefined) => !!html && /<(img|table|b|strong|i|em|u|font|a|span|h\d|ul|ol)\b/i.test(html);

export function htmlToText(html: string) {
  return html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, "$1").replace(/<br\s*\/?>(?!\n)/gi, "\n").replace(/<\/(p|div|tr|li|h\d|blockquote|table)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ").replace(/<\/t[dh]>/gi, " ").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Plain words as a web page part: line breaks kept, web addresses made into links, nothing typed can become markup. */
export function textToHtml(text: string) {
  return esc(text).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}">${u}</a>`).replace(/\r?\n/g, "<br>\n");
}

/** The quoted earlier message at the foot of a reply, as it is placed in the writing box. */
export function quoteBlock(intro: string, text: string) {
  return `<div data-quote="1" style="margin-top:16px;color:#555"><div>${esc(intro)}</div><blockquote style="margin:6px 0 0 0;padding-left:10px;border-left:2px solid #ccc">${textToHtml(text)}</blockquote></div>`;
}

/** Puts the signature under what was written and above any quoted earlier message, the way mail programs do. */
export function placeSignature(bodyHtml: string, signatureHtml: string | null) {
  if (!signatureHtml) return bodyHtml;
  const sig = `<div style="margin-top:14px">${signatureHtml}</div>`;
  const at = bodyHtml.search(/<div data-quote=/i);
  return at > -1 ? `${bodyHtml.slice(0, at)}${sig}${bodyHtml.slice(at)}` : `${bodyHtml}${sig}`;
}

/** The finished web page part of an email. */
export function wrapEmail(inner: string, pixel?: string) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${inner}</div>` +
    (pixel ? `\n<img src="${esc(pixel)}" width="1" height="1" alt="" style="border:0;width:1px;height:1px">` : "");
}
