import type {
  BillingCheckoutRequest,
  BillingCheckoutSession,
  BillingPortalSession,
  BillingProvider,
  BillingWebhookResult,
} from "@/lib/billing/types";

export class ManualBillingProvider implements BillingProvider {
  readonly providerName = "MANUAL";

  async createCheckoutSession(
    request: BillingCheckoutRequest
  ): Promise<BillingCheckoutSession> {
    return {
      supported: false,
      provider: this.providerName,
      checkoutUrl: null,
      message: `Automated checkout for plan "${request.targetPlanCode}" is not enabled yet. Workspace upgrades are provisioned manually after verified billing.`,
    };
  }

  async createPortalSession(params: {
    workspaceId: string;
    returnUrl: string;
  }): Promise<BillingPortalSession> {
    return {
      supported: false,
      provider: this.providerName,
      portalUrl: null,
      message: `Self-service billing portal is not enabled yet for workspace ${params.workspaceId}.`,
    };
  }

  async handleWebhookEvent(): Promise<BillingWebhookResult> {
    return {
      handled: false,
      eventType: null,
      message: "ManualBillingProvider does not process external gateway webhooks.",
    };
  }
}

export function getBillingProvider(): BillingProvider {
  return new ManualBillingProvider();
}
