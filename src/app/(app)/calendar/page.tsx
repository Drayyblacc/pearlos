import { CalendarPlus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { googleConfigured, googleFor } from "@/lib/google";
import { PageHead } from "@/components/ui";
import { GoogleConnect } from "@/components/GoogleConnect";
import { createEvent } from "@/actions/google";

export default async function Calendar() {
  const user = await requireUser("calendar");
  const g = await googleFor(user.id);
  if (!g) return (<><PageHead eyebrow="Schedule" title="Calendar" /><GoogleConnect configured={await googleConfigured()} what="calendar" /></>);
  let events: { id: string; summary: string; start: string; end: string; allDay: boolean; link: string; location: string }[] = [];
  let failed = "";
  try {
    const r = await g.calendar.events.list({ calendarId: "primary", timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + 21 * 864e5).toISOString(), singleEvents: true, orderBy: "startTime", maxResults: 100 });
    events = (r.data.items ?? []).map((e) => ({ id: e.id!, summary: e.summary ?? "(no title)", start: e.start?.dateTime ?? e.start?.date ?? "", end: e.end?.dateTime ?? e.end?.date ?? "", allDay: !e.start?.dateTime, link: e.htmlLink ?? "", location: e.location ?? "" }));
  } catch (e) { failed = (e as Error).message; }
  const days = new Map<string, typeof events>();
  for (const e of events) {
    const k = new Date(e.start).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    days.set(k, [...(days.get(k) ?? []), e]);
  }
  const time = (s: string) => new Date(s).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return (
    <>
      <PageHead eyebrow={g.email} title="Calendar" sub="Next three weeks" />
      {failed && <div className="flash">Could not load calendar: {failed}</div>}
      <div className="grid g3">
        <div className="span2 stack">
          {days.size === 0 && <div className="card empty">Nothing scheduled.</div>}
          {[...days.entries()].map(([day, list]) => (
            <div key={day} className="card">
              <div className="eyebrow" style={{ marginBottom: 10 }}>{day}</div>
              {list.map((e) => (
                <a key={e.id} href={e.link} target="_blank" rel="noreferrer" className="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <span><b>{e.summary}</b>{e.location && <span className="faint"> · {e.location}</span>}</span>
                  <span className="muted mono" style={{ fontSize: 12 }}>{e.allDay ? "all day" : `${time(e.start)} to ${time(e.end)}`}</span>
                </a>
              ))}
            </div>
          ))}
        </div>
        <div className="card">
          <div className="card-head"><span className="card-title"><CalendarPlus /> New event</span></div>
          <form action={createEvent} className="stack">
            <input className="input" name="summary" placeholder="Title" required />
            <input className="input" name="date" type="date" required />
            <div className="row"><input className="input" name="start" type="time" defaultValue="09:00" /><input className="input" name="end" type="time" defaultValue="10:00" /></div>
            <textarea className="textarea" name="description" placeholder="Notes" />
            <button className="btn primary">Add to Google Calendar</button>
          </form>
        </div>
      </div>
    </>
  );
}
