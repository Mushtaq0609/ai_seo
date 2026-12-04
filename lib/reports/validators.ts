import { z } from "zod";
import { DEFAULT_REPORT_SECTIONS } from "@/lib/reports/types";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const reportSectionsSchema = z
  .object({
    executiveSummary: z.boolean().default(true),
    gscPerformance: z.boolean().default(true),
    ga4Performance: z.boolean().default(true),
    topPages: z.boolean().default(true),
    topQueries: z.boolean().default(true),
    countriesAndDevices: z.boolean().default(true),
    findingsAndRecommendations: z.boolean().default(true),
    dataLimitations: z.boolean().default(true),
  })
  .default(DEFAULT_REPORT_SECTIONS);

export const createReportBodySchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    preset: z
      .enum(["7d", "28d", "90d", "prev_month", "custom"])
      .default("28d"),
    from: z.string().regex(ISO_DATE_RE, "from must be YYYY-MM-DD").optional(),
    to: z.string().regex(ISO_DATE_RE, "to must be YYYY-MM-DD").optional(),
    compare: z
      .enum(["previous_period", "previous_year"])
      .default("previous_period"),
    analysisRunId: z.string().trim().min(1).max(30).nullable().optional(),
    includedSections: reportSectionsSchema.optional(),
  })
  .refine(
    (val) => {
      if (val.preset === "custom") {
        return Boolean(val.from && val.to);
      }
      return true;
    },
    {
      message: "from and to dates are required when preset is custom",
      path: ["from"],
    }
  );

export const listReportsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
