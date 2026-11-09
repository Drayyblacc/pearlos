import { Plus, Trash2, ArrowRight, ArrowLeft, Lock } from "lucide-react";
import { createTask, setTaskStatus, deleteTask } from "@/actions/crm";
import { Status } from "./ui";
import { date } from "@/lib/format";

type Person = { id: string; name: string };
type P = { id: string; name: string };

export function NewTaskForm({ people, projects, projectId, meId }: { people: Person[]; projects?: P[]; projectId?: string; meId: string }) {
  return (
    <form action={createTask} className="row wrap" style={{ gap: 8 }}>
      {projectId && <input type="hidden" name="projectId" value={projectId} />}
      <input className="input" name="title" placeholder="New task" required style={{ flex: "2 1 220px" }} />
      {projects && (
        <select className="select" name="projectId" style={{ flex: "1 1 140px" }}>
          <option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      <select className="select" name="assigneeId" defaultValue={meId} style={{ flex: "1 1 140px" }}>
        {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
      <select className="select" name="priority" defaultValue="normal" style={{ flex: "0 1 110px" }}>
        <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option>
      </select>
      <input className="input" type="date" name="dueDate" style={{ flex: "0 1 150px" }} />
      {!projectId && <label className="check" title="Only you will see this task"><input type="checkbox" name="personal" /> <Lock size={13} /> Personal</label>}
      <button className="btn primary"><Plus /> Add</button>
    </form>
  );
}

const NEXT: Record<string, string> = { todo: "doing", doing: "done" };
const PREV: Record<string, string> = { doing: "todo", done: "doing" };

export function TaskCard({ task }: { task: { id: string; title: string; status: string; priority: string; dueDate: Date | null; assignee: string | null; project?: string | null; personal?: boolean } }) {
  const overdue = task.dueDate && task.status !== "done" && new Date(task.dueDate) < new Date();
  return (
    <div className="task">
      <div className="task-title">{task.title}</div>
      <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>
        {task.personal && <span className="pill violet"><Lock size={11} /> personal</span>}
        {task.priority !== "normal" && <Status value={task.priority} />}
        {task.project && <span className="pill">{task.project}</span>}
        {task.dueDate && <span className={`pill ${overdue ? "red" : ""}`}>{date(task.dueDate)}</span>}
      </div>
      <div className="row between">
        <span className="faint" style={{ fontSize: 12 }}>{task.assignee ?? "Unassigned"}</span>
        <div className="row" style={{ gap: 4 }}>
          {PREV[task.status] && <form action={setTaskStatus}><input type="hidden" name="id" value={task.id} /><button name="status" value={PREV[task.status]} className="icon-btn" title="Move back"><ArrowLeft /></button></form>}
          {NEXT[task.status] && <form action={setTaskStatus}><input type="hidden" name="id" value={task.id} /><button name="status" value={NEXT[task.status]} className="icon-btn" title="Move forward"><ArrowRight /></button></form>}
          <form action={deleteTask}><input type="hidden" name="id" value={task.id} /><button className="icon-btn" title="Delete"><Trash2 /></button></form>
        </div>
      </div>
    </div>
  );
}

export function Board({ tasks }: { tasks: Parameters<typeof TaskCard>[0]["task"][] }) {
  const cols = [["todo", "To do"], ["doing", "In progress"], ["done", "Done"]] as const;
  return (
    <div className="board">
      {cols.map(([k, label]) => {
        const items = tasks.filter((x) => x.status === k);
        return (
          <div key={k} className="col">
            <div className="col-head"><span>{label}</span><span>{items.length}</span></div>
            {items.map((x) => <TaskCard key={x.id} task={x} />)}
          </div>
        );
      })}
    </div>
  );
}
