import Link from "next/link";
import { and, desc, eq, gte, sql, ne } from "drizzle-orm";
import { Bot, Wallet, TrendingUp, Target, Users, CheckSquare, Cpu, Cloud, ArrowUpRight, AlertTriangle } from "lucide-react";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { canOpen, isOwner } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";
import { financeSummary } from "@/lib/finance";
import { money, date, ago } from "@/lib/format";
import { Gauge, Bars, Ring, FlowGraphic } from "@/components/Visuals";
import { setDefaultProvider } from "@/actions/settings";
import { providerConfigured } from "@/lib/ai/providers";
import { Act } from "@/components/Act";

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const user = await requireUser();
  const { denied } = await searchParams;
  const s = await getSettings();
  const owner = isOwner(user);
  const showFinance = canOpen(user, "finance");

  const monthStart = sql`date_trunc('month', now())`;
  const aiWhere = owner ? gte(t.messages.createdAt, monthStart) : and(gte(t.messages.createdAt, monthStart), eq(t.conversations.userId, user.id));
  const [ai] = await db
    .select({
      cost: sql<number>`coalesce(sum(${t.messages.costUsd}),0)::float`,
      tokens: sql<number>`coalesce(sum(${t.messages.tokensIn} + ${t.messages.tokensOut}),0)::float`,
      localCalls: sql<number>`count(*) filter (where ${t.messages.provider} = 'ollama')::int`,
      calls: sql<number>`count(*) filter (where ${t.messages.role} = 'assistant')::int`,
    })
    .from(t.messages).innerJoin(t.conversations, eq(t.conversations.id, t.messages.conversationId)).where(aiWhere);

  const myTasks = await db
    .select({ id: t.tasks.id, title: t.tasks.title, dueDate: t.tasks.dueDate, priority: t.tasks.priority, project: t.projects.name, projectId: t.projects.id })
    .from(t.tasks).leftJoin(t.projects, eq(t.projects.id, t.tasks.projectId))
    .where(and(eq(t.tasks.assigneeId, user.id), ne(t.tasks.status, "done"))).orderBy(t.tasks.dueDate).limit(6);
  const [counts] = await db.select({
    clients: sql<number>`(select count(*)::int from clients where status <> 'past')`,
    projects: sql<number>`(select count(*)::int from projects where status in ('active','planning'))`,
    openTasks: sql<number>`(select count(*)::int from tasks where status <> 'done' and personal = false)`,
  }).from(sql`(select 1) x`);

  const fin = showFinance ? await financeSummary() : null;
  const conn = { anthropic: await providerConfigured("anthropic"), openrouter: await providerConfigured("openrouter") };
  const recent = owner
    ? await db.select({ id: t.activityLog.id, summary: t.activityLog.summary, at: t.activityLog.createdAt, actor: t.activityLog.actorType })
        .from(t.activityLog).orderBy(desc(t.activityLog.createdAt)).limit(7)
    : [];

  const local = s.ai.defaultProvider === "ollama";
  const budget = owner ? s.aiMonthlyBudget : (user.monthlyAiCap ?? s.aiMonthlyBudget);
  const target = s.monthlyTarget || 1;
  const thisMonthIncome = fin?.months.at(-1)?.income ?? 0;

  return (
    <>
      {denied && <div className="flash">You do not have access to {denied}. Ask the owner to grant it.</div>}

      <div className="grid g3" style={{ marginBottom: 16 }}>
        <div className="card span2">
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="eyebrow">AI usage, this month{owner ? ", whole team" : ""}</span>
            <Link href="/chat" className="btn sm ghost">Open chat <ArrowUpRight /></Link>
          </div>
          <div className="grid g2">
            <Gauge icon={Bot} label={`$${ai.cost.toFixed(2)}`} sub={`of $${budget} budget · ${ai.calls} replies`} value={ai.cost} max={budget} />
            <Gauge icon={Cpu} label={`${ai.calls ? Math.round((ai.localCalls / ai.calls) * 100) : 0}%`} sub={`run locally · ${Math.round(ai.tokens / 1000)}k tokens`} value={ai.localCalls} max={Math.max(1, ai.calls)} colors={["#48d6e8", "#8b7bff"]} />
          </div>
        </div>

        <div className="card" style={{ background: "radial-gradient(circle at 80% 20%, rgba(72,214,232,.12), transparent 55%), linear-gradient(180deg, var(--card-2), var(--card))" }}>
          <div className="eyebrow">AI models</div>
          <div className="row between" style={{ marginTop: 8 }}>
            <div>
              <div style={{ fontSize: 30, fontWeight: 300 }}>{local ? "Local" : "Cloud"}</div>
              <div className="stat-label">{s.ai.models[s.ai.defaultProvider]}</div>
            </div>
            <div className={`orb ${local ? "" : "thinking"}`} style={{ width: 70, height: 70 }} />
          </div>
          {owner ? (
            <div className="seg" style={{ marginTop: 14 }}>
              <Act action={setDefaultProvider} fields={{ provider: "anthropic" }} className={s.ai.defaultProvider === "anthropic" ? "on" : ""}>Claude</Act>
              <Act action={setDefaultProvider} fields={{ provider: "openrouter" }} className={s.ai.defaultProvider === "openrouter" ? "on" : ""}>OpenRouter</Act>
              <Act action={setDefaultProvider} fields={{ provider: "ollama" }} className={local ? "on" : ""}>Local</Act>
            </div>
          ) : <div className="stat-label" style={{ marginTop: 14 }}>Set by the owner</div>}
        </div>
      </div>

      {owner && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head">
            <span className="eyebrow">Where your data goes</span>
            <Link href="/settings" className="btn sm ghost">Configure</Link>
          </div>
          <FlowGraphic local={local} targets={[
            { label: `Claude API${conn.anthropic ? "" : " (no key)"}`, active: s.ai.enabled.anthropic && conn.anthropic },
            { label: `OpenRouter${conn.openrouter ? "" : " (no key)"}`, active: s.ai.enabled.openrouter && conn.openrouter },
            { label: "Local model on server", active: s.ai.enabled.ollama },
            { label: "Google mail and calendar", active: true },
          ]} />
        </div>
      )}

      <div className="eyebrow" style={{ marginTop: 26 }}>Your business, in focus</div>
      <div className="page-head">
        <h1 className="h1">Room to grow.</h1>
        <div className="row">
          <span className="pill"><Users size={12} /> {counts.clients} clients</span>
          <span className="pill"><CheckSquare size={12} /> {counts.openTasks} open tasks</span>
          <span className="pill">{counts.projects} live projects</span>
        </div>
      </div>

      {fin && (
        <div className="grid g3" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="card-head"><span className="card-title"><Wallet /> Cash received</span><span className="pill">all time</span></div>
            <div className="big">{money(fin.net, s.currency)}</div>
            <div className="stat-label">net after {money(fin.expensesTotal, s.currency)} expenses</div>
            <div className="divider" />
            <div className="row between"><span className="muted">Outstanding</span><b>{money(fin.outstanding, s.currency)}</b></div>
            {fin.overdueCount > 0 && <div className="row between" style={{ marginTop: 6 }}><span style={{ color: "var(--red)" }}><AlertTriangle size={13} /> Overdue ({fin.overdueCount})</span><b>{money(fin.overdue, s.currency)}</b></div>}
          </div>
          <div className="card">
            <div className="card-head"><span className="card-title"><TrendingUp /> Monthly income</span><span className="pill">6 months</span></div>
            <div className="big">{money(thisMonthIncome, s.currency)}</div>
            <div className="stat-label" style={{ marginBottom: 10 }}>this month</div>
            <Bars data={fin.months.map((m) => ({ label: m.label, value: m.income }))} />
          </div>
          <div className="card">
            <div className="card-head"><span className="card-title"><Target /> Monthly target</span></div>
            <div className="row" style={{ gap: 18 }}>
              <Ring pct={thisMonthIncome / target} label={`${Math.round((thisMonthIncome / target) * 100)}%`} />
              <div><div style={{ fontSize: 22, fontWeight: 300 }}>{money(target, s.currency)}</div><div className="stat-label">target this month</div></div>
            </div>
          </div>
        </div>
      )}

      <div className="grid g2">
        <div className="card">
          <div className="card-head"><span className="card-title"><CheckSquare /> My next tasks</span><Link href="/tasks" className="btn sm ghost">All</Link></div>
          {myTasks.length === 0 ? <div className="empty">Nothing assigned to you.</div> : (
            <table className="table"><tbody>
              {myTasks.map((x) => (
                <tr key={x.id}>
                  <td>{x.title}<div className="faint" style={{ fontSize: 12 }}>{x.project ?? "No project"}</div></td>
                  <td className="num">{x.priority === "high" && <span className="pill red">high</span>} <span className="muted">{date(x.dueDate)}</span></td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
        {owner ? (
          <div className="card">
            <div className="card-head"><span className="card-title">Team activity</span><Link href="/activity" className="btn sm ghost">Full log</Link></div>
            {recent.length === 0 ? <div className="empty">No activity yet.</div> : (
              <div className="stack" style={{ gap: 10 }}>
                {recent.map((r) => (
                  <div key={r.id} className="row between">
                    <span>{r.actor === "AI" ? <span className="pill violet" style={{ marginRight: 8 }}>AI</span> : null}{r.summary}</span>
                    <span className="faint" style={{ fontSize: 12 }}>{ago(r.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="card">
            <div className="card-head"><span className="card-title">{local ? <Cpu size={16} /> : <Cloud size={16} />} Assistant</span></div>
            <p className="muted">Ask the assistant about clients, projects and tasks. It only sees the areas you have access to.</p>
            <Link href="/chat" className="btn primary">Start a chat</Link>
          </div>
        )}
      </div>
    </>
  );
}
