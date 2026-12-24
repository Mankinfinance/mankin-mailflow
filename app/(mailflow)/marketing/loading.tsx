import { MailflowLogo } from "@/components/brand/MailflowLogo";

/**
 * Shown the instant a link is clicked, while the next screen is built on
 * the server: the same navy rail and frosted bar, with the page's shape
 * shimmering where its content will land. Without it a click looked like
 * nothing had happened until the whole page arrived.
 */
export default function Loading() {
  return (
    <>
      <nav className="mf-rail hidden w-[228px] shrink-0 flex-col px-3 pt-4 md:flex" aria-hidden>
        <div className="px-1.5 py-0.5">
          <MailflowLogo size="sm" tone="light" />
        </div>
        <div className="mt-4 h-[34px] rounded-lg border border-white/10 bg-white/[0.06]" />
        <div className="mt-5 flex flex-col gap-2.5 px-2.5">
          {[70, 82, 64, 90, 58, 76, 66, 84, 60].map((w, i) => (
            <div key={i} className="mf-pulse h-3 rounded-full bg-white/[0.12]" style={{ width: `${w}%` }} />
          ))}
        </div>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden" role="status" aria-label="Loading">
        <div className="mf-glass h-[56px] shrink-0 border-b border-black/[0.06]" />
        <div className="mf-fade flex-1 overflow-hidden px-4 pt-6 sm:px-8">
          <div className="mf-shimmer h-7 w-56 rounded-lg" />
          <div className="mf-shimmer mt-2.5 h-3.5 w-80 max-w-full rounded-full" />
          <div className="mt-7 grid gap-3.5 md:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-[92px] rounded-[14px] border border-[color:var(--mf-card-border)] bg-surface/80 p-4" style={{ boxShadow: "var(--shadow-card)" }}>
                <div className="mf-shimmer h-2.5 w-20 rounded-full" />
                <div className="mf-shimmer mt-3 h-7 w-16 rounded-md" />
              </div>
            ))}
          </div>
          <div className="mt-3.5 h-[280px] rounded-[14px] border border-[color:var(--mf-card-border)] bg-surface/80 p-4" style={{ boxShadow: "var(--shadow-card)" }}>
            <div className="mf-shimmer h-2.5 w-32 rounded-full" />
            <div className="mt-4 space-y-3">
              {[92, 76, 84, 68, 88].map((w, i) => (
                <div key={i} className="mf-shimmer h-4 rounded-full" style={{ width: `${w}%` }} />
              ))}
            </div>
          </div>
          <span className="sr-only">Loading</span>
        </div>
      </div>
    </>
  );
}
