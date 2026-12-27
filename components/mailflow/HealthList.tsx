"use client";

import * as React from "react";
import { ArrowRight, CircleAlert, CircleCheck, Download, Search, TriangleAlert } from "lucide-react";
import { Card } from "./MailflowPage";

export interface HealthRow {
  key: string;
  kind: string;
  kindLabel: string;
  severity: "fix" | "check";
  name: string;
  email: string;
  suggestion: string | null;
  detail: string;
  source: string;
  owner: string;
  fixIn: string;
}

/** The issues, filterable by kind, searchable, and downloadable. */
export function HealthList({ rows }: { rows: HealthRow[] }) {
  const [kind, setKind] = React.useState<string>("all");
  const [query, setQuery] = React.useState("");
  const kinds = React.useMemo(() => {
    const m = new Map<string, { label: string; n: number; severity: "fix" | "check" }>();
    for (const r of rows) {
      const e = m.get(r.kind) ?? { label: r.kindLabel, n: 0, severity: r.severity };
      e.n += 1;
      m.set(r.kind, e);
    }
    return [...m.entries()];
  }, [rows]);
  const shown = rows.filter(
    (r) =>
      (kind === "all" || r.kind === kind) &&
      (!query.trim() || `${r.name} ${r.email}`.toLowerCase().includes(query.trim().toLowerCase())),
  );

  function download() {
    const cell = (v: string) => {
      const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines = [
      ["Problem", "Name", "Email", "Suggested email", "Detail", "Source", "Owner", "Fix in"].join(","),
      ...shown.map((r) => [r.kindLabel, r.name, r.email, r.suggestion ?? "", r.detail, r.source, r.owner, r.fixIn].map(cell).join(",")),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "Mailflow data health.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  if (rows.length === 0) {
    return (
      <Card className="flex items-center gap-3">
        <CircleCheck className="text-ok" size={20} />
        <p className="text-[13px] text-ink-soft">Every record looks right. Nothing to fix.</p>
      </Card>
    );
  }

  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors ${
      active ? "border-transparent bg-brand text-white" : "border-hairline bg-surface text-ink-soft hover:text-ink"
    }`;

  return (
    <Card padded={false}>
      <div className="flex flex-col gap-3 border-b border-hairline px-4 py-3 lg:flex-row lg:items-center">
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
          <button type="button" onClick={() => setKind("all")} className={chip(kind === "all")}>
            All {rows.length}
          </button>
          {kinds.map(([k, v]) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={chip(kind === k)}>
              {v.label} <span className="opacity-70">{v.n}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 lg:ml-auto">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 lg:w-[240px]">
            <Search size={13} className="text-ink-faint" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or email"
              className="w-full bg-transparent text-[12.5px] text-ink outline-none"
            />
          </label>
          <button
            type="button"
            onClick={download}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-[12px] text-ink-soft hover:text-ink"
          >
            <Download size={13} /> CSV
          </button>
        </div>
      </div>
      <ul>
        {shown.map((r) => (
          <li key={r.key} className="flex gap-3 border-t border-hairline-softer px-4 py-3 first:border-0">
            <span
              className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
              style={{
                backgroundColor: r.severity === "fix" ? "var(--color-danger-soft)" : "var(--color-warn-soft)",
                color: r.severity === "fix" ? "var(--color-danger)" : "var(--color-warn-ink)",
              }}
            >
              {r.severity === "fix" ? <CircleAlert size={14} /> : <TriangleAlert size={14} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-[13px] font-semibold text-ink">{r.name || "No name"}</span>
                <span className="text-[11px] font-semibold text-ink-faint">{r.kindLabel}</span>
              </div>
              <p className="mono mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-soft">
                <span className={r.suggestion ? "line-through decoration-danger/60" : ""}>{r.email}</span>
                {r.suggestion && (
                  <>
                    <ArrowRight size={12} className="text-ink-faint" />
                    <span className="font-semibold text-ok">{r.suggestion}</span>
                  </>
                )}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-mute">{r.detail}</p>
              <p className="mt-0.5 text-[11.5px] text-ink-faint">
                {r.source}
                {r.owner ? ` · ${r.owner}` : ""} · Fix in {r.fixIn}
              </p>
            </div>
          </li>
        ))}
        {shown.length === 0 && <li className="px-4 py-8 text-center text-[12.5px] text-ink-mute">Nothing matches.</li>}
      </ul>
    </Card>
  );
}
