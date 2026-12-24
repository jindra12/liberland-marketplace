import type { RateLimiterMemory } from 'rate-limiter-flexible'

/** Features with a request budget of their own. */
export type BackendFeature =
  | 'ai-search'
  | 'analytics'
  | 'checkout'
  | 'general'
  | 'mcp'
  | 'payment-callbacks'
  | 'poppy'
  | 'sitemaps'
  | 'tribes'
  | 'ventures'

/** A budget all callers share, and a reserve each network may take a small part of once the shared part is used up. */
export type SharedBudget = {
  shared: RateLimiterMemory
  reserved: RateLimiterMemory
  reservedPerNetwork: RateLimiterMemory
}
