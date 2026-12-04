import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import { addDaysUtc, formatIsoDateUtc } from "@/lib/analytics/date-ranges";
import { AiClientError } from "@/lib/ai/errors";
import { requestGeminiRunInterpretation } from "@/lib/ai/gemini-client";
import {
  MAX_AI_FINDINGS_PER_RUN,
  PROMPT_VERSION,
  selectAndSanitizeRunForAi,
} from "@/lib/ai/prompts";
import { GEMINI_RUN_INTERPRETATION_RESPONSE_SCHEMA } from "@/lib/ai/schemas";
import { interpretAnalysisRun } from "@/lib/services/ai-interpretation-service";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { POST as analysisRunsPost } from "@/app/api/projects/[projectId]/analysis/runs/route";
import { GET as analysisRunDetailGet } from "@/app/api/projects/[projectId]/analysis/runs/[runId]/route";
import { POST as interpretPost } from "@/app/api/projects/[projectId]/analysis/runs/[runId]/interpret/route";

function jsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
  ip = "10.0.6.1"
) {
  const headers = new Headers({
    "content-type": "application/json",
    "x-forwarded-for": ip,
  });
  if (cookie) headers.set("cookie", cookie);
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function createUserAndProject(email: string, domain: string, ip: string) {
  const regRes = await registerPost(
    jsonReq(
      "http://localhost:3000/api/auth/register",
      "POST",
      {
        name: email.split("@")[0]!,
        email,
        password: "StrongPassword123!",
        workspaceName: `${domain} Workspace`,
      },
      undefined,
      ip
    )
  );
  const cookie = extractCookieHeader(regRes, SESSION_COOKIE_NAME);
  const regData = await regRes.json();
  const userId = regData.user.id as string;
  const workspaceId = regData.workspace.id as string;

  const projRes = await workspaceProjectsPost(
    jsonReq(
      `http://localhost:3000/api/workspaces/${workspaceId}/projects`,
      "POST",
      {
        name: `${domain} Project`,
        websiteDomain: domain,
        websiteUrl: `https://${domain}`,
        timezone: "UTC",
        country: "US",
      },
      cookie,
      ip
    ),
    { params: Promise.resolve({ workspaceId }) }
  );
  const projData = await projRes.json();
  const projectId = projData.project.id as string;
  return { userId, workspaceId, projectId, cookie };
}

function buildValidAiPayload(findingIds: string[]) {
  return {
    executiveSummary:
      "Organic search visibility for this site is concentrated on a few landing pages with CTR opportunities and split query visibility that merit targeted snippet and intent updates.",
    priorityThemes: [
      {
        theme: "Snippet & CTR Alignment on High-Impression Pages",
        rationale:
          "Verified impressions are high relative to clicks on top-ranking URLs.",
        affectedCount: findingIds.length,
      },
    ],
    dataCaveats:
      "Interpretation reflects synced Search Console and GA4 Organic Search metrics only; ranking causality cannot be assumed without controlled SERP checks.",
    findingInterpretations: findingIds.map((id, idx) => ({
      findingId: id,
      plainEnglishExplanation: `Finding ${idx + 1} highlights a measurable gap between search impressions and organic engagement/clicks on the tracked landing URL.`,
      whyItMatters:
        "Improving alignment between search intent and landing snippets can capture more qualified organic visits from existing rankings.",
      whatDataIndicates:
        "Stored Search Console impressions, clicks, and weighted position indicate an actionable opportunity above minimum noise thresholds.",
      whatItDoesNotProve:
        "These metrics do not prove whether SERP ads, seasonal demand, or layout features caused the observed CTR level.",
      recommendedAction: `Audit the live SERP and rewrite the title tag and meta description for finding ${id} to match searcher intent.`,
      implementationPriority: idx === 0 ? ("P1" as const) : ("P2" as const),
      expectedDirection:
        "Qualitatively higher click-through rate if the updated snippet resonates better with searchers.",
      verificationMethod:
        "Compare weighted CTR and clicks in Search Console over a matched 28-day window after re-indexing.",
      confidenceAndLimitations:
        "Grounded strictly in synced GSC/GA4 rows; anonymized queries and consent rates may limit total coverage.",
    })),
  };
}

function buildGeminiResponse(payload: unknown, usage = { promptTokenCount: 920, candidatesTokenCount: 440, totalTokenCount: 1360 }) {
  return new Response(
    JSON.stringify({
      modelVersion: "gemini-2.5-flash",
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [{ text: typeof payload === "string" ? payload : JSON.stringify(payload) }],
          },
        },
      ],
      usageMetadata: usage,
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

describe("Phase 6 — Gemini Client, Prompt Sanitization & Strict Validation", () => {
  it("strips user PII/tokens, skips INFO noise, enforces MAX_AI_FINDINGS_PER_RUN, and omits additionalProperties in Gemini schema", () => {
    expect(JSON.stringify(GEMINI_RUN_INTERPRETATION_RESPONSE_SCHEMA)).not.toContain(
      "additionalProperties"
    );

    const mockFindings = [
      ...Array.from({ length: 18 }).map((_, i) => ({
        id: `finding_${i}`,
        ruleId: "PAGE_HIGH_IMPRESSIONS_LOW_CTR",
        category: "CTR_OPPORTUNITY",
        severity: (i < 5 ? "HIGH" : "MEDIUM") as "HIGH" | "MEDIUM",
        confidence: "HIGH" as const,
        title: `Issue for https://example.com/page-${i}?user=secret-user@example.com`,
        measuredFact: "Impressions 500, clicks 5",
        calculatedObservation: "CTR 1.0%",
        diagnosticHypothesis: "Token ya29.superSecretTokenValue123456 should never appear",
        affectedUrl: `https://example.com/page-${i}`,
        affectedQuery: null,
        relatedEntities: null,
        evidence: { impressions: 500, accessToken: "should-strip" },
        dataLimitations: ["Owner email admin@example.com leaked here"],
      })),
      {
        id: "finding_info_only",
        ruleId: "QUERY_IMPRESSION_GROWTH",
        category: "VISIBILITY_SHIFT",
        severity: "INFO" as const,
        confidence: "MEDIUM" as const,
        title: "Info growth",
        measuredFact: "Impressions up",
        calculatedObservation: "+30%",
        diagnosticHypothesis: "Seasonal demand",
        affectedUrl: null,
        affectedQuery: "test",
        relatedEntities: null,
        evidence: { impressions: 300 },
        dataLimitations: [],
      },
    ];

    const { sanitizedInput, selectedFindingIds } = selectAndSanitizeRunForAi({
      project: {
        websiteDomain: "example.com",
        websiteUrl: "https://example.com",
        country: "US",
        timezone: "UTC",
      },
      run: {
        preset: "28d",
        dateFrom: "2026-10-01",
        dateTo: "2026-10-28",
        compareMode: "previous_period",
        compareFrom: "2026-09-03",
        compareTo: "2026-09-30",
        dataQualitySnapshot: { coverage: { gscSiteDaysPresent: 28 }, siteTotals: {} },
      },
      findings: mockFindings,
    });

    expect(selectedFindingIds).toHaveLength(MAX_AI_FINDINGS_PER_RUN);
    expect(selectedFindingIds).not.toContain("finding_info_only");

    const serialized = JSON.stringify(sanitizedInput);
    expect(serialized).not.toContain("secret-user@example.com");
    expect(serialized).not.toContain("admin@example.com");
    expect(serialized).not.toContain("ya29.superSecretTokenValue123456");
    expect(serialized).not.toContain("should-strip");
  });

  it("rejects malformed JSON and invented findingIds from Gemini", async () => {
    const { sanitizedInput, selectedFindingIds } = selectAndSanitizeRunForAi({
      project: {
        websiteDomain: "example.com",
        websiteUrl: "https://example.com",
        country: "US",
        timezone: "UTC",
      },
      run: {
        preset: "28d",
        dateFrom: "2026-10-01",
        dateTo: "2026-10-28",
        compareMode: "previous_period",
        compareFrom: "2026-09-03",
        compareTo: "2026-09-30",
        dataQualitySnapshot: {},
      },
      findings: [
        {
          id: "f_real_1",
          ruleId: "PAGE_CLICK_DECLINE",
          category: "TRAFFIC_DECLINE",
          severity: "HIGH",
          confidence: "HIGH",
          title: "Clicks dropped",
          measuredFact: "Clicks dropped from 100 to 40",
          calculatedObservation: "-60%",
          diagnosticHypothesis: "Ranking shift",
          affectedUrl: "https://example.com/a",
          affectedQuery: null,
          relatedEntities: null,
          evidence: { clicks: 40 },
          dataLimitations: [],
        },
      ],
    });

    // 1. Malformed JSON
    await expect(
      requestGeminiRunInterpretation({
        sanitizedInput,
        submittedFindingIds: selectedFindingIds,
        apiKey: "AIzaSy-test-key",
        model: "gemini-2.5-flash",
        fetchFn: async () => buildGeminiResponse("{bad json"),
      })
    ).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });

    // 2. Invented findingId rejected by grounding check
    const inventedPayload = buildValidAiPayload(["f_invented_999"]);
    await expect(
      requestGeminiRunInterpretation({
        sanitizedInput,
        submittedFindingIds: selectedFindingIds,
        apiKey: "AIzaSy-test-key",
        model: "gemini-2.5-flash",
        fetchFn: async () => buildGeminiResponse(inventedPayload),
      })
    ).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
  });
});

describe("Phase 6 — End-to-End Gemini Interpretation, Caching, Usage Limits & Failure Safety", () => {
  const originalAiProvider = process.env.AI_PROVIDER;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGeminiModel = process.env.GEMINI_MODEL;

  beforeEach(async () => {
    await resetTestDatabase();
    process.env.AI_PROVIDER = "gemini";
    process.env.GEMINI_API_KEY = "AIzaSy-test-phase6-mock-key";
    process.env.GEMINI_MODEL = "gemini-2.5-flash";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalAiProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = originalAiProvider;

    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;

    if (originalGeminiModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalGeminiModel;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedProjectWithFindings(
    email: string,
    domain: string,
    ip: string
  ) {
    const owner = await createUserAndProject(email, domain, ip);

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        googleEmail: `secret-google-account-${email}`,
        encryptedAccessToken: encryptSecret("ya29.real_access_token_never_send"),
        encryptedRefreshToken: encryptSecret("1//real_refresh_token_never_send"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly",
        status: "ACTIVE",
      },
    });

    const gscProp = await prisma.gscProperty.create({
      data: {
        projectId: owner.projectId,
        googleConnectionId: conn.id,
        siteUrl: `https://${domain}/`,
        siteUrlHash: sha256Hex(`https://${domain}/`),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const yesterday = addDaysUtc(formatIsoDateUtc(new Date()), -1);
    for (let offset = 0; offset < 28; offset++) {
      const dStr = addDaysUtc(yesterday, -offset);
      const dObj = new Date(`${dStr}T00:00:00.000Z`);

      await prisma.gscDailySiteMetric.create({
        data: {
          projectId: owner.projectId,
          gscPropertyId: gscProp.id,
          date: dObj,
          clicks: 5,
          impressions: 200,
          ctr: 0.025,
          position: 3.0,
        },
      });

      await prisma.gscDailyPageMetric.create({
        data: {
          projectId: owner.projectId,
          gscPropertyId: gscProp.id,
          date: dObj,
          pageUrl: `https://${domain}/pricing`,
          pageHash: sha256Hex(`https://${domain}/pricing`),
          clicks: 1,
          impressions: 45,
          ctr: 1 / 45,
          position: 2.3,
        },
      });
    }

    const runRes = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        owner.cookie,
        ip
      ),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    const runBody = await runRes.json();
    return {
      ...owner,
      runId: runBody.run.id as string,
      findings: runBody.findings as Array<{ id: string; ruleId: string }>,
    };
  }

  it("calls Gemini with x-goog-api-key header, sanitizes payloads, caches inputHash, enforces plan quota, and blocks cross-tenant 403", async () => {
    const tenantA = await seedProjectWithFindings(
      "owner-phase6-a@example.com",
      "alpha-seo.com",
      "10.0.6.10"
    );
    const tenantB = await createUserAndProject(
      "owner-phase6-b@example.com",
      "beta-seo.com",
      "10.0.6.20"
    );

    const capturedRequests: Array<{ url: string; headers: Headers; body: string }> = [];
    const fetchSpy = vi.fn(async (url: unknown, init?: RequestInit) => {
      const reqUrl = String(url);
      const reqHeaders = new Headers(init?.headers);
      const bodyStr = String(init?.body ?? "");
      capturedRequests.push({ url: reqUrl, headers: reqHeaders, body: bodyStr });

      const payloadJson = JSON.parse(bodyStr) as {
        contents: Array<{ parts: Array<{ text: string }> }>;
        generationConfig: Record<string, unknown>;
      };
      const userContent = payloadJson.contents[0]!.parts[0]!.text;
      const jsonMarker = "INPUT_DATA_JSON:\n\n";
      const parsedInput = JSON.parse(
        userContent.slice(userContent.indexOf(jsonMarker) + jsonMarker.length)
      ) as { findings: Array<{ findingId: string }> };
      const ids = parsedInput.findings.map((f) => f.findingId);

      return buildGeminiResponse(buildValidAiPayload(ids));
    });
    vi.stubGlobal("fetch", fetchSpy);

    // 1. First interpret request calls Gemini once
    const firstRes = await interpretPost(
      jsonReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analysis/runs/${tenantA.runId}/interpret`,
        "POST",
        {},
        tenantA.cookie,
        "10.0.6.10"
      ),
      {
        params: Promise.resolve({
          projectId: tenantA.projectId,
          runId: tenantA.runId,
        }),
      }
    );

    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(firstBody.interpretationMeta.cacheHit).toBe(false);
    expect(firstBody.aiSummary.status).toBe("COMPLETED");
    expect(firstBody.aiSummary.model).toBe("gemini-2.5-flash");
    expect(firstBody.aiSummary.promptVersion).toBe(PROMPT_VERSION);
    expect(firstBody.findings[0].aiInterpretation).not.toBeNull();
    expect(firstBody.findings[0].aiInterpretation.implementationPriority).toBe("P1");
    expect(firstBody.aiQuota.aiProvider).toBe("gemini");
    expect(firstBody.aiQuota.aiConfigured).toBe(true);
    expect(firstBody.aiQuota.usedThisMonth).toBe(1);

    // Verify Gemini REST URL, header key passing (never in URL query!), and payload sanitization
    const firstCall = capturedRequests[0]!;
    expect(firstCall.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    expect(firstCall.url).not.toContain("key=");
    expect(firstCall.url).not.toContain("AIzaSy-test-phase6-mock-key");
    expect(firstCall.headers.get("x-goog-api-key")).toBe(
      "AIzaSy-test-phase6-mock-key"
    );
    expect(firstCall.body).not.toContain("owner-phase6-a@example.com");
    expect(firstCall.body).not.toContain("secret-google-account");
    expect(firstCall.body).not.toContain("ya29.real_access_token_never_send");
    expect(firstCall.body).not.toContain("1//real_refresh_token_never_send");
    expect(firstCall.body).toContain("alpha-seo.com");

    // Verify AiUsageLog recorded tokens & cost
    const usageLogs = await prisma.aiUsageLog.findMany({
      where: { workspaceId: tenantA.workspaceId },
      orderBy: { createdAt: "asc" },
    });
    expect(usageLogs).toHaveLength(1);
    expect(usageLogs[0]!.model).toBe("gemini-2.5-flash");
    expect(usageLogs[0]!.promptTokens).toBe(920);
    expect(usageLogs[0]!.completionTokens).toBe(440);
    expect(usageLogs[0]!.totalTokens).toBe(1360);
    expect(Number(usageLogs[0]!.estimatedCostUsd)).toBeGreaterThan(0);
    expect(usageLogs[0]!.cacheHit).toBe(false);

    // 2. Second request hits inputHash cache without calling Gemini
    const cachedRes = await interpretPost(
      jsonReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analysis/runs/${tenantA.runId}/interpret`,
        "POST",
        {},
        tenantA.cookie,
        "10.0.6.10"
      ),
      {
        params: Promise.resolve({
          projectId: tenantA.projectId,
          runId: tenantA.runId,
        }),
      }
    );
    expect(cachedRes.status).toBe(200);
    const cachedBody = await cachedRes.json();
    expect(cachedBody.interpretationMeta.cacheHit).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1); // still 1!

    // 3. GET run detail includes aiSummary, aiQuota, and finding aiInterpretation
    const detailRes = await analysisRunDetailGet(
      jsonReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analysis/runs/${tenantA.runId}`,
        "GET",
        undefined,
        tenantA.cookie,
        "10.0.6.10"
      ),
      {
        params: Promise.resolve({
          projectId: tenantA.projectId,
          runId: tenantA.runId,
        }),
      }
    );
    expect(detailRes.status).toBe(200);
    const detailBody = await detailRes.json();
    expect(detailBody.aiSummary.status).toBe("COMPLETED");
    expect(detailBody.aiQuota.aiProvider).toBe("gemini");
    expect(detailBody.findings[0].aiInterpretation.plainEnglishExplanation).toBeTruthy();

    // 4. Cross-tenant 403 check
    const forbiddenRes = await interpretPost(
      jsonReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analysis/runs/${tenantA.runId}/interpret`,
        "POST",
        {},
        tenantB.cookie,
        "10.0.6.20"
      ),
      {
        params: Promise.resolve({
          projectId: tenantA.projectId,
          runId: tenantA.runId,
        }),
      }
    );
    expect(forbiddenRes.status).toBe(403);

    // 5. Enforce monthly plan quota (Free = 2/month; 1 already used, consume 2nd via forceRefresh, 3rd returns 429)
    const secondPaidRes = await interpretPost(
      jsonReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analysis/runs/${tenantA.runId}/interpret`,
        "POST",
        { forceRefresh: true },
        tenantA.cookie,
        "10.0.6.10"
      ),
      {
        params: Promise.resolve({
          projectId: tenantA.projectId,
          runId: tenantA.runId,
        }),
      }
    );
    expect(secondPaidRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const quotaBlockedRes = await interpretPost(
      jsonReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analysis/runs/${tenantA.runId}/interpret`,
        "POST",
        { forceRefresh: true },
        tenantA.cookie,
        "10.0.6.10"
      ),
      {
        params: Promise.resolve({
          projectId: tenantA.projectId,
          runId: tenantA.runId,
        }),
      }
    );
    expect(quotaBlockedRes.status).toBe(429);
    const quotaErr = await quotaBlockedRes.json();
    expect(quotaErr.error.code).toBe("AI_PLAN_LIMIT_REACHED");
    expect(fetchSpy).toHaveBeenCalledTimes(2); // did NOT call Gemini on 3rd try!
  });

  it("degrades gracefully on missing GEMINI_API_KEY and Gemini 500/timeout without harming deterministic findings", async () => {
    const tenant = await seedProjectWithFindings(
      "owner-phase6-fail@example.com",
      "resilient-seo.com",
      "10.0.6.30"
    );

    // 1. Missing GEMINI_API_KEY -> 503 AI_NOT_CONFIGURED
    delete process.env.GEMINI_API_KEY;
    const missingKeyRes = await interpretPost(
      jsonReq(
        `http://localhost:3000/api/projects/${tenant.projectId}/analysis/runs/${tenant.runId}/interpret`,
        "POST",
        {},
        tenant.cookie,
        "10.0.6.30"
      ),
      {
        params: Promise.resolve({
          projectId: tenant.projectId,
          runId: tenant.runId,
        }),
      }
    );
    expect(missingKeyRes.status).toBe(503);
    const missingBody = await missingKeyRes.json();
    expect(missingBody.error.code).toBe("AI_NOT_CONFIGURED");
    expect(missingBody.error.message).toContain("GEMINI_API_KEY");

    // 2. Gemini 500 upstream error -> bounded retry, 502 error, deterministic findings intact
    process.env.GEMINI_API_KEY = "AIzaSy-test-phase6-mock-key";
    const failFetch = vi.fn(async () => new Response("upstream error", { status: 500 }));
    await expect(
      interpretAnalysisRun(tenant.userId, tenant.projectId, tenant.runId, {
        fetchFn: failFetch,
        maxRetries: 1,
      })
    ).rejects.toBeInstanceOf(AiClientError);
    expect(failFetch).toHaveBeenCalledTimes(2); // 1 initial + 1 retry

    // 2b. Gemini AbortError timeout -> throws AI_TIMEOUT cleanly without hanging
    const timeoutFetch = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })
    );
    await expect(
      interpretAnalysisRun(tenant.userId, tenant.projectId, tenant.runId, {
        fetchFn: timeoutFetch as unknown as typeof fetch,
        timeoutMs: 25,
        maxRetries: 1,
      })
    ).rejects.toMatchObject({ code: "AI_TIMEOUT", status: 504 });

    // 3. Deterministic findings remain intact & readable
    const detailRes = await analysisRunDetailGet(
      jsonReq(
        `http://localhost:3000/api/projects/${tenant.projectId}/analysis/runs/${tenant.runId}`,
        "GET",
        undefined,
        tenant.cookie,
        "10.0.6.30"
      ),
      {
        params: Promise.resolve({
          projectId: tenant.projectId,
          runId: tenant.runId,
        }),
      }
    );
    expect(detailRes.status).toBe(200);
    const detailBody = await detailRes.json();
    expect(detailBody.findings.length).toBeGreaterThanOrEqual(1);
    expect(detailBody.aiSummary.status).toBe("FAILED");
    expect(detailBody.aiQuota.aiProvider).toBe("gemini");
    expect(detailBody.aiQuota.aiConfigured).toBe(true);
  });
});
