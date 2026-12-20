"use client";

import * as React from "react";
import { TriangleAlert } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AudiencePreview } from "@/app/(mailflow)/marketing/campaigns/actions";

/**
 * Names to check before sending.
 *
 * "Fix" means the email will say "Hi there", because the record has no
 * usable first name. "Check" means we'll use a name that may not be
 * their first name: one name on file, or an odd spelling. Neither
 * blocks sending; the list exists so a bad record is found here
 * rather than by the client.
 */

export function NameChecksLink({
  checks,
}: {
  checks: AudiencePreview["nameChecks"];
}) {
  const [open, setOpen] = React.useState(false);
  const total = checks.fix + checks.check;
  if (total === 0) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2.5 flex w-full items-start gap-1.5 rounded-md px-2 py-1.5 text-left text-[11.5px] leading-snug"
        style={{
          backgroundColor: "var(--color-warn-soft)",
          color: "var(--color-warn-ink)",
        }}
      >
        <TriangleAlert size={13} className="mt-px shrink-0" />
        <span>
          <strong>
            {total} {total === 1 ? "name" : "names"} to check
          </strong>
          {checks.fix > 0 ? ` · ${checks.fix} will get "Hi there"` : ""}
          <span className="block underline decoration-dotted underline-offset-2">
            See who
          </span>
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[88vh] w-[calc(100vw-24px)] max-w-[680px] flex-col gap-3 p-4 sm:p-6">
          <div className="shrink-0 pr-8">
            <DialogTitle className="text-[19px]">Names to check</DialogTitle>
            <DialogDescription className="text-[12px] leading-relaxed">
              {checks.fix > 0 && (
                <>
                  <strong>{checks.fix}</strong> will be greeted &ldquo;Hi
                  there&rdquo; because their record has no usable first
                  name.{" "}
                </>
              )}
              {checks.check > 0 && (
                <>
                  <strong>{checks.check}</strong> will get a name that may not
                  be their first name.{" "}
                </>
              )}
              Fix the record where it says, and the count here updates. You can
              still send without fixing them.
            </DialogDescription>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-hairline">
            <ul>
              {checks.people.map((p) => (
                <li
                  key={p.email}
                  className="border-t px-3 py-2 first:border-0"
                  style={{ borderColor: "var(--color-hairline-softer)" }}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-[12.5px] font-medium text-ink">
                      {p.name || <em className="text-ink-faint">no name</em>}
                    </span>
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-semibold"
                      style={
                        p.severity === "fix"
                          ? {
                              backgroundColor: "var(--color-warn-soft)",
                              color: "var(--color-warn-ink)",
                            }
                          : {
                              backgroundColor: "var(--color-paper)",
                              color: "var(--color-ink-soft)",
                            }
                      }
                    >
                      Hi {p.greeting},
                    </span>
                  </div>
                  <p className="truncate text-[11.5px] text-ink-mute">
                    {p.email} · {p.source}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-ink-soft">
                    {p.reason}.{" "}
                    <span className="text-ink-mute">Fix in {p.fixIn}.</span>
                  </p>
                </li>
              ))}
            </ul>
          </div>
          {checks.people.length < checks.fix + checks.check && (
            <p className="shrink-0 text-[11px] text-ink-faint">
              Showing {checks.people.length} of {checks.fix + checks.check}, the
              ones greeted &ldquo;Hi there&rdquo; first.
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
