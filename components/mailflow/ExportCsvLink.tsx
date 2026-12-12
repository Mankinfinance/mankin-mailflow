import { Download } from "lucide-react";
import { currentBroker } from "@/lib/auth/current-broker";
import { mailflowRole } from "@/lib/auth/permissions";

/**
 * A plain download link to one of the CSV exports (app/api/export).
 * A link, not a button with script: the browser handles the download,
 * and it works with JavaScript off. Server-only: it checks who is looking.
 */
export async function ExportCsvLink({ href, label = "Export CSV" }: { href: string; label?: string }) {
  /* Exports are admin-only (the route refuses anyone else), so the
     link isn't offered to people given Mailflow on its own. */
  if ((await mailflowRole((await currentBroker()).id)) !== "admin") return null;
  return (
    <a
      href={href}
      download
      className="mf-quiet flex h-[31px] shrink-0 items-center gap-1.5 rounded-md border border-hairline bg-surface px-3 text-[12px] font-semibold text-brand transition-colors hover:bg-paper-warm"
    >
      <Download size={13} strokeWidth={1.6} />
      {label}
    </a>
  );
}
