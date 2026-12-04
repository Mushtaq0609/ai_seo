import { handleApiError } from "@/lib/api-handler";
import { jsonOk } from "@/lib/http";
import { listPublicPlans } from "@/lib/services/usage-service";

export async function GET() {
  try {
    const plans = await listPublicPlans();
    return jsonOk({ plans });
  } catch (err) {
    return handleApiError(err, "GET /api/plans");
  }
}
