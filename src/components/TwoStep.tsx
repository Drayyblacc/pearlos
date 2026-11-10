"use client";
import { useActionState, useState, useTransition } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { beginTwoStep, confirmTwoStep, disableTwoStep, type TwoStepState } from "@/actions/twostep";

export function TwoStep({ enabled, backupLeft }: { enabled: boolean; backupLeft: number }) {
  const [begun, setBegun] = useState<TwoStepState>(undefined);
  const [starting, start] = useTransition();
  const [conf, confirm, confirming] = useActionState<TwoStepState, FormData>(confirmTwoStep, undefined);
  const [off, disable, disabling] = useActionState<TwoStepState, FormData>(disableTwoStep, undefined);
  const [wantOff, setWantOff] = useState(false);
  const setup = conf?.setup ?? begun?.setup;

  if (conf?.codes) return (
    <div>
      <div className="flash ok">Two step sign in is on. Other devices have been signed out.</div>
      <p style={{ margin: "10px 0 6px" }}><b>Save these backup codes now.</b> Each works once if you lose your phone. They are not shown again.</p>
      <div className="mono" style={{ display: "grid", gridTemplateColumns: "repeat(4, max-content)", gap: "6px 22px", fontSize: 15, padding: 12, borderRadius: 8, background: "rgba(0,0,0,.3)", width: "max-content" }}>{conf.codes.map((c) => <span key={c}>{c}</span>)}</div>
    </div>
  );
  if (enabled && !off?.ok) return (
    <div>
      <div className="row" style={{ gap: 8, color: "var(--green)" }}><ShieldCheck size={18} /> On. A code from your authenticator app is asked for at every sign in.</div>
      <p className="faint" style={{ fontSize: 12.5 }}>{backupLeft} backup codes left.{backupLeft <= 2 ? " Turn it off and on again to get a fresh set." : ""}</p>
      {!wantOff ? <button className="btn ghost sm" onClick={() => setWantOff(true)}><ShieldOff /> Turn off</button> : (
        <form action={disable} className="row wrap" style={{ gap: 8 }}>
          {off?.error && <div className="flash" style={{ width: "100%" }}>{off.error}</div>}
          <input className="input" name="current" type="password" placeholder="Your password" autoComplete="current-password" required />
          <input className="input" name="code" inputMode="numeric" placeholder="Code from the app" required style={{ maxWidth: 170 }} />
          <button className="btn" disabled={disabling}>Turn off two step sign in</button>
        </form>)}
    </div>
  );
  if (setup) return (
    <div className="row wrap" style={{ gap: 24, alignItems: "flex-start" }}>
      <div style={{ borderRadius: 10, overflow: "hidden", lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: setup.svg }} />
      <div style={{ maxWidth: 420 }}>
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy or 1Password).</li>
          <li>Scan this code. If you cannot scan, type this key in by hand: <span className="mono" style={{ fontSize: 12.5, wordBreak: "break-all" }}>{setup.secret}</span></li>
          <li>Enter the 6 digit code the app shows.</li>
        </ol>
        <form action={confirm} className="row wrap" style={{ gap: 8, marginTop: 12 }}>
          {conf?.error && <div className="flash" style={{ width: "100%" }}>{conf.error}</div>}
          <input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" placeholder="6 digit code" required style={{ maxWidth: 170, letterSpacing: ".12em" }} />
          <button className="btn primary" disabled={confirming}>{confirming ? "Checking" : "Confirm and turn on"}</button>
        </form>
      </div>
    </div>
  );
  return (
    <div>
      {off?.ok && <div className="flash ok">{off.ok}</div>}
      {begun?.error && <div className="flash">{begun.error}</div>}
      <p className="faint" style={{ marginTop: 0 }}>Off. With it on, a stolen password is not enough to get in: a code from your phone is needed too. Recommended for the owner, since this app holds hosting, mail and client data.</p>
      <button className="btn" disabled={starting} onClick={() => start(async () => setBegun(await beginTwoStep()))}><ShieldCheck /> {starting ? "Preparing" : "Turn on two step sign in"}</button>
    </div>
  );
}
