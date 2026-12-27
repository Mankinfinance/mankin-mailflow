import { mailflowRole } from "@/lib/auth/permissions";
import { currentBroker } from "@/lib/auth/current-broker";
import { MailflowNav } from "@/components/mailflow/MailflowNav";
import { MailflowTopBar } from "@/components/mailflow/MailflowTopBar";
import { MailflowContent, PageTitle, StatGrid, StatTile, Card } from "@/components/mailflow/MailflowPage";
import { HealthList, type HealthRow } from "@/components/mailflow/HealthList";
import { healthRecords } from "@/lib/contacts/health-records";
import { HEALTH_KIND_LABEL, scanHealth } from "@/lib/contacts/health";
import { teamMember } from "@/lib/team";

export const metadata = { title: "Data health · Mailflow" };

const SOURCE_LABEL = { settlements: "Back-book", deals: "Pipeline", contacts: "Your list" } as const;
const FIX_IN = {
  settlements: "Salestrekker; it updates here on the next commission import",
  deals: "Salestrekker, on the deal's applicants",
  contacts: "Subscribers, in Mailflow",
} as const;

/**
 * Data health: every client record checked for an address that will
 * bounce, a likely typo (with the fix), a name that will read wrong, a
 * shared mailbox, or one address on several people's records.
 */
export default async function DataHealthPage() {
  const broker = await currentBroker();
  const isAdmin = (await mailflowRole(broker.id)) === "admin";
  const { records, noEmail } = await healthRecords(isAdmin ? undefined : broker.id);
  const report = scanHealth(records, noEmail);
  const healthy = report.scanned > 0 ? Math.round(((report.scanned - report.toFix - report.toCheck) / report.scanned) * 100) : 100;

  const rows: HealthRow[] = report.issues.map((i, n) => ({
    key: `${i.kind}:${i.record.source}:${i.record.id}:${n}`,
    kind: i.kind,
    kindLabel: HEALTH_KIND_LABEL[i.kind],
    severity: i.severity,
    name: i.record.name,
    email: i.record.email,
    suggestion: i.suggestion ?? null,
    detail: i.detail,
    source: SOURCE_LABEL[i.record.source],
    owner: i.record.brokerId ? teamMember(i.record.brokerId).name : "",
    fixIn: FIX_IN[i.record.source],
  }));

  return (
    <>
      <MailflowNav active="subscribers" />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <MailflowTopBar broker={{ name: broker.name, initials: broker.initials }} />
        <MailflowContent>
          <PageTitle
            title="Data health"
            context={`${report.scanned.toLocaleString("en-AU")} client records checked${isAdmin ? "" : " (your clients)"} · fixing these before a send avoids bounces and wrong greetings`}
          />
          <Card padded={false} className="mb-4 overflow-hidden">
            <StatGrid>
              <StatTile
                label="To fix"
                value={`${report.toFix}`}
                tone={report.toFix > 0 ? "var(--color-danger)" : undefined}
                note="will bounce or read wrong"
              />
              <StatTile label="To check" value={`${report.toCheck}`} tone="var(--color-series-3)" note="worth a look" />
              <StatTile label="Healthy" value={`${healthy}%`} tone="var(--color-ok)" note={`of ${report.scanned.toLocaleString("en-AU")} records`} />
              <StatTile label="No email" value={`${report.noEmail}`} note="can't be emailed at all" />
            </StatGrid>
          </Card>
          <HealthList rows={rows} />
        </MailflowContent>
      </div>
    </>
  );
}
