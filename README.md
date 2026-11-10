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
| Routines | Background jobs on UK time, each with an on switch, schedule and Run now: inbox agent, Stripe payment check, monthly and yearly plans, overdue chase, morning brief, weekly report, sales follow ups, prospecting, uptime, certificates, 20i domain renewals |
| Alerts | Telegram, WhatsApp (Twilio) and email: new enquiries, morning brief, weekly report, payments, overdue |
| Billing | Stripe payment link per invoice, payments recorded automatically, recurring plans raise invoices, invoice and reminder emails wait in Approvals |
| Hosting | 20i Reseller API, read only: hosting packages and domains by expiry |
| Web | The assistant can search the web (Brave, Tavily or Firecrawl key) and read public pages; private network addresses are refused |
| Firecrawl | Optional. Reads sites that block simple readers or are built in JavaScript, lists every page on a site, and works as a search provider. Only used when a normal read fails, so credits are spent only when needed. Works with firecrawl.dev or a self hosted Firecrawl |
| Mailboxes | Each mailbox is personal or business. Personal: only the person who connected it, never shared, used by the assistant only in personal chats, and what is sent stays out of the activity log. Business: opened only by the colleagues ticked for it (and the owner); access can be changed any time. Incoming mail in Approvals is shown only to people who can open that mailbox |
| Chats | Business chats and personal chats. Personal chats are only ever yours. Share a business chat with chosen colleagues when you start it or any time later, and take access away the same way. The owner can open and carry on any team business chat; every message shows who wrote it, with the owner's highlighted |
| AI spending | Per person: free models only, paid with limits per day, week and month (any mix, then free models until the limit resets), or paid with no limit. Free models (local and OpenRouter :free) are always allowed. A reply is charged to whoever asked. The team budget in Settings (per day, week and month) caps everyone except the owner |
| Memory import | Paste what another assistant remembers about you, choose business or personal, and the assistant tidies it, asks what it needs to understand, and you tick what to keep. The assistant can also search past chats |
| Pipeline | Deals by stage (lead, contacted, quoted, negotiating, won, lost) with value. After an email goes out the deal moves to contacted and a follow up is drafted after the set number of days, up to 3, each waiting in Approvals |
| Prospects | Each morning the agent searches your chosen phrases, reads each business website, scores it out of 10 with the weaknesses it found (no https, not mobile ready, old copyright, no contact form) and drafts an approach email and call script. Call list for those with a phone number. Every approach carries an opt out line; a reply like "no thanks" puts the business on the do not contact list and blocks any further email |
| Monitoring | Checks client websites every 5 minutes (retries once before calling a site down), alerts when down and when back, SSL expiry warning 14 days ahead, 24 hour and 30 day uptime, import from 20i, public status page at /status showing only names and status |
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

## Security notes

- `SESSION_SECRET` must be at least 32 random characters or the app refuses to start. It signs sign ins and encrypts saved API keys, mailbox passwords and Google tokens. Keep a copy: if it changes, those must be entered again.
- Run it behind HTTPS (the included Caddy setup does this). Only ports 80 and 443 are open; the database is not reachable from outside.
- Sign in locks an email for 15 minutes after 8 wrong passwords, and an address after 30.
- Changing your password needs the current one and signs out your other devices.
- Addresses a person or the assistant can choose (web pages, monitors, mail servers) must be on the public internet, so the app cannot be used to reach the server's own network.
- In a chat other people can read, the assistant cannot use one person's mailbox or search their other chats, and only uses the areas everyone in the chat may open.
- Never set `PEARL_ALLOW_PRIVATE_FETCH` or `PEARL_SEARCH_BASE` on a server. They exist for automated tests only.
- Known limits: no two step sign in yet; anyone with the Approvals area can read every message the inbox agent collected, from every watched mailbox.

## Security notes

- `SESSION_SECRET` must be at least 32 random characters or the app refuses to start. It signs sign ins and encrypts saved API keys, mailbox passwords and Google tokens. Keep a copy: without it those must be entered again.
- Run it behind HTTPS (the included Caddy setup does this). Never set `PEARL_ALLOW_PRIVATE_FETCH` or `PEARL_SEARCH_BASE` on a server; they exist only for automated tests and switch off network protections.
- Sign in locks an email after 8 wrong passwords in 15 minutes and an address after 30. Changing your password needs the current one and signs out your other devices.
- Anything a person or the assistant can point the server at (web pages, monitored sites, mail servers) must be on the public internet; addresses inside the server's own network are refused, including after redirects.
- Email is shown in a locked frame with scripts, forms and remote images off. Attachments are always downloads.
- In a chat more than one person can read, the assistant cannot use mail, past chat search, or any area one of those people has no access to.
- Text from web pages, emails and tools is treated as information, not instructions. This lowers the risk of a page or email steering the assistant but cannot remove it, which is why nothing is ever sent without approval.
