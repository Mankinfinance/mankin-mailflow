import Link from "next/link";
import {
  ChevronsUpDown,
  FolderOpen,
  LayoutDashboard,
  LayoutTemplate,
  Mail,
  MessageSquareQuote,
  PanelsTopLeft,
  Webhook,
  ClipboardList,
  Settings,
  Users,
  Workflow,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { MailflowLogo } from "@/components/brand/MailflowLogo";
import { MobileNav } from "./MobileNav";
import { CommandButton } from "./CommandPalette";
import { currentBroker } from "@/lib/auth/current-broker";
import { mailflowRole } from "@/lib/auth/permissions";
import { LOANFLOW_URL } from "@/lib/loanflow-url";

/**
 * Mailflow's own 200px left navigation.
 *
 * The marketing module carries its own nav rather than nesting under the
 * LoanFlow pipeline sidebar: its ten destinations have nothing to do with
 * a deal's stages, and mixing them would leave brokers scrolling past
 * "Landing pages" to reach today's queue. The launcher at / opens either
 * product; the workspace switcher here goes back to it.
 *
 * The footer slot varies by screen — sending-domain health on the
 * dashboard, group counts on subscribers, a compliance note on the
 * register — so it is passed in rather than fixed here.
 */

export type MailflowNavKey =
  | "dashboard"
  | "subscribers"
  | "campaigns"
  | "automations"
  | "forms"
  | "surveys"
  | "landing-pages"
  | "templates"
  | "files"
  | "webhooks"
  | "settings";

interface NavEntry {
  key: MailflowNavKey;
  label: string;
  href: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
  /** Admins only: hidden from people given Mailflow on its own. */
  adminOnly?: boolean;
}

/* Grouped by what a broker is doing: reaching clients, capturing new
   ones, the shared library, and the admin end. Forms sits next to
   Surveys because both are things a client fills in. */
const GROUPS: Array<{ label: string | null; items: NavEntry[] }> = [
  {
    label: null,
    items: [{ key: "dashboard", label: "Dashboard", href: "/marketing", icon: LayoutDashboard }],
  },
  {
    label: "Reach",
    items: [
      { key: "campaigns", label: "Campaigns", href: "/marketing/campaigns", icon: Mail },
      { key: "automations", label: "Automations", href: "/marketing/automations", icon: Workflow },
      { key: "subscribers", label: "Subscribers", href: "/marketing/subscribers", icon: Users },
    ],
  },
  {
    label: "Capture",
    items: [
      { key: "forms", label: "Forms", href: "/marketing/forms", icon: ClipboardList },
      { key: "surveys", label: "Surveys", href: "/marketing/surveys", icon: MessageSquareQuote },
      { key: "landing-pages", label: "Landing pages", href: "/marketing/landing-pages", icon: PanelsTopLeft },
    ],
  },
  {
    label: "Library",
    items: [
      { key: "templates", label: "Templates", href: "/marketing/templates", icon: LayoutTemplate },
      { key: "files", label: "File manager", href: "/marketing/files", icon: FolderOpen },
    ],
  },
  {
    label: "Admin",
    items: [
      { key: "webhooks", label: "Webhooks", href: "/marketing/webhooks", icon: Webhook, adminOnly: true },
      { key: "settings", label: "Settings", href: "/marketing/settings", icon: Settings, adminOnly: true },
    ],
  },
];

interface MailflowNavProps {
  active: MailflowNavKey;
  /** Screen-specific footer content, pushed to the bottom of the rail. */
  footer?: React.ReactNode;
}

/* Below md the rail folds into a drawer; the links are the same. */
export async function MailflowNav({ active, footer }: MailflowNavProps) {
  const isAdmin = (await mailflowRole((await currentBroker()).id)) === "admin";
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => isAdmin || !i.adminOnly) })).filter(
    (g) => g.items.length > 0,
  );
  return (
    <>
      <nav className="mf-rail hidden w-[228px] shrink-0 flex-col overflow-y-auto px-3 pb-[calc(14px+env(safe-area-inset-bottom))] pt-[calc(16px+env(safe-area-inset-top))] md:flex">
        <NavBody active={active} footer={footer} groups={groups} />
      </nav>
      <MobileNav>
        <NavBody active={active} footer={footer} groups={groups} />
      </MobileNav>
    </>
  );
}

function NavBody({
  active,
  footer,
  groups,
}: MailflowNavProps & { groups: Array<{ label: string | null; items: NavEntry[] }> }) {
  return (
    <>
      {/* Which product you are in, on every screen. */}
      <Link href="/marketing" className="mf-quiet flex items-center gap-2 rounded-md px-1.5 py-0.5" aria-label="Mailflow home">
        <MailflowLogo size="sm" tone="light" />
      </Link>

      <CommandButton />

      <div className="mt-4 flex flex-col gap-4">
        {groups.map((group) => (
          <div key={group.label ?? "top"}>
            {group.label && (
              <div className="mb-1.5 px-2.5 text-[9.5px] font-bold uppercase tracking-[0.16em] text-white/35">
                {group.label}
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = item.key === active;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "mf-quiet group relative flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13px] transition-colors",
                      isActive
                        ? "bg-white/[0.11] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                        : "text-white/62 hover:bg-white/[0.06] hover:text-white",
                    )}
                  >
                    {isActive && (
                      <span
                        aria-hidden
                        className="absolute -left-3 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#f0c26a] shadow-[0_0_12px_2px_rgba(240,194,106,0.55)]"
                      />
                    )}
                    <Icon
                      size={15}
                      strokeWidth={isActive ? 2 : 1.6}
                      className={cn("shrink-0 transition-colors", isActive ? "text-[#f0c26a]" : "text-white/50 group-hover:text-white/80")}
                    />
                    <span className="flex-1 truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-auto flex flex-col gap-2.5 pt-5">
        {footer && <div className="mf-rail-footer">{footer}</div>}
        {/* The way out, to LoanFlow: quieter than the wordmark, since
            leaving is the rarer intent. */}
        <a
          href={LOANFLOW_URL}
          title="Switch to LoanFlow"
          className="mf-quiet flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 transition-colors hover:bg-white/[0.09]"
        >
          <span
            className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-[#f2c46b] to-[#d89b35] text-[13px] leading-none text-[#2c1d02]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            M
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11.5px] font-semibold text-white/90">Mankin Finance</span>
            <span className="block text-[9.5px] text-white/45">Switch to LoanFlow</span>
          </span>
          <ChevronsUpDown size={13} strokeWidth={1.5} className="shrink-0 text-white/45" />
        </a>
      </div>
    </>
  );
}

/** Sending-domain health — the dashboard's footer slot. Links to the
 *  Settings card that says what is missing and how to fix it. */
export function SendingDomainHealth({
  domain,
  authenticated,
}: {
  domain: string;
  /** Null when DNS could not be read, which is not the same as failing. */
  authenticated: boolean | null;
}) {
  return (
    <Link
      href="/marketing/settings#sending-domain"
      className="block rounded-md border border-hairline bg-paper px-2.5 py-2 transition-colors hover:bg-paper-warm"
    >
      <div className="mb-1 text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-faint">
        Sending domain
      </div>
      <div className="mono truncate text-[10.5px] text-ink-soft">{domain}</div>
      <div className="mt-1 flex items-center gap-1.5">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            authenticated ? "bg-ok" : authenticated === false ? "bg-warn" : "bg-ink-faint",
          )}
        />
        <span className="text-[10px] text-ink-mute">
          {authenticated
            ? "Authenticated"
            : authenticated === false
              ? "Needs attention"
              : "Could not check"}
        </span>
      </div>
    </Link>
  );
}
