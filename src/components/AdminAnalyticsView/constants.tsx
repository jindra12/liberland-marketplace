import type { AdminAnalyticsMetricDefinition, AdminSearchDemandMetricDefinition } from './types'

export const ADMIN_DASHBOARD_HREF = '/admin'
export const ADMIN_LOGIN_HREF = '/admin/login'
export const ADMIN_ANALYTICS_HREF = '/admin/analytics'
export const DEFAULT_EVENTS_PAGE = 1
export const ANALYTICS_EYEBROW = 'Analytics'
export const ANALYTICS_TITLE = 'Local Event Dashboard'
export const ANALYTICS_SUBTITLE =
  'Locallytics is storing events in your local MongoDB database inside this app. No external analytics service is required.'
export const BACK_TO_DASHBOARD_LABEL = 'Back to dashboard'
export const RECENT_EVENTS_TITLE = 'Recent Events'
export const RECENT_EVENTS_DESCRIPTION = 'Fresh event samples from the local analytics store.'
export const RECENT_EVENTS_EMPTY_STATE = 'No analytics have been tracked yet.'
export const GENERATED_AT_PREFIX = 'Generated'
export const SHOWING_PREFIX = 'Showing'
export const PREVIOUS_PAGE_LABEL = 'Previous'
export const NEXT_PAGE_LABEL = 'Next'
export const ANONYMOUS_USER_LABEL = 'anonymous'
export const MISSING_SESSION_LABEL = 'n/a'
export const MISSING_ROUTE_LABEL = '-'
export const RECENT_EVENTS_TABLE_HEADERS = ['Event', 'User', 'Session', 'Route', 'Time'] as const
export const OVERVIEW_METRICS: AdminAnalyticsMetricDefinition[] = [
  {
    key: 'totalEvents',
    label: 'Total events',
  },
  {
    key: 'uniqueVisitors',
    label: 'Unique visitors',
  },
  {
    key: 'pageViews',
    label: 'Page views',
  },
  {
    key: 'eventsLast24Hours',
    label: 'Last 24 hours',
  },
]
export const SEARCH_DAYS_PARAM = 'searchDays'
export const SEARCH_DEMAND_TITLE = 'Search demand'
export const SEARCH_DEMAND_DESCRIPTION =
  'What people on the site and AI agents searched for, grouped by search. Searchers counts different visitors or agents, so one person repeating a search counts once.'
export const SEARCH_DEMAND_TOP_TITLE = 'Most searched'
export const SEARCH_DEMAND_UNMET_TITLE = 'Searched but not found'
export const SEARCH_DEMAND_UNMET_DESCRIPTION =
  'Searches that returned nothing: demand the marketplace does not meet yet.'
export const SEARCH_DEMAND_EMPTY_STATE = 'No searches in this period.'
export const SEARCH_DEMAND_UNMET_EMPTY_STATE = 'Every search in this period found something.'
export const SEARCH_DEMAND_SOURCES_PREFIX = 'By source:'
export const SEARCH_DEMAND_RANGE_LABEL = 'Last'
export const SEARCH_DEMAND_TABLE_HEADERS = [
  'Search',
  'Searchers',
  'Searches',
  'No results',
  'Via',
  'Last searched',
] as const
export const SEARCH_SOURCE_LABELS: Record<string, string> = {
  a2a: 'A2A agents',
  api: 'Public API',
  mcp: 'MCP agents',
  web: 'Website',
}
export const SEARCH_DEMAND_METRICS: AdminSearchDemandMetricDefinition[] = [
  {
    key: 'searches',
    label: 'Searches',
  },
  {
    key: 'searchers',
    label: 'Searchers',
  },
  {
    key: 'distinctTerms',
    label: 'Different searches',
  },
  {
    key: 'noResultSearches',
    label: 'Searches with no results',
  },
]
