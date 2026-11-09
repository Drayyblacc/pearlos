# Pearl OS

A private business operating system for running a company with a team: clients, projects and tasks, quotes and invoices, finance, an AI assistant with memory and voice, Gmail and Google Calendar. It runs on your own VPS and has one shared database, with the owner in full control.

## What is in it

| Area | What it does |
| --- | --- |
| Dashboard | AI usage gauges, model switch (Anthropic, OpenRouter, local), data flow view, cash, monthly income, target ring, your tasks, live team activity |
| Clients | CRM with leads, active and past clients, linked projects and invoices |
| Projects and tasks | Project boards (to do, in progress, done), assignment to team members, due dates, priorities |
| Finance | Quotes and invoices with line items, deposits, payments, part payments, overdue tracking, expenses, print or save as PDF |
| Chat | Assistant that reads and updates your real business data through tools, voice input, spoken replies, per message cost |
| Memory | Shared business notes and private owner notes the assistant always draws on, visual memory map |
| Inbox | Each person connects their own mailboxes: 20i, cPanel and other IMAP webmail, plus Gmail. Read, search, folders, attachments, reply in thread, send with attachments, copy saved to Sent. Email HTML is sandboxed and tracking images are blocked until you allow them |
| Calendar | Google Calendar: view and add events |
| Approvals (inbox agent) | Watches the mailboxes you choose and website leads from Supabase, sorts each message (service, urgency, spam), links or creates the client, drafts a reply from your Memory notes tagged pricing, help or faq. Nothing is sent until you approve. Edit, redraft with an instruction, dismiss, mark spam or turn into a task |
| Routines | Background jobs on UK time, each with an on switch, schedule and Run now: inbox agent, Stripe payment check, monthly and yearly plans, overdue chase, morning brief, weekly report, 20i domain renewals |
| Alerts | Telegram, WhatsApp (Twilio) and email: new enquiries, morning brief, weekly report, payments, overdue |
| Billing | Stripe payment link per invoice, payments recorded automatically, recurring plans raise invoices, invoice and reminder emails wait in Approvals |
| Hosting | 20i Reseller API, read only: hosting packages and domains by expiry |
| Web | The assistant can search the web (Brave or Tavily key) and read public pages; private network addresses are refused |
| Team | Add people, set role, choose which areas each person can open, limit AI providers and monthly AI spend, suspend, reset password, sign out all devices |
| Activity log | Every sign in, change, email sent and AI action, with before and after details, filter and CSV export. Owner only |
| Settings | Company details for invoices, currency, targets, AI models and privacy mode. Owner only |

## Who sees what

* **Owner**: everything, including the activity log, settings, every team member's business chats (read only) and private personal chats and notes that nobody else can see.
* **Admin**: all business areas and can manage members. Cannot see the activity log, settings or the owner's personal space.
* **Member**: only the areas the owner ticks. The assistant also only gets tools for those areas, so it cannot leak finance data to someone without finance access.
* Team members are told on their account page that activity is recorded.

**Privacy mode:** when on, personal chats are forced onto the local model so that private data never leaves your server.

## Deploy on your VPS

You need: a VPS running Ubuntu 22.04 or 24.04 with at least 2 GB RAM (8 GB or more if you want local AI), a domain or subdomain pointed at the VPS IP, and Docker installed.

```sh
# 1. install docker
curl -fsSL https://get.docker.com | sh

# 2. get the code onto the server
git clone YOUR_REPO_URL /opt/pearlos && cd /opt/pearlos

# 3. configure
cp .env.example .env
nano .env        # fill in DOMAIN, APP_URL, the two secrets and any API keys

# 4. start
docker compose up -d --build
```

Then open `https://your-domain`. The first visit asks you to create the owner account. This can only happen once.

### Local AI models (optional)

```sh
docker compose --profile local-ai up -d
docker compose exec ollama ollama pull qwen3:8b
```

Sizing guide:
* `qwen3:8b` needs about 8 GB RAM and is slow on CPU only.
* 27B to 32B models need about 24 GB RAM, or a GPU, to be usable.
* With a small VPS, use the Anthropic API or OpenRouter for the team and keep local models for private chats.

### Google mail and calendar

1. Go to console.cloud.google.com, create a project, then enable the Gmail API and the Google Calendar API.
2. Under OAuth consent screen, choose External and add your team as test users (or publish the app).
3. Under Credentials, create an OAuth client ID of type Web application. Set the authorised redirect URI to `https://your-domain/api/google/callback`.
4. Put the client ID and secret in `.env` and run `docker compose up -d`.

### Backups

```sh
crontab -e
0 3 * * * cd /opt/pearlos && sh scripts/backup.sh
```

This keeps 14 days of database dumps in `/opt/pearlos/backups`. Copy them off the server regularly.

### Updating

```sh
cd /opt/pearlos && git pull && docker compose up -d --build
```

Database changes are applied automatically when the app starts.

## Try it on your own computer

All API keys and connections are set inside the app under Settings, Connections. A .env file is optional.

Needs Node 20 or newer. No database install required, one is built in.

```sh
npm install
npm run local
```

Open http://localhost:3000 and create the owner account. Data is kept in the `.local` folder. If Ollama is running on the same computer, the local AI works straight away (`ollama pull qwen3:8b`). To use cloud AI locally, create a `.env` file with your API keys.

After code changes run `npm run local -- --build`.

## Development

```sh
npm install
cp .env.example .env     # point DATABASE_URL at a local Postgres
npm run db:migrate
npm run dev
npm run seed:demo        # optional sample data
```

After changing `src/db/schema.ts`, run `npm run db:generate` and commit the new file in `drizzle/`.

## Changing the name

Set `APP_NAME` and `NEXT_PUBLIC_APP_NAME` in `.env` and rebuild.
