"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Users, FolderKanban, CheckSquare, Receipt, MessageSquare, Brain, Inbox, CalendarDays,
  ShieldCheck, Activity, Settings, LogOut, Compass, CheckCheck, Timer, Server, KanbanSquare, Radar, HeartPulse,
} from "lucide-react";
import { logoutAction } from "@/actions/auth";

const ICONS = {
  dashboard: LayoutDashboard, clients: Users, projects: FolderKanban, tasks: CheckSquare, finance: Receipt,
  chat: MessageSquare, memory: Brain, inbox: Inbox, calendar: CalendarDays, team: ShieldCheck, activity: Activity, settings: Settings,
  queue: CheckCheck, routines: Timer, hosting: Server, pipeline: KanbanSquare, prospects: Radar, monitors: HeartPulse,
};
export type NavKey = keyof typeof ICONS;
export type NavItem = { key: NavKey; href: string; label: string; badge?: string };

export function Sidebar({
  appName, tagline, work, tools, admin, user,
}: {
  appName: string; tagline: string; work: NavItem[]; tools: NavItem[]; admin: NavItem[];
  user: { name: string; role: string };
}) {
  const path = usePathname();
  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const section = (label: string, items: NavItem[]) =>
    items.length > 0 && (
      <>
        <div className="nav-label">{label}</div>
        {items.map((i) => {
          const Icon = ICONS[i.key];
          return (
            <Link key={i.href} href={i.href} className={`nav-item ${isActive(i.href) ? "active" : ""}`}>
              <Icon /> {i.label}
              {i.badge && <span className="nav-badge">{i.badge}</span>}
            </Link>
          );
        })}
      </>
    );
  return (
    <aside className="sidebar">
      <Link href="/" className="brand">
        <div className="brand-mark"><Compass size={16} /></div>
        <div><div className="brand-name">{appName}</div><div className="brand-sub">{tagline}</div></div>
      </Link>
      {section("Workspace", work)}
      <div className="orb-card">
        <div className="orb idle" />
        <div style={{ fontSize: 12 }}><span className="live-dot" />Assistant ready</div>
        <Link href="/chat" className="btn sm" style={{ marginTop: 10 }}><MessageSquare /> Talk</Link>
      </div>
      {section("Tools", tools)}
      {section("Control", admin)}
      <div className="sidebar-foot">
        <div className="me">
          <div className="avatar">{user.name.split(" ").map((p) => p[0]).slice(0, 2).join("")}</div>
          <Link href="/account" style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 550, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{user.name}</div>
            <div className="faint" style={{ fontSize: 11 }}>{user.role.toLowerCase()}</div>
          </Link>
          <form action={logoutAction}><button className="icon-btn" title="Sign out"><LogOut /></button></form>
        </div>
      </div>
    </aside>
  );
}
