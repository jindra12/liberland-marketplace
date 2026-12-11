import type { Where } from 'payload'

import { bookableNights, dayOf, normalizeAvailability, rentExpiry } from './calendar'

import {
  CALENDAR_DAY_UTC_HOUR,
  DAYS_PER_WEEK,
  KM_PER_DEGREE_LATITUDE,
  KM_PER_DEGREE_LONGITUDE_AT_EQUATOR,
  MAX_REPEATING_SESSION_MS,
  MS_PER_DAY,
  SEARCH_CIRCLE_POINTS,
  WEEKDAYS,
} from './constants'
import type {
  CalendarDay,
  CalendarImport,
  GeoJsonPolygon,
  ListingData,
  ListingDateRange,
  ListingDateRangeBounds,
  ListingSession,
  ListingType,
  SearchCircle,
  WallTime,
  Weekday,
} from './types'

export const isTimeBoundListingType = (listingType?: ListingType | null): boolean =>
  listingType === 'rent' || listingType === 'event'

const isWeeklyEvent = (listing: ListingData): boolean =>
  listing.listingType === 'event' && listing.recurrence === 'weekly'

export const isListingExpired = (expiresAt: string | null | undefined, now: Date): boolean =>
  expiresAt ? new Date(expiresAt).getTime() < now.getTime() : false

/** Everything that never expires, or expires later: past events and ended rents drop out of public lists. */
export const activeListingWhere = (now: Date): Where => ({
  or: [{ expiresAt: { exists: false } }, { expiresAt: { greater_than_equal: now.toISOString() } }],
})

const wallClockFormatters = new Map<string, Intl.DateTimeFormat>()

const wallClockFormatter = (timeZone: string): Intl.DateTimeFormat => {
  const cached = wallClockFormatters.get(timeZone)
  if (cached) {
    return cached
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  })
  wallClockFormatters.set(timeZone, formatter)
  return formatter
}

export const isValidTimeZone = (timeZone: string): boolean => {
  try {
    wallClockFormatter(timeZone)
    return true
  } catch {
    return false
  }
}

/** What a wall clock in the time zone shows at the instant. */
export const toWallTime = (instant: Date, timeZone: string): WallTime => {
  const parts = wallClockFormatter(timeZone).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((entry) => entry.type === type)?.value)
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
    second: part('second'),
  }
}

const wallTimeAsUtcMs = (wall: WallTime): number =>
  Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second)

const zoneOffsetMs = (instantMs: number, timeZone: string): number => {
  const wholeSecondMs = Math.floor(instantMs / 1000) * 1000
  return wallTimeAsUtcMs(toWallTime(new Date(wholeSecondMs), timeZone)) - wholeSecondMs
}

/**
 * The instant a wall clock in the time zone shows this time. The second pass corrects the offset when daylight
 * saving changes between the guess and the answer; a time skipped by the clocks lands an hour off, as clocks do.
 */
export const fromWallTime = (wall: WallTime, timeZone: string): Date => {
  const wallMs = wallTimeAsUtcMs(wall)
  const firstGuessMs = wallMs - zoneOffsetMs(wallMs, timeZone)
  return new Date(wallMs - zoneOffsetMs(firstGuessMs, timeZone))
}

const dayNumber = (day: CalendarDay): number => Date.UTC(day.year, day.month - 1, day.day) / MS_PER_DAY

export const compareDays = (left: CalendarDay, right: CalendarDay): number => dayNumber(left) - dayNumber(right)

const utcCalendarDay = (date: Date): CalendarDay => ({
  year: date.getUTCFullYear(),
  month: date.getUTCMonth() + 1,
  day: date.getUTCDate(),
})

export const addDays = (day: CalendarDay, days: number): CalendarDay =>
  utcCalendarDay(new Date(Date.UTC(day.year, day.month - 1, day.day + days)))

export const weekdayOf = (day: CalendarDay): Weekday =>
  WEEKDAYS[new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay()]

/** The calendar day a stored "repeat until" names, read in UTC so it is the same day everywhere. */
export const calendarDayOf = (value: string): CalendarDay => utcCalendarDay(new Date(value))

const calendarDayAtNoon = (day: CalendarDay): string =>
  new Date(Date.UTC(day.year, day.month - 1, day.day, CALENDAR_DAY_UTC_HOUR)).toISOString()

const dayStart = (day: CalendarDay): string => new Date(Date.UTC(day.year, day.month - 1, day.day)).toISOString()

const dayEnd = (day: CalendarDay): string => new Date(Date.UTC(day.year, day.month - 1, day.day + 1) - 1).toISOString()

type WeeklySchedule = {
  days: Weekday[]
  durationMs: number
  firstDay: CalendarDay
  hour: number
  lastDay: CalendarDay | null
  minute: number
  timeZone: string
}

/** A weekly event's sessions: the first session sets the local time and length, the weekdays set the days. */
const weeklyScheduleOf = (listing: ListingData): WeeklySchedule | null => {
  if (
    !isWeeklyEvent(listing) ||
    !listing.startsAt ||
    !listing.endsAt ||
    !listing.timeZone ||
    !isValidTimeZone(listing.timeZone) ||
    !listing.repeatDays?.length
  ) {
    return null
  }
  const start = new Date(listing.startsAt)
  const durationMs = new Date(listing.endsAt).getTime() - start.getTime()
  if (!(durationMs > 0)) {
    return null
  }
  const wall = toWallTime(start, listing.timeZone)
  return {
    days: listing.repeatDays,
    durationMs,
    firstDay: wall,
    hour: wall.hour,
    lastDay: listing.repeatUntil ? calendarDayOf(listing.repeatUntil) : null,
    minute: wall.minute,
    timeZone: listing.timeZone,
  }
}

const isSessionDay = (schedule: WeeklySchedule, day: CalendarDay): boolean =>
  schedule.days.includes(weekdayOf(day)) &&
  compareDays(day, schedule.firstDay) >= 0 &&
  (!schedule.lastDay || compareDays(day, schedule.lastDay) <= 0)

const sessionOn = (schedule: WeeklySchedule, day: CalendarDay): ListingSession => {
  const startsAt = fromWallTime({ ...day, hour: schedule.hour, minute: schedule.minute, second: 0 }, schedule.timeZone)
  return { startsAt, endsAt: new Date(startsAt.getTime() + schedule.durationMs) }
}

/** The nearest session from a day, a week and a day forward or back, that passes the test. */
const findSession = (
  schedule: WeeklySchedule,
  fromDay: CalendarDay,
  direction: 1 | -1,
  accept: (session: ListingSession) => boolean,
): ListingSession | undefined =>
  Array.from({ length: DAYS_PER_WEEK + 1 }, (_, offset) => addDays(fromDay, offset * direction))
    .filter((day) => isSessionDay(schedule, day))
    .map((day) => sessionOn(schedule, day))
    .find(accept)

/** The last session of a weekly event that repeats until a date; none when it repeats for good. */
export const lastListingSession = (listing: ListingData): ListingSession | undefined => {
  const schedule = weeklyScheduleOf(listing)
  return schedule?.lastDay ? findSession(schedule, schedule.lastDay, -1, () => true) : undefined
}

/** The session that is on now or comes next; none once the event is over. */
export const nextListingSession = (listing: ListingData, now: Date): ListingSession | undefined => {
  if (listing.listingType !== 'event' || !listing.startsAt || !listing.endsAt) {
    return undefined
  }
  const schedule = weeklyScheduleOf(listing)
  if (schedule) {
    const yesterday = addDays(toWallTime(now, schedule.timeZone), -1)
    const searchFrom = compareDays(yesterday, schedule.firstDay) < 0 ? schedule.firstDay : yesterday
    return findSession(schedule, searchFrom, 1, (session) => session.endsAt.getTime() >= now.getTime())
  }
  if (isWeeklyEvent(listing)) {
    return undefined
  }
  const session = { startsAt: new Date(listing.startsAt), endsAt: new Date(listing.endsAt) }
  return session.endsAt.getTime() >= now.getTime() ? session : undefined
}

/**
 * When the listing stops being current. A rent ends after its last availability window, unless one runs on; a one-off
 * event when it is over; a weekly event after its last session, if it repeats until a date. None means never.
 */
export const listingExpiry = (listing: ListingData): string | null => {
  if (listing.listingType === 'rent') {
    return rentExpiry(listing.availability ?? [])
  }
  if (listing.listingType !== 'event') {
    return null
  }
  if (isWeeklyEvent(listing)) {
    return lastListingSession(listing)?.endsAt.toISOString() ?? null
  }
  return listing.endsAt ? new Date(listing.endsAt).toISOString() : null
}

const pick = <K extends keyof ListingData>(
  data: ListingData,
  originalDoc: ListingData | undefined,
  key: K,
): ListingData[K] => (key in data ? data[key] : originalDoc?.[key])

/**
 * The listing as it will be saved: incoming fields over the stored ones, so partial updates see the whole listing.
 * Blocked nights come only from calendar sync, never from the request.
 */
const mergeListingData = (data: ListingData, originalDoc: ListingData | undefined): ListingData => ({
  availability: pick(data, originalDoc, 'availability'),
  blockedNights: originalDoc?.blockedNights,
  calendarImports: pick(data, originalDoc, 'calendarImports'),
  endsAt: pick(data, originalDoc, 'endsAt'),
  listingType: pick(data, originalDoc, 'listingType'),
  location: pick(data, originalDoc, 'location'),
  locationPoint: pick(data, originalDoc, 'locationPoint'),
  recurrence: pick(data, originalDoc, 'recurrence'),
  rentPeriod: pick(data, originalDoc, 'rentPeriod'),
  repeatDays: pick(data, originalDoc, 'repeatDays'),
  repeatUntil: pick(data, originalDoc, 'repeatUntil'),
  startsAt: pick(data, originalDoc, 'startsAt'),
  timeZone: pick(data, originalDoc, 'timeZone'),
})

const sortWeekdays = (days: Weekday[]): Weekday[] => WEEKDAYS.filter((day) => days.includes(day))

/** Without chosen days, a weekly event repeats on the weekday of its first session. */
const weeklyRepeatDays = (listing: ListingData): Weekday[] | null => {
  if (listing.repeatDays?.length) {
    return sortWeekdays(listing.repeatDays)
  }
  if (listing.startsAt && listing.timeZone && isValidTimeZone(listing.timeZone)) {
    return [weekdayOf(toWallTime(new Date(listing.startsAt), listing.timeZone))]
  }
  return null
}

/** The recurrence fields only an event uses, tidied: one-off events and rents keep none of them. */
const recurrenceFields = (listing: ListingData): Pick<ListingData, 'recurrence' | 'repeatDays' | 'repeatUntil'> => {
  if (listing.listingType !== 'event') {
    return { recurrence: null, repeatDays: null, repeatUntil: null }
  }
  if (listing.recurrence !== 'weekly') {
    return { recurrence: 'none', repeatDays: null, repeatUntil: null }
  }
  return {
    recurrence: 'weekly',
    repeatDays: weeklyRepeatDays(listing),
    repeatUntil: listing.repeatUntil ? calendarDayAtNoon(calendarDayOf(listing.repeatUntil)) : null,
  }
}

/**
 * A rent's calendar: its windows tidied, and the nights it can be booked worked out from them and from the nights
 * its imported calendars block. A rent saved with only start and end dates gets them as its one window.
 */
const rentCalendarFields = (
  listing: ListingData,
  now: Date,
): Pick<ListingData, 'availability' | 'availableNights' | 'endsAt' | 'startsAt'> => {
  const datesAsWindow = listing.startsAt || listing.endsAt ? [{ from: listing.startsAt ?? now.toISOString(), until: listing.endsAt }] : []
  const availability = normalizeAvailability(listing.availability?.length ? listing.availability : datesAsWindow)
  const importIds = (listing.calendarImports ?? []).flatMap((source) => (source.id ? [source.id] : []))
  const blocks = (listing.blockedNights ?? []).filter((block) => block.importId && importIds.includes(block.importId))
  return { availability, availableNights: bookableNights(availability, blocks, now), endsAt: null, startsAt: null }
}

/**
 * Sync results come only from syncing: a link keeps its id and last sync while it stays the same, even when a client
 * sends it back without its id, so the nights synced from it stay blocked; a new link starts blank.
 */
const calendarImportsWithSyncState = (
  imports: CalendarImport[] | null | undefined,
  stored: CalendarImport[] | null | undefined,
): CalendarImport[] =>
  (imports ?? []).map((source) => {
    const before = (stored ?? []).find(
      (item) => item.url === source.url && (source.id ? item.id === source.id : Boolean(item.id)),
    )
    return {
      ...source,
      id: source.id ?? before?.id,
      lastSyncedAt: before?.lastSyncedAt ?? null,
      lastError: before?.lastError ?? null,
    }
  })

const withoutRentCalendar = { availability: null, availableNights: null, calendarImports: null }

/**
 * Runs before validation on every save. A product that is no longer a rent or event loses its place and dates;
 * rents get a tidy calendar, events tidy recurrence fields, and both a fresh expiresAt, which is all that lists and
 * checkout check.
 */
export const normalizeListingData = <T extends ListingData>(
  data: T | undefined,
  originalDoc: ListingData | undefined,
  now: Date = new Date(),
): T | undefined => {
  if (!data) {
    return data
  }
  const listing = mergeListingData(data, originalDoc)
  if (!isTimeBoundListingType(listing.listingType)) {
    return {
      ...data,
      ...withoutRentCalendar,
      endsAt: null,
      expiresAt: null,
      location: null,
      locationPoint: null,
      recurrence: null,
      rentPeriod: null,
      repeatDays: null,
      repeatUntil: null,
      startsAt: null,
      timeZone: null,
    }
  }
  const recurrence = recurrenceFields(listing)
  const calendarImports = calendarImportsWithSyncState(listing.calendarImports, originalDoc?.calendarImports)
  const calendar =
    listing.listingType === 'rent'
      ? { ...rentCalendarFields({ ...listing, calendarImports }, now), calendarImports }
      : withoutRentCalendar
  return {
    ...data,
    ...recurrence,
    ...calendar,
    // Rents are only listed here: guests book them on the site their url links to, never through NSwap checkout.
    ...(listing.listingType === 'rent' ? { orderable: false } : {}),
    rentPeriod: listing.listingType === 'rent' ? listing.rentPeriod : null,
    expiresAt: listingExpiry({ ...listing, ...recurrence, ...calendar }),
  }
}

const toIso = (value: Date | string | null | undefined): string | null => (value ? new Date(value).toISOString() : null)

export const validateListingLocation = (location: string | null | undefined, siblingData: ListingData): string | true =>
  isTimeBoundListingType(siblingData.listingType) && !location ? 'Rents and events need a location.' : true

export const validateListingStart = (
  startsAt: Date | string | null | undefined,
  siblingData: ListingData,
): string | true =>
  siblingData.listingType === 'event' && !startsAt
    ? 'Events need a start: when the event, or its first session, begins.'
    : true

export const validateListingEnd = (
  endsAt: Date | string | null | undefined,
  siblingData: ListingData,
): string | true => {
  const end = toIso(endsAt)
  const start = toIso(siblingData.startsAt)
  if (!isTimeBoundListingType(siblingData.listingType)) {
    return true
  }
  if (siblingData.listingType === 'event' && !end) {
    return 'Events need an end: when the event, or its first session, ends.'
  }
  if (end && start && new Date(end).getTime() <= new Date(start).getTime()) {
    return 'The end must be after the start.'
  }
  if (
    end &&
    start &&
    isWeeklyEvent(siblingData) &&
    new Date(end).getTime() - new Date(start).getTime() > MAX_REPEATING_SESSION_MS
  ) {
    return 'A repeating session can last at most 24 hours.'
  }
  return true
}

export const validateListingTimeZone = (timeZone: string | null | undefined, siblingData: ListingData): string | true => {
  if (timeZone && !isValidTimeZone(timeZone)) {
    return 'Use an IANA time zone, such as Europe/Vienna.'
  }
  if (!timeZone && isWeeklyEvent(siblingData)) {
    return 'Repeating events need a time zone, such as Europe/Vienna, so every session starts at the same local time.'
  }
  return true
}

export const validateRepeatDays = (repeatDays: string[] | null | undefined, siblingData: ListingData): string | true =>
  isWeeklyEvent(siblingData) && !repeatDays?.length ? 'Choose the weekdays the event repeats on.' : true

export const validateRepeatUntil = (
  repeatUntil: Date | string | null | undefined,
  siblingData: ListingData,
): string | true => {
  const until = toIso(repeatUntil)
  if (!until || !isWeeklyEvent(siblingData) || !weeklyScheduleOf(siblingData)) {
    return true
  }
  return lastListingSession({ ...siblingData, repeatUntil: until })
    ? true
    : 'No session falls between the first session and this date.'
}

/** An availability window ends on a later day than it starts. */
export const validateAvailabilityUntil = (
  until: Date | string | null | undefined,
  window: { from?: Date | string | null },
): string | true =>
  until && window.from && dayOf(until) <= dayOf(window.from)
    ? 'The window must end on a later day than it starts.'
    : true

/** Booking sites hand out https links to their iCal exports; anything else cannot be synced. */
export const validateCalendarImportUrl = (url: string | null | undefined): string | true => {
  if (!url) {
    return 'Paste the calendar link from Airbnb, Booking.com or Vrbo (it usually ends in .ics).'
  }
  try {
    return new URL(url).protocol === 'https:' ? true : 'Use the https calendar link.'
  } catch {
    return 'That is not a link. Paste the calendar export link, which usually ends in .ics.'
  }
}

const parseCalendarDay = (value: string): CalendarDay => calendarDayOf(`${value}T00:00:00.000Z`)

const weekdaysBetween = (from: CalendarDay, to: CalendarDay): Weekday[] =>
  sortWeekdays(
    Array.from({ length: Math.max(compareDays(to, from) + 1, 0) }, (_, offset) => weekdayOf(addDays(from, offset))),
  )

/**
 * What a listing needs to be current on some day of the range, both days included, in UTC: not expired by the
 * start of the first day, started by the end of the last. A range shorter than a week also needs a weekly event
 * to repeat on one of its weekdays.
 */
export const listingDateRangeBounds = (range: ListingDateRange): ListingDateRangeBounds => {
  const from = range.from ? parseCalendarDay(range.from) : null
  const to = range.to ? parseCalendarDay(range.to) : null
  return {
    expiresFrom: from ? dayStart(from) : null,
    startsBy: to ? dayEnd(to) : null,
    weekdays: from && to && compareDays(to, from) < DAYS_PER_WEEK - 1 ? weekdaysBetween(from, to) : null,
  }
}

const clamp = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, value))

/**
 * A polygon close to a circle around a place. Payload's `near` turns into MongoDB's $near, which refuses to run
 * inside the access filters and counts of a paginated list; `within` this polygon works everywhere.
 */
export const searchCirclePolygon = (circle: SearchCircle): GeoJsonPolygon => {
  const latitudeRadius = circle.radiusKm / KM_PER_DEGREE_LATITUDE
  const longitudeRadius =
    circle.radiusKm /
    (KM_PER_DEGREE_LONGITUDE_AT_EQUATOR * Math.max(Math.cos((circle.latitude * Math.PI) / 180), 0.01))
  const ring = Array.from({ length: SEARCH_CIRCLE_POINTS }, (_, index): [number, number] => {
    const angle = (index / SEARCH_CIRCLE_POINTS) * 2 * Math.PI
    return [
      clamp(circle.longitude + longitudeRadius * Math.cos(angle), 180),
      clamp(circle.latitude + latitudeRadius * Math.sin(angle), 90),
    ]
  })
  return { type: 'Polygon', coordinates: [[...ring, ring[0]]] }
}
