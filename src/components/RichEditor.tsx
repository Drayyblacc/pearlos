"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { Bold, Italic, Underline, List, ListOrdered, Link2, ImagePlus, RemoveFormatting, FileText } from "lucide-react";

/** Shrinks a chosen picture so a signature or message stays small enough to send. Animated pictures are left alone. */
async function pictureAsData(file: File, maxWidth = 700): Promise<string> {
  const raw = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
  if (file.type === "image/gif") return raw;
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("not a picture")); i.src = raw; });
  if (img.naturalWidth <= maxWidth && file.size <= 200_000) return raw;
  const scale = Math.min(1, maxWidth / img.naturalWidth);
  const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  // a logo keeps its see through background; a photo is saved the smaller way
  return file.type === "image/png" ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.9);
}

/** Tidies what Word, Outlook or a web page puts on the clipboard. The server cleans it again before anything is saved or sent. */
function tidyPaste(html: string): { html: string; lostPictures: number } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,meta,link,title,xml,object,iframe,form,input,button").forEach((n) => n.remove());
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT); const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((n) => n.parentNode?.removeChild(n));
  let lost = 0;
  doc.body.querySelectorAll("*").forEach((el) => {
    if (el.tagName.includes(":")) { el.replaceWith(...Array.from(el.childNodes)); return; }
    el.removeAttribute("class"); el.removeAttribute("id"); el.removeAttribute("lang");
    const st = el.getAttribute("style");
    if (st) el.setAttribute("style", st.split(";").filter((d) => d.trim() && !/^\s*(mso-|tab-stops|page-break|position|z-index)/i.test(d)).join(";"));
    if (el.tagName === "IMG") { const src = el.getAttribute("src") ?? ""; if (!/^(data:image\/|https:)/i.test(src)) { el.remove(); lost++; } }
  });
  return { html: doc.body.innerHTML, lostPictures: lost };
}

/**
 * A white writing area with formatting buttons, as mail programs have. Whatever is in it is sent with the form under `name`.
 * It is white because that is what the person receiving the email sees.
 */
export function RichEditor({ name, initial = "", minHeight = 180, placeholder, importWord }: {
  name: string; initial?: string; minHeight?: number; placeholder?: string;
  importWord?: (fd: FormData) => Promise<{ html?: string; error?: string }>;
}) {
  const box = useRef<HTMLDivElement>(null), hidden = useRef<HTMLInputElement>(null), pic = useRef<HTMLInputElement>(null), word = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState(""), [linking, setLinking] = useState(false), [url, setUrl] = useState("https://");
  const [chosen, setChosen] = useState<HTMLImageElement | null>(null);
  const [busy, start] = useTransition();
  const saved = useRef<Range | null>(null);
  const sync = () => { if (hidden.current && box.current) hidden.current.value = box.current.innerHTML.replace(/^(<br>|\s)+$/, ""); };

  useEffect(() => { if (box.current) { box.current.innerHTML = initial; sync(); } }, [initial]);
  // the form asks for its contents at the moment it is sent, so the newest text always goes even if the last key press was a moment ago
  useEffect(() => {
    const form = box.current?.closest("form");
    const onData = (e: FormDataEvent) => { sync(); e.formData.set(name, hidden.current?.value ?? ""); };
    form?.addEventListener("formdata", onData);
    return () => form?.removeEventListener("formdata", onData);
  }, [name]);

  const keep = () => { const s = window.getSelection(); if (s && s.rangeCount && box.current?.contains(s.anchorNode)) saved.current = s.getRangeAt(0).cloneRange(); };
  const back = () => { box.current?.focus(); const s = window.getSelection(); if (saved.current && s) { s.removeAllRanges(); s.addRange(saved.current); } };
  const run = (c: string, v?: string) => { back(); document.execCommand(c, false, v); keep(); sync(); };
  const put = (html: string) => run("insertHTML", html);

  async function addPictures(files: FileList | File[]) {
    for (const f of Array.from(files)) {
      if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) { setNote("Only PNG, JPG, GIF and WebP pictures can be used."); continue; }
      try { const data = await pictureAsData(f); put(`<img src="${data}" alt="" style="max-width:100%">`); setNote(""); } catch { setNote("That picture could not be read."); }
    }
  }

  return (
    <div className="rich">
      <div className="rich-bar">
        <button type="button" title="Bold" onMouseDown={(e) => e.preventDefault()} onClick={() => run("bold")}><Bold /></button>
        <button type="button" title="Italic" onMouseDown={(e) => e.preventDefault()} onClick={() => run("italic")}><Italic /></button>
        <button type="button" title="Underline" onMouseDown={(e) => e.preventDefault()} onClick={() => run("underline")}><Underline /></button>
        <span className="rich-gap" />
        <button type="button" title="Bullet list" onMouseDown={(e) => e.preventDefault()} onClick={() => run("insertUnorderedList")}><List /></button>
        <button type="button" title="Numbered list" onMouseDown={(e) => e.preventDefault()} onClick={() => run("insertOrderedList")}><ListOrdered /></button>
        <span className="rich-gap" />
        <button type="button" title="Add a link to the selected words" onMouseDown={(e) => e.preventDefault()} onClick={() => { keep(); setLinking((v) => !v); }}><Link2 /></button>
        <button type="button" title="Insert a picture" onMouseDown={(e) => e.preventDefault()} onClick={() => { keep(); pic.current?.click(); }}><ImagePlus /> <span>Picture</span></button>
        {importWord && <button type="button" title="Bring in a signature designed in Word (.docx)" disabled={busy} onClick={() => word.current?.click()}><FileText /> <span>{busy ? "Reading..." : "From Word"}</span></button>}
        <button type="button" title="Remove formatting from the selected words" onMouseDown={(e) => e.preventDefault()} onClick={() => run("removeFormat")}><RemoveFormatting /></button>
        <input ref={pic} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { if (e.target.files) void addPictures(e.target.files); e.target.value = ""; }} />
        {importWord && <input ref={word} type="file" accept=".docx" hidden onChange={(e) => {
          const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
          const fd = new FormData(); fd.set("file", f);
          start(async () => { const r = await importWord(fd); if (r.html && box.current) { box.current.innerHTML = r.html; sync(); setNote("Brought in from Word. Colours and fonts do not always survive: fix them here, or use Picture to add the design as an image."); } else setNote(r.error ?? "That file could not be read."); });
        }} />}
      </div>
      {linking && (
        <div className="rich-row">
          <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (/^(https?:|mailto:|tel:)/i.test(url)) run("createLink", url); setLinking(false); } }} />
          <button type="button" className="btn sm" onClick={() => { if (/^(https?:|mailto:|tel:)/i.test(url)) run("createLink", url); setLinking(false); }}>Add link</button>
        </div>
      )}
      {chosen && (
        <div className="rich-row">
          <span className="faint" style={{ fontSize: 12 }}>Picture width</span>
          {[80, 120, 200, 320, 480].map((w) => <button key={w} type="button" className="btn sm" onClick={() => { chosen.setAttribute("width", String(w)); chosen.removeAttribute("height"); chosen.style.height = "auto"; sync(); }}>{w}</button>)}
          <button type="button" className="btn sm" onClick={() => { chosen.remove(); setChosen(null); sync(); }}>Remove picture</button>
        </div>
      )}
      <div ref={box} className="rich-area" contentEditable suppressContentEditableWarning data-placeholder={placeholder} style={{ minHeight }}
        onInput={sync} onBlur={() => { keep(); sync(); }} onKeyUp={keep} onMouseUp={keep}
        onClick={(e) => setChosen(e.target instanceof HTMLImageElement ? e.target : null)}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
          const html = e.clipboardData.getData("text/html");
          if (files.length && !html) { e.preventDefault(); keep(); void addPictures(files); return; }
          if (html) {
            e.preventDefault(); keep();
            const t = tidyPaste(html); put(t.html);
            setNote(t.lostPictures ? `${t.lostPictures} picture${t.lostPictures > 1 ? "s" : ""} did not come across with the paste. That is how Word and Outlook copy pictures. Add ${t.lostPictures > 1 ? "them" : "it"} with the Picture button.` : "");
          }
        }}
        onDrop={(e) => { const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/")); if (files.length) { e.preventDefault(); keep(); void addPictures(files); } }} />
      <input ref={hidden} type="hidden" name={name} defaultValue={initial} />
      {note && <div className="rich-note">{note}</div>}
    </div>
  );
}
