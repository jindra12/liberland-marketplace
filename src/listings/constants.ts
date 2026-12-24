export const LISTING_TYPES = ['product', 'rent', 'event'] as const

/** Rents and events happen at a place and may end; plain products and services do neither. */
export const TIME_BOUND_LISTING_TYPES = ['rent', 'event'] as const

/** Addresses from the place picker run longer than ordinary text inputs. */
export const LISTING_LOCATION_MAX_LENGTH = 300

export const RENT_PERIODS = ['hour', 'night', 'day', 'week', 'month'] as const

/** An event happens once, or every week on the chosen days. */
export const EVENT_RECURRENCES = ['none', 'weekly'] as const

/** Indexed like Date#getUTCDay: Sunday is 0. */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

export const LISTING_TYPE_OPTIONS = [
  { label: 'Product or service', value: 'product' },
  { label: 'Rent', value: 'rent' },
  { label: 'Event', value: 'event' },
]

export const RENT_PERIOD_OPTIONS = [
  { label: 'Per hour', value: 'hour' },
  { label: 'Per night', value: 'night' },
  { label: 'Per day', value: 'day' },
  { label: 'Per week', value: 'week' },
  { label: 'Per month', value: 'month' },
]

export const EVENT_RECURRENCE_OPTIONS = [
  { label: 'Does not repeat', value: 'none' },
  { label: 'Every week', value: 'weekly' },
]

export const WEEKDAY_OPTIONS = [
  { label: 'Monday', value: 'mon' },
  { label: 'Tuesday', value: 'tue' },
  { label: 'Wednesday', value: 'wed' },
  { label: 'Thursday', value: 'thu' },
  { label: 'Friday', value: 'fri' },
  { label: 'Saturday', value: 'sat' },
  { label: 'Sunday', value: 'sun' },
]

export const MS_PER_MINUTE = 60_000
export const MS_PER_DAY = 86_400_000
export const DAYS_PER_WEEK = 7

/** A repeating session longer than a day would run into the next one. */
export const MAX_REPEATING_SESSION_MS = MS_PER_DAY

/** "Repeat until" is a calendar day; it is stored at noon UTC so every time zone reads the same day. */
export const CALENDAR_DAY_UTC_HOUR = 12

/** Corners of the polygon that stands in for a search circle; 32 keeps the edge within 0.5% of the radius. */
export const SEARCH_CIRCLE_POINTS = 32

export const KM_PER_DEGREE_LATITUDE = 110.574
export const KM_PER_DEGREE_LONGITUDE_AT_EQUATOR = 111.32

/** Wider circles would cross half the globe, where GeoJSON polygons stop meaning "inside". */
export const SEARCH_RADIUS_MAX_KM = 1000

/** Calendar days as MCP clients and the search pages send them. */
export const CALENDAR_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** How far ahead a rent's calendar is worked out, exported and searchable: two years, as far as Airbnb imports. */
export const CALENDAR_HORIZON_DAYS = 730

/** Enough for a window of its own for every night in the calendar. */
export const MAX_AVAILABILITY_WINDOWS = CALENDAR_HORIZON_DAYS

/** A stay searched by check-in and check-out covers at most this many nights. */
export const MAX_STAY_NIGHTS = 90

/** Calendars from other booking sites: how many per rent, and how much of each is read. */
export const MAX_CALENDAR_IMPORTS = 5
export const CALENDAR_IMPORT_URL_MAX_LENGTH = 2000
export const CALENDAR_LABEL_MAX_LENGTH = 60
export const ICS_MAX_BYTES = 2 * 1024 * 1024
export const ICS_MAX_EVENTS = 5000
export const CALENDAR_FETCH_TIMEOUT_MS = 15_000

/** Booking sites refresh iCal feeds every one to four hours; NSwap refreshes rents every three. */
export const CALENDAR_SYNC_CRON = '0 0 */3 * * *'
export const CALENDAR_QUEUE = 'calendars'
export const CALENDAR_QUEUE_CRON = '*/5 * * * *'
export const CALENDAR_SYNC_PAGE_SIZE = 100

/** How many stretches of free nights a listing shows. */
export const UPCOMING_AVAILABILITY_LIMIT = 6

