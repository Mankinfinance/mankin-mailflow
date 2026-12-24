"use client";

import * as React from "react";

/**
 * A number that settles into place: counts up from zero over about half
 * a second when it first appears. Anything that isn't a plain number
 * ("—", "12%", "1,023") keeps its text, with only its digits animated;
 * text with no digits shows as it is. Respects reduced motion.
 */
export function CountUp({ value, duration = 650 }: { value: string; duration?: number }) {
  const match = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/.exec(value);
  const target = match ? Number(match[2].replace(/,/g, "")) : NaN;
  const decimals = match && match[2].includes(".") ? match[2].split(".")[1].length : 0;
  const grouped = Boolean(match && match[2].includes(","));
  const [shown, setShown] = React.useState(Number.isFinite(target) ? 0 : NaN);

  React.useEffect(() => {
    if (!Number.isFinite(target)) return;
    let raf = 0;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || target === 0) {
      raf = requestAnimationFrame(() => setShown(target));
      return () => cancelAnimationFrame(raf);
    }
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(target * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  if (!match || !Number.isFinite(target)) return <>{value}</>;
  const n = Number.isFinite(shown) ? shown : target;
  const text = grouped
    ? n.toLocaleString("en-AU", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : n.toFixed(decimals);
  return (
    <>
      {match[1]}
      {text}
      {match[3]}
    </>
  );
}
