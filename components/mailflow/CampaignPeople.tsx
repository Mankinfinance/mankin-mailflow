"use client";

import * as React from "react";
import { Download, Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  PEOPLE_FILTERS,
  filterPeople,
  type PeopleFilter,
  type ReportPerson,
} from "@/lib/campaigns/report";

/**
 * Who did what: the people behind each number in the report.
 *
 * Opens from a row of "From inbox to action" (or the links under it) on
 * that group, and the chips switch between groups without closing. The
 * list can be searched and downloaded as a CSV of exactly what's shown.
 */

const fmt = (n: number) => n.toLocaleString("en-AU");

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-AU", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Australia/Sydney",
  });
}

/** The moment that matters for this group. */
function momentFor(
  p: ReportPerson,
  filter: PeopleFilter,
): { label: string; at: string | null } {
  switch (filter) {
    case "unsubscribed":
      return { label: "Unsubscribed", at: p.unsubscribedAt };
    case "clicked":
      return { label: "Clicked", at: p.clickedAt };
    case "replied":
      return { label: "Replied", at: p.repliedAt };
    case "opened":
    case "opened-not-clicked":
      return { label: "Opened", at: p.openedAt ?? p.clickedAt };
    case "not-sent":
      return { label: "", at: null };
    default:
      return { label: "Sent", at: p.sentAt };
  }
}

function csvFor(rows: ReportPerson[], filter: PeopleFilter): string {
  const cell = (v: string) => {
    /* A leading = + - @ would run as a formula in Excel. */
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = [
    "Name",
    "Email",
    "Source",
    "Sent",
    "Opened",
    "Clicked",
    "Replied",
    "Their reply",
    "Unsubscribed",
    "Note",
  ];
  const lines = rows.map((p) =>
    [
      p.name,
      p.email,
      p.source,
      when(p.sentAt),
      when(p.openedAt),
      when(p.clickedAt),
      when(p.repliedAt),
      p.replySnippet ?? "",
      when(p.unsubscribedAt),
      p.note ??
        (filter === "opened" && p.autoOpen ? "Probably an automatic open" : ""),
    ]
      .map(cell)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n");
}

export function PeopleDialog({
  people,
  filter,
  onFilter,
  onClose,
  campaignName,
}: {
  people: ReportPerson[];
  filter: PeopleFilter | null;
  onFilter: (f: PeopleFilter) => void;
  onClose: () => void;
  campaignName: string;
}) {
  const [query, setQuery] = React.useState("");
  const counts = React.useMemo(
    () =>
      Object.fromEntries(
        PEOPLE_FILTERS.map((f) => [f.id, filterPeople(people, f.id).length]),
      ) as Record<PeopleFilter, number>,
    [people],
  );
  const rows = React.useMemo(() => {
    if (!filter) return [];
    const q = query.trim().toLowerCase();
    const all = filterPeople(people, filter);
    return q
      ? all.filter(
          (p) => p.name.toLowerCase().includes(q) || p.email.includes(q),
        )
      : all;
  }, [people, filter, query]);
  const shown = rows.slice(0, 500);
  const label = PEOPLE_FILTERS.find((f) => f.id === filter)?.label ?? "";

  function download() {
    if (!filter) return;
    const blob = new Blob([csvFor(rows, filter)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${campaignName.replace(/[^\w\- ]+/g, "").trim() || "campaign"} - ${label}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Dialog open={filter !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[88vh] w-[calc(100vw-24px)] max-w-[760px] flex-col gap-3 p-4 sm:p-6">
        <div className="shrink-0 pr-8">
          <DialogTitle className="text-[19px]">
            {label} · {fmt(counts[filter ?? "delivered"] ?? 0)}
          </DialogTitle>
          <DialogDescription className="text-[12px]">
            {campaignName}
          </DialogDescription>
        </div>

        <div className="-mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1 pb-0.5">
          {PEOPLE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => onFilter(f.id)}
              className="shrink-0 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors"
              style={
                f.id === filter
                  ? {
                      backgroundColor: "var(--color-brand)",
                      borderColor: "var(--color-brand)",
                      color: "white",
                    }
                  : {
                      borderColor: "var(--color-hairline)",
                      color: "var(--color-ink-soft)",
                    }
              }
              aria-pressed={f.id === filter}
            >
              {f.label} <span className="opacity-70">{fmt(counts[f.id])}</span>
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <label className="flex flex-1 items-center gap-2 rounded-lg border border-hairline px-2.5 py-1.5">
            <Search size={13} className="text-ink-faint" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or email"
              className="w-full bg-transparent text-[12.5px] outline-none"
            />
          </label>
          <button
            type="button"
            onClick={download}
            disabled={rows.length === 0}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline px-2.5 py-1.5 text-[12px] text-ink-soft hover:bg-paper disabled:opacity-50"
          >
            <Download size={13} /> CSV
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-hairline">
          {rows.length === 0 ? (
            <p className="p-6 text-center text-[12.5px] text-ink-mute">
              {query
                ? "Nobody matches that search."
                : "Nobody in this group yet."}
            </p>
          ) : (
            <ul>
              {shown.map((p) => {
                const m = momentFor(p, filter ?? "delivered");
                return (
                  <li
                    key={p.email}
                    className="flex items-start gap-3 border-t px-3 py-2 first:border-0"
                    style={{ borderColor: "var(--color-hairline-softer)" }}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium text-ink">
                        {p.name || p.email}
                      </p>
                      <p className="truncate text-[11.5px] text-ink-mute">
                        {p.name ? `${p.email} · ` : ""}
                        {p.source}
                      </p>
                      {p.replySnippet &&
                        (filter === "replied" ||
                          filter === "delivered" ||
                          filter === "opened" ||
                          filter === "clicked") && (
                          <p
                            className="mt-1 border-l-2 pl-2 text-[11.5px] italic leading-snug text-ink-soft"
                            style={{ borderColor: "var(--color-series-4)" }}
                          >
                            &ldquo;{p.replySnippet}&rdquo;
                          </p>
                        )}
                      {p.note && (
                        <p className="mt-0.5 text-[11.5px] text-ink-soft">
                          {p.note}
                        </p>
                      )}
                      {(filter === "opened" ||
                        filter === "opened-not-clicked") &&
                        p.autoOpen && (
                          <p className="mt-0.5 text-[11px] text-ink-faint">
                            Probably an automatic open (within 2 minutes)
                          </p>
                        )}
                    </div>
                    {m.at && (
                      <span className="shrink-0 text-right text-[11px] leading-tight text-ink-mute">
                        {m.label}
                        <span className="block text-ink-soft">
                          {when(m.at)}
                        </span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {rows.length > shown.length && (
          <p className="text-[11px] text-ink-faint">
            Showing the first {fmt(shown.length)} of {fmt(rows.length)}. Search
            to narrow it, or download the CSV for everyone.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
