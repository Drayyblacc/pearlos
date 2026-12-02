const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The same words as the plain email, as a web page part that mail programs can load an image from.
 * Web addresses become links; nothing else is added but the one invisible image.
 */
export function trackedHtml(text: string, pixel: string) {
  const body = esc(text).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}">${u}</a>`).replace(/\r?\n/g, "<br>\n");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${body}</div>\n<img src="${esc(pixel)}" width="1" height="1" alt="" style="border:0;width:1px;height:1px">`;
}
