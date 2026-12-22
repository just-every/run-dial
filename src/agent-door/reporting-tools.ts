import { z } from "zod";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { refusal } from "./refusals";
import type { AppServices } from "../core/app/services";
import { reportPeriodSchema, reportTileKeys } from "../core/features/reports/client";
import { reportOpportunities } from "../core/features/bookings/opportunities";
import { bookingReadClass, bookingResult, stateDigest } from "./booking-native-state";
import { resourceText } from "./resource-definition";
import { nativeTool, objectOutput } from "./native-tool";
import { personInput } from "./whose";

// A tracked source or cancellation reason may itself contain a private URL.
// Opaque bucket handles retain exact native drill-through without returning it.
const bucketLimit = 200;
const bucketHandle = async (bucket: string) => bucket.length <= bucketLimit && resourceText(bucket) === bucket ? bucket : `private-bucket:${await stateDigest(bucket)}`;

// The door ignores undeclared arguments. Explicitly refuse identity selectors
// so a seller cannot mistake an unfiltered page for an exact lookup.
const reportInput = reportPeriodSchema.extend({
  hostId: z.never().optional(), teamId: z.never().optional(),
  opportunityId: z.never().optional(), installationId: z.never().optional(), bookingReference: z.never().optional(),
  person: personInput,
});

export function reportingTools(services: AppServices): ToolDefinition[] {
  return [
    nativeTool({
      name: "dial.reports.scheduling", title: "Read scheduling analytics", scope: "dial:read", readOnly: true,
      description: "Run the native scheduling report for one person in their host dates. Defaults to the 30 days through today. Supply utm_campaign to limit every tile to that exact, case-sensitive campaign. Definitions, imported counts and exact native money outcomes accompany every tile.",
      input: reportInput, outputSchema: objectOutput, classes: ["sensitive"], clauses: ["REPORT-001", "PAY-003"], untrusted: true,
      classify: () => bookingReadClass(),
      async run(args, { whose, named }) {
        const result = await services.reports.report({ ...args, nativeHostOnly: true, person: whose });
        if (result.kind !== "report") throw refusal(result.kind);
        const { utm_campaign, tiles, ...report } = result.report;
        return { result: {
          ...(named ? { person: named } : {}),
          ...report,
          ...(utm_campaign ? { utm_campaign: resourceText(utm_campaign) } : {}),
          tiles: await Promise.all(tiles.map(async tile => ({
            ...tile,
            groups: await Promise.all(tile.groups.map(async group => ({
              ...group,
              rows: await Promise.all(group.rows.map(async row => ({
                ...row, label: resourceText(row.label), bucket: await bucketHandle(row.bucket),
              }))),
            }))),
          }))),
        } };
      },
    }),
    nativeTool({
      name: "dial.reports.drill_through", title: "Read report tile bookings", scope: "dial:read", readOnly: true,
      description: "Use the native report member set to page exactly the bookings counted by one tile or returned bucket key. Repeat the report's host dates, eventTypeId and utm_campaign filters. Use tile attendance and bucket attended for the current mark. Attribution is visitor input. opportunityAssociation identifies only a machine-supplied link. Recheck upstream facts independently. Never infer qualification, attendance, payment or consent from a link. Up to 500 records per page, default 100.",
      input: reportInput.required({ fromDate: true, throughDate: true }).extend({ tile: z.enum(reportTileKeys), bucket: z.string().max(bucketLimit).optional(),
        limit: z.number().int().min(1).max(500).default(100), offset: z.number().int().min(0).default(0) }),
      outputSchema: objectOutput, classes: ["sensitive"], clauses: ["REPORT-001", "REPORT-002"], untrusted: true,
      classify: args => bookingReadClass(args.limit),
      async run({ tile, bucket, limit, offset, ...dates }, ctx) {
        const period = { ...dates, person: ctx.whose };
        let nativeBucket = bucket;
        if (bucket?.startsWith("private-bucket:")) {
          const report = await services.reports.report({ ...period, nativeHostOnly: true });
          if (report.kind !== "report") throw refusal(report.kind);
          const candidates = report.report.tiles.find(entry => entry.key === tile)?.groups.flatMap(group => group.rows) ?? [];
          const handles = await Promise.all(candidates.map(async row => ({ native: row.bucket, handle: await bucketHandle(row.bucket) })));
          nativeBucket = handles.find(entry => entry.handle === bucket)?.native;
          if (!nativeBucket) throw new ToolRefusal("report_bucket_not_found", "The selected bucket is missing from this report.", {
            next: "Run dial.reports.scheduling again and use a bucket from the same tile and filters.",
          });
        }
        const members = await services.reports.members({ ...period, nativeHostOnly: true }, tile, nativeBucket);
        if (members.kind !== "members") throw refusal(members.kind);
        const listed = await services.bookings.listForOperatorWithCount({ nativeHostOnly: true, ids: members.ids, eventTypeId: period.eventTypeId, limit, offset });
        const associations = await reportOpportunities(ctx.db, listed.bookings.map(row => row.id));
        return { result: {
          ...(ctx.named ? { person: ctx.named } : {}),
          bookings: listed.bookings.map(row => ({ ...bookingResult(row), opportunityAssociation: associations.get(row.id) ?? null })),
          totalCount: listed.totalCount, limit, offset, tile, bucket: bucket ? resourceText(bucket) : null,
        } };
      },
    }),
  ];
}
