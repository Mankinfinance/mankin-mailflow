import { redirect } from "next/navigation";
import { mailflowRole } from "@/lib/auth/permissions";
import { MailflowNav } from "@/components/mailflow/MailflowNav";
import { MailflowTopBar } from "@/components/mailflow/MailflowTopBar";
import { MailflowContent, PageTitle } from "@/components/mailflow/MailflowPage";
import { SettingsForm } from "@/components/mailflow/SettingsForm";
import { SignatureForm } from "@/components/mailflow/SignatureForm";
import { MailflowAccess, type AccessRow } from "@/components/mailflow/MailflowAccess";
import { listMailflowMembers } from "@/lib/mailflow-members";
import { canAccessAdmin } from "@/lib/auth/permissions";
import { TEAM } from "@/lib/team";
import { DatabasePanel } from "@/components/mailflow/DatabasePanel";
import { SenderAuthCard } from "@/components/mailflow/SenderAuthCard";
import { ConnectionTests } from "@/components/mailflow/ConnectionTests";
import { checkSenderAuth } from "@/lib/campaigns/sender-auth";
import { currentBroker } from "@/lib/auth/current-broker";
import { getSalestrekkerClient } from "@/lib/clients/salestrekker";
import { listSettlements } from "@/lib/settlements-store";
import { repos } from "@/lib/db/repos";
import { buildSubscribers, countSubscribers } from "@/lib/campaigns/subscribers";
import { currentSettings } from "@/lib/mailflow/current-settings";
import { databaseConfig } from "@/lib/db/state";
import { createLoader } from "@/lib/mailflow/load";
import { migrateOnce } from "@/lib/db/auto-migrate";
import { LoadProblems } from "@/components/mailflow/LoadProblems";
import { settingsFromEnv } from "@/lib/mailflow/settings";
import { senderDomain, scheduledRunsPerDay } from "@/lib/mailflow/sending-config";

export const metadata = { title: "Settings · Mailflow" };

/**
 * Mailflow's own settings.
 *
 * Everything here used to be an environment variable, which meant the
 * person who writes the campaigns could not change the address printed
 * at the bottom of them. The env vars still work as a fallback, and the
 * form says when a value is coming from one.
 */
export default async function MailflowSettingsPage() {
  const broker = await currentBroker();
  /* Admins only. Someone given Mailflow on its own doesn't see the
     link, and a typed address lands them back on the dashboard. */
  if ((await mailflowRole(broker.id)) !== "admin") redirect("/marketing");

  /* Each source falls back on its own, so this page (and the Set up the
     tables button on it) still opens when the database is behind. */
  const { load, failures } = createLoader({ heal: migrateOnce });
  const [settings, settlements, deals, suppressions, storedRow, contacts] =
    await Promise.all([
      currentSettings(),
      load("Settled clients", () => listSettlements(), []),
      load("Deals", () => getSalestrekkerClient().listDeals(), []),
      load("Unsubscribes", () => repos().campaign.listSuppressions(5000), []),
      load("Saved settings", () => repos().settings.get(), null),
      load("Your own list", () => repos().marketingContact.list(), []),
    ]);

  const counts = countSubscribers(
    buildSubscribers({ settlements, deals, suppressions, contacts }),
  );

  /* Which values the store has not taken over yet, so the form can name
     the env var rather than leave a filled field unexplained. */
  const env = settingsFromEnv();
  const stored = (storedRow?.settings ?? {}) as Record<string, unknown>;
  const fromEnv = {
    postalAddress:
      !("postalAddress" in stored) && Boolean(env.postalAddress?.trim()),
    unsubscribeMailto:
      !("unsubscribeMailto" in stored) &&
      Boolean(env.unsubscribeMailto?.trim()),
  };

  const senderAuth = await checkSenderAuth(senderDomain(broker.email));
  const runsPerDay = scheduledRunsPerDay();

  return (
    <>
      <MailflowNav active="settings" />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <MailflowTopBar broker={{ name: broker.name, initials: broker.initials }} />
        <MailflowContent>
          <PageTitle
            title="Settings"
            context={
              storedRow
                ? `Last changed ${storedRow.updatedAt.toLocaleDateString("en-AU", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}`
                : "Running on defaults — nothing saved yet"
            }
          />

          {/* First thing under the title, because "is any of this being
              kept" outranks every setting below it. */}
          <LoadProblems failures={failures} settingsLink={false} />

          <div id="database" className="scroll-mt-4">
            <DatabasePanel
              config={databaseConfig()}
              detailHref="/marketing/settings/database"
            />
          </div>

          <ConnectionTests />
          <SenderAuthCard auth={senderAuth} />

          <SettingsForm
            initial={settings}
            contactCount={counts.active}
            runsPerDay={runsPerDay}
            fromEnv={fromEnv}
          />
          <SignatureForm
            initial={settings.signature}
            postalAddress={settings.postalAddress}
          />
          <MailflowAccess rows={await accessRows()} />
        </MailflowContent>
      </div>
    </>
  );
}

/** Everyone on the team with a mailbox, and whether they have Mailflow. */
async function accessRows(): Promise<AccessRow[]> {
  const members = new Set(await listMailflowMembers());
  return Promise.all(
    TEAM.filter((m) => m.email).map(async (m) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      admin: await canAccessAdmin(m.id),
      member: members.has(m.id),
    })),
  );
}
