import { z } from "zod";

export const aiPriorityThemeSchema = z.object({
  theme: z.string().trim().min(3).max(200),
  rationale: z.string().trim().min(5).max(800),
  affectedCount: z.number().int().min(0),
});

export const aiFindingInterpretationItemSchema = z.object({
  findingId: z.string().trim().min(1),
  plainEnglishExplanation: z.string().trim().min(10).max(2000),
  whyItMatters: z.string().trim().min(10).max(2000),
  whatDataIndicates: z.string().trim().min(10).max(2000),
  whatItDoesNotProve: z.string().trim().min(10).max(2000),
  recommendedAction: z.string().trim().min(10).max(2000),
  implementationPriority: z.enum(["P1", "P2", "P3"]),
  expectedDirection: z.string().trim().min(5).max(1200),
  verificationMethod: z.string().trim().min(10).max(1200),
  confidenceAndLimitations: z.string().trim().min(10).max(2000),
});

export const aiRunInterpretationResponseSchema = z.object({
  executiveSummary: z.string().trim().min(20).max(4000),
  priorityThemes: z.array(aiPriorityThemeSchema).min(1).max(5),
  dataCaveats: z.string().trim().min(10).max(2500),
  findingInterpretations: z.array(aiFindingInterpretationItemSchema).min(1).max(20),
});

export type AiRunInterpretationPayload = z.infer<
  typeof aiRunInterpretationResponseSchema
>;
export type AiFindingInterpretationItem = z.infer<
  typeof aiFindingInterpretationItemSchema
>;
export type AiPriorityTheme = z.infer<typeof aiPriorityThemeSchema>;

/**
 * OpenAI Strict Structured Output JSON Schema.
 * Every object explicitly declares required properties and additionalProperties: false.
 */
export const OPENAI_RUN_INTERPRETATION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "executiveSummary",
    "priorityThemes",
    "dataCaveats",
    "findingInterpretations",
  ],
  properties: {
    executiveSummary: { type: "string" },
    priorityThemes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["theme", "rationale", "affectedCount"],
        properties: {
          theme: { type: "string" },
          rationale: { type: "string" },
          affectedCount: { type: "integer" },
        },
      },
    },
    dataCaveats: { type: "string" },
    findingInterpretations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "findingId",
          "plainEnglishExplanation",
          "whyItMatters",
          "whatDataIndicates",
          "whatItDoesNotProve",
          "recommendedAction",
          "implementationPriority",
          "expectedDirection",
          "verificationMethod",
          "confidenceAndLimitations",
        ],
        properties: {
          findingId: { type: "string" },
          plainEnglishExplanation: { type: "string" },
          whyItMatters: { type: "string" },
          whatDataIndicates: { type: "string" },
          whatItDoesNotProve: { type: "string" },
          recommendedAction: { type: "string" },
          implementationPriority: { type: "string", enum: ["P1", "P2", "P3"] },
          expectedDirection: { type: "string" },
          verificationMethod: { type: "string" },
          confidenceAndLimitations: { type: "string" },
        },
      },
    },
  },
} as const;

/**
 * Gemini REST API responseSchema (OpenAPI 3.0 subset).
 * Gemini does NOT allow additionalProperties on schema objects.
 */
export const GEMINI_RUN_INTERPRETATION_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: [
    "executiveSummary",
    "priorityThemes",
    "dataCaveats",
    "findingInterpretations",
  ],
  properties: {
    executiveSummary: { type: "STRING" },
    priorityThemes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["theme", "rationale", "affectedCount"],
        properties: {
          theme: { type: "STRING" },
          rationale: { type: "STRING" },
          affectedCount: { type: "INTEGER" },
        },
      },
    },
    dataCaveats: { type: "STRING" },
    findingInterpretations: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: [
          "findingId",
          "plainEnglishExplanation",
          "whyItMatters",
          "whatDataIndicates",
          "whatItDoesNotProve",
          "recommendedAction",
          "implementationPriority",
          "expectedDirection",
          "verificationMethod",
          "confidenceAndLimitations",
        ],
        properties: {
          findingId: { type: "STRING" },
          plainEnglishExplanation: { type: "STRING" },
          whyItMatters: { type: "STRING" },
          whatDataIndicates: { type: "STRING" },
          whatItDoesNotProve: { type: "STRING" },
          recommendedAction: { type: "STRING" },
          implementationPriority: { type: "STRING", enum: ["P1", "P2", "P3"] },
          expectedDirection: { type: "STRING" },
          verificationMethod: { type: "STRING" },
          confidenceAndLimitations: { type: "STRING" },
        },
      },
    },
  },
} as const;

export function validateAiGrounding(
  parsed: AiRunInterpretationPayload,
  submittedFindingIds: string[]
): { valid: true } | { valid: false; reason: string } {
  const allowedSet = new Set(submittedFindingIds);
  const seen = new Set<string>();

  for (const item of parsed.findingInterpretations) {
    if (!allowedSet.has(item.findingId)) {
      return {
        valid: false,
        reason: `AI response referenced unknown findingId "${item.findingId}".`,
      };
    }
    if (seen.has(item.findingId)) {
      return {
        valid: false,
        reason: `AI response duplicated findingId "${item.findingId}".`,
      };
    }
    seen.add(item.findingId);
  }

  for (const id of submittedFindingIds) {
    if (!seen.has(id)) {
      return {
        valid: false,
        reason: `AI response omitted interpretation for findingId "${id}".`,
      };
    }
  }

  return { valid: true };
}
