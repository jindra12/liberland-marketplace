import type { EVENT_RECURRENCES, LISTING_TYPES, RENT_PERIODS, WEEKDAYS } from './constants'

export type ListingType = (typeof LISTING_TYPES)[number]

export type RentPeriod = (typeof RENT_PERIODS)[number]

export type EventRecurrence = (typeof EVENT_RECURRENCES)[number]

export type Weekday = (typeof WEEKDAYS)[number]

/** A stretch a rent can be booked: from a day, until a check-out day or for good. */
export type AvailabilityWindow = {
  id?: string | null
  from?: string | null
  until?: string | null
}

/** Another booking site's iCal feed for this rent, such as Airbnb's export link. */
export type CalendarImport = {
  id?: string | null
  label?: string | null
  url?: string | null
  lastSyncedAt?: string | null
  lastError?: string | null
}

/** Nights another booking site reports as taken, from check-in to check-out. */
export type BlockedNights = {
  id?: string | null
  from?: string | null
  until?: string | null
  importId?: string | null
  label?: string | null
}

/** Nights by day (YYYY-MM-DD), from the first night to the check-out day after the last. */
export type NightSpan = {
  from: string
  until: string
}

/** Free nights as a listing shows them: until is null when they run on for good. */
export type NightRange = {
  from: string
  until: string | null
}

/** The listing fields of a product, as they arrive in hooks and validators. */
export type ListingData = {
  availability?: AvailabilityWindow[] | null
  availableNights?: string[] | null
  blockedNights?: BlockedNights[] | null
  calendarImports?: CalendarImport[] | null
  endsAt?: string | null
  expiresAt?: string | null
  listingType?: ListingType | null
  location?: string | null
  locationPoint?: [number, number] | null
  recurrence?: EventRecurrence | null
  rentPeriod?: RentPeriod | null
  repeatDays?: Weekday[] | null
  repeatUntil?: string | null
  startsAt?: string | null
  timeZone?: string | null
}

/** One sitting of an event: a one-off event has one, a weekly event one per chosen day. */
export type ListingSession = {
  startsAt: Date
  endsAt: Date
}

/** A day on the calendar, with no time zone attached. */
export type CalendarDay = {
  year: number
  month: number
  day: number
}

/** What a clock on the wall shows in some time zone. */
export type WallTime = CalendarDay & {
  hour: number
  minute: number
  second: number
}

/** Calendar days, both included, as YYYY-MM-DD. */
export type ListingDateRange = {
  from?: string | null
  to?: string | null
}

/** The conditions a date range puts on a listing; null where the range sets none. */
export type ListingDateRangeBounds = {
  expiresFrom: string | null
  startsBy: string | null
  weekdays: Weekday[] | null
}

/** A stay as booking sites search it: check-in and check-out days, YYYY-MM-DD. */
export type ListingStay = {
  checkIn: string
  checkOut: string
}

export type GeoJsonPolygon = {
  type: 'Polygon'
  coordinates: [number, number][][]
}

export type SearchCircle = {
  latitude: number
  longitude: number
  radiusKm: number
}
