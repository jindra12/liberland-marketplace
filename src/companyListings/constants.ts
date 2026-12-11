/** A drafted description stops at a sentence end below this length; the owner can write more later. */
export const LISTING_DESCRIPTION_MAX_LENGTH = 2000
/** Paragraphs shorter than this are usually navigation or cookie text, not a description. */
export const LISTING_PARAGRAPH_MIN_LENGTH = 40
export const LISTING_CONTACT_MAX_LENGTH = 100
export const LISTING_WEBSITE_MAX_LENGTH = 2048
export const LISTING_EXISTING_LIMIT = 20
export const LISTINGS_PER_USER_PER_DAY = 10
export const CLAIMS_PER_USER_PER_HOUR = 5
export const CLAIMS_PER_COMPANY_PER_HOUR = 3
export const CLAIM_TOKEN_TTL_MS = 24 * 60 * 60 * 1000

/** Title segments that name the page rather than the business, as in "Home | Acme Bakery". */
export const GENERIC_TITLE_SEGMENTS = [
  'home',
  'homepage',
  'home page',
  'index',
  'official site',
  'official website',
  'start',
  'welcome',
]

/** JSON-LD types that describe a business. LocalBusiness subtypes (Dentist, Plumber, ...) are found by their address. */
export const ORGANIZATION_TYPE_PATTERN = /organization|business|corporation|store|restaurant|company|brand/i

export const NON_ORGANIZATION_TYPES = [
  'Answer',
  'Article',
  'BlogPosting',
  'BreadcrumbList',
  'CollectionPage',
  'FAQPage',
  'ImageObject',
  'ItemList',
  'ListItem',
  'Offer',
  'Person',
  'Product',
  'Question',
  'SearchAction',
  'SiteNavigationElement',
  'VideoObject',
  'WebPage',
  'WebSite',
]

/** JSON-LD properties that commonly nest the business inside a page or website node. */
export const NESTED_ORGANIZATION_PROPERTIES = ['@graph', 'publisher', 'provider', 'brand', 'mainEntity']

/** Hosts where many businesses share one domain, so only the exact page identifies a business. */
export const SHARED_WEBSITE_HOSTS = [
  'business.site',
  'etsy.com',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'linktr.ee',
  'medium.com',
  'sites.google.com',
  'substack.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'youtube.com',
]

/** Formats sharp can store; icons in .ico format are skipped when picking a logo. */
export const UNSUPPORTED_IMAGE_EXTENSIONS = ['.ico']
