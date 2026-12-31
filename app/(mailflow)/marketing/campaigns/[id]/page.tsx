import { ApprovalBar } from "@/components/mailflow/ApprovalBar";
import { mailflowRole } from "@/lib/auth/permissions";
import { notFound } from "next/navigation";
import { MailflowNav } from "@/components/mailflow/MailflowNav";
import { MailflowTopBar } from "@/components/mailflow/MailflowTopBar";
import { MailflowContent, PageTitle } from "@/components/mailflow/MailflowPage";
import { MailflowEditor } from "@/components/mailflow/MailflowEditor";
import { currentSettings } from "@/lib/mailflow/current-settings";
import { portalBaseUrl } from "@/lib/portal-link";
import { CampaignReport } from "@/components/mailflow/CampaignReport";
import { ReportHero } from "@/components/mailflow/ReportHero";
import { FollowUpButton } from "@/components/mailflow/FollowUpButton";
import { ExportCsvLink } from "@/components/mailflow/ExportCsvLink";
import { ClickMap } from "@/components/mailflow/ClickMap";
import { DomainBreakdown } from "@/components/mailflow/DomainBreakdown";
import { buildClickMap } from "@/lib/campaigns/click-map";
import { buildDomainBreakdown, describeOutlier } from "@/lib/campaigns/domains";
import { bestPerformingLink } from "@/lib/campaigns/click-map";
import {
  buildComparison,
  buildFunnel,
  buildHourOfDay,
  buildInsights,
  buildLenderSegments,
  buildOpenDelay,
  buildProgress,
  buildSourceSegments,
  toReportPeople,
  type PastCampaign,
} from "@/lib/campaigns/report";
import {
  ComparisonCard,
  FunnelChart,
  HourChart,
  InsightList,
  OpenDelayChart,
  SegmentTable,
  SendProgress,
} from "@/components/mailflow/CampaignInsights";
import {
  bestSendHour,
  buildSendTimeModelFromClicks,
} from "@/lib/campaigns/engagement";
import { CampaignControls } from "@/components/campaigns/CampaignControls";
import type { CurvePoint } from "@/components/mailflow/EngagementCurve";
import { currentBroker } from "@/lib/auth/current-broker";
import { getSalestrekkerClient } from "@/lib/clients/salestrekker";
import { listSettlements } from "@/lib/settlements-store";
import { repos } from "@/lib/db/repos";
import { TEAM, teamMember } from "@/lib/team";
import { STAGES } from "@/lib/clients/salestrekker/types";
import { AudienceFilterSchema, isEditable } from "@/lib/campaigns/types";
import type { CampaignStatus } from "@/lib/campaigns/types";
import { previewAudienceAction } from "@/app/(mailflow)/marketing/campaigns/actions";

export const metadata = { title: "Campaign · Mailflow" };

export default async function MarketingCampaignPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const broker = await currentBroker();

  const campaign = await repos().campaign.get(id);
  if (!campaign) notFound();

  const audience = AudienceFilterSchema.parse(campaign.audience);
  const editable = isEditable(campaign.status as CampaignStatus);
  /* Someone given Mailflow on its own sends only as themselves: they
     see only themselves as a sender, and someone else's campaign is
     theirs to read, not change. */
  const isAdmin = (await mailflowRole(broker.id)) === "admin";
  const mine = isAdmin || campaign.fromBrokerId === broker.id;

  const [stats, settlements, deals, allTags, segmentRows, settings] = await Promise.all([
    repos().campaign.stats(campaign.id),
    listSettlements(),
    getSalestrekkerClient().listDeals(),
    repos().contactTag.counts(),
    repos().segment.list(),
    currentSettings(),
  ]);

  /* A segment whose stored filter no longer parses is dropped rather
     than offered: applying it would silently reset the audience. */
  const segments = segmentRows.flatMap((row) => {
    const parsed = AudienceFilterSchema.safeParse(row.filter);
    if (!parsed.success) return [];
    return [
      {
        id: row.id,
        name: row.name,
        description: row.description,
        filter: parsed.data,
      },
    ];
  });

  const senders = TEAM.filter(
    (m) => m.email && (isAdmin || m.id === broker.id || m.id === campaign.fromBrokerId),
  ).map((m) => ({
    id: m.id,
    name: m.name,
    short: m.short,
    initials: m.initials,
  }));

  if (editable) {
    const lenderCodes = [
      ...new Set(settlements.map((s) => s.lenderCode).filter(Boolean)),
    ].sort();
    // A real count on first paint, so the rail never opens on a zero that
    // then jumps once the client-side recount lands.
    const initial = await previewAudienceAction(audience, campaign.topicId, campaign.fromBrokerId);

    /* The hour to schedule for, from every click the firm has recorded.
       Shown beside the scheduler rather than applied silently: the
       broker is the one who knows whether this particular email should
       land at the hour the last hundred did. */
    const clicks = await repos().campaign.clickTimestamps();
    const bestHour = bestSendHour([], buildSendTimeModelFromClicks(clicks));

    return (
      <Shell
        broker={broker}
        canControl={mine}
        campaign={campaign}
        title={campaign.name}
        context={`Draft · last saved ${campaign.updatedAt.toLocaleString("en-AU")}`}
      >
        {isAdmin && campaign.approvalStatus === "pending" && campaign.approvalRequestedBy && (
          <ApprovalBar
            kind="campaign"
            id={campaign.id}
            requesterName={teamMember(campaign.approvalRequestedBy).name}
            requestedAt={new Date(campaign.approvalRequestedAt ?? campaign.updatedAt).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Sydney" })}
            detail={`It goes only to ${teamMember(campaign.fromBrokerId).name.split(" ")[0]}'s own clients (the count is on the right), ${
              campaign.approvalScheduledFor
                ? `from ${new Date(campaign.approvalScheduledFor).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Sydney" })}`
                : "as soon as you approve it"
            }.`}
          />
        )}
        {!mine && (
          <p className="mb-3 rounded-md border border-hairline bg-paper-warm px-3 py-2 text-[12px] text-ink-soft">
            This campaign goes out under {teamMember(campaign.fromBrokerId).name}&apos;s name, so only
            they or an admin can change or send it. Duplicate it to send your own version.
          </p>
        )}
        <MailflowEditor
          campaign={{
            id: campaign.id,
            name: campaign.name,
            subject: campaign.subject,
            preheader: campaign.preheader ?? "",
            subjectB: campaign.subjectB ?? "",
            abTestPercent: campaign.abTestPercent,
            body: campaign.body,
            fromBrokerId: campaign.fromBrokerId,
            audience,
            trackOpens: campaign.trackOpens,
            trackClicks: campaign.trackClicks,
            topicId: campaign.topicId ?? "",
            footer: campaign.footer === "partner" ? "partner" : "client",
          }}
          topics={settings.topics}
          images={(await repos().media.list())
            .filter((f) => f.contentType.startsWith("image/"))
            .slice(0, 60)
            .map((f) => ({ id: f.id, name: f.name, alt: f.altText }))}
          appUrl={portalBaseUrl()}
          brokers={senders}
          needsApproval={!isAdmin}
          team={TEAM.filter((m) => m.email).map((m) => ({ id: m.id, name: m.name }))}
          approval={{
            status: (campaign.approvalStatus as "pending" | "returned" | null) ?? null,
            note: campaign.approvalNote ?? null,
            requestedAt: campaign.approvalRequestedAt
              ? new Date(campaign.approvalRequestedAt).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Sydney" })
              : null,
          }}
          scopedSenders={(
            await Promise.all(
              senders.map(async (m): Promise<string | null> =>
                (await mailflowRole(m.id)) === "admin" ? null : m.id,
              ),
            )
          ).filter((x): x is string => x !== null)}
          lenderCodes={lenderCodes}
          stages={STAGES.map((s) => ({ id: s.id, label: s.shortLabel }))}
          allTags={allTags}
          segments={segments}
          bestHour={bestHour}
          sourceCounts={{
            settlements: settlements.filter((s) => s.loanStatus === "active").length,
            deals: deals.filter((d) => d.nurturedAt === null).length,
            contacts: (await repos().marketingContact.list()).length,
          }}
          initialPreview={initial.ok ? initial.preview : null}
          signature={settings.signature}
          postalAddress={settings.postalAddress}
        />
      </Shell>
    );
  }

  const [recipients, links] = await Promise.all([
    repos().campaign.listRecipients(campaign.id, { limit: 5000 }),
    repos().campaign.linkClicks(campaign.id),
  ]);

  const curve = buildCurve(recipients, campaign.startedAt);

  /* Both built from data already in hand — the recipient rows and the
     per-URL click counts the report was loading anyway. */
  const clickMap = buildClickMap({
    body: campaign.body,
    clicks: links,
    delivered: stats.sent,
  });
  const domains = buildDomainBreakdown(recipients);
  const problems = recipients.filter(
    (r) => r.status === "failed" || r.status === "skipped",
  );
  const hoursSinceSend = campaign.startedAt
    ? (Date.now() - campaign.startedAt.getTime()) / 3_600_000
    : null;

  /* The report beyond the counts: progress, the funnel, timing, who
     responded, how it compares, and what to make of it. */
  const progress = buildProgress({ recipients, batchSize: settings.batchSize });
  const funnel = buildFunnel(recipients);
  const delay = buildOpenDelay(recipients);
  const hours = buildHourOfDay(recipients);
  const sources = buildSourceSegments(recipients);
  const lenders = buildLenderSegments(recipients);
  const past: PastCampaign[] = await Promise.all(
    (await repos().campaign.list({ statuses: ["sent", "sending"] }))
      .filter((c) => c.id !== campaign.id && c.startedAt && (!campaign.startedAt || c.startedAt < campaign.startedAt))
      .sort((a, b) => (b.startedAt?.getTime() ?? 0) - (a.startedAt?.getTime() ?? 0))
      .slice(0, 12)
      .map(async (c) => {
        const s = await repos().campaign.stats(c.id);
        return { id: c.id, name: c.name, startedAt: c.startedAt, sent: s.sent, opened: s.opened, clicked: s.clicked, unsubscribed: s.unsubscribed };
      }),
  );
  const comparison = buildComparison(funnel, past);
  /* Who did what, for the clickable funnel. Only for someone who may
     see these clients: an admin, or the broker the campaign sends as. */
  const people = mine
    ? toReportPeople(
        recipients,
        stats.unsubscribed > 0
          ? new Map(
              (await repos().campaign.listSuppressions(5000))
                .filter((s) => s.campaignId === campaign.id)
                .map((s) => [s.email.toLowerCase(), { feedback: s.feedback, note: s.feedbackNote }]),
            )
          : new Map(),
      )
    : undefined;
  const lastSent = recipients.reduce<number>((m, r) => Math.max(m, r.sentAt?.getTime() ?? 0), 0);
  const top = bestPerformingLink(clickMap);
  const insightList = buildInsights({
    progress,
    funnel,
    delay,
    hours,
    comparison,
    sources,
    lenders,
    topLink: top ? { label: top.label, clicks: top.clicks, share: top.shareOfClicks } : null,
    hoursSinceLastSend: progress.done && lastSent ? (Date.now() - lastSent) / 3_600_000 : null,
    providerNote: describeOutlier(domains),
    canReadReplies: await (async () => {
      const [last] = await repos().audit.list({ action: "cron.replies.run", limit: 1 });
      if (!last) return null;
      return !(last.meta as { needsConsent?: boolean } | null)?.needsConsent;
    })(),
  });

  const sentLine = campaign.startedAt
    ? `Sent ${campaign.startedAt.toLocaleString("en-AU", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })} by ${teamMember(campaign.fromBrokerId).name}`
    : `Queued by ${teamMember(campaign.fromBrokerId).name}`;

  return (
    <Shell
      broker={broker}
      canControl={mine}
      campaign={campaign}
      title={campaign.name}
      context={`${sentLine} · ${audienceSummary(audience)}`}
    >
      <CampaignReport
        stats={stats}
        curve={curve}
        links={links}
        problems={problems}
        hoursSinceSend={hoursSinceSend}
        hero={
          <ReportHero
            total={stats.total}
            sent={stats.sent}
            failed={stats.failed}
            skipped={stats.skipped}
            opened={funnel.opened}
            clicked={funnel.clicked}
            replied={funnel.replied}
            unsubscribed={funnel.unsubscribed}
            done={progress.done}
            finishAt={progress.finishAt}
            sentLabel={
              campaign.completedAt
                ? `Finished ${campaign.completedAt.toLocaleString("en-AU", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Australia/Sydney" })}`
                : undefined
            }
          />
        }
        summary={
          <>
            <SendProgress progress={progress} />
            <InsightList insights={insightList} />
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 [&>*]:min-w-0">
              <FunnelChart funnel={funnel} people={people} campaignName={campaign.name} />
              <ComparisonCard comparison={comparison} />
            </div>
          </>
        }
        insights={
          <>
            <HourChart hours={hours} />
            <OpenDelayChart delay={delay} />
            <ClickMap map={clickMap} delivered={stats.sent} />
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 [&>*]:min-w-0">
              <SegmentTable
                title="Who responded"
                note="By where the client came from. Rates show once a group has 20 or more."
                rows={sources}
              />
              <SegmentTable
                title="By lender"
                note="Clients grouped by their current lender."
                rows={lenders}
              />
            </div>
            <DomainBreakdown breakdown={domains} />
          </>
        }
      />
      <div className="mt-3.5 flex flex-wrap items-start justify-between gap-3">
        <ExportCsvLink
          href={`/api/export/campaign?id=${campaign.id}`}
          label="Export results (CSV)"
        />
      </div>
      <div className="mt-3.5">
        <FollowUpButton
          campaignId={campaign.id}
          unopened={Math.max(0, stats.sent - stats.opened)}
        />
      </div>
    </Shell>
  );
}

function Shell({
  broker,
  canControl = true,
  campaign,
  title,
  context,
  children,
}: {
  broker: { name: string; initials: string; id: string };
  /** False for a member looking at someone else's campaign. */
  canControl?: boolean;
  campaign: { id: string; name: string; status: string };
  title: string;
  context: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <MailflowNav active="campaigns" />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <MailflowTopBar
          broker={{ name: broker.name, initials: broker.initials }}
          record={{
            name: campaign.name,
            status: campaign.status,
            backHref: "/marketing/campaigns",
          }}
        />
        <MailflowContent>
          <PageTitle
            title={title}
            context={context}
            actions={
              <CampaignControls id={campaign.id} status={campaign.status} readOnly={!canControl} />
            }
          />
          {children}
        </MailflowContent>
      </div>
    </>
  );
}

/**
 * Cumulative opens and clicks, bucketed by hour since the send started.
 * Recipients carry only the moment each thing happened, so the curve is
 * derived here rather than stored — one pass, and it stays correct if a
 * late open arrives.
 */
function buildCurve(
  recipients: Array<{ openedAt: Date | null; clickedAt: Date | null }>,
  startedAt: Date | null,
): CurvePoint[] {
  if (!startedAt) return [];
  const start = startedAt.getTime();

  const opensByHour = new Array(73).fill(0);
  const clicksByHour = new Array(73).fill(0);
  const bucket = (at: Date) =>
    Math.max(0, Math.min(72, Math.floor((at.getTime() - start) / 3_600_000)));

  for (const r of recipients) {
    if (r.openedAt) opensByHour[bucket(r.openedAt)] += 1;
    if (r.clickedAt) clicksByHour[bucket(r.clickedAt)] += 1;
  }

  const points: CurvePoint[] = [];
  let opens = 0;
  let clicks = 0;
  const elapsed = Math.min(72, Math.floor((Date.now() - start) / 3_600_000));
  for (let hour = 0; hour <= Math.max(1, elapsed); hour++) {
    opens += opensByHour[hour];
    clicks += clicksByHour[hour];
    points.push({ hour, opens, clicks });
  }
  return points;
}

/** "ANZ and CBA, settled Mar 2022 to Jun 2023" — the segment in a phrase,
 *  so a report is readable without opening the filter. */
function audienceSummary(audience: {
  lenderCodes: string[];
  settledFrom: string | null;
  settledTo: string | null;
  sources: string[];
}): string {
  const parts: string[] = [];
  if (audience.lenderCodes.length) {
    const lenders = audience.lenderCodes;
    parts.push(
      lenders.length === 1
        ? lenders[0]
        : `${lenders.slice(0, -1).join(", ")} and ${lenders[lenders.length - 1]}`,
    );
  }
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString("en-AU", { month: "short", year: "numeric" });
  if (audience.settledFrom && audience.settledTo) {
    parts.push(`settled ${fmt(audience.settledFrom)} to ${fmt(audience.settledTo)}`);
  } else if (audience.settledFrom) {
    parts.push(`settled from ${fmt(audience.settledFrom)}`);
  } else if (audience.settledTo) {
    parts.push(`settled to ${fmt(audience.settledTo)}`);
  }
  if (parts.length === 0) {
    const names = [
      audience.sources.includes("settlements") ? "the back-book" : null,
      audience.sources.includes("deals") ? "the live pipeline" : null,
      audience.sources.includes("contacts") ? "your own list" : null,
    ].filter((n): n is string => n !== null);
    parts.push(
      names.length === 0
        ? "nobody yet"
        : names.length === 1
          ? names[0]
          : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`,
    );
  }
  return parts.join(", ");
}
