import { cn } from "@/lib/cn";

/**
 * The five campaign states, as pills.
 *
 * Each carries its own fill, ink and border rather than a tinted opacity,
 * so all five stay legible at 11px against warm paper. "Sending" is the
 * one that moves — a pulsing dot, because a campaign mid-flight is the
 * only state where the number on screen is already out of date.
 */

const TONE: Record<
  string,
  { bg: string; ink: string; line: string; dot?: string }
> = {
  draft: { bg: "var(--color-state-draft-bg)", ink: "var(--color-state-draft-ink)", line: "var(--color-state-draft-line)" },
  scheduled: { bg: "var(--color-state-scheduled-bg)", ink: "var(--color-state-scheduled-ink)", line: "var(--color-state-scheduled-line)", dot: "var(--color-state-scheduled-ink)" },
  sending: { bg: "var(--color-state-sending-bg)", ink: "var(--color-state-sending-ink)", line: "var(--color-state-sending-line)", dot: "var(--color-state-sending-ink)" },
  sent: { bg: "var(--color-state-sent-bg)", ink: "var(--color-state-sent-ink)", line: "var(--color-state-sent-line)" },
  paused: { bg: "var(--color-state-paused-bg)", ink: "var(--color-state-paused-ink)", line: "var(--color-state-paused-line)" },
  cancelled: { bg: "var(--color-state-draft-bg)", ink: "var(--color-ink-mute)", line: "var(--color-state-draft-line)" },
  failed: { bg: "var(--color-state-error-bg)", ink: "var(--color-state-error-ink)", line: "var(--color-state-error-line)" },
  bounced: { bg: "var(--color-state-error-bg)", ink: "var(--color-state-error-ink)", line: "var(--color-state-error-line)" },
  suppressed: { bg: "var(--color-state-draft-bg)", ink: "var(--color-state-draft-ink)", line: "var(--color-state-draft-line)" },
  /* Sequences, forms, surveys and pages: running reads green with a
     dot like sending does, because something is happening on its own. */
  live: { bg: "var(--color-state-sent-bg)", ink: "var(--color-state-sent-ink)", line: "var(--color-state-sent-line)", dot: "var(--color-state-sent-ink)" },
  published: { bg: "var(--color-state-sent-bg)", ink: "var(--color-state-sent-ink)", line: "var(--color-state-sent-line)", dot: "var(--color-state-sent-ink)" },
  closed: { bg: "var(--color-state-draft-bg)", ink: "var(--color-ink-mute)", line: "var(--color-state-draft-line)" },
};

export function StatusPill({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  const tone = TONE[status] ?? TONE.draft;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize",
        className,
      )}
      style={{
        backgroundColor: tone.bg,
        color: tone.ink,
        borderColor: tone.line,
      }}
    >
      {tone.dot && (
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            status === "sending" && "mf-pulse",
          )}
          style={{ backgroundColor: tone.dot }}
        />
      )}
      {status}
    </span>
  );
}
