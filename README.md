# Pearl OS

A private business operating system for running a company with a team: clients, projects and tasks, quotes and invoices, finance, an AI assistant with memory and voice, Gmail and Google Calendar. It runs on your own VPS and has one shared database, with the owner in full control.

## What is in it

| Area | What it does |
| --- | --- |
| Dashboard | AI usage gauges, model switch (Anthropic, OpenRouter, Gemini, local), data flow view, cash, monthly income, target ring, your tasks, live team activity |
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

## Host it on a Mac at home

A Mac that stays switched on (a Mac mini is ideal) can host Pearl OS for the whole team with no hosting bill. It runs the app, the database and, if you use them, the local AI models.

**Moving from the computer you tried it on**

1. On the old computer, with Pearl OS running, open a second Terminal window in the Pearl OS folder and run `npm run move`. It makes one file, `PearlOSmove.tgz`, in your home folder: the code, all your data and the secret that unlocks your saved keys. Treat that file like a password.
2. Send the file to the Mac that will host it (AirDrop is fine).
3. On that Mac, install Node (the LTS installer from nodejs.org), then paste into Terminal:
   `mkdir -p ~/PearlOS && tar xzf ~/Downloads/PearlOSmove.tgz -C ~/PearlOS && cd ~/PearlOS && sh scripts/install-mac.sh`
4. Stop Pearl OS on the old computer (Ctrl+C) and leave it stopped, so two copies never check your sites or answer your mail at once. Keep its folder until you are happy with the new one.

The installer loads your data, builds the app, and sets it to start whenever you log in to the Mac and to keep the Mac awake. It prints the address the rest of your devices use, like `http://macmini.local:4600`. Everyone signs in with the same email and password as before, and every saved key carries over.

Starting fresh instead of moving? Put the code in `~/PearlOS` and run `sh scripts/install-mac.sh`.

**Looking after it**

| Command | What it does |
|---|---|
| `npm run server status` | Is it running, at what address, when was the last backup |
| `npm run server restart` | Stop and start again |
| `npm run server logs` | The last lines it wrote |
| `npm run server update` | After new code arrives: builds it, then switches over. If the build fails the previous version keeps running |
| `npm run server restore FILE` | Replaces everything with a backup file |
| `npm run server address URL` | Sets the address people use. It goes into emailed links, and an https address protects the sign in |
| `node scripts/reset-password.mjs` | Lists the accounts. Add an email to set a new password for someone who is locked out |

Inside Pearl OS, the owner's **System** page shows whether the installation itself is healthy: backups, the address, two step sign in, disk space, failed jobs and whether an update is waiting, each with what to do about it. The same page sets up the alive alarm, an outside watcher that messages you if Pearl OS stops checking in.

To get updates straight from the private GitHub repository, run `sh scripts/connect-github.sh OWNER/REPOSITORY` once on the host. After that `npm run server update` fetches the newest version itself.

**Backups**

Every night at 03:15 the whole database is saved to one file in the `backups` folder and two weeks are kept. See them, or run one by hand, in Settings, Backups. You are alerted if a backup fails.

A backup on the same disk does not survive that disk failing. To send a copy to a second computer each night (any Mac or Linux machine you can log in to), run once on the host:
`sh scripts/backup-copy-setup.sh you@othercomputer.local`
then paste the line it prints into Settings, Backups. The secret travels with the copy, because saved keys inside a backup cannot be unlocked without it.

To restore onto a new machine: install as above, copy the `secret` file from the backup folder to `.local/secret`, then `npm run server restore backups/THEFILE`.

**Two settings on the Mac that only you can change**

- System Settings, Energy: turn on "Start up automatically after a power failure".
- System Settings, Users and Groups: "Automatically log in as" your user, so Pearl OS returns after a restart with nobody at the keyboard. This needs FileVault off. With FileVault on, Pearl OS starts only once someone logs in after a restart.

**A Linux computer instead of a Mac**

An older laptop or small PC running Debian or Ubuntu can host Pearl OS too (not the local models, unless it has a strong graphics card). The move is the same up to step 2. Then copy the file across and install, as your normal user, not root:

`scp ~/PearlOSmove.tgz you@192.168.1.50:` from the old computer, then on the Linux computer:
`mkdir -p ~/PearlOS && tar xzf ~/PearlOSmove.tgz -C ~/PearlOS && cd ~/PearlOS && sh scripts/install-linux.sh`

It fetches its own copy of Node if the system one is too old, builds, and registers a service that starts at boot. At the end it lists anything only you can do: allowing the port through a firewall, keeping a laptop awake with the lid shut, and reserving its network address in the router. The `npm run server` commands and the backups work the same way.

**Local models on the same Mac**

Install Ollama on the host and leave Local AI address empty in Settings. From the home network only the host talks to Ollama, so nothing needs opening up.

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

## Mail: signatures, Gmail by button, and seeing what was opened

**The inbox.** Laid out as mail programs are: mailboxes and folders on the left, the message list in the middle with the opening words of each message, and the open message on the right. Above an open message: Reply, Reply all, Forward (the original's files go with it), Delete (moves to the deleted folder, nothing is removed for good), Unread, Flag, Move to, and Pictures. New email opens the writing form in the same place, with To, Cc, Bcc, formatting buttons and attachments.

**Saved signatures.** Inbox, Add or manage, Saved signatures. A signature can be typed with formatting, pasted from Word or Outlook, brought in from a Word file (.docx), or be a picture such as a logo or a whole designed signature saved as an image. Pictures are stored inside the signature and travel inside each email, so the reader sees them without loading anything. Each mailbox can be given one as its own; a different one, or none, can be picked per email. Pictures copied out of Word do not come across in a paste, which is how Word copies them: add them with the Picture button. A plain note with no designed signature still goes out as a plain email.

**Gmail with Continue with Google.** One time setup by the owner:

1. The server needs an https name. Google will not send people back to a plain number address such as `http://100.x.x.x:4600`.
2. In Google Cloud create a project, switch on the Gmail API and the Google Calendar API, fill in the consent screen, add the scope `https://mail.google.com/`, and set the app to In production. Left in Testing, Google ends every sign in after seven days.
3. Create an OAuth client of type Web application. Its redirect address is shown in Settings, Connections, under Gmail and Google Calendar.
4. Paste the client ID and client secret into Settings, Connections.

After that, Inbox, Add or manage, Continue with Google connects a Gmail address with no password, and the same button can be used again for another address. Until the setup is done Gmail connects with an app password instead.

**Seeing when an email is opened.** Off until the owner sets a public address under Inbox, Add or manage. Only the path `/o/` needs to be public; the rest of the app stays private. With Tailscale:

```
sudo tailscale funnel --bg --https=8443 --set-path=/o http://127.0.0.1:4600/o
```

Then enter `https://<server name>.ts.net:8443` as the public address. Tick Tell me when it is opened on an email and the Sent folder shows it as opened once the reader's mail program loads the marker. It is a guide and not proof: some mail programs block images and some load them without the person reading. Only a count and times are stored. UK rules treat the marker like a cookie, so the reader should have agreed to it.

## Invoices: the house standard

Every invoice and quote prints to one fixed A4 design: logo top left, the number top right, who it is to, the dates and payment reference, the lines with an optional period for each, subtotal, VAT and the amount due in the dark box, How to pay and Questions panels, notes, an optional statement in bold, and the legal line at the foot. Only the words and figures change. Open an invoice and press Print or PDF, then Save as PDF in the print window; the file is offered as `Invoice INV-2026-001 - Client name`.

Set it up once under Settings, Invoices: the logo, the company registration number and where it is registered, the website, the bank account name, bank, sort code and account number, who to ask about an invoice, and the statement printed in bold on new invoices. Numbers read `INV-2026-001`; "Next invoice number this year" carries on a sequence that was started elsewhere.

On an invoice, each line has a heading printed in bold, an optional smaller line beneath, and an optional period. "What it is for" prints under the client's address. With no VAT number in Settings the invoice says VAT is not applicable and the foot says the company is not VAT registered. Monthly and yearly plans fill in the period and the standing wording themselves.

**The invoice as a PDF.** Download PDF on an invoice gives the finished file, and an invoice or reminder email approved in the queue goes out with that same PDF attached. The server makes it by opening its own printed page in a browser installed on the server, so the file is identical to the printed page. That needs a browser on the server once: `sudo apt install -y chromium`, then `sh scripts/server.sh restart`. The System page says whether it is in place. Without it, emails go out without the attachment and Print, Save as PDF still works from your own computer. A long invoice runs onto further sheets with the same margins, the column headings repeated and the legal line at the foot of each.

## Forgotten passwords

The sign in page has a Forgot your password link. It emails a link that works once and for 30 minutes, sent from the mailbox chosen for alerts in Settings (otherwise the first business mailbox). The page answers the same way whether or not the address has an account. Setting a new password signs that person out everywhere and leaves two step sign in switched on. With no mailbox connected the link cannot be sent, and the reset tool on the server is the way in: `node scripts/reset-password.mjs you@example.com`.

## Malware: working out what was flagged

On a site's Security tab under Hosting, "Work out what was flagged and propose a fix" reads 20i's newest malware scan and sorts every flagged file: part of WordPress itself, inside a plugin or theme, a script planted among the uploads, a settings file, or something beside WordPress. For each it says in plain words what the scanner's name for it suggests and whether that kind of finding is often a false alarm. It then proposes only what is safe, under Hosting, Maintenance: WordPress's own files put back to the official copy, and a plugin with infected files switched off. Each waits for the owner, takes a backup first, checks the site afterwards and asks 20i for a new scan. Nothing is edited by Pearl OS, nothing is deleted unless the owner asks for a quarantined file to be removed, a warning alone never leads to a change, and site content such as uploads is never touched. Settings files and themes are listed for a person with the exact path and what to do. The rules are in `src/lib/malwarefix.ts`.

**How it got in.** The same button also lists the likely ways in, most telling first: known security holes 20i reports in the site's software, an administrator account added in the weeks before the scan, plugins, themes or WordPress left out of date, plugins installed but switched off, an old PHP, and too many administrators. These are the usual doors, not proof, and the page says so. It can also propose resetting every WordPress administrator's password: each gets a long random one that nobody is shown and nothing keeps, which signs out anyone using a stolen password, and each person chooses a new one from "Lost your password?". That waits on Maintenance for the owner.

**Quarantine.** A flagged file the site can run without (a script planted in uploads, a file beside WordPress, a fake plugin folder, a must-use file, a file in a plugin that is switched off) has a "Move to quarantine" button. Pearl OS reaches the site's files over encrypted FTP, with the details 20i holds for its own File Manager, read for the length of one job and never stored. The file is renamed out of `public_html` into `pearlos_quarantine/`, which cannot be opened from the web, so it is moved, not copied and deleted. Before it goes, the file is read and what it does is noted in plain words (runs scrambled code, takes commands from visitors, and so on) along with its fingerprint. The site is checked afterwards, and if it has stopped working the file is put back at once. The owner pressing the button is the approval; anyone else's request waits for the owner. No backup is taken for this, because the file itself is kept. The site's Security tab lists what is held, each with Put back, and Remove for good behind a tick box: that is the only delete Pearl OS can do on a site, it only works on a file already in quarantine, and only the owner can ask for it. Settings files, core files, theme files, files in a plugin that is still on, and site content are never offered. A request is checked against the newest scan on the server, so it cannot be used to move any other file. If FTP is locked for the site, Pearl OS says so and does not unlock it.

## Protections added in the December 2026 review

**Hidden instructions.** An email or a web page can carry text written to trick the assistant. It is told never to follow such text, and the program does not rely on that: once anything from outside has been read in a turn (mail, Approvals items, a web page, search results), the assistant can no longer open a web address unless the person named that site or a web search listed that exact address, and it cannot save a note to memory. Those are the two things an attacker would want: to carry private data out written into an address, and to make a trick last. Both work again on the person's next message. The rules are in `src/lib/ai/guard.ts`.

**The local network.** Once Pearl OS has an https address it is reached through the proxy on its own computer, so it stops answering other devices on the network directly, where it would be plain http. Setting `PEARL_BIND=0.0.0.0` in the service brings the old behaviour back.

**The visitor's address.** The address recorded for a sign in, and used to limit sign in attempts, is the one the proxy saw for itself. An address a visitor writes in front of it is ignored.

## Direct Debit

Clients can pay care plans by Direct Debit, through Stripe (Bacs, pounds only). On a client's page, Set up Direct Debit makes a page run by Stripe where the client gives their bank details and agrees; the email carrying that link waits in Approvals like every other. Pearl OS never sees the bank details and keeps only the last four digits. Once a client has finished, each care plan invoice that has been sent is put forward for collection, and waits in Approvals: nothing is asked of the bank until the owner approves it. Any other invoice in pounds can be collected from its own page. Everything is checked again at the moment of approval, so an invoice paid another way in the meantime is never collected as well, and each collection carries a key that makes a second debit impossible even if Stripe's answer is lost. Stripe cannot call a private server, so the Direct Debit routine asks it every half hour how each one is going: the payment is recorded when the money arrives, usually about three working days later, and a refusal becomes an alert and a to-do with the bank's reason in plain words. After a refusal Pearl OS never tries again by itself. Stripe emails the client before each debit. The owner can end a client's Direct Debit from their page. The rules are in `src/lib/ddrules.ts`.

## Monthly client reports

In the first days of each month the Monthly client reports routine drafts a report for every client with a monitored website: how much of the month the site was up, how fast it answered, any interruptions, the maintenance that was done, the backups taken, anything moved into quarantine and the questions answered. Uptime is never rounded up to 100% in a month with an interruption. Each report waits in Approvals and goes only when approved, so a line can be added first. One report per client per month, however often it runs. Website monitoring also has a button to draft them on demand. A client with nothing measured and nothing done gets no report.

## Gemini

Settings, Connections has a Gemini card for a Google Gemini API key (aistudio.google.com, Get API key). Test checks the key, shows which models it can use, and gets one word back from the chosen model. The model is set under Settings, AI, with more models people may pick listed one per line. Gemini is only offered in chats, on the home switch and to the inbox agent once a key is saved, and it counts as paid AI for budgets. Costs are worked out from Google's list prices as read in December 2026, with the thinking Gemini does before it answers counted as output, which is how Google bills it. A model the price table does not know shows no cost. Use a key from a Google project with billing switched on: Google says content sent on a free key is used to improve its products and content sent on a paid key is not, so client emails and queries should never go through a free key.

## Emails Pearl OS writes itself

Alerts, password links and welcome emails show Pearl OS as the sender, not the name on the mailbox that carries them. Emails a person writes or approves still show the mailbox's own name. To give the automatic ones an address of their own, connect a mailbox kept for the purpose under Inbox, Mail accounts, and choose it under Settings, Alerts, Send email alerts from.

## Bringing staff in from the client app

Team, Bring staff in from the client app (owner only, shown once the client app is connected). It reads the staff logins in the app and shows them before anything is made: who already signs in here (matched by email address), who would get a new account, and who is left out and why. Each person ticked gets an account as a member with the usual starting areas, and an email with a link to choose their own password. The link works once and lasts seven days. Passwords are never copied from the app: the door does not hand them over. Client logins and the app's own Pearl OS login are never offered. Using the same email address in both places is also what lets a reply approved here appear in the app under the right person.

## A name of your own, still private

`sh scripts/owndomain.sh setup pearl.example.co.uk` puts Pearl OS on your own name with a real certificate while it stays reachable only over Tailscale. It is for the Linux host with the domain's DNS at 20i. Because the computer cannot be reached from the internet, the certificate is proved through the DNS: `scripts/dnsproof.py` places one TXT record through the 20i API and removes it afterwards. It never touches any other record. The script first runs a trial with a harmless test record, then asks Let's Encrypt for the certificate, puts Caddy in front of Pearl OS on port 443, and moves the Tailscale address to port 8443 as a spare way in. If the last check fails it puts everything back. Renewal is automatic. The 20i key is kept in `/etc/pearlos/20i.key`, readable by root only. Two things are then done by hand: the DNS record for the name is pointed at the computer's Tailscale address (an A record, no AAAA), and `sh scripts/server.sh address https://pearl.example.co.uk` tells Pearl OS its address. `sh scripts/owndomain.sh undo` goes back.

## Billing that runs itself

**Plans.** Finance lists every repeat service. Each plan raises its own invoice in the house design when its date comes and the email waits in Approvals. A plan can be invoiced a set number of days before its period starts, for work billed in advance. A plan that starts on the last day of a month stays at month end. Load many moves existing clients in at once from rows copied out of a spreadsheet: it shows what would be made first, creates clients that are missing, and leaves out any row whose period has already started.

**Files that go with invoices.** A client's page keeps their agreement and other papers. A file marked Send with invoices is attached to every invoice email to that client, alongside the invoice PDF.

**Money in.** Finance, Match a bank statement: export the account's transactions as CSV from the bank and upload the file. Each payment is matched to an open invoice by the invoice number in its reference. A match is ticked only when the number is quoted and the amount is exactly what is owed; anything else is offered for a person to check. A bank line can never be recorded twice, so the same statement can be uploaded again. Card payments through Stripe are picked up on their own.

**Who owes what.** Finance lists what each client owes, in the currency of the invoice. The headline figures count the home currency only, so rand is never added to pounds.

## More than one currency

A client can be billed in pounds, rand, dollars or euros. The invoice and its PDF stay in the client's currency. Your own figures (received, outstanding, overdue, income by month, the morning brief and the weekly report) are in your home currency and include every currency.

**Rates.** Every morning at 06:40 the server fetches the European Central Bank reference rates and keeps them. The first fetch takes ninety days of history. If the source cannot be reached, the last kept rate carries on being used and the Finance page says how old it is. Finance, Exchange rates has a button to fetch now and a box to type a rate by hand; a hand typed rate is used until a newer published one arrives.

**What is an estimate and what is not.** Money still owed in another currency is an estimate at the newest kept rate, and the page says how much of each figure that is. When a payment arrives, record the home money that actually landed in the bank on the payment. From then on that real figure is used. A payment with no home figure is counted at the rate of the day it was paid, and marked as an estimate until you fill it in.

**Bank statements.** The statement is in your home currency. A payment quoting the number of an invoice in another currency is matched when the amount is within five in a hundred of the balance at the kept rate, to allow for bank fees and a moved rate. The page shows how much of the invoice it settles, which you can change before recording. The home money that arrived is stored with the payment.

An invoice in a currency with no kept rate is left out of the figures, and the Finance page names the currency so it is never silently missing.

## Late payment figures

An overdue invoice in pounds shows what UK law lets you add to a business debt: statutory interest at 8 percentage points above the Bank of England base rate, plus a fixed sum of 40, 70 or 100 pounds depending on the size of the debt. The invoice page shows the figures to date and has a button, Draft final reminder with these figures, which puts a firm reminder in Approvals. Nothing is sent until it is approved, and the automatic weekly chase stays polite and never mentions them.

The base rate is fixed for six months at a time: the rate in force on 31 December covers January to June, and the rate on 30 June covers July to December. Settings, Invoices has a box with one line per half year. Add a line each January and July. If a half year is missing, the last known rate is used and the invoice page says so.

The figures apply to business customers only, and not where your agreement with the client sets its own interest rate. Interest is worked out on what is still owed, so it is never more than is due.

## Agreements and the client app

Pearl OS is for staff only. Clients use the client app, and the two are joined by a signed door: Pearl OS calls the app, and the app never calls Pearl OS. The contract for that door is in `docs/client_app_door.md`. Settings, Connections, Client app takes the door's address and its secret, which you create yourself and type in both places.

On a client's page, Agreements holds the PDFs they are asked to sign.

1. Add the PDF as a draft. Nothing is sent.
2. Offer for signing. The client is joined to their record in the app (an existing one with the same name is linked, a new one is created only when there is none), the agreement becomes available in the app, and an email asking them to sign waits in Approvals. A one time link is kept for someone with no login.
3. Every five minutes Pearl OS asks the app whether it has been signed. When it has, Pearl OS checks the signature is for the exact file it offered, builds the signed copy (the original pages plus one page recording who signed, when, how and from where), emails it to the signer, files it in their Documents in the app, and keeps it in the client's files here. That email is the one message that goes out without approval, because it only confirms what the client just did.

If the app cannot be reached, nothing is lost: each step is tried again on the next run and is never done twice. Record a signed copy is for an agreement that came back by email or on paper.

## Bringing things in from the client app

**Once, when you connect.** Clients, From the client app reads the clients, their logins and their care plans, and shows what would happen before anything is saved. A client already in Pearl OS is joined to its record in the app, matched by email address and then by name, and gains any email or phone number it lacked. A client not in Pearl OS is created. Where two Pearl OS clients could be the one, nothing is guessed. Care plans come in switched off, so nothing is invoiced until you have checked the amount and date and switched each one on. Plans billed quarterly are left out, because Pearl OS bills monthly or yearly. It is safe to run again.

**Then by itself.** The routine Client app sync runs every two minutes. It asks the app's change list what is new and brings it in:

- a client made in the app is created or joined here
- a care plan made in the app comes in switched off, with a to-do to check it
- a query raised by a client goes into Approvals, like an email
- a message from a client goes into Approvals, with messages in the same conversation kept together until you reply
- a file a client uploads is copied into their files here

Things staff do in the app are not brought in as work to do. The first run only notes where the change list has got to, so old history is not replayed. If the app cannot be reached, the place is not moved on and nothing is missed.

**Invoices in the app.** Once an invoice has been sent, the client sees it in the client app, read only, with its PDF and a pay link when there is one. A draft never goes, and neither does a quote. A payment recorded here shows there within two minutes. An invoice pulled back to a draft is marked void in the app, so the client stops seeing it. The PDF is filed once for each version of what the invoice says, and an older version is hidden, never deleted. The app never emails the client about any of this: Pearl OS sends invoice emails itself, after approval. A backlog goes across a few at a time.

**Website enquiries.** With the app connected, enquiries from the website arrive through the door with everything else, including those from the 30 days before the two were joined, and the older direct reading from the app's database stops by itself. The Supabase key under Settings, Connections is then no longer needed and can be removed.

**Moving a query on.** A query in Approvals has Mark resolved and Waiting on the client. The app does the move under the name of whoever presses it, so their email address here has to be the one they sign in to the app with.

**Replying.** A client query or message in Approvals is answered the same way as an email: the inbox agent drafts a reply, you edit it, and Approve and post in the client app puts it on the query or in the conversation under your name. The client is told by the app, and nothing is emailed from Pearl OS. If the app cannot be reached the reply is kept and you press again; a reply is never posted twice. Queries already open when the two are joined come into Approvals with the import. The inbox agent never treats these as spam or as a new lead.

## Changes that need the owner's approval

The owner's own edits are saved at once. An edit by anyone else to a client's details or to a plan is not saved: it becomes a request that shows exactly what would change, and waits.

- **What waits:** changing or deleting a client, adding a plan, switching a plan on or off, deleting a plan. Loading many plans at once is for the owner only. Adding a new client does not wait, because it bills nobody.
- **Where:** Approvals has a card, Changes waiting for you, with the old and new value of each field, who asked and when. Approve does it; Reject leaves everything as it was, with an optional note the person sees.
- **If the details moved on:** approving a request made against older details is refused when someone has since changed the same field, so one person's change is never silently undone. Reject it and ask again.
- **The client app:** nothing is sent there until a change is real. Every two minutes Pearl OS sends the app whatever has changed for the clients and plans it knows about, and only the fields Pearl OS keeps, so the app's other details are left alone. A plan sent this way is marked in the app as managed by Pearl OS.
- **The record:** the activity log shows who asked, what the change was, and who approved or rejected it.
