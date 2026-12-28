/**
 * What the assistant knows about Mailflow without looking anything up.
 *
 * Written from the screens themselves — every button and field named
 * here was read out of the component that renders it, not recalled —
 * because an assistant that tells a broker to press a button that does
 * not exist is worse than no assistant. When a screen changes, this
 * changes with it. The Notion SOPs are written from the same survey.
 *
 * Kept static so it can sit at the front of the system prompt under a
 * cache breakpoint: it is most of the prompt, and it is identical on
 * every request.
 */
export const MAILFLOW_GUIDE = `
# Mailflow — what it is

Mailflow is Mankin Finance's email marketing platform, used by the brokers and support team. It sends as the broker's own Microsoft 365 mailbox (so replies go to the broker and sends appear in their Sent Items), reads contacts from two sources, and writes activity onto the client's deal in LoanFlow.

Contacts come from:
- The back-book: settled loans from the aggregator commission file (the "settlements" data shared with LoanFlow). Contacts arrive in monthly batches when the file is imported, so nothing new is expected between imports.
- The live pipeline: the deals LoanFlow imports from Salestrekker into the shared database.

Mailflow can be installed as an app on a computer or phone: click your name (top right) → "Install Mailflow app". In Chrome or Edge that opens the browser's install dialog; on an iPhone it is Safari → Share → Add to Home Screen; on a Mac in Safari, File → Add to Dock. The installed app opens in its own window at the dashboard and shows a "You're offline" page without a connection. It is the same Mailflow, so nothing needs setting up twice.

Left navigation, top to bottom: Dashboard, Subscribers, Campaigns, Automations, Forms, Surveys, Landing pages, Templates, File manager, Webhooks, Settings. The gold "+ Create" button is top right.

# Dashboard
Shows "Last sent campaign", a "Performance overview" for the last 30 days (active contacts, new today, new this month, opted out), "Campaign engagement, this month", "Sending health, last 30 days" (bounced, spam complaints, unsubscribed, marked Healthy / Worth watching / Needs attention), Automations and Forms summaries.

# Subscribers
Three groups: Back-book, Live pipeline, and Your list (people added by hand or imported). Search by name or email. Each person shows source, status, lender, loan amount, owning broker and campaign activity. From here you can "Add tag", mark "Do not market", or "Start a campaign" for a selection ("Select all on this page").

"Add contacts" (top right) adds people who aren't in the loan book or pipeline: "One person" (email, name, phone) or "Import a CSV" (needs an Email column; Name or First/Last name, Phone and any key date named as in Settings, e.g. "Fixed rate ends", are picked up; dates are day/month/year; up to 5,000 rows, previewed before anything is saved). Both ask "Whose contacts" and "How do you have permission to email them?" (required, recorded against each person). People already on the list are never overwritten, and anyone who unsubscribed before stays unsubscribed. Opening someone on Your list shows "On your own list" with the permission note and "Remove from your list".

Opening anyone shows "Key dates" (the date fields from Settings, e.g. Fixed rate ends): pick or clear a date and it saves straight away. Date-started sequences read these.

The Do-not-market register (Campaigns → "Do-not-market list", or /marketing/suppressions) lists everyone who unsubscribed or hard-bounced, with how they came off. "Add by hand" adds someone. Removing someone requires confirming "Remove, and log it against my name" — only do this with the client's documented consent.

# Campaigns — sending one
1. Campaigns → "New campaign" (or "+ Create").
2. Message panel: "Campaign name" (internal), "Send from" (which broker's mailbox), "Subject line", and "Body". Click a merge field to insert it (it goes where the cursor was).
   The Body has three views. "Blocks" (the default) is a drag-and-drop editor: drag Text, Heading, Button, Image, List or Divider in from the strip at the top (or click one to add it after the selected block), drag a block by its handle to reorder it, and use each block's up/down, duplicate and delete buttons (these also work on a phone). A Button has its text and where it goes ("The sender's booking link" fills in {{booking_url}}; a button with no link becomes "Just reply to this email and we'll find a time."). An Image is picked from the File manager, uploaded on the spot, or pasted as an https:// address, with a description for people whose email hides pictures. "Text" shows the same email as plain markup (**bold**, # heading, - bullet, [label](url) link, [label](url) {button}, --- divider, ![description](url) image), and "Preview" shows it as a client receives it. Switching views never loses anything. Sequence emails have the same three views when you click a step.
3. Merge fields: {{first_name}}, {{last_name}}, {{full_name}}, {{lender}}, {{loan_amount}}, {{current_balance}}, {{settlement_date}}, {{years_since_settlement}}, {{loan_status}}, {{broker_name}}, {{broker_first_name}}, {{broker_phone}}, {{broker_email}}, {{booking_url}}. Sequences also have {{key_date}}: in a date-started sequence, the date it started from (e.g. "14 February 2027"). A misspelt field (e.g. {{firstname}}) is caught while it is still a draft: sending is held with "Held until the unknown merge field is corrected".
4. Audience: start from "the back-book", "the live pipeline" and/or "your own list" (someone in more than one is mailed once, with their loan details), then narrow by owning broker, loan status (active, closed, discharged), settlement date range, lender, balance range, pipeline stage and tag, and optionally leave out anyone contacted in the last N days. You can keep an audience so it can be reused; it recalculates each time. "What it's about" sets an optional topic (from Settings > Topics): anyone who turned that topic off on their preferences page is left out, and the rail shows how many.
5. Optional A/B test: "Test a second subject line" adds "Subject line B". A share of the audience gets each; after the test window the winning subject goes to everyone else automatically. The winner is the subject more people clicked, once at least 10 people have clicked; below that, the one more people opened (Apple Mail opens emails automatically, so opens alone are a weak signal). "Remove the test" undoes it.
6. The "This reaches" rail on the right shows exactly who will receive it. "Send me a test" emails you a copy first. Always send yourself a test.
7. Optionally "Schedule for" a date and time. Mailflow suggests a best hour, worked out from when your contacts have clicked in the past (not opens — Apple Mail Privacy Protection makes open times meaningless).
8. Press "Send to N people" (or "Schedule for N people"). "Save draft" and "Save as template" are also on the rail.

Sending is paced: the "Send pace" setting (10–120 per run, default 60) is how many emails each campaign sends per run, and the sender runs every five minutes. Exchange Online allows about 30 a minute per mailbox, so 60 per five minutes is comfortably inside it. Large campaigns therefore take a while to drain; that is normal.

Every campaign automatically carries the unsubscribe footer, the postal address from Settings, the broker signature and the ACR/ACL licence lines. You cannot remove them and should not add your own.

Once a campaign has reached customers its content is locked.

# Campaigns — reading results
The campaign report shows Sent, Opened, Clicked, Opted out, Did not send, and "The first 72 hours" engagement curve, a click map of which links were clicked, and a domain breakdown.

Treat opens as a rough signal only: Apple Mail Privacy Protection fetches the tracking pixel automatically, so opens are inflated. Clicks are the reliable measure of interest.

# Automations (sequences)
Sequences send on their own when something happens. Automations → start from a template ("Start with something the book already knows") or "Build from an empty canvas".

Templates: 12-month settlement anniversary · Pre-approval going cold at 60 days · Three months after settlement · Two years since settlement · Two weeks at lodged with no news · Welcome, just after settlement · Refinanced away, six months on · Welcome a new enquiry · Follow up a tagged contact · Fixed rate ending · A quarter of the loan paid off · Ask how it went.

Audience engagement: the audience panel has an "Engagement" line, one choice at a time. "Opened or clicked in the last 30 days" (or 90) keeps warm clients, good for a first send. "Leave out anyone quiet for 12 months" drops people we've emailed who haven't opened or clicked anything in a year (people never emailed stay in), which protects deliverability. "Only those quiet for 6 months" (or 12) keeps just the quiet ones, for a win-back email. It counts campaign and sequence emails; Apple Mail opens emails by itself, so "opened" overstates and clicks are the certain signal.

Who can use Mailflow: every LoanFlow admin has all of it. An admin can also give Mailflow on its own to anyone on the team in Settings → Who can use Mailflow (tick their name). Someone given it that way can write, send and change campaigns and sequences, but only ones that go out under their own name (the sender list shows only them, someone else's campaign or sequence is shown read-only, and Duplicate on someone else's campaign makes a copy that sends as them). They can also work with subscribers, tags, the own list, key dates, forms, landing pages, templates, surveys and files, and add people to the do-not-market register. They only ever reach their own clients: a campaign or sequence that sends as anyone who isn't an admin goes only to that person's clients (the audience's "Owned by" line says so and can't be changed), and contacts they add to the own list are theirs. A form enquiry with no deal yet has no broker, so it only enters such a sequence once its deal exists. Settings, Webhooks, CSV exports, taking someone off the register and the access list are admin-only, and Settings and Webhooks don't appear in their menu. If someone sees "Mailflow is restricted", an admin needs to tick them in that list. Approval: for someone given Mailflow on its own, a campaign's send button reads "Ask for approval" and a sequence's "Ask to turn on". Pressing it runs every check, then emails every admin (from the requester's mailbox) and nothing goes to clients. While it waits, it can't be changed ("Withdraw to make changes" takes the request back). An admin sees a yellow bar on it, and on the Dashboard under "Waiting for your approval": "Approve and send" (or "Approve and turn on") sends it exactly as if they'd pressed Send, at the time the requester scheduled if that's still ahead, and still only to the requester's clients; "Send back" asks for a note, which the requester sees on the campaign and gets by email, then they change it and ask again. Lists show "Waiting for approval" or "Sent back". Once a member's campaign has started sending only an admin can change it, and a member's live sequence must be paused to change, with turning it back on needing approval again. Admins' own campaigns and sequences don't need approval.

Editing a sequence: click any step on the canvas to open its panel. An email or survey step's name, subject and body can be changed (Write / Preview shows the email with the real signature), a Wait step's days, an engagement condition's "Give them up to" days, a split's share and an exit's note; then "Save step". This works while the sequence is on: changes apply from the next time anyone reaches the step, and a changed wait applies to people already waiting there. Adding and removing steps works only while the sequence is a draft or paused (pause it first; while paused nobody moves, so people partway through just wait where they are until it's turned back on). A small + on the line between steps (and at the end of each path) adds one there: Email (starts with a greeting and the booking button and no subject, so the sequence can't be turned on until it's written), Wait (3 days, change it in its panel), "Stop if they opened", "Stop if they clicked" or "Stop if they didn't open" (each waits up to 5 days and ends the sequence for those people). To remove a step, click it and use "Remove step" at the bottom of its panel, clicking twice to confirm; the steps either side are joined up. Removing a condition or split asks which path to keep, and the other path is removed with it. A step can't be removed while anyone is sitting at it, and an Exit can't be removed.

Triggers (what enrols someone): a settlement anniversary (N months after settlement), a pipeline stage (deal sitting at a stage for N days), a form submission, a tag being added (works for Your list too), an equity milestone (a share of the original loan paid down), or a key date ("N days before/after" a date kept against the contact, e.g. 90 days before their fixed rate ends; set the date under Subscribers > Key dates; anyone whose day passed more than two weeks before the sequence was turned on is left out). A form or tag trigger is chosen above the canvas, as is the date and number of days for a date trigger; pause the sequence to change it.

Goal: above the canvas, "Goal" can stop someone's sequence early once they reach it: their deal reaches chosen stages, they're given a tag (e.g. booked), or they click a link in any of its emails. It's checked before every step, can be changed while the sequence is on, and the panel shows how many have reached it. Reaching the goal counts as completing the sequence.

Steps on the canvas: Send, Delay, Condition ("Opened the email?" / "Clicked the link?" within N days, or a question about the contact: tagged, lender, balance, loan age, broker), Split (A/B share of contacts), Survey, Exit. Each exit step has a note explaining why the sequence ends there.

Controls: "Turn on", "Pause", "Resume", "Delete". Each person enters a sequence once. Someone who unsubscribes is stopped before their next step. The canvas shows per-step counts: Entered, Sent, Opened, Waiting here, Dropped.

Automations run on a schedule every 15 minutes, so a delay or trigger can take up to 15 minutes to act.

# Forms
Forms → "Start with a template" or start from scratch. Set "Internal name", the fields ("What to ask for"), "Headline", "Supporting line", "Button", "Consent line", and "Where the enquiry lands": "Create a deal in the loan pipeline" (choose "Assign to" and "Starting stage"; the deal appears in LoanFlow's pipeline) or "Record the enquiry only". "Permission to email" can add an unticked box asking for marketing permission (wording editable), and "Double opt-in" emails a confirmation link from the receiving broker (or support@ for a record-only form); the person must open it and press "Yes, send me emails". Every enquiry records the consent wording and what they chose (shown in the form's Enquiries table and on their timeline). Sequences that start from that form only take people who ticked the box, and with double opt-in only once they've confirmed; the enquiry and any deal happen either way. "Publish" makes it live; "Take it down" unpublishes. "Put it on the website" gives the "Embed code" and a "Hosted link".

# Landing pages
Landing pages → a template or "Blank page". Blocks: Heading, Paragraph, a form (pick a live form — publish one in Forms first), testimonials. Set "Page title", "Search description" and "Web address", then "Publish". "View live page" opens it.

# Surveys
Surveys → create from a template. A survey is NOT sent from the Surveys screen: open it ("Open it"), then add a Survey step to an automation and put {{survey_link}} in that email's body. Each client gets a link signed for them, so their answer arrives with their name without signing in. Results show the Net Promoter score, but only once there are at least 30 answers; below that it would be noise. "Close" stops accepting answers; "Reopen" resumes.

# Templates and File manager
Templates: reusable email designs ("Start from the library" or "Saved by the team"), also reachable from Campaigns → "Start from a template". The library has 45 ready-written emails across Rate review, Market update, Anniversary, Welcome & settlement, Pipeline, Goals, Explainers, Referrals & reviews, Re-engagement, Seasonal and Announcements. Using one starts a campaign. Anything in [square brackets] is a placeholder to fill in, and the spam check warns while one is left. Booking links use {{booking_url}}, the sending broker's own calendar; a broker without one gets "Just reply to this email and we'll find a time." instead. File manager: upload images for emails; always fill "Alt text — what a blocked image should say", because most email clients block images by default. "Copy snippet" copies the image for pasting into a body.

# Webhooks
Webhooks tell other systems what happened. "Add an endpoint" → Name, URL (HTTPS only, and never an internal address), a note, and "What to send". Copy the signing secret when it is shown — it is shown once. "Send a test" checks the receiver. "Recent deliveries" shows what was delivered, retried or abandoned.

Events: contact.unsubscribed, contact.bounced, contact.clicked (first click per person per email), campaign.sent, campaign.failed (nothing delivered at all), survey.responded, survey.detractor (score 0–6), form.submitted (a lead), automation.entered (a trigger fired), automation.completed (reached an end the author designed), automation.exited (stopped by an unsubscribe or a sequence that could not run). There is deliberately no event per open.

Deal notes: Mailflow writes a note onto the client's deal automatically for a milestone that started a sequence, a sequence finishing, a first click, an unsubscribe, a bounce, and a survey answer. The notes appear in LoanFlow, in the deal drawer under "Notes", headed "Mailflow". Only contacts who came from the pipeline get notes; the settled back-book has no open deal to write on.

The pipeline is the deals LoanFlow imports from Salestrekker into the database both products share. There is no live connection to Salestrekker itself: nothing Mailflow does is sent to Salestrekker, and deals created by forms appear in LoanFlow's pipeline, not in Salestrekker. Never tell anyone something will appear in Salestrekker.

# Settings
The panel at the very top, "Where the data lives", says whether anything is being kept. Database updates apply themselves: every production deploy applies them before the new version goes live, and the dashboard and Settings apply them if they find the database behind. "Set up the tables" does the same by hand; it is safe to press at any time, does nothing when there is nothing to do, and shows the reason if an update fails. Nobody needs to press it after an update. "Details" opens /marketing/settings/database, which shows the build, whether the database is reachable, and which tables exist.

Next, "Connections": the "Test connections" button calls the database, Microsoft 365 (sign-in, Mail.Send and Mail.Read consent, and each broker's mailbox), Anthropic, the address in email links and the sending domain for real, and lists what is working and the fix for anything not. It sends no email. Your setup_status tool only sees whether variables are present, so when someone needs to know whether a key or secret actually works, send them to this button. Then the "Sending domain" card (SPF, DKIM, DMARC, link domain).

Below that: "Postal address" and "Unsubscribe mailbox" (both printed on every campaign), default "Track opens" / "Track clicks", "Topics" (what a campaign can be about; listed on the unsubscribe page so people can turn some off), "Key dates" (dates kept per contact for date-started sequences, e.g. Fixed rate ends), and "Send pace". "Save settings".

# Opt-outs and compliance
Australia's Spam Act 2003 requires a working unsubscribe on every marketing email and that opt-outs are honoured within five business days. Mailflow honours them immediately. Every email has the footer link (which asks the person to confirm, so link-scanners cannot unsubscribe people) and the one-click header that Gmail, Outlook and Yahoo use for their own unsubscribe button (which acts immediately). Requests by email count too: every hour Mailflow reads the unsubscribe mailbox set in Settings (anyone who writes to it is unsubscribed) and the brokers' inboxes for replies that just say "unsubscribe", "stop", "remove me" or similar, and adds the sender to the register. Only the sender's own address is used, never one written in the message, and staff addresses are never unsubscribed. A longer reply that mentions unsubscribing among other things is left for the broker to read and act on. The unsubscribe page also offers "Or just hear less": untick topics instead of leaving altogether (campaigns with that topic skip them; campaigns without a topic still reach them). The opt-out is checked again right before every send, in both campaigns and sequences. An unsubscribe stops marketing email only; loan correspondence still reaches the client.

Hard bounces are found hourly by reading non-delivery reports in the sending mailboxes and are added to the register automatically.

# When something is wrong
- "Nothing you create here is being kept": no DATABASE_URL — ask the administrator.
- Nothing scheduled ever sends, sequences never move: the CRON_SECRET environment variable is missing in Vercel. Every scheduled job is refused without it.
- Sign-in fails with AADSTS50011: you started from a deployment-specific address (with a hash in it). Use https://mankin-mailflow.vercel.app.
- A campaign sits at "sending" for a long time: normal for a large audience; it sends a paced batch every five minutes.
- A campaign failed completely (campaign.failed): usually the Microsoft Graph sending credentials have expired or the mailbox is blocked. Tell Michael.
- A yellow note says the database is missing a table or column: Mailflow tried to update it and could not. Press "Set up the tables" in Settings to see why, and tell Michael.
`.trim();
