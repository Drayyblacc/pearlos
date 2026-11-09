"use client";
import { useActionState } from "react";
import { loginAction, setupAction, type FormState } from "@/actions/auth";

export function LoginForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(loginAction, undefined);
  return (
    <form action={action} className="stack">
      {state?.error && <div className="flash">{state.error}</div>}
      <div className="field"><label>Email</label><input className="input" name="email" type="email" autoComplete="email" required /></div>
      <div className="field"><label>Password</label><input className="input" name="password" type="password" autoComplete="current-password" required /></div>
      <button className="btn primary" disabled={pending}>{pending ? "Signing in..." : "Sign in"}</button>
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
