The door between Pearl OS and the client app: contract, version 1

Build this in the client app repository, after the release that contains migrations 0067 to 0095. Plan first: show me the migration list, the function layout and anything in this contract you think is wrong for this codebase, and wait for my go before writing anything. Do not deploy, do not apply anything to production, print no secrets and no client data. Follow the house rules: numbered migrations, the checked MIGRATION N OK marker, pgTAP tests, an APPLY guide, schema_version updated.

Pearl OS is the staff back office. It runs on a private server and is never reachable from the internet, so Pearl OS always calls the app and the app never calls Pearl OS. Pearl OS is in charge of clients, care plans, invoices, payments and agreements. The app is in charge of queries (tickets), messages and tasks.

Build it in three stages, each one shippable on its own. Stop after each stage and report.

==================================================================
1. THE DOOR
==================================================================

One Supabase Edge Function named "pearl". POST only, JSON in, JSON out. No browser ever calls it, so it sends no CORS headers and answers OPTIONS with 405.

Authentication is a signature, not a login. Deploy it so the signature is the only gate (tell me whether verify-jwt can stay on with the new key format, or must be off; if it stays on, tell me which public key Pearl OS must send).

Request headers:
  X-Pearl-Timestamp   unix time in seconds
  X-Pearl-Nonce       32 hex characters, random per request
  X-Pearl-Signature   lower case hex of HMAC-SHA256(secret, timestamp + "." + nonce + "." + raw request body)

Checks, in this order, all failing with the same 401 body so nothing is learned from the difference:
  1. All three headers present and well formed.
  2. Timestamp within 300 seconds of the server clock.
  3. Signature matches, compared in constant time, against PEARL_DOOR_SECRET or, if set, PEARL_DOOR_SECRET_NEXT (so the secret can be rotated without downtime).
  4. Nonce not seen before. Keep nonces in integration.nonces for 15 minutes; a repeat answers 409 replay.

The secrets are edge function secrets, at least 32 random bytes. I create them myself and type the same value into Pearl OS. They never appear in the repo, in logs or in any reply.

Test value both sides must reproduce:
  secret     test-secret-not-for-production
  timestamp  1765000000
  nonce      000102030405060708090a0b0c0d0e0f
  body       {"job":"ping","args":{}}
  signature  5d4c6a13d8b548ea2d79f6a1e36069af1c6bac18fe2199582e740aecc9457f6e

Request body:
  { "job": "<name>", "args": { ... }, "silent": false, "idempotency_key": "<text, writes only>" }

Response, HTTP 200:
  { "ok": true, "result": { ... }, "schema_version": 95, "door_version": 1 }
Response on failure, with the matching HTTP status:
  { "ok": false, "error": { "code": "<code>", "message": "<plain English, no secrets, no row content>" } }
Codes: unauthorised 401, replay 409, unknown_job 400, invalid_args 422, not_found 404, conflict 409, too_large 413, rate_limited 429, internal 500.

Rules for every job:
  - A fixed list of jobs. No job takes SQL, a table name outside its own allow list, or a column list.
  - Each job calls one SECURITY DEFINER function in the integration schema that does that one thing, with a fixed search_path. The service key stays inside the function.
  - Every write job requires idempotency_key. Keep integration.idempotency (key unique, job, result, at). A repeated key returns the stored result and does nothing else: no second row, no second notification, no second email. Keep keys for 90 days.
  - "silent": true turns on the notification mute for that one transaction only. Default false.
  - Every call writes one row to integration.calls: at, job, ok, error code, milliseconds, and ids touched. Never arguments, never content. Prune after 180 days.
  - Limit 120 calls a minute in total. Body limit 12 MB; tell me if the platform's real limit is lower.
  - Unknown fields in args are refused, not ignored.
  - In client.upsert and plan.upsert, a field left out of args is left exactly as it is. A field sent as null is cleared. Pearl OS sends only the fields it keeps, so the app's other fields (website, notes, services, hours) must survive an update. When a row is being created, a missing optional field takes its default.
  - plan.upsert with only { id, status } must work: Pearl OS uses it to mark a plan cancelled when it is deleted there.

==================================================================
2. STAGE ONE: READ, CLIENTS, PLANS, DOCUMENTS, INVOICES
==================================================================

ping
  args {}                          result { now }

events.since
  args { after_id, limit (max 500) }
  result { events: [{ id, at, table, op, row_id, other_id, client_id, actor, actor_is_internal }], last_id, more }
  Read from integration.events in id order. Pearl OS keeps the cursor.

rows.get
  args { table, ids (max 100) }
  result { rows: [...], missing: [ids] }
rows.list
  args { table, after (opaque cursor or null), limit (max 200) }
  result { rows: [...], next }
  For the first load. Stable order by id.
  Allowed tables and what is returned, nothing else:
    clients                all columns
    client_members         all columns
    profiles               id, email, full_name, role, job_title, phone, is_active, is_owner, created_at, updated_at
    retainers              all columns
    leads                  all columns
    queries                all columns
    query_attachments      all columns except storage_path
    task_comments          only comments on a task linked to a query
    tasks                  only tasks linked to a query
    conversations          only type 'client'
    messages               only in type 'client' conversations
    documents              all columns except storage_path
    projects               only visible_to_client
  Internal channels, direct messages, private tasks and credentials are never returned by any job.

file.url
  args { kind: "document" | "query_attachment" | "message_attachment", id }
  result { url (signed, valid 120 seconds), name, mime, size }
  Refuse anything rows.get would not return.

client.upsert
  args { external_ref, name, contact_name, contact_email, contact_phone, website, status }
  result { id, created }
  Matches on clients.external_ref. Creates when there is no match.
client.link
  args { id, external_ref }
  result { id }
  Sets external_ref on an existing client that has none. Refuses if either side is already linked elsewhere. Used once, to join clients that already exist in both systems.

plan.upsert
  args { id (uuid chosen by Pearl OS), client_id, plan_name, amount, currency, billing_interval, status, services, start_date, renewal_date, hours_included, notes }
  result { id, created }
  Inserts with that id or updates it, and sets managed_externally true. Giving the id of an existing manual plan takes it over.
plan.release
  args { id }      result { id }
  Sets managed_externally false.

document.file
  args { external_ref, client_id, name, category, mime, data_base64, visible_to_client, notify }
  result { id, created }
  Uses the same four steps as staff upload on main: row hidden, store, shares, publish, so the client is told only after the file is safely stored. uploaded_by is the Pearl OS profile. notify false must create no client notification and no email even when visible_to_client is true. Same external_ref again returns the existing document untouched.
document.withdraw
  args { external_ref }      result { id }
  Sets visible_to_client false. Never deletes.

New table client_invoices (stage one migration):
  id, client_id, external_ref unique, number, issue_date, due_date, currency, total, paid, status (sent, part_paid, paid, overdue, void), document_id null, pay_url null, created_at, updated_at
  RLS: team reads all; a client reads own company's rows where status is not void; nobody writes through the API. Add it to integration.events.
invoice.upsert
  args { external_ref, client_id, number, issue_date, due_date, currency, total, paid, status, document_external_ref, pay_url }
  result { id, created }
  Never notifies. Pearl OS sends invoice emails itself.
Portal screen "Invoices": a read only list for the client's company with number, date, due date, amount, status, a link to the PDF and a Pay button when pay_url is set. Staff side: the same list on the client's page, marked "Managed in Pearl OS".

==================================================================
3. STAGE TWO: QUERIES AND MESSAGES
==================================================================

Pearl OS shows client queries and client conversations to staff, and sends approved replies back.

author_email on every job below: the staff member who approved the reply in Pearl OS. Match it to an active internal profile by email, case ignored. If there is no match, write as the Pearl OS profile and set author_name to the name given.

query.reply
  args { query_id, body, visible_to_client, author_email, author_name }
  result { comment_id }
  Adds the comment the way the ticket screen does, so the usual client notification and email go out once.
query.act
  args { query_id, action: "claim" | "waiting_on_client" | "resolve" | "close" | "reopen", author_email, note, channel }
  result { status }
  Calls the existing ticket actions. Refuse moves those actions would refuse.
message.send
  args { conversation_id, body, author_email, author_name }
  result { message_id }
  Only into type 'client' conversations.
lead.update
  args { id, status, client_id }      result { id }

==================================================================
4. STAGE THREE: AGREEMENTS
==================================================================

A client signs an agreement inside the app. Someone with no login signs through a one time link that opens a public page on the app. Pearl OS then builds the signed copy and files it back through document.file.

Tables:
  agreements: id, client_id, external_ref unique, title, summary, storage_path (the exact PDF to be signed, private), sha256 of that file, status (offered, signed, withdrawn, expired), signer_email null, offered_at, expires_at null, signed_at null, created_at, updated_at
  agreement_signatures: id, agreement_id unique, method ("app" | "link"), signer_profile null, typed_name, signer_email, agreed boolean, signed_at (server time), ip, user_agent, document_sha256
  agreement_links: agreement_id, token_hash (sha256 of the token, never the token), expires_at, used_at
  RLS: team reads all; a client reads own company's agreements and their own signature; nobody writes through the API. All three feed integration.events.

Door jobs:
agreement.offer
  args { external_ref, client_id, title, summary, pdf_base64, signer_email, expires_at, make_link, notify }
  result { id, link_url }
  Stores the PDF, computes sha256 on the server, status offered. If signer_email is set, only that person may sign; otherwise any active member of the client. make_link true creates a random token of at least 32 bytes, stores only its hash, and returns https://app.confluxus.co.uk/sign/<token> once. notify true tells the client's members in the app that an agreement is waiting.
agreement.get
  args { id }      result { agreement, signature }
agreement.withdraw
  args { id }      result { status }
  Only while offered. Kills any link.

Signing, called by the app itself, not through the door:
  sign_agreement(agreement_id, typed_name, agreed) for a signed in client. Checks: the caller is an active member of that client, and is the named signer when one is set; status is offered; not expired; agreed is true; typed_name is at least two words. Writes the signature with server time, the caller's ip and user agent from the request headers, and the stored sha256. Sets status signed. One signature per agreement, ever.
  agreement_by_link(token) and sign_agreement_by_link(token, typed_name, agreed) for a visitor who is not signed in. The first returns only the title, the client's name, the summary and a short lived signed URL for the PDF. The second applies the same checks and marks the link used. Wrong, used or expired tokens all give the same answer. Limit attempts per ip.
  Nothing else about agreements is callable by a visitor.

Screens:
  Portal "Agreements": waiting and signed, newest first. Opening one shows the PDF, a box "I have read this agreement and I agree to it on behalf of <client name>", a field for the full name, and a Sign button that is disabled until both are filled. After signing: "Signed by <name> on <date and time>" and a note that a signed copy will arrive by email and appear in Documents.
  Public page /sign/:token: the same view with no login and no other navigation.
  Staff side: a read only list on the client's page, marked "Managed in Pearl OS".

==================================================================
5. WHAT I NEED BACK
==================================================================

  1. Your plan and every place this contract does not fit the codebase, before you write anything.
  2. After each stage: an example request and response for every job, the real body size limit, the deploy steps, and where I set the two secrets.
  3. A test that proves the signature test value above.
  4. Confirmation, by test, that no job returns an internal conversation, a private task, a credential, or a storage path.
  5. What I must do by hand in the dashboard.

==================================================================
6. AS BUILT, 7 DECEMBER 2026
==================================================================

The door was built to this contract with these agreed differences. Pearl OS is written to the door as built.

  - schema_version is the live number, not 95.
  - A repeated idempotency_key with the same call returns the first answer. The same key with a different call is refused as conflict.
  - In client.upsert and plan.upsert a field left out is unchanged and a field sent as null is cleared. Pearl OS leaves out a detail it does not hold, and sends null only for a contact email or phone it did hold and has since had removed.
  - Only ok true means done. A conflict means nothing was done, with one exception Pearl OS relies on: "That idempotency_key was already used for a different call" means an earlier call under that key did land.
  - rows.list needs "after" on every call: null for the first page, then the "next" value unchanged.
  - A signature made through a link has no signer_email and may have no ip. Pearl OS records the address the link was sent to.
  - agreement.offer answers { id, status, created, link_url }. The link is shown in that answer only. agreement.link makes a new link and kills the old one.
  - query.act needs author_email to match a staff member in the app. query.reply and message.send fall back to the Pearl OS profile.
  - "silent" mutes notices to clients only. Staff notices still go out.
  - Messages come without attachment_path, and agreement links are not in events.since.
  - Invoices and agreements are readable by admins and managers in the app, not all staff.
