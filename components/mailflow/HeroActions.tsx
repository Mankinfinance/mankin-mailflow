"use client";

import Link from "next/link";
import { LayoutTemplate, Plus, Sparkles, Users } from "lucide-react";
import { OPEN_COMMAND_EVENT } from "./CommandPalette";
import { OPEN_ASSISTANT_EVENT } from "./Assistant";

/** The banner's quick actions. New campaign asks for a name in the
 *  command bar, then opens the editor. */
export function HeroActions() {
  const chip =
    "mf-quiet flex h-9 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.08] px-3.5 text-[12.5px] font-semibold text-white/90 backdrop-blur transition-all hover:-translate-y-px hover:border-white/30 hover:bg-white/[0.14]";
  return (
    <div className="mt-5 flex flex-wrap gap-2">
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COMMAND_EVENT, { detail: { mode: "new-campaign" } }))}
        className="mf-btn-gold flex h-9 items-center gap-2 rounded-xl px-4 text-[12.5px] font-bold"
      >
        <Plus size={15} strokeWidth={2.2} /> New campaign
      </button>
      <Link href="/marketing/templates" className={chip}>
        <LayoutTemplate size={14} strokeWidth={1.8} /> Start from a template
      </Link>
      <Link href="/marketing/subscribers" className={chip}>
        <Users size={14} strokeWidth={1.8} /> Add contacts
      </Link>
      <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_ASSISTANT_EVENT))} className={chip}>
        <Sparkles size={14} strokeWidth={1.8} className="text-[#f3cb7d]" /> Ask Mailflow
      </button>
    </div>
  );
}
