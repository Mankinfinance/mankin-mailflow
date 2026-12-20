/**
 * Everything the campaign report says beyond the raw counts: how far
 * the send has got, what people did and when, how it compares with the
 * firm's earlier campaigns, and what to make of it.
 *
 * The insights are rules, not a model. Each one states the fact it
 * rests on, and each stays quiet until there is enough data to bear
 * it: a broker reading "Gmail opened at 11%" acts on it, so it must not
 * be said about nine people.
 *
 * Pure module: recipient rows in, report out.
 */

import { MIN_FOR_RATE } from "./domains";

const AU_TZ = "Australia/Sydney";

/**
 * Opens this soon after sending were almost certainly made by a
 * machine: Apple Mail Privacy Protection, and corporate filters that
 * open every message to scan its links, fetch the tracking image the
 * moment mail arrives. A person rarely opens within two minutes.
 */
export const AUTO_OPEN_SECONDS = 120;

/** Before this many hours after the last email went out, results are
 *  still moving and the insights say so. */
export const SETTLED_AFTER_HOURS = 48;

export interface ReportRecipient {
  email: string;
  status: string;
  sourceKind: string;
  fields: Record<string, string> | null;
  sentAt: Date | null;
  openedAt: Date | null;
  clickedAt: Date | null;
  unsubscribedAt: Date | null;
  /** From the hourly reply pass; absent in older data. */
  repliedAt?: Date | null;
  replySnippet?: string | null;
}

export interface PastCampaign {
  id: string;
  name: string;
  startedAt: Date | null;
  sent: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
}

/* ---------------------------------------------------------------- */
/* Progress                                                          */
/* ---------------------------------------------------------------- */

export interface Progress {
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  /** Waiting to go, including any batch in flight. */
  pending: number;
  /** Emails per cron run. */
  batchSize: number;
  minutesPerBatch: number;
  /** Null when nothing is left. */
  minutesLeft: number | null;
  /** When the last batch should go, as an ISO string; null when done. */
  finishAt: string | null;
  /** Minutes since the last email went out while some still wait; null
   *  when nothing has gone yet or nothing is waiting. */
  idleMinutes: number | null;
  done: boolean;
}

export function buildProgress(args: {
  recipients: ReportRecipient[];
  batchSize: number;
  minutesPerBatch?: number;
  now?: Date;
}): Progress {
  const count = (s: string) => args.recipients.filter((r) => r.status === s).length;
  const pending = count("pending") + count("sending") + count("holdback");
  const minutesPerBatch = args.minutesPerBatch ?? 5;
  const batchSize = Math.max(1, args.batchSize);
  return {
    total: args.recipients.length,
    sent: count("sent"),
    failed: count("failed"),
    skipped: count("skipped"),
    pending,
    batchSize,
    minutesPerBatch,
    minutesLeft: pending > 0 ? Math.ceil(pending / batchSize) * minutesPerBatch : null,
    finishAt:
      pending > 0
        ? new Date((args.now ?? new Date()).getTime() + Math.ceil(pending / batchSize) * minutesPerBatch * 60_000).toISOString()
        : null,
    idleMinutes: (() => {
      if (pending === 0) return null;
      const last = args.recipients.reduce((m, r) => Math.max(m, r.sentAt?.getTime() ?? 0), 0);
      return last ? Math.floor(((args.now ?? new Date()).getTime() - last) / 60_000) : null;
    })(),
    done: pending === 0,
  };
}

/* ---------------------------------------------------------------- */
/* Funnel                                                            */
/* ---------------------------------------------------------------- */

export interface Funnel {
  delivered: number;
  opened: number;
  /** Opens a machine most likely made (see AUTO_OPEN_SECONDS). */
  autoOpened: number;
  /** Opened, less those, or anyone who clicked (a click is a person). */
  humanOpened: number;
  clicked: number;
  /** Wrote back (automatic replies don't count). */
  replied: number;
  unsubscribed: number;
  openRate: number | null;
  humanOpenRate: number | null;
  clickRate: number | null;
  /** Of the people who opened, the share who clicked. */
  clickToOpen: number | null;
  unsubscribeRate: number | null;
}

function rate(part: number, whole: number): number | null {
  return whole > 0 ? (part / whole) * 100 : null;
}

function isAutoOpen(r: ReportRecipient): boolean {
  if (!r.openedAt || !r.sentAt || r.clickedAt || r.repliedAt) return false;
  return (r.openedAt.getTime() - r.sentAt.getTime()) / 1000 <= AUTO_OPEN_SECONDS;
}

export function buildFunnel(recipients: ReportRecipient[]): Funnel {
  const sent = recipients.filter((r) => r.status === "sent");
  /* A click or a reply means they read it, even if the open went
     unrecorded (images off). */
  const opened = sent.filter((r) => r.openedAt || r.clickedAt || r.repliedAt).length;
  const autoOpened = sent.filter(isAutoOpen).length;
  const clicked = sent.filter((r) => r.clickedAt).length;
  const unsubscribed = sent.filter((r) => r.unsubscribedAt).length;
  const replied = sent.filter((r) => r.repliedAt).length;
  const humanOpened = opened - autoOpened;
  return {
    delivered: sent.length,
    opened,
    autoOpened,
    humanOpened,
    clicked,
    replied,
    unsubscribed,
    openRate: rate(opened, sent.length),
    humanOpenRate: rate(humanOpened, sent.length),
    clickRate: rate(clicked, sent.length),
    clickToOpen: rate(clicked, opened),
    unsubscribeRate: rate(unsubscribed, sent.length),
  };
}

/* ---------------------------------------------------------------- */
/* Timing                                                            */
/* ---------------------------------------------------------------- */

export const OPEN_DELAY_BUCKETS = [
  { label: "Under 2 min", maxMinutes: 2 },
  { label: "2 to 60 min", maxMinutes: 60 },
  { label: "1 to 6 hours", maxMinutes: 6 * 60 },
  { label: "6 to 24 hours", maxMinutes: 24 * 60 },
  { label: "1 to 3 days", maxMinutes: 72 * 60 },
  { label: "Later", maxMinutes: Infinity },
] as const;

export interface OpenDelay {
  buckets: Array<{ label: string; opens: number }>;
  /** Median minutes from delivery to a person opening, machine opens
   *  left out. Null under MIN_FOR_RATE. */
  medianMinutes: number | null;
}

export function buildOpenDelay(recipients: ReportRecipient[]): OpenDelay {
  const counts = OPEN_DELAY_BUCKETS.map(() => 0);
  const human: number[] = [];
  for (const r of recipients) {
    if (r.status !== "sent" || !r.openedAt || !r.sentAt) continue;
    const minutes = Math.max(0, (r.openedAt.getTime() - r.sentAt.getTime()) / 60_000);
    const i = OPEN_DELAY_BUCKETS.findIndex((b) => minutes < b.maxMinutes);
    counts[i === -1 ? counts.length - 1 : i] += 1;
    if (!isAutoOpen(r)) human.push(minutes);
  }
  human.sort((a, b) => a - b);
  const medianMinutes =
    human.length >= MIN_FOR_RATE
      ? human.length % 2
        ? human[(human.length - 1) / 2]
        : (human[human.length / 2 - 1] + human[human.length / 2]) / 2
      : null;
  return {
    buckets: OPEN_DELAY_BUCKETS.map((b, i) => ({ label: b.label, opens: counts[i] })),
    medianMinutes,
  };
}

const HOUR_FMT = new Intl.DateTimeFormat("en-AU", {
  timeZone: AU_TZ,
  hour: "numeric",
  hourCycle: "h23",
});

export function sydneyHour(at: Date): number {
  return Number(HOUR_FMT.format(at)) % 24;
}

export interface HourRow {
  /** 0 to 23, Sydney time. */
  hour: number;
  /** People opening for the first time in this hour (machine opens left out). */
  opens: number;
  clicks: number;
}

export function buildHourOfDay(recipients: ReportRecipient[]): HourRow[] {
  const rows: HourRow[] = Array.from({ length: 24 }, (_, hour) => ({ hour, opens: 0, clicks: 0 }));
  for (const r of recipients) {
    if (r.status !== "sent") continue;
    if (r.openedAt && !isAutoOpen(r)) rows[sydneyHour(r.openedAt)].opens += 1;
    if (r.clickedAt) rows[sydneyHour(r.clickedAt)].clicks += 1;
  }
  return rows;
}

export function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${hour < 12 ? "am" : "pm"}`;
}

/* ---------------------------------------------------------------- */
/* Segments                                                          */
/* ---------------------------------------------------------------- */

export interface SegmentRow {
  label: string;
  sent: number;
  opened: number;
  clicked: number;
  /** Null under MIN_FOR_RATE. */
  openRate: number | null;
  clickRate: number | null;
}

const SOURCE_LABELS: Record<string, string> = {
  settlements: "Settled clients",
  deals: "Pipeline",
  contacts: "Your own list",
};

function segmentBy(
  recipients: ReportRecipient[],
  keyOf: (r: ReportRecipient) => string | null,
): SegmentRow[] {
  const acc = new Map<string, { sent: number; opened: number; clicked: number }>();
  for (const r of recipients) {
    if (r.status !== "sent") continue;
    const key = keyOf(r);
    if (!key) continue;
    const row = acc.get(key) ?? { sent: 0, opened: 0, clicked: 0 };
    row.sent += 1;
    if (r.openedAt || r.clickedAt) row.opened += 1;
    if (r.clickedAt) row.clicked += 1;
    acc.set(key, row);
  }
  return [...acc.entries()]
    .map(([label, v]) => ({
      label,
      ...v,
      openRate: v.sent >= MIN_FOR_RATE ? (v.opened / v.sent) * 100 : null,
      clickRate: v.sent >= MIN_FOR_RATE ? (v.clicked / v.sent) * 100 : null,
    }))
    .sort((a, b) => b.sent - a.sent);
}

export function buildSourceSegments(recipients: ReportRecipient[]): SegmentRow[] {
  return segmentBy(recipients, (r) => SOURCE_LABELS[r.sourceKind] ?? null);
}

/** By lender, largest eight; the rest as "Other lenders". */
export function buildLenderSegments(recipients: ReportRecipient[]): SegmentRow[] {
  const rows = segmentBy(recipients, (r) => r.fields?.lender?.trim() || null);
  if (rows.length <= 8) return rows;
  const top = rows.slice(0, 7);
  const rest = rows.slice(7).reduce(
    (a, r) => ({ sent: a.sent + r.sent, opened: a.opened + r.opened, clicked: a.clicked + r.clicked }),
    { sent: 0, opened: 0, clicked: 0 },
  );
  return [
    ...top,
    {
      label: "Other lenders",
      ...rest,
      openRate: rest.sent >= MIN_FOR_RATE ? (rest.opened / rest.sent) * 100 : null,
      clickRate: rest.sent >= MIN_FOR_RATE ? (rest.clicked / rest.sent) * 100 : null,
    },
  ];
}

/* ---------------------------------------------------------------- */
/* Comparison with earlier campaigns                                  */
/* ---------------------------------------------------------------- */

/** Campaigns smaller than this say too little to average in. */
export const MIN_SENT_TO_COMPARE = 50;

export interface ComparisonRow {
  metric: "open" | "click" | "clickToOpen" | "unsubscribe";
  label: string;
  thisCampaign: number | null;
  average: number | null;
  /** Higher is better for every metric but unsubscribes. */
  higherIsBetter: boolean;
}

export interface Comparison {
  rows: ComparisonRow[];
  /** How many earlier campaigns the averages draw on. */
  basedOn: number;
  best: { name: string; clickRate: number } | null;
}

export function buildComparison(funnel: Funnel, past: PastCampaign[]): Comparison {
  const usable = past.filter((p) => p.sent >= MIN_SENT_TO_COMPARE);
  const avg = (f: (p: PastCampaign) => number | null): number | null => {
    const vals = usable.map(f).filter((v): v is number => v !== null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const best = usable
    .map((p) => ({ name: p.name, clickRate: (p.clicked / p.sent) * 100 }))
    .sort((a, b) => b.clickRate - a.clickRate)[0];
  return {
    basedOn: usable.length,
    best: best ?? null,
    rows: [
      { metric: "open", label: "Opened", thisCampaign: funnel.openRate, average: avg((p) => rate(p.opened, p.sent)), higherIsBetter: true },
      { metric: "click", label: "Clicked", thisCampaign: funnel.clickRate, average: avg((p) => rate(p.clicked, p.sent)), higherIsBetter: true },
      { metric: "clickToOpen", label: "Clicked, of those who opened", thisCampaign: funnel.clickToOpen, average: avg((p) => rate(p.clicked, p.opened)), higherIsBetter: true },
      { metric: "unsubscribe", label: "Unsubscribed", thisCampaign: funnel.unsubscribeRate, average: avg((p) => rate(p.unsubscribed, p.sent)), higherIsBetter: false },
    ],
  };
}

/* ---------------------------------------------------------------- */
/* Insights                                                          */
/* ---------------------------------------------------------------- */

export type InsightTone = "good" | "watch" | "problem" | "info";

export interface Insight {
  id: string;
  tone: InsightTone;
  title: string;
  detail: string;
}

const pct = (v: number) => (v >= 10 || v === 0 ? `${Math.round(v)}%` : `${v.toFixed(1)}%`);

export function buildInsights(args: {
  progress: Progress;
  funnel: Funnel;
  delay: OpenDelay;
  hours: HourRow[];
  comparison: Comparison;
  sources: SegmentRow[];
  lenders: SegmentRow[];
  topLink: { label: string; clicks: number; share: number | null } | null;
  /** Hours since the last email went out; null while still sending. */
  hoursSinceLastSend: number | null;
  /** The provider line from describeOutlier, when there is one. */
  providerNote: string | null;
  /** Whether the hourly pass can read replies: false when Microsoft 365
   *  hasn't granted Mail.Read; null when it hasn't run yet. */
  canReadReplies?: boolean | null;
}): Insight[] {
  const { progress, funnel, delay, hours, comparison, sources, lenders, topLink } = args;
  const out: Insight[] = [];
  const enough = funnel.delivered >= MIN_FOR_RATE;

  /* Where the send is up to. */
  if (!progress.done) {
    const h = Math.floor((progress.minutesLeft ?? 0) / 60);
    const m = (progress.minutesLeft ?? 0) % 60;
    out.push({
      id: "sending",
      tone: "info",
      title: `Still sending: ${progress.sent.toLocaleString("en-AU")} of ${progress.total.toLocaleString("en-AU")} out`,
      detail:
        `${progress.pending.toLocaleString("en-AU")} to go, ${progress.batchSize} every ${progress.minutesPerBatch} minutes, ` +
        `so about ${h ? `${h} h ` : ""}${m ? `${m} min` : ""} more. Small batches keep you inside Microsoft 365's ` +
        `sending limit and look like normal mail to Gmail and Outlook. Judge the results about two days after ` +
        `the last batch; until then every rate here is still rising.`,
    });
  } else if (args.hoursSinceLastSend !== null && args.hoursSinceLastSend < SETTLED_AFTER_HOURS) {
    out.push({
      id: "early",
      tone: "info",
      title: "Early numbers",
      detail:
        `The last email went out ${Math.max(1, Math.round(args.hoursSinceLastSend))} hours ago. Most opens and clicks ` +
        `arrive within two days, so read these as a first look, not the result.`,
    });
  }

  /* Replies first: few in number, and the people most worth a call. */
  if (funnel.replied > 0) {
    out.push({
      id: "replies",
      tone: "good",
      title: `${funnel.replied.toLocaleString("en-AU")} ${funnel.replied === 1 ? "client" : "clients"} replied`,
      detail:
        `The surest sign an email landed. They're in "Replied" under From inbox to action, with the first words of each ` +
        `reply. Anyone who asked to be removed has already gone on the do-not-market list.`,
    });
  }
  if (args.canReadReplies === false) {
    out.push({
      id: "replies-blocked",
      tone: "watch",
      title: "Replies can't be read yet",
      detail:
        `Mailflow needs Microsoft 365's Mail.Read permission to count replies and to act on replies asking to be ` +
        `removed. An admin grants it in Microsoft Entra, on Mailflow's app registration, alongside Mail.Send.`,
    });
  }

  if (!enough) return out;

  /* Deliverability health: the numbers that decide whether the next
     campaign reaches the inbox at all. */
  const failRate = rate(progress.failed, progress.sent + progress.failed) ?? 0;
  if (failRate >= 2) {
    out.push({
      id: "bounces",
      tone: "problem",
      title: `${pct(failRate)} of addresses bounced`,
      detail:
        `${progress.failed} addresses were rejected. Above 2% Gmail and Outlook start to treat a sender as careless with ` +
        `its list. They are added to the do-not-market register overnight; before the next send, check where the old ` +
        `addresses came from.`,
    });
  }
  if (funnel.unsubscribeRate !== null) {
    const u = funnel.unsubscribeRate;
    if (u >= 0.5) {
      out.push({
        id: "unsubs",
        tone: "problem",
        title: `${pct(u)} unsubscribed`,
        detail:
          `That is high: above about 0.5% a list is being mailed more often, or more broadly, than it wants. ` +
          `Narrow the audience next time (the engagement filter can leave out people who haven't opened in months).`,
      });
    } else if (funnel.unsubscribed > 0) {
      out.push({
        id: "unsubs",
        tone: "good",
        title: `Only ${funnel.unsubscribed} unsubscribed (${pct(u)})`,
        detail: `Comfortably under the 0.5% where a list starts to push back. Your clients are happy to hear from you.`,
      });
    }
  }

  /* Opens, honestly counted. */
  if (funnel.autoOpened > 0 && funnel.opened > 0) {
    const share = (funnel.autoOpened / funnel.opened) * 100;
    if (share >= 15) {
      out.push({
        id: "auto-opens",
        tone: "info",
        title: `${pct(share)} of opens were probably automatic`,
        detail:
          `${funnel.autoOpened} "opens" happened within two minutes of delivery, which is Apple Mail and work email ` +
          `filters loading the email, not people reading it. Counting only the rest, about ` +
          `${pct(funnel.humanOpenRate ?? 0)} of clients opened. Clicks are the number to trust.`,
      });
    }
  }

  /* Clicks: what people did. */
  if (funnel.clickRate !== null) {
    const click = comparison.rows.find((r) => r.metric === "click");
    if (click?.average != null && click.average > 0 && comparison.basedOn >= 2) {
      const ratio = funnel.clickRate / click.average;
      if (ratio >= 1.25 || ratio <= 0.8) {
        out.push({
          id: "vs-past",
          tone: ratio >= 1.25 ? "good" : "watch",
          title:
            ratio >= 1.25
              ? `${ratio.toFixed(1)}× your usual click rate`
              : `Clicks are ${Math.round((1 - ratio) * 100)}% below your usual`,
          detail:
            `${pct(funnel.clickRate)} clicked, against ${pct(click.average)} across your last ${comparison.basedOn} campaigns. ` +
            (ratio >= 1.25
              ? `Whatever this one did (the subject, the offer, the timing) is worth repeating.`
              : `Compare the subject line and the first paragraph with ${comparison.best ? `"${comparison.best.name}"` : "your best campaign"}, which drew the most clicks.`),
        });
      }
    }
    if (funnel.clickToOpen !== null && funnel.opened >= MIN_FOR_RATE) {
      const cto = funnel.clickToOpen;
      out.push({
        id: "click-to-open",
        tone: cto >= 10 ? "good" : cto >= 5 ? "info" : "watch",
        title: `${pct(cto)} of readers clicked something`,
        detail:
          cto >= 10
            ? `Strong. The people who opened found something worth acting on.`
            : cto >= 5
              ? `Typical for a newsletter-style email. One clear button near the top usually lifts this more than more links do.`
              : `People opened but few acted. Put the one thing you want them to do in a button in the first few lines, and cut the other links.`,
      });
    }
  }

  if (topLink && topLink.share !== null && topLink.clicks >= 3) {
    out.push({
      id: "top-link",
      tone: "info",
      title: `"${topLink.label}" drew ${pct(topLink.share)} of clicks`,
      detail:
        topLink.share >= 50
          ? `It's what this audience came for. Lead with it in the next email, and put it in the subject line if you can.`
          : `The clicks were spread across several links, so no single offer stood out. That's fine for an update; for a campaign with a goal, give it one link.`,
    });
  }

  /* When to send next time. */
  const totalHumanOpens = hours.reduce((a, h) => a + h.opens, 0);
  if (totalHumanOpens >= 30) {
    let bestStart = 0;
    let bestSum = -1;
    for (let h = 0; h < 24; h++) {
      const sum = hours[h].opens + hours[(h + 1) % 24].opens + 2 * (hours[h].clicks + hours[(h + 1) % 24].clicks);
      // On a tie, the window that starts with the busier hour.
      if (sum > bestSum || (sum === bestSum && hours[h].opens > hours[bestStart].opens)) {
        bestSum = sum;
        bestStart = h;
      }
    }
    const windowOpens = hours[bestStart].opens + hours[(bestStart + 1) % 24].opens;
    out.push({
      id: "best-hour",
      tone: "info",
      title: `Most active between ${hourLabel(bestStart)} and ${hourLabel((bestStart + 2) % 24)}`,
      detail:
        `${pct((windowOpens / totalHumanOpens) * 100)} of people who opened did so in those two hours (Sydney time). ` +
        `Schedule the next campaign to land just before ${hourLabel(bestStart)}, so it's at the top of the inbox when they look.`,
    });
  }
  if (delay.medianMinutes !== null) {
    const m = delay.medianMinutes;
    out.push({
      id: "speed",
      tone: "info",
      title: `Half of readers opened within ${m < 90 ? `${Math.round(m)} minutes` : `${Math.round(m / 60)} hours`}`,
      detail:
        m < 180
          ? `Your clients read quickly. Anything time-sensitive (a rate change, a deadline) can go out the same day it matters.`
          : `Your clients read at their own pace. Give time-sensitive news a few days' notice.`,
    });
  }

  /* Who responded. */
  const readable = (rows: SegmentRow[]) => rows.filter((r) => r.clickRate !== null && r.openRate !== null);
  const src = readable(sources);
  if (src.length >= 2) {
    const sorted = [...src].sort((a, b) => (b.openRate ?? 0) - (a.openRate ?? 0));
    const top = sorted[0];
    const bottom = sorted[sorted.length - 1];
    if ((top.openRate ?? 0) - (bottom.openRate ?? 0) >= 8) {
      out.push({
        id: "sources",
        tone: "info",
        title: `${top.label} opened most (${pct(top.openRate ?? 0)})`,
        detail:
          `Against ${pct(bottom.openRate ?? 0)} for ${bottom.label.toLowerCase()}. ` +
          `Write the next one with ${top.label.toLowerCase()} in mind, or give ${bottom.label.toLowerCase()} a version of their own.`,
      });
    }
  }
  const lend = readable(lenders).filter((r) => r.label !== "Other lenders");
  if (lend.length >= 2 && funnel.clickRate !== null) {
    const top = [...lend].sort((a, b) => (b.clickRate ?? 0) - (a.clickRate ?? 0))[0];
    if ((top.clickRate ?? 0) >= Math.max(2, funnel.clickRate * 1.5)) {
      out.push({
        id: "lender",
        tone: "good",
        title: `${top.label} clients clicked most (${pct(top.clickRate ?? 0)})`,
        detail:
          `Against ${pct(funnel.clickRate)} overall, across ${top.sent} ${top.label} clients. Worth a rate review campaign just for them.`,
      });
    }
  }

  if (args.providerNote) {
    out.push({ id: "provider", tone: "watch", title: "One mail provider is opening less", detail: args.providerNote });
  }

  /* What to do next. */
  const warm = funnel.opened - funnel.clicked;
  const cold = funnel.delivered - funnel.opened;
  if (progress.done && args.hoursSinceLastSend !== null && args.hoursSinceLastSend >= 24 && cold >= MIN_FOR_RATE) {
    out.push({
      id: "follow-up",
      tone: "info",
      title: `${cold.toLocaleString("en-AU")} people haven't opened it`,
      detail:
        `A second send to just them, three to five days on with a new subject line, typically reaches a fifth to a third ` +
        `of them again. Use "Follow up with the ones who did not open" below. ${warm > 0 ? `${warm.toLocaleString("en-AU")} more opened but didn't click: they're warm, and a personal note from you lands better than another campaign.` : ""}`.trim(),
    });
  }

  return out;
}

/* ---------------------------------------------------------------- */
/* Who did what                                                      */
/* ---------------------------------------------------------------- */

/** One recipient, as the "who" lists show them. Dates are ISO strings
 *  so the list can cross to the browser. */
export interface ReportPerson {
  email: string;
  name: string;
  status: string;
  source: string;
  sentAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  unsubscribedAt: string | null;
  repliedAt: string | null;
  /** The first words of their reply. */
  replySnippet: string | null;
  /** Opened within two minutes of delivery and never clicked. */
  autoOpen: boolean;
  /** Why it didn't send, or why they unsubscribed when they said. */
  note: string | null;
}

export const PEOPLE_FILTERS = [
  { id: "delivered", label: "Delivered" },
  { id: "opened", label: "Opened" },
  { id: "clicked", label: "Clicked" },
  { id: "replied", label: "Replied" },
  { id: "unsubscribed", label: "Unsubscribed" },
  { id: "not-opened", label: "Didn't open" },
  { id: "opened-not-clicked", label: "Opened, didn't click" },
  { id: "not-sent", label: "Didn't send" },
] as const;

export type PeopleFilter = (typeof PEOPLE_FILTERS)[number]["id"];

const FEEDBACK_LABELS: Record<string, string> = {
  "too-many": "Too many emails",
  "not-relevant": "Not relevant to them",
  "done-with-loan": "Finished with their loan",
  "never-signed-up": "Says they never signed up",
  other: "Other",
};

export function toReportPeople(
  recipients: Array<ReportRecipient & { name: string; error: string | null; skipReason: string | null }>,
  feedback: Map<string, { feedback: string | null; note: string | null }> = new Map(),
): ReportPerson[] {
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return recipients.map((r) => {
    const fb = feedback.get(r.email.toLowerCase());
    const why = fb?.feedback
      ? [FEEDBACK_LABELS[fb.feedback] ?? fb.feedback, fb.note?.trim()].filter(Boolean).join(": ")
      : null;
    return {
      email: r.email,
      name: r.name,
      status: r.status,
      source: SOURCE_LABELS[r.sourceKind] ?? r.sourceKind,
      sentAt: iso(r.sentAt),
      openedAt: iso(r.openedAt),
      clickedAt: iso(r.clickedAt),
      unsubscribedAt: iso(r.unsubscribedAt),
      repliedAt: iso(r.repliedAt ?? null),
      replySnippet: r.replySnippet ?? null,
      autoOpen: isAutoOpen(r),
      note:
        r.status === "failed"
          ? (r.error ?? "Rejected by the mail server")
          : r.status === "skipped"
            ? r.skipReason === "topic"
              ? "Turned this topic off"
              : "On the do-not-market list"
            : r.unsubscribedAt
              ? why
              : null,
    };
  });
}

export function filterPeople(people: ReportPerson[], filter: PeopleFilter): ReportPerson[] {
  const sent = (p: ReportPerson) => p.status === "sent";
  const opened = (p: ReportPerson) => Boolean(p.openedAt || p.clickedAt || p.repliedAt);
  const pick: Record<PeopleFilter, (p: ReportPerson) => boolean> = {
    delivered: sent,
    opened: (p) => sent(p) && opened(p),
    clicked: (p) => sent(p) && Boolean(p.clickedAt),
    replied: (p) => sent(p) && Boolean(p.repliedAt),
    unsubscribed: (p) => sent(p) && Boolean(p.unsubscribedAt),
    "not-opened": (p) => sent(p) && !opened(p),
    "opened-not-clicked": (p) => sent(p) && opened(p) && !p.clickedAt,
    "not-sent": (p) => p.status === "failed" || p.status === "skipped",
  };
  /* Most recent action first: the newest unsubscribe, the latest click. */
  const when = (p: ReportPerson): string =>
    (filter === "unsubscribed"
      ? p.unsubscribedAt
      : filter === "clicked"
        ? p.clickedAt
        : filter === "replied"
          ? p.repliedAt
        : filter === "opened" || filter === "opened-not-clicked"
          ? p.openedAt
          : p.sentAt) ?? "";
  return people.filter(pick[filter]).sort((a, b) => when(b).localeCompare(when(a)) || a.name.localeCompare(b.name));
}
