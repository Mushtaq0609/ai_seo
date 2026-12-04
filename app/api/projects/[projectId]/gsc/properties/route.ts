import { z } from "zod";
import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import {
  refreshProjectGscProperties,
  selectProjectGscProperty,
} from "@/lib/services/gsc-service";

type RouteContext = { params: Promise<{ projectId: string }> };

const selectPropertySchema = z.object({
  gscPropertyId: z.string().min(1, "gscPropertyId is required"),
});

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const properties = await refreshProjectGscProperties(ctx.user.id, projectId);
    return jsonOk({ properties });
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/gsc/properties");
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
    const parsed = selectPropertySchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid property selection payload",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const property = await selectProjectGscProperty(
      ctx.user.id,
      projectId,
      parsed.data.gscPropertyId,
      ip
    );
    return jsonOk({ property });
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/gsc/properties");
  }
}
