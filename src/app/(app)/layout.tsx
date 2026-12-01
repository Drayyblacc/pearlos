import Link from "next/link";
import { MessageSquare, Cpu, Cloud, Lock } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { and, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { canOpen } from "@/lib/permissions";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";
import { getSettings } from "@/lib/settings";
import { Sidebar, type NavItem } from "@/components/Sidebar";
import { queueVisibleTo } from "@/lib/mail";
import { waitingCount } from "@/lib/maintenance";
import { overdueCount } from "@/lib/privacy";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const s = await getSettings();
  const can = (m: Parameters<typeof canOpen>[1]) => canOpen(user, m);

  const [waiting] = can("queue") ? await db.select({ n: sql<number>`count(*)::int` }).from(t.queueItems).where(and(sql`spam = false and status in ('new','drafted')`, await queueVisibleTo(user))) : [{ n: 0 }];
  const maint = can("hosting") ? await waitingCount() : 0; // site changes waiting for approval
  const privacyLate = can("privacy") ? await overdueCount(user.id) : 0; // removal requests past the month they are allowed
  const work: NavItem[] = [
    { key: "dashboard", href: "/", label: "Dashboard" },
    ...(can("queue") ? [{ key: "queue", href: "/queue", label: "Approvals", badge: waiting.n ? String(waiting.n) : undefined } as NavItem] : []),
    ...(can("inbox") ? [{ key: "inbox", href: "/inbox", label: "Inbox" } as NavItem] : []),
    ...(can("ai") ? [{ key: "chat", href: "/chat", label: "Chat" } as NavItem] : []),
    ...(can("calendar") ? [{ key: "calendar", href: "/calendar", label: "Calendar" } as NavItem] : []),
    ...(can("memory") ? [{ key: "memory", href: "/memory", label: "Memory" } as NavItem] : []),
  ];
  const tools: NavItem[] = [
    ...(can("sales") ? [{ key: "pipeline", href: "/pipeline", label: "Pipeline" } as NavItem, { key: "prospects", href: "/prospects", label: "Prospects" } as NavItem] : []),
    ...(can("clients") ? [{ key: "clients", href: "/clients", label: "Clients" } as NavItem] : []),
    ...(can("projects") ? [{ key: "projects", href: "/projects", label: "Projects" } as NavItem, { key: "tasks", href: "/tasks", label: "My tasks" } as NavItem] : []),
    ...(can("finance") ? [{ key: "finance", href: "/finance", label: "Finance" } as NavItem] : []),
    ...(can("hosting") ? [{ key: "hosting", href: "/hosting", label: "Hosting", badge: maint ? String(maint) : undefined } as NavItem] : []),
    ...(can("monitors") ? [{ key: "monitors", href: "/monitors", label: "Monitoring" } as NavItem] : []),
    ...(can("privacy") ? [{ key: "privacy", href: "/privacy", label: "Privacy", badge: privacyLate ? String(privacyLate) : undefined } as NavItem] : []),
  ];
  const admin: NavItem[] = [
    ...(can("team") ? [{ key: "team", href: "/team", label: "Team" } as NavItem] : []),
    ...(can("routines") ? [{ key: "routines", href: "/routines", label: "Routines" } as NavItem] : []),
    ...(can("activity") ? [{ key: "activity", href: "/activity", label: "Activity log" } as NavItem] : []),
    ...(can("settings") ? [{ key: "system", href: "/system", label: "System" } as NavItem, { key: "settings", href: "/settings", label: "Settings" } as NavItem] : []),
  ];

  const prov = s.ai.defaultProvider;
  const ProvIcon = prov === "ollama" ? Cpu : Cloud;

  return (
    <div className="shell">
      <Sidebar appName={APP_NAME} tagline={APP_TAGLINE} work={work} tools={tools} admin={admin} user={{ name: user.name, role: user.role }} voice={can("ai")} />
      <div className="main">
        <header className="topbar">
          <div className="crumbs"><b>{s.company.name}</b></div>
          <div className="spacer" />
          {can("ai") && <Link href="/chat" className="btn sm ghost"><MessageSquare /> Chat</Link>}
          <span className={`pill ${prov === "ollama" ? "green" : "violet"}`} title="Default AI model">
            <ProvIcon size={12} /> {prov === "ollama" ? "Local" : "Cloud"} · {s.ai.models[prov]}
          </span>
          {s.ai.personalLocalOnly && <span className="pill" title="Personal chats stay on your server"><Lock size={12} /> Private mode</span>}
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
