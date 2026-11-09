/* Optional demo data so the dashboards are not empty on first look. Run: npm run seed:demo */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as t from "../src/db/schema";

const sql = postgres(process.env.DATABASE_URL!);
const db = drizzle(sql);

async function main() {
  const [owner] = await db.select().from(t.users).limit(1);
  if (!owner) throw new Error("Create the owner account first by opening the app.");
  const cl = await db.insert(t.clients).values([
    { name: "Ruth Safe Haven", company: "Ruth Safe Haven CIC", email: "hello@example.org", status: "active", ownerId: owner.id },
    { name: "Ark Care Principles", company: "Ark Care Principles Ltd", email: "office@example.co.uk", status: "active", ownerId: owner.id },
    { name: "Church streaming", company: "Example Church", status: "lead", ownerId: owner.id },
  ]).returning();
  const pr = await db.insert(t.projects).values([
    { name: "CIC registration refile", clientId: cl[0].id, status: "active", budget: 450 },
    { name: "Print and design pack", clientId: cl[1].id, status: "active", budget: 1200 },
    { name: "Streaming app scoping", clientId: cl[2].id, status: "planning" },
  ]).returning();
  const day = (n: number) => new Date(Date.now() + n * 864e5);
  await db.insert(t.tasks).values([
    { title: "Draft articles of association", projectId: pr[0].id, assigneeId: owner.id, creatorId: owner.id, dueDate: day(2), priority: "high" },
    { title: "Send design proofs", projectId: pr[1].id, assigneeId: owner.id, creatorId: owner.id, dueDate: day(4), status: "doing" },
    { title: "Platform cost estimate", projectId: pr[2].id, assigneeId: owner.id, creatorId: owner.id, dueDate: day(7) },
    { title: "Collect brand assets", projectId: pr[1].id, assigneeId: owner.id, creatorId: owner.id, status: "done" },
  ]);
  const inv = await db.insert(t.invoices).values([
    { number: "INV2026001", clientId: cl[0].id, projectId: pr[0].id, status: "sent", dueDate: day(-5), issueDate: day(-19) },
    { number: "INV2026002", clientId: cl[1].id, projectId: pr[1].id, status: "part_paid", dueDate: day(10), issueDate: day(-3), depositPercent: 50 },
  ]).returning();
  await db.insert(t.invoiceItems).values([
    { invoiceId: inv[0].id, description: "CIC application review and refile", quantity: 1, unitPrice: 450 },
    { invoiceId: inv[1].id, description: "Brochure design", quantity: 1, unitPrice: 800 },
    { invoiceId: inv[1].id, description: "Print management", quantity: 1, unitPrice: 400 },
  ]);
  await db.insert(t.payments).values([{ invoiceId: inv[1].id, amount: 600, method: "Bank transfer" }]);
  await db.insert(t.expenses).values([
    { description: "VPS hosting", category: "hosting", amount: 24 },
    { description: "Design software", category: "software", amount: 52 },
  ]);
  await db.insert(t.memoryNotes).values([
    { content: "Standard deposit for print jobs is 50 percent before work starts.", tags: ["finance", "policy"], userId: owner.id },
    { content: "Invoices are due 14 days after issue unless agreed otherwise.", tags: ["finance"], userId: owner.id },
  ]);
  console.log("Demo data added.");
  await sql.end();
}
main().catch(async (e) => { console.error(e.message); await sql.end(); process.exit(1); });
