import { HeroActions } from "./HeroActions";

/**
 * The top of the dashboard: who you are, what day it is, and the four
 * things people most often came here to start. Deep navy, with faint
 * flowing lines behind it.
 */
export function DashboardHero({
  firstName,
  stats,
}: {
  firstName: string;
  /** Short facts for the line under the greeting, e.g. "14 contactable". */
  stats: string[];
}) {
  const now = new Date();
  const hour = Number(
    new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", hourCycle: "h23" }).format(now),
  );
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const date = now.toLocaleDateString("en-AU", {
    timeZone: "Australia/Sydney",
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <section className="relative isolate mb-6 overflow-hidden rounded-[20px] px-6 py-6 text-white shadow-[0_24px_60px_-28px_rgba(16,21,74,0.75)] sm:px-8 sm:py-7">
      <div
        aria-hidden
        className="absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(600px 260px at 85% 0%, rgba(240,194,106,0.28), transparent 70%), radial-gradient(520px 300px at 0% 100%, rgba(116,132,255,0.35), transparent 70%), linear-gradient(135deg, #1a2263 0%, #121852 55%, #0c1040 100%)",
        }}
      />
      {/* Flowing lines, like mail going out. */}
      <svg
        aria-hidden
        viewBox="0 0 400 200"
        fill="none"
        className="absolute -right-10 top-0 -z-10 hidden h-full w-[460px] sm:block"
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            d={`M ${40 + i * 18} 210 C ${140 + i * 10} ${120 - i * 12}, ${230 + i * 8} ${150 - i * 18}, 420 ${30 + i * 16}`}
            stroke={i === 1 ? "#f0c26a" : "#ffffff"}
            strokeOpacity={i === 1 ? 0.45 : 0.1}
            strokeWidth={i === 1 ? 1.6 : 1.2}
          />
        ))}
        <circle cx="352" cy="62" r="3.5" fill="#f0c26a" fillOpacity="0.9" />
        <circle cx="352" cy="62" r="10" fill="#f0c26a" fillOpacity="0.15" />
      </svg>
      <div
        aria-hidden
        className="absolute inset-0 -z-10 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.6) 1px, transparent 1px)",
          backgroundSize: "28px 28px",
          maskImage: "linear-gradient(90deg, transparent, black 40%, black 70%, transparent)",
        }}
      />

      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-white/50">{date}</p>
      <h1
        className="mt-1.5 text-[30px] leading-[1.1] sm:text-[34px]"
        style={{ fontFamily: "var(--font-display)", fontWeight: 500, letterSpacing: "-0.02em" }}
      >
        {greeting}, <span className="text-[#f3cb7d]">{firstName}</span>
      </h1>
      <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-white/65">
        {stats.map((s, i) => (
          <span key={s} className="flex items-center gap-2.5">
            {i > 0 && <span className="h-1 w-1 rounded-full bg-white/30" />}
            {s}
          </span>
        ))}
      </p>
      <HeroActions />
    </section>
  );
}
