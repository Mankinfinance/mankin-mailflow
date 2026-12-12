"use server";

import { revalidatePath } from "next/cache";
import { TEAM } from "@/lib/team";
import { canAccessAdmin } from "@/lib/auth/permissions";
import { requireMailflowAdmin } from "@/lib/auth/mailflow-access";
import { addMailflowMember, removeMailflowMember } from "@/lib/mailflow-members";
import { auditLog } from "@/lib/audit";

/**
 * Who can use Mailflow without being a LoanFlow admin. Admin-only, and
 * audited by name: a member can email clients under their own name.
 */

type Result = { ok: true } | { ok: false; error: string };

export async function setMailflowAccessAction(teamId: string, allowed: boolean): Promise<Result> {
  const auth = await requireMailflowAdmin();
  if (!auth.ok) return auth;

  /* Only someone on the team with a mailbox: Mailflow sends from it. */
  const member = TEAM.find((m) => m.id === teamId && m.email);
  if (!member) return { ok: false, error: "That person isn't on the team." };
  if (await canAccessAdmin(teamId)) {
    return { ok: false, error: `${member.name} is an admin, so they already have all of Mailflow.` };
  }

  if (allowed) await addMailflowMember(teamId, auth.brokerId);
  else await removeMailflowMember(teamId);

  await auditLog({
    actor: { type: "broker", id: auth.brokerId },
    action: allowed ? "mailflow.access.grant" : "mailflow.access.revoke",
    meta: { teamId, name: member.name },
  });
  revalidatePath("/marketing/settings");
  return { ok: true };
}
