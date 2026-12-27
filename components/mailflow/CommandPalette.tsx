"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowRight,
  ClipboardList,
  CornerDownLeft,
  FolderOpen,
  HeartPulse,
  LayoutDashboard,
  LayoutTemplate,
  Mail,
  MessageSquareQuote,
  PanelsTopLeft,
  Plus,
  Search,
  Settings,
  ShieldOff,
  Sparkles,
  Users,
  Webhook,
  Workflow,
} from "lucide-react";
import { createCampaignAction } from "@/app/(mailflow)/marketing/campaigns/actions";
import { OPEN_ASSISTANT_EVENT } from "./Assistant";
import { LOANFLOW_URL } from "@/lib/loanflow-url";

/**
 * The command bar: ⌘K (Ctrl+K on Windows) from anywhere, or the search
 * box in the sidebar. Jump to any screen, campaign or sequence by typing
 * a few letters, start a campaign without leaving the keyboard, or ask
 * the assistant. Everything it offers is somewhere in the app already;
 * this is the short way there.
 */

export const OPEN_COMMAND_EVENT = "mailflow:open-command";

export interface CommandRecord {
  id: string;
  name: string;
  status: string;
}

type IconType = React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;

interface Command {
  id: string;
  group: "Create" | "Go to" | "Campaigns" | "Sequences" | "Help";
  label: string;
  hint?: string;
  icon: IconType;
  keywords?: string;
  run: () => void;
}

/** Subsequence match, scored: earlier, tighter and word-start hits win. */
function score(text: string, query: string): number {
  if (!query) return 1;
  const t = text.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return 1;
  const direct = t.indexOf(q);
  if (direct >= 0) return 100 - direct + (direct === 0 || t[direct - 1] === " " ? 20 : 0);
  let ti = 0;
  let gaps = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return 0;
    gaps += found - ti;
    ti = found + 1;
  }
  return Math.max(1, 50 - gaps);
}

export function CommandButton() {
  const mac = React.useSyncExternalStore(
    () => () => {},
    () => /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent),
    () => true,
  );
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_COMMAND_EVENT))}
      className="mf-quiet mt-4 flex w-full items-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-[7px] text-left text-[12.5px] text-white/55 transition-colors hover:border-white/20 hover:bg-white/[0.1] hover:text-white/80"
    >
      <Search size={14} strokeWidth={1.75} className="shrink-0" />
      <span className="flex-1 truncate">Search or jump to…</span>
      <span className="rounded border border-white/15 px-1 text-[10px] leading-[16px] text-white/50">
        {mac ? "⌘K" : "Ctrl K"}
      </span>
    </button>
  );
}

export function CommandPalette({
  isAdmin,
  campaigns,
  sequences,
}: {
  isAdmin: boolean;
  campaigns: CommandRecord[];
  sequences: CommandRecord[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  /* "Name your campaign" mode: the box becomes the name field. */
  const [naming, setNaming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);

  const close = React.useCallback(() => {
    setOpen(false);
    setQuery("");
    setNaming(false);
    setError(null);
    setActive(0);
  }, []);

  React.useEffect(() => {
    const onOpen = (e: Event) => {
      setOpen(true);
      if ((e as CustomEvent<{ mode?: string }>).detail?.mode === "new-campaign") {
        setNaming(true);
        setQuery("");
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable='true']");
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener(OPEN_COMMAND_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_COMMAND_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  /* Closes on navigation. */
  const [lastPath, setLastPath] = React.useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    if (open) close();
  }

  React.useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open, naming]);

  const go = React.useCallback(
    (href: string) => {
      close();
      router.push(href);
    },
    [close, router],
  );

  const commands = React.useMemo<Command[]>(() => {
    const nav: Array<[string, string, IconType, string?, boolean?]> = [
      ["Dashboard", "/marketing", LayoutDashboard, "home overview"],
      ["Campaigns", "/marketing/campaigns", Mail, "emails send"],
      ["Automations", "/marketing/automations", Workflow, "sequences flows"],
      ["Subscribers", "/marketing/subscribers", Users, "contacts clients people list"],
      ["Forms", "/marketing/forms", ClipboardList, "enquiry"],
      ["Surveys", "/marketing/surveys", MessageSquareQuote, "nps feedback"],
      ["Landing pages", "/marketing/landing-pages", PanelsTopLeft, "page"],
      ["Templates", "/marketing/templates", LayoutTemplate, "library"],
      ["File manager", "/marketing/files", FolderOpen, "images pictures uploads"],
      ["Data health", "/marketing/subscribers/health", HeartPulse, "typos bounces bad names email check"],
      ["Do-not-market list", "/marketing/suppressions", ShieldOff, "unsubscribed suppressions register"],
      ["Webhooks", "/marketing/webhooks", Webhook, "integrations", true],
      ["Settings", "/marketing/settings", Settings, "signature domain access", true],
    ];
    return [
      {
        id: "new-campaign",
        group: "Create",
        label: "New campaign",
        hint: "Name it, then write",
        icon: Plus,
        keywords: "create email send",
        run: () => {
          setNaming(true);
          setQuery("");
          setError(null);
        },
      },
      {
        id: "from-template",
        group: "Create",
        label: "Start from a template",
        icon: LayoutTemplate,
        keywords: "create campaign library",
        run: () => go("/marketing/templates"),
      },
      {
        id: "new-sequence",
        group: "Create",
        label: "New sequence",
        hint: "From a ready-made flow",
        icon: Workflow,
        keywords: "create automation",
        run: () => go("/marketing/automations"),
      },
      {
        id: "add-contacts",
        group: "Create",
        label: "Add contacts",
        hint: "One person or a CSV",
        icon: Users,
        keywords: "import csv subscribers",
        run: () => go("/marketing/subscribers"),
      },
      ...nav
        .filter(([, , , , admin]) => isAdmin || !admin)
        .map(([label, href, icon, keywords]) => ({
          id: `go-${href}`,
          group: "Go to" as const,
          label,
          icon,
          keywords,
          run: () => go(href),
        })),
      ...campaigns.map((c) => ({
        id: `c-${c.id}`,
        group: "Campaigns" as const,
        label: c.name,
        hint: c.status,
        icon: Mail,
        run: () => go(`/marketing/campaigns/${c.id}`),
      })),
      ...sequences.map((a) => ({
        id: `a-${a.id}`,
        group: "Sequences" as const,
        label: a.name,
        hint: a.status,
        icon: Workflow,
        run: () => go(`/marketing/automations/${a.id}`),
      })),
      {
        id: "ask",
        group: "Help",
        label: "Ask Mailflow",
        hint: "The assistant",
        icon: Sparkles,
        keywords: "help question how",
        run: () => {
          close();
          window.dispatchEvent(new Event(OPEN_ASSISTANT_EVENT));
        },
      },
      {
        id: "loanflow",
        group: "Help",
        label: "Switch to LoanFlow",
        icon: ArrowRight,
        keywords: "pipeline deals",
        run: () => {
          close();
          window.location.href = LOANFLOW_URL;
        },
      },
    ];
  }, [campaigns, sequences, isAdmin, go, close]);

  const results = React.useMemo(() => {
    if (naming) return [];
    const q = query.trim();
    const scored = commands
      .map((c) => ({ c, s: Math.max(score(c.label, q), q ? score(c.keywords ?? "", q) * 0.6 : 0) }))
      .filter((x) => x.s > 0);
    /* With nothing typed: the shortcuts, then a few recent records. */
    const list = q
      ? scored.sort((a, b) => b.s - a.s).map((x) => x.c)
      : scored
          .map((x) => x.c)
          .filter((c) => c.group !== "Campaigns" && c.group !== "Sequences")
          .concat(commands.filter((c) => c.group === "Campaigns").slice(0, 5));
    const order = ["Create", "Go to", "Campaigns", "Sequences", "Help"];
    return q ? list.slice(0, 40) : list.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  }, [commands, query, naming]);

  React.useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function createCampaign() {
    const name = query.trim();
    if (!name) {
      setError("Give it a name your team will recognise.");
      return;
    }
    startTransition(async () => {
      const r = await createCampaignAction(name);
      if (r.ok) go(`/marketing/campaigns/${r.id}`);
      else setError(r.error);
    });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      if (naming) {
        setNaming(false);
        setQuery("");
      } else close();
      return;
    }
    if (naming) {
      if (e.key === "Enter") {
        e.preventDefault();
        createCampaign();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      results[active]?.run();
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-3 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Command bar">
      <button
        type="button"
        aria-label="Close"
        onClick={close}
        className="mf-fade absolute inset-0 bg-[#0b0f38]/40 backdrop-blur-[3px]"
      />
      <div className="mf-pop relative w-full max-w-[600px] overflow-hidden rounded-2xl border border-white/60 bg-white/90 shadow-[0_30px_80px_-20px_rgba(11,15,56,0.55),0_0_0_1px_rgba(24,28,72,0.06)] backdrop-blur-xl">
        <div className="flex items-center gap-2.5 border-b border-hairline-soft px-4">
          {naming ? (
            <Plus size={17} strokeWidth={2} className="shrink-0 text-[#c98f2b]" />
          ) : (
            <Search size={17} strokeWidth={1.75} className="shrink-0 text-ink-mute" />
          )}
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setError(null);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={naming ? "Name the campaign, e.g. January rate check" : "Search screens, campaigns and sequences, or start something"}
            className="h-[54px] w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-placeholder"
            aria-label={naming ? "Campaign name" : "Search"}
            disabled={pending}
          />
          <span className="mf-kbd shrink-0">esc</span>
        </div>

        {naming ? (
          <div className="px-4 py-4">
            <p className="text-[12.5px] text-ink-mute">
              Press <span className="mf-kbd">↵ Enter</span> to create the draft and open the editor. You can change the
              name any time.
            </p>
            {error && <p className="mt-2 text-[12px] text-danger">{error}</p>}
            {pending && <p className="mt-2 text-[12px] text-ink-mute">Creating…</p>}
          </div>
        ) : (
          <div ref={listRef} className="max-h-[min(60vh,440px)] overflow-y-auto p-1.5">
            {results.length === 0 && (
              <p className="px-3 py-8 text-center text-[13px] text-ink-mute">
                Nothing matches &ldquo;{query}&rdquo;. Try fewer letters, or ask Mailflow.
              </p>
            )}
            {results.map((c, i) => {
              const header = i === 0 || results[i - 1].group !== c.group ? c.group : null;
              const Icon = c.icon;
              const isActive = i === active;
              return (
                <React.Fragment key={c.id}>
                  {header && (
                    <div className="px-2.5 pb-1 pt-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-faint">
                      {header}
                    </div>
                  )}
                  <button
                    type="button"
                    data-index={i}
                    onMouseMove={() => setActive(i)}
                    onClick={() => c.run()}
                    className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      isActive ? "bg-brand-soft" : ""
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        isActive ? "border-transparent bg-[#1c2566] text-white" : "border-hairline bg-surface text-ink-mute"
                      }`}
                    >
                      <Icon size={14} strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{c.label}</span>
                    {c.hint && (
                      <span
                        className={`shrink-0 text-[11.5px] text-ink-faint ${
                          c.group === "Campaigns" || c.group === "Sequences" ? "capitalize" : ""
                        }`}
                      >
                        {c.hint}
                      </span>
                    )}
                    {isActive && <CornerDownLeft size={13} className="shrink-0 text-ink-mute" />}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-3 border-t border-hairline-soft bg-paper/60 px-4 py-2 text-[11px] text-ink-faint">
          <span>
            <span className="mf-kbd">↑</span> <span className="mf-kbd">↓</span> to move
          </span>
          <span>
            <span className="mf-kbd">↵</span> to open
          </span>
          <span className="ml-auto">
            <span className="mf-kbd">/</span> opens this from anywhere
          </span>
        </div>
      </div>
    </div>
  );
}
