import { sha256Hex } from "@/lib/crypto";
import { CONFIDENCE_ORDER, SEVERITY_ORDER } from "@/lib/seo/rules/shared";
import type {
  FindingConfidenceLiteral,
  FindingSeverityLiteral,
} from "@/lib/seo/types";

export const PROMPT_VERSION = "2026-12-phase6-v1" as const;
export const MAX_AI_FINDINGS_PER_RUN = 15;

export interface SanitizedAiFinding {
  findingId: string;
  ruleId: string;
  category: string;
  severity: FindingSeverityLiteral;
  confidence: FindingConfidenceLiteral;
  title: string;
  measuredFact: string;
  calculatedObservation: string;
  diagnosticHypothesis: string;
  affectedUrl: string | null;
  affectedQuery: string | null;
  relatedEntities: unknown;
  evidence: unknown;
  dataLimitations: string[];
}

export interface SanitizedAiRunInput {
  promptVersion: string;
  project: {
    websiteDomain: string;
    websiteUrl: string;
    country: string;
    timezone: string;
  };
  window: {
    preset: string;
    dateFrom: string;
    dateTo: string;
    compareMode: string;
    compareFrom: string;
    compareTo: string;
  };
  coverage: unknown;
  siteTotals: unknown;
  totalDeterministicFindings: number;
  selectedFindingCount: number;
  findings: SanitizedAiFinding[];
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER_OR_TOKEN_PATTERN =
  /\b(?:ya29\.[0-9A-Za-z\-_]+|1\/\/[0-9A-Za-z\-_]+|sk-[0-9A-Za-z\-_]{16,}|Bearer\s+[0-9A-Za-z\-_.]{12,})\b/gi;

export function scrubSensitiveText(input: string): string {
  return input
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(BEARER_OR_TOKEN_PATTERN, "[redacted-credential]");
}

function scrubUnknown(value: unknown): unknown {
  if (typeof value === "string") {
    return scrubSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubUnknown(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey.includes("token") ||
        lowerKey.includes("secret") ||
        lowerKey.includes("password") ||
        lowerKey.includes("email")
      ) {
        continue;
      }
      out[key] = scrubUnknown((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export interface RawFindingForSanitization {
  id: string;
  ruleId: string;
  category: string;
  severity: FindingSeverityLiteral;
  confidence: FindingConfidenceLiteral;
  title: string;
  measuredFact: string;
  calculatedObservation: string;
  diagnosticHypothesis: string;
  affectedUrl: string | null;
  affectedQuery: string | null;
  relatedEntities: unknown;
  evidence: unknown;
  dataLimitations: unknown;
}

/**
 * Selects only actionable deterministic findings (CRITICAL/HIGH/MEDIUM/LOW),
 * caps at MAX_AI_FINDINGS_PER_RUN (15), and strips all user PII / OAuth fields.
 */
export function selectAndSanitizeRunForAi(params: {
  project: {
    websiteDomain: string;
    websiteUrl: string;
    country: string;
    timezone: string;
  };
  run: {
    preset: string;
    dateFrom: string;
    dateTo: string;
    compareMode: string;
    compareFrom: string;
    compareTo: string;
    dataQualitySnapshot: unknown;
  };
  findings: RawFindingForSanitization[];
}): {
  sanitizedInput: SanitizedAiRunInput;
  selectedFindingIds: string[];
} {
  const actionable = params.findings
    .filter((f) => f.severity !== "INFO")
    .sort((a, b) => {
      const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (sevDiff !== 0) return sevDiff;
      const confDiff =
        CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence];
      if (confDiff !== 0) return confDiff;
      const ruleDiff = a.ruleId.localeCompare(b.ruleId);
      if (ruleDiff !== 0) return ruleDiff;
      return a.id.localeCompare(b.id);
    })
    .slice(0, MAX_AI_FINDINGS_PER_RUN);

  const snapshot = (params.run.dataQualitySnapshot ?? {}) as Record<
    string,
    unknown
  >;

  const sanitizedFindings: SanitizedAiFinding[] = actionable.map((f) => ({
    findingId: f.id,
    ruleId: f.ruleId,
    category: f.category,
    severity: f.severity,
    confidence: f.confidence,
    title: scrubSensitiveText(f.title),
    measuredFact: scrubSensitiveText(f.measuredFact),
    calculatedObservation: scrubSensitiveText(f.calculatedObservation),
    diagnosticHypothesis: scrubSensitiveText(f.diagnosticHypothesis),
    affectedUrl: f.affectedUrl ? scrubSensitiveText(f.affectedUrl) : null,
    affectedQuery: f.affectedQuery ? scrubSensitiveText(f.affectedQuery) : null,
    relatedEntities: scrubUnknown(f.relatedEntities ?? null),
    evidence: scrubUnknown(f.evidence),
    dataLimitations: Array.isArray(f.dataLimitations)
      ? f.dataLimitations.map((item) => scrubSensitiveText(String(item)))
      : [],
  }));

  const sanitizedInput: SanitizedAiRunInput = {
    promptVersion: PROMPT_VERSION,
    project: {
      websiteDomain: scrubSensitiveText(params.project.websiteDomain),
      websiteUrl: scrubSensitiveText(params.project.websiteUrl),
      country: params.project.country,
      timezone: params.project.timezone,
    },
    window: {
      preset: params.run.preset,
      dateFrom: params.run.dateFrom,
      dateTo: params.run.dateTo,
      compareMode: params.run.compareMode,
      compareFrom: params.run.compareFrom,
      compareTo: params.run.compareTo,
    },
    coverage: scrubUnknown(snapshot.coverage ?? null),
    siteTotals: scrubUnknown(snapshot.siteTotals ?? null),
    totalDeterministicFindings: params.findings.length,
    selectedFindingCount: sanitizedFindings.length,
    findings: sanitizedFindings,
  };

  return {
    sanitizedInput,
    selectedFindingIds: sanitizedFindings.map((f) => f.findingId),
  };
}

export function computeAiInputHash(
  model: string,
  sanitizedInput: SanitizedAiRunInput
): string {
  return sha256Hex(
    JSON.stringify({
      model,
      promptVersion: PROMPT_VERSION,
      input: sanitizedInput,
    })
  );
}

export function buildAiPromptMessages(sanitizedInput: SanitizedAiRunInput): Array<{
  role: "system" | "user";
  content: string;
}> {
  const systemPrompt = [
    "You are an objective senior SEO strategist explaining verified deterministic findings to a website owner or consultant.",
    "STRICT GROUNDING RULES:",
    "1. The deterministic findings provided in the JSON payload are the ONLY source of truth. Never invent new SEO issues, URLs, queries, or numeric metrics not present in the input.",
    "2. Never fabricate expected traffic or percentage growth guarantees. In expectedDirection, describe only qualitative direction (e.g., 'Improved click-through rate if the SERP snippet better matches intent').",
    "3. Never claim correlation proves causation, and never claim technical errors exist unless measured directly in the input.",
    "4. Always explain what the data does NOT prove in whatItDoesNotProve, and reflect coverage or measurement caveats honestly.",
    "5. Make every recommendedAction concrete and specific to the finding's affectedUrl, affectedQuery, and metrics—never generic advice like 'improve your SEO'.",
    "6. Return an interpretation entry for every findingId in the input findings array without omitting or duplicating any ID.",
  ].join("\n");

  const userPrompt = [
    "Interpret the following verified Phase 5 SEO analysis run and produce the executive summary plus one structured interpretation per findingId.",
    "INPUT_DATA_JSON:",
    JSON.stringify(sanitizedInput),
  ].join("\n\n");

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];
}
