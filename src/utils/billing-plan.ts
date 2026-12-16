const PLAN_RANK: Record<string, number> = { starter: 0, growth: 1, enterprise: 2 };

function rankOf(plan: unknown) {
  return typeof plan === 'string' && Object.prototype.hasOwnProperty.call(PLAN_RANK, plan)
    ? PLAN_RANK[plan]
    : null;
}

// True when the organization plan is equal to or higher than the requested one.
// Unknown values on either side never satisfy the request.
export function planSatisfiesRequest(organizationPlan: unknown, requestedPlan: unknown) {
  const current = rankOf(organizationPlan);
  const requested = rankOf(requestedPlan);
  return current !== null && requested !== null && current >= requested;
}
