"use client";
import { useActionState, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";

/**
 * A button that asks first. Used for deleting a record, because these are the details a removal letter
 * is built from and losing one by a stray click is annoying to put back.
 */
export function ConfirmButton({ action, fields, confirm, className, title, children }: {
  action: (fd: FormData) => void | Promise<void>;
  fields: Record<string, string | number>;
  confirm: string;
  className?: string; title?: string; children: ReactNode;
}) {
  return (
    <form
      action={action as (fd: FormData) => void}
      style={{ display: "contents" }}
      onSubmit={(e) => { if (!window.confirm(confirm)) e.preventDefault(); }}
    >
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={String(v)} />)}
      <button className={className} title={title}>{children}</button>
    </form>
  );
}

/**
 * Checks one password against the list of passwords known to have leaked, without that password, or
 * even its full fingerprint, ever leaving this browser.
 *
 * The browser works out the fingerprint, sends only its first five characters, and compares the rest
 * itself against the block that comes back. About eight hundred fingerprints share any five
 * characters, so nobody at either end can tell which password was being asked about. Nothing is saved.
 */
export function PasswordCheck({ lookup }: { lookup: (prefix: string) => Promise<string> }) {
  const [value, setValue] = useState("");
  const [tone, setTone] = useState<"" | "ok" | "err">("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function check(e: FormEvent) {
    e.preventDefault();
    if (!value || busy) return;
    if (!globalThis.crypto?.subtle) {
      setTone("err");
      setMessage("Your browser only allows this over a secure connection. Open Pearl OS at http://localhost:4600 rather than by its network address, then try again.");
      return;
    }
    setBusy(true); setTone(""); setMessage("Checking, without sending the password anywhere...");
    try {
      const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(value));
      const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
      const block = await lookup(hash.slice(0, 5));
      const tail = hash.slice(5);
      let times = 0;
      for (const line of block.split("\n")) {
        const [suffix, count] = line.trim().split(":");
        if (suffix === tail) { times = Number(count) || 0; break; }
      }
      setValue("");
      if (times > 0) {
        setTone("err");
        setMessage(`This password appears in known leaks ${times.toLocaleString("en-GB")} times. Stop using it anywhere, starting with your email account, and anywhere you reused it.`);
      } else {
        setTone("ok");
        setMessage("Not in the leaked passwords this service knows about. That means unleaked, which is not the same as strong.");
      }
    } catch (err) {
      setTone("err");
      setMessage(`Could not check it: ${(err as Error).message}`);
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={check} className="stack" style={{ gap: 10 }}>
      <div className="row wrap" style={{ gap: 12 }}>
        <label className="field" style={{ minWidth: 260, flex: 1 }}>
          <span>A password you use</span>
          <input
            className="input" type="password" value={value} autoComplete="off" spellCheck={false}
            onChange={(e) => setValue(e.target.value)} placeholder="typed here, never sent anywhere"
          />
        </label>
        <button className="btn" disabled={busy || !value}>{busy ? "Checking..." : "Check this password"}</button>
      </div>
      {message && <div className={tone === "err" ? "flash err" : tone === "ok" ? "flash ok" : "flash"}>{message}</div>}
    </form>
  );
}

/** Copies the letter so it can be pasted into their web form or your email program. */
export function CopyButton({ text, label = "Copy the letter" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button" className="btn sm ghost"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2500); }
        catch { setDone(false); }
      }}
    >{done ? "Copied" : label}</button>
  );
}

/**
 * A button that says what happened.
 *
 * Every action in this module hands back a sentence: what it added, what it found, why it could not.
 * A plain form throws that away, so you press a button and nothing visibly happens, which is exactly
 * how it felt before this existed.
 */
export function ActSay({ action, fields, className, title, children }: {
  action: (fd: FormData) => Promise<string | void>;
  fields: Record<string, string | number>;
  className?: string; title?: string; children: ReactNode;
}) {
  const [said, run, pending] = useActionState<string | null, FormData>(
    async (_prev, fd) => { const r = await action(fd); return typeof r === "string" ? r : null; },
    null,
  );
  return (
    <span className="row wrap" style={{ gap: 8 }}>
      <form action={run} style={{ display: "contents" }}>
        {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={String(v)} />)}
        <button className={className} title={title} disabled={pending}>{pending ? "working…" : children}</button>
      </form>
      {said && <span className="faint" style={{ fontSize: 11, maxWidth: 420 }}>{said}</span>}
    </span>
  );
}

/** The same, for a whole form rather than one button. */
export function FormSay({ action, className, style, children }: {
  action: (fd: FormData) => Promise<string | void>;
  className?: string; style?: CSSProperties; children: ReactNode;
}) {
  const [said, run, pending] = useActionState<string | null, FormData>(
    async (_prev, fd) => { const r = await action(fd); return typeof r === "string" ? r : null; },
    null,
  );
  return (
    <>
      <form action={run} className={className} style={style}>{children}</form>
      {(said || pending) && <div className={said ? "flash ok" : "faint"} style={{ marginTop: 10 }}>{said ?? "Working…"}</div>}
    </>
  );
}
