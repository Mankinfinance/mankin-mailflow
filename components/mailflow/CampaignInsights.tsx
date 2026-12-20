"use client";

import * as React from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { Card, Eyebrow } from "./MailflowPage";
import type {
  Comparison,
  Funnel,
  HourRow,
  Insight,
  OpenDelay,
  Progress,
  SegmentRow,
} from "@/lib/campaigns/report";
import {
  filterPeople,
  hourLabel,
  type PeopleFilter,
  type ReportPerson,
} from "@/lib/campaigns/report";
import { PeopleDialog } from "./CampaignPeople";

/**
 * The campaign report's charts and insights.
 *
 * Opens and clicks both count people, so wherever they share a chart
 * they share one axis. Opens are series 1 and clicks series 2 here, as
 * in the 72-hour curve above, so a colour means the same thing
 * everywhere on the page. Every chart has a hover readout, and every
 * number a reader might want is also written out in text.
 */

const OPENS = "var(--color-series-1)";
const CLICKS = "var(--color-series-2)";

const fmt = (n: number) => n.toLocaleString("en-AU");
const pct = (v: number | null) =>
  v === null
    ? "–"
    : v >= 10 || v === 0
      ? `${Math.round(v)}%`
      : `${v.toFixed(1)}%`;

/* ---------------------------------------------------------------- */

export function SendProgress({ progress }: { progress: Progress }) {
  if (progress.done || progress.total === 0) return null;
  const done = progress.sent + progress.failed + progress.skipped;
  const share = (done / progress.total) * 100;
  const h = Math.floor((progress.minutesLeft ?? 0) / 60);
  const m = (progress.minutesLeft ?? 0) % 60;
  const finish = new Date(progress.finishAt ?? 0).toLocaleTimeString("en-AU", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Australia/Sydney",
  });
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <Eyebrow>Sending</Eyebrow>
        <span className="text-[11.5px] text-ink-mute">
          about {h ? `${h} h ` : ""}
          {m ? `${m} min` : ""} to go, done around {finish}
        </span>
      </div>
      <div
        className="h-2.5 w-full overflow-hidden rounded-full"
        style={{ backgroundColor: "var(--color-grid)" }}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={done}
        aria-label="Emails sent so far"
      >
        <div
          className="h-full rounded-full transition-[width] duration-700"
          style={{
            width: `${Math.max(1, share)}%`,
            backgroundColor: "var(--color-state-sending-ink)",
          }}
        />
      </div>
      <p className="mt-2 text-[11.5px] text-ink-mute">
        <strong className="text-ink">{fmt(progress.sent)}</strong> of{" "}
        {fmt(progress.total)} sent
        {progress.failed > 0 ? `, ${fmt(progress.failed)} failed` : ""}
        {progress.skipped > 0 ? `, ${fmt(progress.skipped)} skipped` : ""}.{" "}
        {progress.batchSize} go every {progress.minutesPerBatch} minutes, which
        keeps your mailbox inside Microsoft 365&rsquo;s limit and reads as
        normal mail to Gmail and Outlook.
      </p>
      {progress.idleMinutes !== null && progress.idleMinutes >= 15 && (
        <p
          className="mt-2.5 flex items-start gap-2 rounded-md px-2.5 py-2 text-[12px] leading-relaxed"
          style={{
            backgroundColor: "var(--color-warn-soft)",
            color: "var(--color-warn-ink)",
          }}
          role="alert"
        >
          <TriangleAlert size={14} className="mt-0.5 shrink-0" />
          <span>
            Nothing has gone out for {progress.idleMinutes} minutes, though a
            batch should go every {progress.minutesPerBatch}. Mailflow emails
            the admins when this happens. Nobody will get it twice: the waiting
            emails go out once sending resumes.
          </span>
        </p>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------- */

const TONES: Record<
  Insight["tone"],
  { icon: typeof Info; colour: string; bg: string }
> = {
  good: {
    icon: CircleCheck,
    colour: "var(--color-ok)",
    bg: "var(--color-ok-soft)",
  },
  watch: {
    icon: TriangleAlert,
    colour: "var(--color-warn-ink)",
    bg: "var(--color-warn-soft)",
  },
  problem: {
    icon: CircleAlert,
    colour: "var(--color-danger)",
    bg: "var(--color-danger-soft)",
  },
  info: {
    icon: Info,
    colour: "var(--color-series-1)",
    bg: "var(--color-brand-soft)",
  },
};
const TONE_LABEL: Record<Insight["tone"], string> = {
  good: "Going well",
  watch: "Worth a look",
  problem: "Needs attention",
  info: "Note",
};

export function InsightList({ insights }: { insights: Insight[] }) {
  if (insights.length === 0) return null;
  return (
    <Card>
      <Eyebrow>What this tells you</Eyebrow>
      <ul className="mt-2.5 space-y-2.5">
        {insights.map((i) => {
          const t = TONES[i.tone];
          const Icon = t.icon;
          return (
            <li key={i.id} className="flex gap-2.5">
              <span
                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                style={{ backgroundColor: t.bg, color: t.colour }}
                title={TONE_LABEL[i.tone]}
              >
                <Icon
                  size={13}
                  strokeWidth={2}
                  aria-label={TONE_LABEL[i.tone]}
                />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold leading-snug text-ink">
                  {i.title}
                </p>
                <p className="mt-0.5 text-[12px] leading-relaxed text-ink-mute">
                  {i.detail}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* ---------------------------------------------------------------- */

/** Sent, opened, clicked: each bar a share of those sent. */
export function FunnelChart({
  funnel,
  people,
  campaignName = "",
}: {
  funnel: Funnel;
  /** When given, each row opens the list of who's in it. Left out for
   *  anyone who may not see these clients. */
  people?: ReportPerson[];
  campaignName?: string;
}) {
  const [hover, setHover] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<PeopleFilter | null>(null);
  if (funnel.delivered === 0) return null;
  const FILTER_FOR: Record<string, PeopleFilter> = {
    sent: "delivered",
    opened: "opened",
    clicked: "clicked",
    replied: "replied",
    unsub: "unsubscribed",
  };
  const extra: Array<{ id: PeopleFilter; label: string }> = [
    { id: "not-opened", label: "Didn't open" },
    { id: "opened-not-clicked", label: "Opened, didn't click" },
    { id: "not-sent", label: "Didn't send" },
  ];
  const rows = [
    {
      key: "sent",
      label: "Delivered",
      value: funnel.delivered,
      colour: "var(--color-ink-zero)",
      note: "handed to the mail server",
    },
    {
      key: "opened",
      label: "Opened",
      value: funnel.opened,
      colour: OPENS,
      note:
        funnel.autoOpened > 0
          ? `${fmt(funnel.humanOpened)} by people, ${fmt(funnel.autoOpened)} probably automatic`
          : "at least once",
      split: funnel.autoOpened,
    },
    {
      key: "clicked",
      label: "Clicked",
      value: funnel.clicked,
      colour: CLICKS,
      note: `${pct(funnel.clickToOpen)} of those who opened`,
    },
    {
      key: "replied",
      label: "Replied",
      value: funnel.replied,
      colour: "var(--color-series-4)",
      note: "wrote back (automatic replies left out)",
    },
    {
      key: "unsub",
      label: "Unsubscribed",
      value: funnel.unsubscribed,
      colour: "var(--color-series-3)",
      note: pct(funnel.unsubscribeRate) + " of those delivered",
    },
  ];
  return (
    <Card>
      <Eyebrow>From inbox to action</Eyebrow>
      <div className="mt-3 space-y-2.5">
        {rows.map((r) => {
          const w = (r.value / funnel.delivered) * 100;
          const autoW = r.split ? (r.split / funnel.delivered) * 100 : 0;
          return (
            <div
              key={r.key}
              className={`grid grid-cols-[92px_1fr] items-center gap-3 rounded-md sm:grid-cols-[110px_1fr_190px] ${people ? "-mx-1.5 cursor-pointer px-1.5 py-0.5 hover:bg-paper" : ""}`}
              onMouseEnter={() => setHover(r.key)}
              onMouseLeave={() => setHover(null)}
              onClick={people ? () => setOpen(FILTER_FOR[r.key]) : undefined}
              role={people ? "button" : undefined}
              tabIndex={people ? 0 : undefined}
              onKeyDown={
                people
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setOpen(FILTER_FOR[r.key]);
                      }
                    }
                  : undefined
              }
              aria-label={
                people ? `See who ${r.label.toLowerCase()}` : undefined
              }
            >
              <span
                className={`text-[12px] ${people ? "text-brand underline decoration-dotted underline-offset-2" : "text-ink-soft"}`}
              >
                {r.label}
              </span>
              <div
                className="relative h-5 rounded"
                style={{ backgroundColor: "var(--color-grid)" }}
              >
                <div
                  className="absolute inset-y-0 left-0 rounded-r"
                  style={{
                    width: `${Math.max(w > 0 ? 0.8 : 0, w - autoW)}%`,
                    backgroundColor: r.colour,
                  }}
                />
                {autoW > 0 && (
                  <div
                    className="absolute inset-y-0 rounded-r"
                    style={{
                      left: `calc(${w - autoW}% + 2px)`,
                      width: `calc(${autoW}% - 2px)`,
                      backgroundColor: r.colour,
                      opacity: 0.35,
                      backgroundImage:
                        "repeating-linear-gradient(45deg, transparent 0 3px, rgba(255,255,255,.55) 3px 5px)",
                    }}
                    title="Probably automatic opens"
                  />
                )}
                {hover === r.key && (
                  <span className="absolute -top-7 left-0 z-10 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[11px] text-white shadow">
                    {fmt(r.value)} people · {pct(w)} · {r.note}
                  </span>
                )}
              </div>
              <span className="col-span-2 -mt-1.5 text-[11.5px] text-ink-mute sm:col-span-1 sm:mt-0">
                <strong className="text-ink">{fmt(r.value)}</strong> · {pct(w)}
                <span className="hidden text-ink-faint sm:inline">
                  {" "}
                  {r.key === "opened" && funnel.autoOpened
                    ? "(striped: automatic)"
                    : ""}
                </span>
              </span>
            </div>
          );
        })}
      </div>
      {people && (
        <>
          <div
            className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-3 text-[11.5px]"
            style={{ borderColor: "var(--color-hairline-softer)" }}
          >
            <span className="text-ink-faint">See who:</span>
            {extra.map((x) => {
              const n = filterPeople(people, x.id).length;
              return (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => setOpen(x.id)}
                  className="text-brand underline decoration-dotted underline-offset-2 hover:decoration-solid"
                >
                  {x.label} ({fmt(n)})
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[10.5px] text-ink-faint">
            Click any row to see the people in it.
          </p>
          <PeopleDialog
            people={people}
            filter={open}
            onFilter={setOpen}
            onClose={() => setOpen(null)}
            campaignName={campaignName}
          />
        </>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------- */

/** People opening and clicking, by hour of day in Sydney. */
export function HourChart({ hours }: { hours: HourRow[] }) {
  const [hover, setHover] = React.useState<number | null>(null);
  const total = hours.reduce((a, h) => a + h.opens + h.clicks, 0);
  if (total === 0) return null;
  const W = 960;
  const H = 200;
  const L = 34;
  const B = 172;
  const T = 12;
  const max = niceCeiling(
    Math.max(1, ...hours.map((h) => Math.max(h.opens, h.clicks))),
  );
  const slot = (W - L) / 24;
  const barW = Math.min(14, (slot - 6) / 2);
  const y = (v: number) => B - (v / max) * (B - T);
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  const hv = hover !== null ? hours[hover] : null;
  return (
    <Card>
      <div className="mb-1 flex flex-wrap items-start justify-between gap-3">
        <div>
          <Eyebrow>When people read it</Eyebrow>
          <p className="mt-1 text-[11px] text-ink-mute">
            First opens and clicks by hour of the day, Sydney time. Automatic
            opens left out.
          </p>
        </div>
        <SeriesKey />
      </div>
      <div className="-mx-1 overflow-x-auto px-1">
        <div className="relative min-w-[640px]">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[210px] w-full"
            role="img"
            aria-label="Opens and clicks by hour of day"
            onMouseLeave={() => setHover(null)}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={L}
                  x2={W}
                  y1={y(t)}
                  y2={y(t)}
                  stroke={
                    t === 0 ? "var(--color-grid-baseline)" : "var(--color-grid)"
                  }
                />
                <text
                  x={L - 6}
                  y={y(t) + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="var(--color-axis-label)"
                >
                  {t}
                </text>
              </g>
            ))}
            {hours.map((h, i) => {
              const cx = L + slot * i + slot / 2;
              return (
                <g key={h.hour} onMouseEnter={() => setHover(i)}>
                  <rect
                    x={L + slot * i}
                    y={T}
                    width={slot}
                    height={B - T}
                    fill={hover === i ? "var(--color-grid)" : "transparent"}
                  />
                  {h.opens > 0 && (
                    <rect
                      x={cx - barW - 1}
                      y={y(h.opens)}
                      width={barW}
                      height={B - y(h.opens)}
                      rx={3}
                      fill={OPENS}
                    />
                  )}
                  {h.clicks > 0 && (
                    <rect
                      x={cx + 1}
                      y={y(h.clicks)}
                      width={barW}
                      height={B - y(h.clicks)}
                      rx={3}
                      fill={CLICKS}
                    />
                  )}
                  {i % 3 === 0 && (
                    <text
                      x={cx}
                      y={H - 8}
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--color-axis-label)"
                    >
                      {hourLabel(h.hour)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {hv && (
            <div
              className="pointer-events-none absolute top-0 rounded-md bg-ink px-2 py-1 text-[11px] text-white shadow"
              style={{
                left: `${Math.min(82, ((L + slot * (hover ?? 0)) / W) * 100)}%`,
              }}
            >
              {hourLabel(hv.hour)} to {hourLabel((hv.hour + 1) % 24)}:{" "}
              {fmt(hv.opens)} opened, {fmt(hv.clicks)} clicked
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- */

/** How long people took to open, from the moment it reached them. */
export function OpenDelayChart({ delay }: { delay: OpenDelay }) {
  const [hover, setHover] = React.useState<number | null>(null);
  const total = delay.buckets.reduce((a, b) => a + b.opens, 0);
  if (total === 0) return null;
  const max = Math.max(1, ...delay.buckets.map((b) => b.opens));
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <Eyebrow>How quickly they opened</Eyebrow>
        {delay.medianMinutes !== null && (
          <span className="text-[11.5px] text-ink-mute">
            half of readers within{" "}
            <strong className="text-ink">
              {delay.medianMinutes < 90
                ? `${Math.round(delay.medianMinutes)} min`
                : `${Math.round(delay.medianMinutes / 60)} h`}
            </strong>
          </span>
        )}
      </div>
      <div
        className="flex h-[120px] items-end gap-2"
        onMouseLeave={() => setHover(null)}
      >
        {delay.buckets.map((b, i) => (
          <div
            key={b.label}
            className="relative flex h-full flex-1 flex-col justify-end"
            onMouseEnter={() => setHover(i)}
          >
            {hover === i && (
              <span className="absolute -top-1 left-1/2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[11px] text-white shadow">
                {fmt(b.opens)} · {pct((b.opens / total) * 100)}
              </span>
            )}
            <div
              className="w-full rounded-t"
              style={{
                height: `${Math.max(b.opens ? 2 : 0, (b.opens / max) * 100)}%`,
                backgroundColor: OPENS,
                opacity: i === 0 ? 0.4 : 1,
                backgroundImage:
                  i === 0
                    ? "repeating-linear-gradient(45deg, transparent 0 3px, rgba(255,255,255,.55) 3px 5px)"
                    : undefined,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-2">
        {delay.buckets.map((b, i) => (
          <span
            key={b.label}
            className="flex-1 text-center text-[10.5px] leading-tight text-ink-faint"
          >
            {b.label}
            {i === 0 ? <span className="block">mostly automatic</span> : null}
          </span>
        ))}
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- */

export function ComparisonCard({ comparison }: { comparison: Comparison }) {
  return (
    <Card>
      <Eyebrow>Against your earlier campaigns</Eyebrow>
      {comparison.basedOn === 0 ? (
        <p className="mt-1.5 text-[12px] leading-relaxed text-ink-mute">
          This is your first campaign of 50 or more, so it becomes the baseline.
          From the next one on, each campaign is compared with the average of
          the ones before it.
        </p>
      ) : (
        <>
          <p className="mt-1 mb-3 text-[11px] text-ink-mute">
            Average of your last {comparison.basedOn} campaign
            {comparison.basedOn === 1 ? "" : "s"} of 50 or more.
          </p>
          <div className="space-y-3">
            {comparison.rows.map((r) => {
              if (r.thisCampaign === null) return null;
              const scale =
                Math.max(r.thisCampaign, r.average ?? 0, 0.1) * 1.15;
              const diff =
                r.average !== null ? r.thisCampaign - r.average : null;
              const better =
                diff !== null && (r.higherIsBetter ? diff > 0 : diff < 0);
              return (
                <div key={r.metric}>
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="text-ink-soft">{r.label}</span>
                    <span className="text-ink-mute">
                      <strong className="text-ink">
                        {pct(r.thisCampaign)}
                      </strong>
                      {r.average !== null && (
                        <>
                          {" "}
                          vs {pct(r.average)}{" "}
                          {diff !== null && Math.abs(diff) >= 0.05 && (
                            <span
                              style={{
                                color: better
                                  ? "var(--color-ok)"
                                  : "var(--color-warn-ink)",
                              }}
                            >
                              {diff > 0 ? "▲" : "▼"} {Math.abs(diff).toFixed(1)}{" "}
                              pts
                            </span>
                          )}
                        </>
                      )}
                    </span>
                  </div>
                  <div
                    className="relative h-2 rounded-full"
                    style={{ backgroundColor: "var(--color-grid)" }}
                  >
                    <div
                      className="absolute inset-y-0 left-0 rounded-full"
                      style={{
                        width: `${(r.thisCampaign / scale) * 100}%`,
                        backgroundColor: "var(--color-series-1)",
                      }}
                    />
                    {r.average !== null && (
                      <div
                        className="absolute -top-1 h-4 w-0.5 rounded"
                        style={{
                          left: `${(r.average / scale) * 100}%`,
                          backgroundColor: "var(--color-ink)",
                        }}
                        title={`Your average: ${pct(r.average)}`}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-2.5 text-[10.5px] text-ink-faint">
            Bar: this campaign. Line: your average.
          </p>
        </>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------- */

export function SegmentTable({
  title,
  note,
  rows,
}: {
  title: string;
  note: string;
  rows: SegmentRow[];
}) {
  if (rows.length < 2) return null;
  const scale = Math.max(10, ...rows.map((r) => r.openRate ?? 0));
  return (
    <Card>
      <Eyebrow>{title}</Eyebrow>
      <p className="mt-1 mb-3 text-[11px] text-ink-mute">{note}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-[12px]">
          <thead>
            <tr className="text-left text-[10.5px] uppercase text-ink-faint">
              <th className="pb-1.5 font-semibold">Group</th>
              <th className="pb-1.5 text-right font-semibold">Sent</th>
              <th className="w-[38%] pb-1.5 pl-3 font-semibold">Opened</th>
              <th className="pb-1.5 text-right font-semibold">Clicked</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.label}
                className="border-t"
                style={{ borderColor: "var(--color-hairline-softer)" }}
              >
                <td className="py-1.5 text-ink-soft">{r.label}</td>
                <td className="py-1.5 text-right tabular-nums text-ink-mute">
                  {fmt(r.sent)}
                </td>
                <td className="py-1.5 pl-3">
                  {r.openRate === null ? (
                    <span className="text-[11px] text-ink-faint">
                      {fmt(r.opened)} (too few to rate)
                    </span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div
                        className="h-2 flex-1 rounded-full"
                        style={{ backgroundColor: "var(--color-grid)" }}
                      >
                        <div
                          className="h-2 rounded-full"
                          style={{
                            width: `${(r.openRate / scale) * 100}%`,
                            backgroundColor: OPENS,
                          }}
                        />
                      </div>
                      <span className="w-10 text-right tabular-nums text-ink">
                        {pct(r.openRate)}
                      </span>
                    </div>
                  )}
                </td>
                <td className="py-1.5 text-right tabular-nums text-ink">
                  {r.clickRate === null ? fmt(r.clicked) : pct(r.clickRate)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- */

function SeriesKey() {
  return (
    <div className="flex shrink-0 items-center gap-3">
      {[
        { label: "Opened", colour: OPENS },
        { label: "Clicked", colour: CLICKS },
      ].map((s) => (
        <span
          key={s.label}
          className="flex items-center gap-1.5 text-[11px] text-ink-mute"
        >
          <span
            className="h-2.5 w-2.5 rounded-sm"
            style={{ backgroundColor: s.colour }}
          />
          {s.label}
        </span>
      ))}
    </div>
  );
}

function niceCeiling(v: number): number {
  if (v <= 5) return 5;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * mag >= v) return step * mag;
  }
  return 10 * mag;
}
