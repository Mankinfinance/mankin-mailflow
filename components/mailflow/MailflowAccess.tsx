"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { setMailflowAccessAction } from "@/app/(mailflow)/marketing/settings/access-actions";

export interface AccessRow {
  id: string;
  name: string;
  role: string;
  /** LoanFlow admins have all of Mailflow, always. */
  admin: boolean;
  member: boolean;
}

/**
 * Settings → Who can use Mailflow. Admins have everything. Tick someone
 * to give them Mailflow on its own: campaigns, sequences, subscribers,
 * forms, pages, templates, surveys and files, sending only as
 * themselves.
 */
export function MailflowAccess({ rows }: { rows: AccessRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /* The tick shows at once; the page refresh then confirms it. */
  const [view, setView] = React.useOptimistic(
    rows,
    (current, change: { id: string; member: boolean }) =>
      current.map((r) => (r.id === change.id ? { ...r, member: change.member } : r)),
  );

  function toggle(row: AccessRow, allowed: boolean) {
    setError(null);
    setBusyId(row.id);
    startTransition(async () => {
      setView({ id: row.id, member: allowed });
      const r = await setMailflowAccessAction(row.id, allowed);
      setBusyId(null);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  return (
    <section
      id="access"
      className="scroll-mt-4 rounded-[14px] border border-black/[0.06] bg-surface"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      <div className="border-b border-hairline px-4 py-3">
        <h2 className="text-[13.5px] font-semibold text-ink">Who can use Mailflow</h2>
        <p className="mt-0.5 max-w-[640px] text-[11.5px] leading-relaxed text-ink-mute">
          Admins have all of it. Anyone ticked here can write and send campaigns and
          sequences, and work with subscribers, forms, pages, templates, surveys and
          files, but only send under their own name. Settings, webhooks, CSV exports,
          taking someone off the do-not-market register and this list stay with admins.
        </p>
      </div>
      <ul className="divide-y divide-hairline">
        {view.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-semibold text-ink">{row.name}</div>
              <div className="text-[11px] text-ink-mute">{row.role}</div>
            </div>
            {row.admin ? (
              <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">
                Admin: all of Mailflow
              </span>
            ) : (
              <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[12px] text-ink-soft">
                <input
                  type="checkbox"
                  checked={row.member}
                  disabled={pending}
                  onChange={(e) => toggle(row, e.target.checked)}
                  className="h-4 w-4 accent-[#161461]"
                />
                {busyId === row.id ? "Saving…" : row.member ? "Can use Mailflow" : "No access"}
              </label>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="border-t border-hairline bg-danger-soft px-4 py-2 text-[11.5px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
