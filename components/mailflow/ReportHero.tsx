"use client";

import * as React from "react";
import { CheckCircle2, Lock } from "lucide-react";
import { CountUp } from "./CountUp";

/**
 * The top of a campaign's report: a ring that fills as the send goes
 * out, and the four numbers people look for first, large. Navy like the
 * dashboard banner, so a report reads as the headline, not a table.
 */

const fmt = (n: number) => n.toLocaleString("en-AU");
function pct(part: number, whole: number): string {
  if (!whole) return "0%";
  const v = (part / whole) * 100;
  return v >= 10 || v === 0 ? `${Math.round(v)}%` : `${v.toFixed(1)}%`;
}

export function ReportHero({
  total,
  sent,
  failed,
  skipped,
  opened,
  clicked,
  replied,
  unsubscribed,
  done,
  finishAt,
  sentLabel,
}: {
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  opened: number;
  clicked: number;
  replied: number;
  unsubscribed: number;
  done: boolean;
  /** ISO time the last batch should go, while sending. */
  finishAt: string | null;
  /** "Sent Thursday 18 December" etc., when finished. */
  sentLabel?: string;
}) {
  const handled = sent + failed + skipped;
  const share = total > 0 ? handled / total : 0;
  const R = 52;
  const C = 2 * Math.PI * R;
  const [drawn, setDrawn] = React.useState(0);
  React.useEffect(() => {
    const raf = requestAnimationFrame(() => setDrawn(share));
    return () => cancelAnimationFrame(raf);
  }, [share]);

  const finish = finishAt
    ? new Date(finishAt).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Sydney" })
    : null;

  const metrics = [
    { label: "Opened", value: pct(opened, sent), sub: `${fmt(opened)} people`, colour: "#9fb0ff" },
    { label: "Clicked", value: pct(clicked, sent), sub: `${fmt(clicked)} people`, colour: "#5fd6d0" },
    { label: "Replied", value: fmt(replied), sub: replied === 1 ? "wrote back" : "wrote back", colour: "#e6a8de" },
    { label: "Unsubscribed", value: pct(unsubscribed, sent), sub: `${fmt(unsubscribed)} people`, colour: "#f3cb7d" },
  ];

  return (
    <section className="relative isolate overflow-hidden rounded-[20px] px-5 py-5 text-white shadow-[0_24px_60px_-28px_rgba(16,21,74,0.75)] sm:px-7 sm:py-6">
      <div
        aria-hidden
        className="absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(520px 240px at 100% 0%, rgba(240,194,106,0.22), transparent 70%), radial-gradient(480px 280px at 0% 100%, rgba(116,132,255,0.32), transparent 70%), linear-gradient(135deg, #1a2263 0%, #121852 55%, #0c1040 100%)",
        }}
      />
      <div className="flex flex-col gap-6 lg:flex-row lg:items-center">
        <div className="flex items-center gap-5">
          <div className="relative h-[128px] w-[128px] shrink-0">
            <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" role="img" aria-label={`${Math.round(share * 100)}% sent`}>
              <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="10" />
              <circle
                cx="64"
                cy="64"
                r={R}
                fill="none"
                stroke="url(#mf-ring)"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C * (1 - drawn)}
                style={{ transition: "stroke-dashoffset 1100ms cubic-bezier(0.2, 0.7, 0.2, 1)" }}
              />
              <defs>
                <linearGradient id="mf-ring" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#f3cb7d" />
                  <stop offset="100%" stopColor="#e3ad4b" />
                </linearGradient>
              </defs>
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              {done ? (
                <CheckCircle2 size={22} className="mb-0.5 text-[#f3cb7d]" />
              ) : null}
              <span className="text-[22px] font-semibold leading-none tabular-nums">
                <CountUp value={`${Math.round(share * 100)}%`} />
              </span>
              <span className="mt-1 text-[10.5px] uppercase tracking-[0.14em] text-white/55">{done ? "sent" : "sending"}</span>
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[24px] font-semibold leading-tight tabular-nums">
              <CountUp value={fmt(sent)} />
              <span className="text-[15px] font-normal text-white/55"> of {fmt(total)}</span>
            </p>
            <p className="mt-1 text-[12.5px] text-white/65">
              {done
                ? (sentLabel ?? "Finished sending")
                : finish
                  ? `Sending in batches · done around ${finish}`
                  : "Sending in batches"}
            </p>
            {failed + skipped > 0 && (
              <p className="mt-0.5 text-[12px] text-white/50">
                {fmt(failed + skipped)} didn&rsquo;t send ({fmt(failed)} failed, {fmt(skipped)} left out)
              </p>
            )}
            <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] text-white/70">
              <Lock size={11} /> Reached clients, so the wording is locked
            </span>
          </div>
        </div>

        <div className="grid flex-1 grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/10 sm:grid-cols-4">
          {metrics.map((m) => (
            <div key={m.label} className="bg-[#141a55]/70 px-4 py-3.5 backdrop-blur">
              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/50">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: m.colour }} />
                {m.label}
              </div>
              <div className="mt-1.5 text-[30px] font-semibold leading-none tracking-[-0.02em] tabular-nums" style={{ color: m.colour }}>
                <CountUp value={m.value} />
              </div>
              <div className="mt-1.5 text-[11.5px] text-white/55">{m.sub}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
