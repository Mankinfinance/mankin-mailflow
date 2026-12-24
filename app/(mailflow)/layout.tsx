import { redirect } from "next/navigation";
import { currentBroker } from "@/lib/auth/current-broker";
import { canUseMailflow, isUserDisabled, mailflowRole } from "@/lib/auth/permissions";
import { CommandPalette, type CommandRecord } from "@/components/mailflow/CommandPalette";
import { repos } from "@/lib/db/repos";
import { MailflowAssistant } from "@/components/mailflow/Assistant";
import { NativeAppChrome } from "@/components/mailflow/NativeAppChrome";

/**
 * Mailflow route-group layout — the marketing module's own shell.
 *
 * Separate from the (dashboard) group because Mailflow carries its own
 * left navigation; the two share the app's tokens and auth, not their
 * chrome. Access-gated at the layout so a deep link into any marketing
 * screen bounces the same way, rather than each page repeating the check.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MailflowLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const broker = await currentBroker();
  /* Both destinations were LoanFlow's — `/access-revoked` and
     `/dashboard` — and neither route exists here, so being turned away
     from Mailflow produced a 404 that read as a broken product rather
     than a closed door. */
  if (await isUserDisabled(broker.id)) redirect("/no-access");
  /* LoanFlow admins, and anyone given Mailflow in its Settings. */
  if (!(await canUseMailflow(broker.id))) redirect("/no-access");

  /* What the command bar can jump to. Never allowed to stop the page
     loading: on a failure it simply offers screens and actions. */
  const isAdmin = (await mailflowRole(broker.id)) === "admin";
  const records = async (
    list: () => Promise<Array<{ id: string; name: string; status: string; updatedAt: Date }>>,
  ): Promise<CommandRecord[]> => {
    try {
      return (await list())
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, 60)
        .map(({ id, name, status }) => ({ id, name, status }));
    } catch {
      return [];
    }
  };
  const [campaigns, sequences] = await Promise.all([
    records(() => repos().campaign.list()),
    records(() => repos().automation.list()),
  ]);

  return (
    <div className="mf-app mf-canvas flex h-screen w-full overflow-hidden">
      {children}
      <CommandPalette isAdmin={isAdmin} campaigns={campaigns} sequences={sequences} />
      {/* In the layout, which stays mounted across navigation, so a
          question asked on one screen is still there on the next. */}
      <MailflowAssistant firstName={broker.name.split(" ")[0] || broker.name} />
      {/* The mobile app's pull-to-refresh; nothing in a browser. */}
      <NativeAppChrome />
    </div>
  );
}
