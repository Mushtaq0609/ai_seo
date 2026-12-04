import { z } from "zod";
import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { addWorkspaceMemberByEmail } from "@/lib/services/workspace-service";

type RouteContext = { params: Promise<{ workspaceId: string }> };

const addMemberSchema = z.object({
  email: z.string().trim().email("Valid email address is required"),
  role: z.enum(["ADMIN", "MEMBER"]).default("MEMBER"),
});

export async function POST(request: Request, context: RouteContext) {
  const csrfError = enforceCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const body = await request.json();
    const parsed = addMemberSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid member request",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const member = await addWorkspaceMemberByEmail(
      ctx.user.id,
      workspaceId,
      parsed.data.email,
      parsed.data.role,
      getClientIp(request)
    );

    return jsonOk({ member }, 201);
  } catch (err) {
    return handleApiError(err, "POST /api/workspaces/[workspaceId]/members");
  }
}
