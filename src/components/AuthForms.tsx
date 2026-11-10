"use client";
import { useActionState, useState } from "react";
import { loginAction, setupAction, type FormState } from "@/actions/auth";

export function LoginForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(loginAction, undefined);
  // kept in state so they survive the round trip when a sign in code is asked for
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  return (
    <form action={action} className="stack">
      {state?.error && <div className="flash">{state.error}</div>}
      <div className="field" style={state?.needCode ? { display: "none" } : undefined}><label>Email</label><input className="input" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <div className="field" style={state?.needCode ? { display: "none" } : undefined}><label>Password</label><input className="input" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      {state?.needCode && (
        <div className="field"><label>Code from your authenticator app</label>
          <input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required placeholder="6 digits, or a backup code" style={{ letterSpacing: ".12em" }} />
          <span className="faint" style={{ fontSize: 12 }}>Signing in as {email}. Lost your phone? Use one of your backup codes.</span></div>
      )}
      <button className="btn primary" disabled={pending}>{pending ? "Signing in..." : state?.needCode ? "Confirm" : "Sign in"}</button>
    </form>
  );
}

export function SetupForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(setupAction, undefined);
  return (
    <form action={action} className="stack">
      {state?.error && <div className="flash">{state.error}</div>}
      <div className="field"><label>Your name</label><input className="input" name="name" required /></div>
      <div className="field"><label>Company name</label><input className="input" name="company" /></div>
      <div className="field"><label>Email</label><input className="input" name="email" type="email" required /></div>
      <div className="field"><label>Password (10 characters minimum)</label><input className="input" name="password" type="password" minLength={10} required /></div>
      <button className="btn primary" disabled={pending}>{pending ? "Creating..." : "Create owner account"}</button>
    </form>
  );
}
