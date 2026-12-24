import { cn } from "@/lib/cn";
import { CountUp } from "./CountUp";

/**
 * The page furniture every Mailflow screen shares: the content column's
 * padding and rhythm, section headers with their eyebrow labels, and the
 * card shell.
 *
 * Kept here rather than repeated per screen so the handoff's spacing
 * rhythm (22px between dashboard sections, 14–16px between sibling cards,
 * 12–14px inside one) holds by construction.
 */

export function MailflowContent({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      // Pull-to-refresh in the mobile app looks for this (NativeAppChrome).
      data-mf-scroll=""
      className={cn(
        // pb clears the floating "Ask Mailflow" button. Its sections rise in.
        "mf-stagger flex-1 overflow-y-auto px-4 pb-[calc(96px+env(safe-area-inset-bottom))] pt-6 sm:px-8",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PageTitle({
  title,
  context,
  actions,
}: {
  title: string;
  /** The 11px muted line beneath — date, counts, provenance. */
  context?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1
          className="bg-gradient-to-br from-[#0f1446] via-[#1c2566] to-[#3d4aa0] bg-clip-text text-[27px] leading-[1.15] text-transparent"
          style={{ fontFamily: "var(--font-display)", fontWeight: 500, letterSpacing: "-0.02em" }}
        >
          {title}
        </h1>
        {context && <p className="mt-1.5 text-[12px] text-ink-mute">{context}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** 10.5px bold uppercase eyebrow — the module's section label. */
export function Eyebrow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "text-[10.5px] font-bold uppercase text-ink-faint",
        className,
      )}
      style={{ letterSpacing: "0.12em" }}
    >
      {children}
    </div>
  );
}

export function Card({
  children,
  className,
  padded = true,
}: {
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section
      className={cn(
        "rounded-[14px] border border-white/70 bg-surface/95",
        padded && "px-4 py-4",
        className,
      )}
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      {children}
    </section>
  );
}

/**
 * Stat tiles in a 1px-gap grid where the gap itself is the divider —
 * a hairline background showing through between white tiles, which reads
 * cleaner at this density than four bordered boxes.
 */
export function StatGrid({
  children,
  columns = 4,
}: {
  children: React.ReactNode;
  columns?: number;
}) {
  return (
    <div
      // Two to a row on a phone, all of them from md up.
      className="grid grid-cols-2 gap-px overflow-hidden rounded-[12px] md:[grid-template-columns:repeat(var(--stat-cols),minmax(0,1fr))]"
      style={
        {
          "--stat-cols": columns,
          backgroundColor: "var(--color-hairline-softer)",
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}

export function StatTile({
  label,
  value,
  suffix,
  tone,
  note,
}: {
  label: string;
  value: string;
  /** Rendered smaller and muted beside the number, e.g. "%". */
  suffix?: string;
  /** Series colour for a number that names a charted series. */
  tone?: string;
  note?: string;
}) {
  return (
    <div className="group relative bg-surface px-4 py-3.5 transition-colors hover:bg-[#fbfaf7]">
      {tone && (
        <span
          aria-hidden
          className="absolute inset-x-4 top-0 h-[2px] rounded-b-full opacity-70"
          style={{ backgroundColor: tone }}
        />
      )}
      <Eyebrow>{label}</Eyebrow>
      <div
        className="mt-1.5 text-[28px] font-semibold leading-none tracking-[-0.02em] tabular-nums"
        style={{ color: tone ?? "var(--color-ink)" }}
      >
        <CountUp value={value} />
        {suffix && (
          <span className="ml-0.5 text-[15px] font-normal text-ink-mute">
            {suffix}
          </span>
        )}
      </div>
      {note && <div className="mt-1.5 text-[10.5px] text-ink-mute">{note}</div>}
    </div>
  );
}
