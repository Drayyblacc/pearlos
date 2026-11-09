import type { Client } from "@/db/schema";
import { saveClient } from "@/actions/crm";
import { Field } from "./ui";

export function ClientForm({ c }: { c?: Client }) {
  return (
    <form action={saveClient} className="form-grid">
      {c && <input type="hidden" name="id" value={c.id} />}
      <Field label="Name"><input className="input" name="name" defaultValue={c?.name} required /></Field>
      <Field label="Company"><input className="input" name="company" defaultValue={c?.company ?? ""} /></Field>
      <Field label="Email"><input className="input" name="email" type="email" defaultValue={c?.email ?? ""} /></Field>
      <Field label="Phone"><input className="input" name="phone" defaultValue={c?.phone ?? ""} /></Field>
      <Field label="Status">
        <select className="select" name="status" defaultValue={c?.status ?? "active"}>
          <option value="lead">Lead</option><option value="active">Active</option><option value="past">Past</option>
        </select>
      </Field>
      <Field label="Address"><input className="input" name="address" defaultValue={c?.address ?? ""} /></Field>
      <Field label="Notes" full><textarea className="textarea" name="notes" defaultValue={c?.notes ?? ""} /></Field>
      <div className="full"><button className="btn primary">{c ? "Save changes" : "Add client"}</button></div>
    </form>
  );
}
