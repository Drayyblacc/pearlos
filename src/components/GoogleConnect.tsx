import { Link2 } from "lucide-react";
export function GoogleConnect({ configured, what }: { configured: boolean; what: string }) {
  return (
    <div className="card" style={{ textAlign: "center", padding: 40 }}>
      <h2 className="h1" style={{ fontSize: 26 }}>Connect Google to see your {what}.</h2>
      {configured ? (
        <>
          <p className="sub" style={{ marginBottom: 18 }}>Each person connects their own Google account. Read access to mail, sending mail, and calendar events.</p>
          <a className="btn primary" href="/api/google/connect"><Link2 /> Connect Google</a>
        </>
      ) : (
        <p className="sub">The owner needs to add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the server first. See the setup guide.</p>
      )}
    </div>
  );
}
