import { BillingSettingsClient } from "@/components/BillingSettingsClient";
import { requireAppContext } from "@/lib/server-context";
import {
  getWorkspaceUsageSummary,
  listPublicPlans,
} from "@/lib/services/usage-service";

export default async function BillingSettingsPage() {
  const { user, activeWorkspace } = await requireAppContext();

  if (!activeWorkspace) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        No active workspace selected.
      </div>
    );
  }

  const [summary, plans] = await Promise.all([
    getWorkspaceUsageSummary(user.id, activeWorkspace.id),
    listPublicPlans(),
  ]);

  return <BillingSettingsClient summary={summary} plans={plans} />;
}
