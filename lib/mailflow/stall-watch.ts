/**
 * The stall watch: tells the admins when sending has stopped.
 *
 * Built after a fault no one saw for weeks: every campaign's batch
 * claim threw before sending anything, the cron caught the error per
 * campaign and carried on, and the only sign was a "Sending" page whose
 * numbers never moved. Nothing here sends a client anything. It looks
 * at what should have happened by now and emails the admins (and posts
 * to Teams, when a channel link is set) once per problem, every six
 * hours while it lasts.
 *
 * Four things count as stalled:
 *  - a campaign with emails waiting and none sent for 15 minutes (the
 *    cron runs every 5, so that is three runs in a row with nothing)
 *  - a campaign whose recent attempts all failed
 *  - a sequence with people overdue for their next step by 45 minutes
 *    (its cron runs every 15)
 *  - a cron that has stopped running while it has work to do; each
 *    cron watches the other, since a dead cron can't report itself
 */

import { repos, type SendActivity } from "@/lib/db/repos";
import { portalBaseUrl } from "@/lib/portal-link";
import { sendMimeViaGraph } from "@/lib/clients/outlook-mime";
import { approvalEmail, approvers } from "@/lib/mailflow/approval";

export const CAMPAIGN_STALL_MINUTES = 15;
export const SEQUENCE_STALL_MINUTES = 45;
/** Recent failures with no success alongside them, before we call it. */
export const FAILING_AFTER = 5;
const RECENT_MINUTES = 30;
/** One alert per problem per this long. */
export const REALERT_HOURS = 6;
export const ALERT_ACTION = "mailflow.stall.alert";

const MIN = 60_000;

export interface Stall {
  /** Stable per problem, so it alerts once rather than every run. */
  key: string;
  kind: "campaign" | "sequence" | "cron";
  name: string;
  /** One plain sentence: what's wrong. */
  problem: string;
  /** Where to look, when there's a page for it. */
  path: string | null;
}

export interface CampaignState {
  id: string;
  name: string;
  status: string;
  startedAt: Date | null;
  scheduledFor: Date | null;
  updatedAt: Date;
  activity: SendActivity;
}

function minutesAgo(at: Date, now: Date): number {
  return Math.round((now.getTime() - at.getTime()) / MIN);
}

function duration(minutes: number): string {
  if (minutes < 120) return `${minutes} minutes`;
  const h = Math.round(minutes / 60);
  return h < 48 ? `${h} hours` : `${Math.round(h / 24)} days`;
}

/** Pure: which sending campaigns have stopped. */
export function campaignStalls(campaigns: CampaignState[], now: Date): Stall[] {
  const out: Stall[] = [];
  for (const c of campaigns) {
    const a = c.activity;
    if (a.waiting === 0) continue;
    const due =
      c.status === "sending" ||
      (c.status === "scheduled" &&
        c.scheduledFor !== null &&
        c.scheduledFor <= now);
    if (!due) continue;
    const path = `/marketing/campaigns/${c.id}`;

    if (a.failedSince >= FAILING_AFTER && a.sentSince === 0) {
      out.push({
        key: `campaign:${c.id}:failing`,
        kind: "campaign",
        name: c.name,
        problem:
          `The last ${a.failedSince} attempts in the past ${RECENT_MINUTES} minutes all failed, with ${a.waiting.toLocaleString("en-AU")} still to send. ` +
          `Open the campaign and look under "Did not send" for the mail server's reason.`,
        path,
      });
      continue;
    }

    /* Since it last moved: the last email out, or else when it was
       started or became due. */
    const began =
      c.status === "scheduled" && c.scheduledFor
        ? c.scheduledFor
        : (c.startedAt ?? c.updatedAt);
    const lastMove =
      a.lastSentAt && a.lastSentAt > began ? a.lastSentAt : began;
    const idle = minutesAgo(lastMove, now);
    if (idle >= CAMPAIGN_STALL_MINUTES) {
      out.push({
        key: `campaign:${c.id}:stuck`,
        kind: "campaign",
        name: c.name,
        problem: a.lastSentAt
          ? `${a.waiting.toLocaleString("en-AU")} emails are waiting and none has gone out for ${duration(idle)}.`
          : `It was started ${duration(idle)} ago and hasn't sent a single email; ${a.waiting.toLocaleString("en-AU")} are waiting.`,
        path,
      });
    }
  }
  return out;
}

/** Pure: sequences with people overdue for their next step. */
export function sequenceStalls(
  overdue: Array<{
    automationId: string;
    name: string;
    people: number;
    oldestDue: Date;
  }>,
  now: Date,
): Stall[] {
  return overdue.map((o) => ({
    key: `sequence:${o.automationId}:overdue`,
    kind: "sequence" as const,
    name: o.name,
    problem:
      `${o.people.toLocaleString("en-AU")} ${o.people === 1 ? "person is" : "people are"} overdue for their next step, ` +
      `the longest by ${duration(minutesAgo(o.oldestDue, now))}. Sequences move every 15 minutes, so something has stopped them.`,
    path: `/marketing/automations/${o.automationId}`,
  }));
}

/** Pure: a cron that should be running and isn't. */
export function cronStall(args: {
  label: string;
  action: string;
  lastRun: Date | null;
  maxMinutes: number;
  hasWork: boolean;
  now: Date;
}): Stall | null {
  if (!args.hasWork) return null;
  if (args.lastRun && minutesAgo(args.lastRun, args.now) < args.maxMinutes)
    return null;
  return {
    key: `cron:${args.action}`,
    kind: "cron",
    name: args.label,
    problem: args.lastRun
      ? `It last ran ${duration(minutesAgo(args.lastRun, args.now))} ago and has work waiting. Check the Cron Jobs page in Vercel, and that CRON_SECRET is still set.`
      : `There's no record of it running, and it has work waiting. Check the Cron Jobs page in Vercel, and that CRON_SECRET is set.`,
    path: null,
  };
}

/* ---------------------------------------------------------------- */
/* Gathering and alerting                                            */
/* ---------------------------------------------------------------- */

async function lastRunOf(action: string): Promise<Date | null> {
  const [row] = await repos().audit.list({ action, limit: 1 });
  return row?.createdAt ?? null;
}

/** Campaigns and sequences: run from the campaign cron, every 5 minutes. */
export async function findSendingStalls(
  now: Date = new Date(),
): Promise<Stall[]> {
  const since = new Date(now.getTime() - RECENT_MINUTES * MIN);
  const active = await repos().campaign.list({
    statuses: ["sending", "scheduled"],
  });
  const states: CampaignState[] = [];
  for (const c of active) {
    if (c.status === "scheduled" && (!c.scheduledFor || c.scheduledFor > now))
      continue;
    states.push({
      id: c.id,
      name: c.name,
      status: c.status,
      startedAt: c.startedAt,
      scheduledFor: c.scheduledFor,
      updatedAt: c.updatedAt,
      activity: await repos().campaign.sendActivity(c.id, since),
    });
  }

  const live = await repos().automation.list({ statuses: ["live"] });
  const liveById = new Map(live.map((a) => [a.id, a]));
  const late = await repos().automation.dueRuns(
    new Date(now.getTime() - SEQUENCE_STALL_MINUTES * MIN),
    500,
  );
  const byFlow = new Map<
    string,
    { automationId: string; name: string; people: number; oldestDue: Date }
  >();
  for (const run of late) {
    const flow = liveById.get(run.automationId);
    if (!flow || !run.nextRunAt) continue;
    const g = byFlow.get(flow.id) ?? {
      automationId: flow.id,
      name: flow.name,
      people: 0,
      oldestDue: run.nextRunAt,
    };
    g.people += 1;
    if (run.nextRunAt < g.oldestDue) g.oldestDue = run.nextRunAt;
    byFlow.set(flow.id, g);
  }

  const stalls = [
    ...campaignStalls(states, now),
    ...sequenceStalls([...byFlow.values()], now),
  ];
  /* The sequence cron, watched from here. */
  const seqCron = cronStall({
    label: "The sequence job",
    action: "cron.automations.run",
    lastRun: await lastRunOf("cron.automations.run"),
    maxMinutes: SEQUENCE_STALL_MINUTES,
    hasWork: live.length > 0,
    now,
  });
  if (seqCron) stalls.push(seqCron);
  return stalls;
}

/** The campaign cron, watched from the sequence cron. */
export async function findCampaignCronStall(
  now: Date = new Date(),
): Promise<Stall[]> {
  const active = await repos().campaign.list({
    statuses: ["sending", "scheduled"],
  });
  const hasWork = active.some(
    (c) =>
      c.status === "sending" ||
      (c.scheduledFor !== null && c.scheduledFor <= now),
  );
  const stall = cronStall({
    label: "The campaign sending job",
    action: "cron.campaigns.run",
    lastRun: await lastRunOf("cron.campaigns.run"),
    maxMinutes: CAMPAIGN_STALL_MINUTES,
    hasWork,
    now,
  });
  return stall ? [stall] : [];
}

/** Stalls not already alerted in the last REALERT_HOURS. */
export async function freshStalls(
  stalls: Stall[],
  now: Date = new Date(),
): Promise<Stall[]> {
  if (stalls.length === 0) return [];
  const cutoff = now.getTime() - REALERT_HOURS * 3_600_000;
  const recent = new Set(
    (await repos().audit.list({ action: ALERT_ACTION, limit: 200 }))
      .filter((r) => r.createdAt.getTime() >= cutoff)
      .map((r) => String((r.meta as { key?: string } | null)?.key ?? "")),
  );
  return stalls.filter((s) => !recent.has(s.key));
}

export function alertMessage(
  stalls: Stall[],
  base: string,
): { subject: string; lines: string[]; url: string } {
  const one = stalls.length === 1 ? stalls[0] : null;
  const subject = one
    ? `Mailflow: "${one.name}" has stopped sending`
    : `Mailflow: ${stalls.length} things have stopped sending`;
  const lines = stalls.map((s) => `${s.name}: ${s.problem}`);
  lines.push(
    "Nothing extra has been sent to anyone. This alert repeats every 6 hours while the problem lasts.",
  );
  const url = `${base}${one?.path ?? "/marketing"}`;
  return { subject, lines, url };
}

/** Email every admin and post to Teams. Never throws. */
export async function sendStallAlert(
  stalls: Stall[],
): Promise<{ emailed: number; teams: boolean }> {
  const base = portalBaseUrl();
  const { subject, lines, url } = alertMessage(stalls, base);
  let emailed = 0;
  const admins = await approvers().catch(() => []);
  for (const admin of admins) {
    const { html, text } = approvalEmail({
      greeting: `Hi ${admin.name.split(" ")[0]},`,
      lines,
      button: "Open Mailflow",
      url,
      signOff: "Mailflow's sending watch",
    });
    try {
      /* From each admin's own mailbox to themselves: the one sender we
         know is allowed to reach them. */
      await sendMimeViaGraph({
        fromEmail: admin.email,
        fromName: "Mailflow",
        to: admin.email,
        subject,
        html,
        text,
      });
      emailed += 1;
    } catch (err) {
      console.error("[stall-watch] alert email failed", err);
    }
  }

  let teams = false;
  const hook = process.env.MAILFLOW_ALERT_TEAMS_WEBHOOK;
  if (hook) {
    try {
      /* A Teams Workflows "post to a channel when a webhook request is
         received" link takes an Adaptive Card. */
      const res = await fetch(hook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "message",
          attachments: [
            {
              contentType: "application/vnd.microsoft.card.adaptive",
              content: {
                type: "AdaptiveCard",
                $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
                version: "1.4",
                body: [
                  {
                    type: "TextBlock",
                    text: subject,
                    weight: "Bolder",
                    size: "Medium",
                    wrap: true,
                  },
                  ...lines.map((l) => ({
                    type: "TextBlock",
                    text: l,
                    wrap: true,
                  })),
                ],
                actions: [
                  { type: "Action.OpenUrl", title: "Open Mailflow", url },
                ],
              },
            },
          ],
        }),
        signal: AbortSignal.timeout(10_000),
      });
      teams = res.ok;
    } catch (err) {
      console.error("[stall-watch] Teams post failed", err);
    }
  }
  return { emailed, teams };
}

/**
 * Find, dedupe, alert, record. Never throws: a broken watch must not
 * take the cron it rides on down with it.
 */
export async function watchAndAlert(
  find: () => Promise<Stall[]>,
  now: Date = new Date(),
): Promise<{ stalls: number; alerted: number }> {
  try {
    const stalls = await find();
    const fresh = await freshStalls(stalls, now);
    if (fresh.length > 0) {
      const sent = await sendStallAlert(fresh);
      for (const s of fresh) {
        await repos().audit.insert({
          actorType: "system",
          actorId: "stall-watch",
          action: ALERT_ACTION,
          dealId: null,
          meta: {
            key: s.key,
            kind: s.kind,
            name: s.name,
            problem: s.problem,
            ...sent,
          },
          ipAddress: null,
          userAgent: null,
        });
      }
    }
    return { stalls: stalls.length, alerted: fresh.length };
  } catch (err) {
    console.error("[stall-watch] failed", err);
    return { stalls: 0, alerted: 0 };
  }
}
