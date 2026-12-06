import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PageHead } from "@/components/ui";
import { doorConfigured } from "@/lib/door";
import { AppImportForm } from "@/components/AppImport";

export default async function FromApp() {
  const user = await requireUser("clients");
  const connected = await doorConfigured();
  return (
    <>
      <PageHead eyebrow="Clients" title="Bring in from the client app"><Link href="/clients" className="btn"><ArrowLeft /> Clients</Link></PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <p style={{ marginTop: 0 }}>Reads the clients, their logins and their care plans from the client app, and shows what would happen before anything is saved. A client already in Pearl OS is joined to its record in the app, not copied. Safe to run again: anything already brought in is left alone.</p>
        {!connected ? <div className="flash">The client app is not connected yet. Add the door address and secret under Settings, Connections, Client app.</div>
          : user.role === "MEMBER" ? <div className="flash">Only the owner or an admin can do this.</div> : <AppImportForm />}
      </div>
    </>
  );
}
