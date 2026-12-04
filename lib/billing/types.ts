export interface BillingCheckoutRequest {
  workspaceId: string;
  targetPlanCode: string;
  userId: string;
  successUrl: string;
  cancelUrl: string;
}

export interface BillingCheckoutSession {
  supported: boolean;
  provider: string;
  checkoutUrl: string | null;
  message: string;
}

export interface BillingPortalSession {
  supported: boolean;
  provider: string;
  portalUrl: string | null;
  message: string;
}

export interface BillingWebhookResult {
  handled: boolean;
  eventType: string | null;
  message: string;
}

/**
 * Payment-provider-agnostic billing contract.
 * Stripe/Razorpay implementations can implement this interface later without
 * changing plan limit enforcement or workspace subscription checks.
 */
export interface BillingProvider {
  readonly providerName: string;
  createCheckoutSession(
    request: BillingCheckoutRequest
  ): Promise<BillingCheckoutSession>;
  createPortalSession(params: {
    workspaceId: string;
    returnUrl: string;
  }): Promise<BillingPortalSession>;
  handleWebhookEvent(params: {
    rawBody: string;
    signatureHeader: string | null;
  }): Promise<BillingWebhookResult>;
}
