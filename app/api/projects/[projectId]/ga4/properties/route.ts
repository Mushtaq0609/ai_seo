import { z } from "zod";
import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import {
  refreshProjectGa4Properties,
  selectProjectGa4Property,
} from "@/lib/services/ga4-service";

type RouteContext = { params: Promise<{ projectId: string }> };

const propertyActionSchema = z.union([
  z.object({
    ga4PropertyId: z.string().min(1, "ga4PropertyId is required"),
    action: z.literal("select").optional(),
  }),
  z.object({
    action: z.literal("disconnect"),
    ga4PropertyId: z.null().optional(),
  }),
]);

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const properties = await refreshProjectGa4Properties(ctx.user.id, projectId);
    return jsonOk({ properties });
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/ga4/properties");
  }
}

export async function POST(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = propertyActionSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid GA4 property action payload",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const propertyId =
      parsed.data.action === "disconnect" ? null : parsed.data.ga4PropertyId;
    const property = await selectProjectGa4Property(ctx.user.id, projectId, propertyId, ip);
    return jsonOk({ property });
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/ga4/properties");
  }
}
