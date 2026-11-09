import type { Project, Client } from "@/db/schema";
import { saveProject } from "@/actions/crm";
import { Field, dInput } from "./ui";

export function ProjectForm({ p, clients, clientId }: { p?: Project; clients: Pick<Client, "id" | "name">[]; clientId?: string }) {
  return (
    <form action={saveProject} className="form-grid">
      {p && <input type="hidden" name="id" value={p.id} />}
      <Field label="Project name"><input className="input" name="name" defaultValue={p?.name} required /></Field>
      <Field label="Client">
        <select className="select" name="clientId" defaultValue={p?.clientId ?? clientId ?? ""}>
          <option value="">No client</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <Field label="Status">
        <select className="select" name="status" defaultValue={p?.status ?? "active"}>
          <option value="planning">Planning</option><option value="active">Active</option><option value="on_hold">On hold</option><option value="done">Done</option>
        </select>
      </Field>
      <Field label="Budget"><input className="input" name="budget" type="number" step="0.01" defaultValue={p?.budget ?? ""} /></Field>
      <Field label="Due date"><input className="input" name="dueDate" type="date" defaultValue={dInput(p?.dueDate)} /></Field>
      <Field label="Description" full><textarea className="textarea" name="description" defaultValue={p?.description ?? ""} /></Field>
      <div className="full"><button className="btn primary">{p ? "Save project" : "Create project"}</button></div>
    </form>
  );
}
