import { z } from "zod";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const runAnalysisBodySchema = z
  .object({
    preset: z
      .enum(["7d", "28d", "90d", "prev_month", "custom"])
      .default("28d"),
    from: z.string().regex(ISO_DATE_RE, "from must be YYYY-MM-DD").optional(),
    to: z.string().regex(ISO_DATE_RE, "to must be YYYY-MM-DD").optional(),
    compare: z
      .enum(["previous_period", "previous_year"])
      .default("previous_period"),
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

export const listAnalysisRunsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const getAnalysisRunQuerySchema = z.object({
  severity: z
    .enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"])
    .optional(),
  category: z
    .enum([
      "CTR_OPPORTUNITY",
      "TRAFFIC_DECLINE",
      "VISIBILITY_SHIFT",
      "RANKING_MOVEMENT",
      "ENGAGEMENT_GAP",
      "CONVERSION_GAP",
      "PAGE_OVERLAP",
      "CROSS_SOURCE_DIVERGENCE",
    ])
    .optional(),
  ruleId: z.string().trim().min(1).max(80).optional(),
});
