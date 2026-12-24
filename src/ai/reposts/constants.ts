export const AI_REPOST_MODEL = 'gpt-5.6-luna'

export const AI_REPOST_BATCH_SIZE = 10
export const AI_REPOST_BATCH_DELAY_MS = 15_000
export const AI_REPOST_FALLBACK_MIN_POSTS = 3
export const AI_REPOST_BATCH_TIMEOUT_MS = 120_000
export const AI_REPOST_SEARCH_TIMEOUT_MS = 15_000
/** Longest repost title and description accepted from discovery; the title is cut to fit the post title field. */
export const AI_REPOST_TITLE_MAX_LENGTH = 140
export const AI_REPOST_DESCRIPTION_MAX_LENGTH = 400
/** Reposts that an administrator's assistant found and submits through `publishAiReposts`. */
export const MANUAL_AI_REPOST_MAX_ITEMS = 50
export const MANUAL_AI_REPOST_DEFAULT_MAX_AGE_DAYS = 7
/** Same-story detection looks back as far as AI_REPOST_DUPLICATE_WINDOW_MS, so older sources could repeat a story. */
export const MANUAL_AI_REPOST_MAX_AGE_DAYS_LIMIT = 60
export const MANUAL_AI_REPOST_URL_MAX_LENGTH = 2048
export const MANUAL_AI_REPOST_SKIP_REASONS = [
  'company-not-found',
  'company-opted-out',
  'source-not-allowed',
  'source-unreadable',
  'undated',
  'too-old',
  'not-about-company',
  'duplicate',
] as const
/** Default for AI_REPOST_REFRESH_INTERVAL_SECONDS, which scripts/ai-repost-cron.sh also reads. */
export const AI_REPOST_DEFAULT_REFRESH_INTERVAL_SECONDS = 24 * 60 * 60

/** Shorter company names (after dropping legal forms) are too generic to prove that a page is about the company. */
export const AI_REPOST_COMPANY_NAME_MIN_LENGTH = 3
/** A handle such as "luxtagofficial" only counts as the company "LuxTag" when the name is at least this long. */
export const AI_REPOST_COMPANY_HANDLE_MIN_LENGTH = 6
/** Legal forms written without separators ("s.r.o." is "sro"); a page names "Acme" rather than "Acme Ltd.". */
export const AI_REPOST_COMPANY_LEGAL_FORMS = [
  'ab',
  'ag',
  'as',
  'bv',
  'co',
  'company',
  'corp',
  'corporation',
  'doo',
  'gmbh',
  'inc',
  'incorporated',
  'kft',
  'limited',
  'llc',
  'llp',
  'ltd',
  'nv',
  'oy',
  'plc',
  'pte',
  'pty',
  'sa',
  'sarl',
  'sas',
  'spa',
  'srl',
  'sro',
]

/** How far back a new repost is compared against the company's existing posts. */
export const AI_REPOST_DUPLICATE_WINDOW_MS = 60 * 24 * 60 * 60 * 1000
export const AI_REPOST_DUPLICATE_SCAN_LIMIT = 200
/** Short, generic titles require an exact keyword match rather than containment. */
export const AI_REPOST_TITLE_MIN_KEYWORDS = 3
/** Filler and press-release verbs that say nothing about which story a title covers. */
export const AI_REPOST_TITLE_STOPWORDS = [
  'a',
  'about',
  'add',
  'advance',
  'an',
  'and',
  'announce',
  'are',
  'as',
  'at',
  'by',
  'cover',
  'discuss',
  'examine',
  'expand',
  'explain',
  'explore',
  'for',
  'from',
  'has',
  'have',
  'highlight',
  'how',
  'in',
  'introduce',
  'into',
  'is',
  'it',
  'its',
  'latest',
  'launch',
  'new',
  'news',
  'now',
  'of',
  'offer',
  'on',
  'or',
  'our',
  'present',
  'promote',
  'provide',
  'release',
  'share',
  'that',
  'the',
  'their',
  'this',
  'to',
  'unveil',
  'update',
  'what',
  'why',
  'will',
  'with',
  'your',
]

export const AI_REPOST_SOCIAL_DOMAINS = [
  'apnews.com',
  'abcnews.go.com',
  'adweek.com',
  'aljazeera.com',
  'axios.com',
  'barrons.com',
  'bbc.com',
  'bloomberg.com',
  'businessinsider.com',
  'bsky.app',
  'cbsnews.com',
  'cnbc.com',
  'cnet.com',
  'cnn.com',
  'economictimes.indiatimes.com',
  'economist.com',
  'engadget.com',
  'arstechnica.com',
  'facebook.com',
  'fastcompany.com',
  'finance.yahoo.com',
  'foxnews.com',
  'forbes.com',
  'fortune.com',
  'ft.com',
  'gizmodo.com',
  'inc.com',
  'instagram.com',
  'investopedia.com',
  'linkedin.com',
  'marketwatch.com',
  'mashable.com',
  'mastodon.social',
  'mediagazer.com',
  'medium.com',
  'mergermarket.com',
  'morningstar.com',
  'nbcnews.com',
  'newsletter.atlas.yachts',
  'news.ycombinator.com',
  'nikkei.com',
  'nytimes.com',
  'pitchbook.com',
  'politico.com',
  'qz.com',
  'reddit.com',
  'reuters.com',
  'semafor.com',
  'slashdot.org',
  'spglobal.com',
  'techcrunch.com',
  'techmeme.com',
  'threads.net',
  'thedeal.com',
  'theinformation.com',
  'theatlantic.com',
  'thehill.com',
  'theregister.com',
  'theverge.com',
  'tiktok.com',
  'time.com',
  'tomshardware.com',
  'usatoday.com',
  'tumblr.com',
  'vimeo.com',
  'washingtonpost.com',
  'wired.com',
  'x.com',
  'wsj.com',
  'youtube.com',
  'zdnet.com',
  'quartz.com',
]

/** Listed sites where anyone can post under any name, so a page there does not show who published it. */
export const AI_REPOST_OPEN_PLATFORM_DOMAINS = [
  'bsky.app',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'mastodon.social',
  'medium.com',
  'news.ycombinator.com',
  'reddit.com',
  'slashdot.org',
  'threads.net',
  'tiktok.com',
  'tumblr.com',
  'vimeo.com',
  'x.com',
  'youtube.com',
]
