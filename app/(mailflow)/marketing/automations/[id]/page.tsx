import { ApprovalBar, ApprovalNotice } from "@/components/mailflow/ApprovalBar";
import { mailflowRole } from "@/lib/auth/permissions";
import { notFound } from "next/navigation";
import { MailflowNav } from "@/components/mailflow/MailflowNav";
import { MailflowTopBar } from "@/components/mailflow/MailflowTopBar";
import { MailflowContent, PageTitle } from "@/components/mailflow/MailflowPage";
import { AutomationEditor } from "@/components/mailflow/AutomationEditor";
import { currentSettings } from "@/lib/mailflow/current-settings";
import { portalBaseUrl } from "@/lib/portal-link";
import { AutomationControls } from "@/components/mailflow/AutomationControls";
import { TriggerTargetPicker } from "@/components/mailflow/TriggerTargetPicker";
import { GoalPicker } from "@/components/mailflow/GoalPicker";
import { DateTriggerPicker } from "@/components/mailflow/DateTriggerPicker";
import { currentBroker } from "@/lib/auth/current-broker";
import { repos } from "@/lib/db/repos";
import { TEAM, teamMember } from "@/lib/team";
import { STAGES } from "@/lib/clients/salestrekker/types";
import { AutomationFlowSchema } from "@/lib/automations/types";
import { validateFlow } from "@/lib/automations/engine";

export const metadata = { title: "Sequence · Mailflow" };

export default async function AutomationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const broker = await currentBroker();

  const automation = await repos().automation.get(id);
  if (!automation) notFound();
  /* Someone given Mailflow on its own changes only sequences that send
     under their name; anyone else's is shown read-only. */
  const isAdmin = (await mailflowRole(broker.id)) === "admin";
  const mine = isAdmin || automation.fromBrokerId === broker.id;

  const parsed = AutomationFlowSchema.safeParse(automation.flow);
  const [stats, runs, settings, tagCounts] = await Promise.all([
    repos().automation.nodeStats(automation.id),
    repos().automation.listRuns(automation.id, { limit: 5000 }),
    currentSettings(),
    repos().contactTag.counts(),
  ]);

  /* A signup trigger stores the form's id; the card has to name it.
     Fetched only for that trigger kind — every other sequence would be
     paying for a row it never reads. */
  const triggerForm =
    parsed.success && parsed.data.trigger.kind === "form-submission"
      ? await repos().form.get(parsed.data.trigger.formId)
      : null;

  /* The choice this sequence's trigger needs, if it needs one. Loaded
     only for the two kinds that do — a settlement anniversary has no
     form or tag to pick. */
  const picks =
    parsed.success &&
    (parsed.data.trigger.kind === "form-submission" ||
      parsed.data.trigger.kind === "tag-added")
      ? await (async () => {
          const kind = parsed.data.trigger.kind as
            | "form-submission"
            | "tag-added";
          if (kind === "form-submission") {
            const [forms, counts] = await Promise.all([
              repos().form.list({ statuses: ["live", "draft"] }),
              repos().form.submissionCounts(),
            ]);
            return {
              kind,
              forms: forms.map((f) => ({
                id: f.id,
                name: f.name,
                submissions: counts[f.id] ?? 0,
              })),
              tags: [],
            };
          }
          return { kind, forms: [], tags: tagCounts };
        })()
      : null;

  /* Where everyone currently sits. The canvas shows this per node
     because "six people are waiting somewhere in the sequence" is only
     useful once you can see which step they are waiting on. */
  const waitingByNode: Record<string, number> = {};
  for (const run of runs) {
    if (run.status !== "waiting") continue;
    waitingByNode[run.currentNodeId] = (waitingByNode[run.currentNodeId] ?? 0) + 1;
  }

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);
  const enteredThisMonth = runs.filter((r) => r.enteredAt >= startOfMonth).length;
  const inFlight = runs.filter((r) => r.status === "waiting").length;
  const reachedGoal = runs.filter((r) => r.status === "goal").length;

  const stageLabels = Object.fromEntries(STAGES.map((s) => [s.id, s.shortLabel]));
  const problems = parsed.success ? validateFlow(parsed.data) : [];

  const context = [
    automation.activatedAt
      ? `Running since ${automation.activatedAt.toLocaleDateString("en-AU", {
          day: "numeric",
          month: "long",
          year: "numeric",
        })}`
      : "Not turned on yet",
    `${runs.length} ${runs.length === 1 ? "contact has" : "contacts have"} entered`,
    `${inFlight} waiting somewhere in the sequence`,
    `Sends from ${teamMember(automation.fromBrokerId).name}`,
  ].join(" · ");

  return (
    <>
      <MailflowNav active="automations" />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <MailflowTopBar
          broker={{ name: broker.name, initials: broker.initials }}
          record={{
            name: automation.name,
            status: automation.status,
            backHref: "/marketing/automations",
          }}
        />
        <MailflowContent>
          <PageTitle
            title={automation.name}
            context={context}
            actions={
              mine ? (
                <AutomationControls
                  id={automation.id}
                  status={automation.status}
                  needsApproval={!isAdmin}
                  approvalStatus={automation.approvalStatus}
                />
              ) : undefined
            }
          />

          {isAdmin && automation.approvalStatus === "pending" && automation.approvalRequestedBy && (
            <ApprovalBar
              kind="sequence"
              id={automation.id}
              requesterName={teamMember(automation.approvalRequestedBy).name}
              requestedAt={new Date(automation.approvalRequestedAt ?? automation.updatedAt).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Sydney" })}
              detail={`It goes only to ${teamMember(automation.fromBrokerId).name.split(" ")[0]}'s own clients, from the next check after you approve it.`}
            />
          )}
          {!isAdmin && mine && automation.approvalStatus === "returned" && (
            <div className="mb-4">
              <ApprovalNotice status="returned" note={automation.approvalNote} />
            </div>
          )}
          {!isAdmin && mine && automation.status === "live" && (
            <p className="mb-4 rounded-md border border-hairline bg-paper-warm px-3 py-2 text-[12px] text-ink-soft">
              This sequence is on. To change it, pause it first. Turning it back on needs approval again.
            </p>
          )}
          {!mine && (
            <p className="mb-4 rounded-md border border-hairline bg-paper-warm px-3 py-2 text-[12px] text-ink-soft">
              This sequence sends under {teamMember(automation.fromBrokerId).name}&apos;s name, so only
              they or an admin can change it.
            </p>
          )}

          {problems.length > 0 && automation.status !== "live" && (
            <div
              className="mb-4 rounded-md border px-3.5 py-2.5"
              style={{ backgroundColor: "#fbf0ef", borderColor: "#eccfcd" }}
            >
              <p className="text-[12px] font-semibold" style={{ color: "#8a3733" }}>
                {problems.length === 1
                  ? "One thing to fix before this can run"
                  : `${problems.length} things to fix before this can run`}
              </p>
              <ul className="mt-1 space-y-0.5">
                {problems.map((p) => (
                  <li key={p} className="text-[11.5px]" style={{ color: "#8a3733" }}>
                    {p}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {mine && picks && parsed.success && (
            <TriggerTargetPicker
              automationId={automation.id}
              kind={picks.kind}
              current={
                picks.kind === "form-submission"
                  ? (parsed.data.trigger as { formId: string }).formId
                  : (parsed.data.trigger as { tag: string }).tag
              }
              forms={picks.forms}
              tags={picks.tags}
              locked={automation.status === "live"}
            />
          )}

          {mine && parsed.success && parsed.data.trigger.kind === "date" && (
            <DateTriggerPicker
              automationId={automation.id}
              current={{
                fieldId: parsed.data.trigger.fieldId,
                days: parsed.data.trigger.days,
                when: parsed.data.trigger.when,
              }}
              fields={settings.dateFields}
              locked={automation.status === "live"}
            />
          )}

          {mine && parsed.success && (
            <GoalPicker
              automationId={automation.id}
              current={parsed.data.goal ?? null}
              stages={STAGES.map((s) => ({ id: s.id, label: s.shortLabel }))}
              tags={tagCounts}
              reached={reachedGoal}
            />
          )}

          {parsed.success ? (
            <AutomationEditor
              automationId={automation.id}
              live={automation.status === "live"}
              readOnly={!mine || (!isAdmin && (automation.status === "live" || automation.approvalStatus === "pending"))}
              fromBrokerId={automation.fromBrokerId}
              fromName={teamMember(automation.fromBrokerId).name}
              signature={settings.signature}
              postalAddress={settings.postalAddress}
              images={(await repos().media.list())
                .filter((f) => f.contentType.startsWith("image/"))
                .slice(0, 60)
                .map((f) => ({ id: f.id, name: f.name, alt: f.altText }))}
              appUrl={portalBaseUrl()}
              canvas={{
                flow: parsed.data,
                stats,
                waitingByNode,
                entered: runs.length,
                enteredThisMonth,
                stageLabel:
                  parsed.data.trigger.kind === "pipeline-stage"
                    ? stageLabels[parsed.data.trigger.stageId]
                    : undefined,
                formName: triggerForm?.name,
                dateLabel:
                  parsed.data.trigger.kind === "date"
                    ? settings.dateFields.find(
                        (f) => f.id === (parsed.data.trigger as { fieldId: string }).fieldId,
                      )?.label
                    : undefined,
                brokerNames: Object.fromEntries(TEAM.map((m) => [m.id, m.short])),
              }}
            />
          ) : (
            <p className="text-[12.5px] text-danger">
              This sequence could not be read.
            </p>
          )}
        </MailflowContent>
      </div>
    </>
  );
}
