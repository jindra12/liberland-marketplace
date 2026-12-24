import {
  CALENDAR_HORIZON_DAYS,
  CALENDAR_DAY_UTC_HOUR,
  ICS_MAX_EVENTS,
  MAX_STAY_NIGHTS,
  MS_PER_DAY,
  UPCOMING_AVAILABILITY_LIMIT,
} from './constants'
import type { AvailabilityWindow, BlockedNights, ListingStay, NightRange, NightSpan } from './types'

/**
 * A rent's calendar counts nights, as booking sites do: a stay runs from its check-in day to its check-out day, and
 * the check-out day is free for the next guest. Days are YYYY-MM-DD strings, which sort in calendar order.
 */

const dayStartMs = (day: string): number => Date.parse(`${day}T00:00:00.000Z`)

/** The UTC calendar day of an instant or a stored date, as YYYY-MM-DD. */
export const dayOf = (value: Date | string): string => new Date(value).toISOString().slice(0, 10)

/** A calendar day as Payload stores a day-only date: noon UTC, the same day in every time zone. */
export const dayAtNoon = (day: string): string => new Date(dayStartMs(day) + CALENDAR_DAY_UTC_HOUR * 3_600_000).toISOString()

export const addNights = (day: string, nights: number): string => dayOf(new Date(dayStartMs(day) + nights * MS_PER_DAY))

const nightCount = (from: string, until: string): number => Math.round((dayStartMs(until) - dayStartMs(from)) / MS_PER_DAY)

/** Every night from the first up to, not including, the check-out day. */
export const nightsBetween = (from: string, until: string): string[] =>
  Array.from({ length: Math.max(nightCount(from, until), 0) }, (_, offset) => addNights(from, offset))

const later = (left: string, right: string): string => (left > right ? left : right)

const earlier = (left: string, right: string): string => (left < right ? left : right)

/** Today and the check-out day the calendar runs to, two years on. */
export const calendarHorizon = (now: Date): NightSpan => {
  const today = dayOf(now)
  return { from: today, until: addNights(today, CALENDAR_HORIZON_DAYS) }
}

/** Windows as saved: whole days at noon UTC, earliest first. */
export const normalizeAvailability = (windows: AvailabilityWindow[]): AvailabilityWindow[] =>
  windows
    .flatMap((window) =>
      window.from
        ? [{ ...window, from: dayAtNoon(dayOf(window.from)), until: window.until ? dayAtNoon(dayOf(window.until)) : null }]
        : [],
    )
    .sort((left, right) => String(left.from).localeCompare(String(right.from)))

/** No windows means always available; a window without an end runs on for good. */
const isOpenEnded = (windows: AvailabilityWindow[]): boolean =>
  windows.length === 0 || windows.some((window) => !window.until)

/** The parts of the spans inside the calendar, joined where they touch, so that each night is in one span only. */
const joinSpans = (spans: NightSpan[], horizon: NightSpan): NightSpan[] =>
  spans
    .map((span) => ({ from: later(span.from, horizon.from), until: earlier(span.until, horizon.until) }))
    .filter((span) => span.from < span.until)
    .sort((left, right) => left.from.localeCompare(right.from))
    .reduce<NightSpan[]>((joined, span) => {
      const last = joined.at(-1)
      if (last && span.from <= last.until) {
        last.until = later(last.until, span.until)
      } else {
        joined.push(span)
      }
      return joined
    }, [])

/** The nights inside the calendar, from today to the horizon, that fall within a window and are not blocked. */
export const bookableNights = (
  windows: AvailabilityWindow[],
  blocks: BlockedNights[],
  now: Date,
): string[] => {
  const horizon = calendarHorizon(now)
  const open = windows.flatMap((window) =>
    window.from
      ? [{ from: dayOf(window.from), until: window.until ? dayOf(window.until) : horizon.until }]
      : [],
  )
  const blocked = new Set(
    joinSpans(
      blocks.flatMap((block) =>
        block.from && block.until ? [{ from: dayOf(block.from), until: dayOf(block.until) }] : [],
      ),
      horizon,
    ).flatMap((span) => nightsBetween(span.from, span.until)),
  )
  return joinSpans(windows.length > 0 ? open : [horizon], horizon)
    .flatMap((span) => nightsBetween(span.from, span.until))
    .filter((night) => !blocked.has(night))
}

/** Back-to-back nights joined into stays. */
export const nightRuns = (nights: string[]): NightSpan[] =>
  nights.reduce<NightSpan[]>((runs, night) => {
    const last = runs.at(-1)
    if (last?.until === night) {
      last.until = addNights(night, 1)
    } else {
      runs.push({ from: night, until: addNights(night, 1) })
    }
    return runs
  }, [])

/** The next few stretches of free nights; the last runs on when an open window reaches the end of the calendar. */
export const upcomingAvailability = (
  windows: AvailabilityWindow[],
  blocks: BlockedNights[],
  now: Date,
): NightRange[] => {
  const horizon = calendarHorizon(now)
  return nightRuns(bookableNights(windows, blocks, now))
    .slice(0, UPCOMING_AVAILABILITY_LIMIT)
    .map((run) => (run.until === horizon.until && isOpenEnded(windows) ? { from: run.from, until: null } : run))
}

/** A rent expires once its last window has ended; an open window, or none at all, keeps it listed. */
export const rentExpiry = (windows: AvailabilityWindow[]): string | null => {
  if (isOpenEnded(windows)) {
    return null
  }
  const lastDay = windows
    .flatMap((window) => (window.until ? [dayOf(window.until)] : []))
    .sort()
    .at(-1)
  return lastDay ? `${lastDay}T00:00:00.000Z` : null
}

/** The nights of a stay, or why it cannot be searched. */
export const stayNights = (stay: ListingStay): string[] => {
  const nights = nightCount(stay.checkIn, stay.checkOut)
  if (Number.isNaN(nights)) {
    throw new Error('Check-in and check-out must be calendar days, as YYYY-MM-DD.')
  }
  if (nights < 1) {
    throw new Error('Check-out must be after check-in.')
  }
  if (nights > MAX_STAY_NIGHTS) {
    throw new Error(`A stay can be searched for up to ${MAX_STAY_NIGHTS} nights.`)
  }
  return nightsBetween(stay.checkIn, stay.checkOut)
}

type IcsEventDraft = { start: string | null; end: string | null; cancelled: boolean }
type IcsParseState = { current: IcsEventDraft | null; blocks: NightSpan[] }

/** The calendar day of an iCal DATE or DATE-TIME value, as written: 20270102 or 20270102T150000Z. */
const icsDay = (value: string): string | null => {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

const finishIcsEvent = (state: IcsParseState, event: IcsEventDraft): IcsParseState => {
  if (!event.start || event.cancelled || state.blocks.length >= ICS_MAX_EVENTS) {
    return { ...state, current: null }
  }
  const until = event.end && event.end > event.start ? event.end : addNights(event.start, 1)
  return { current: null, blocks: [...state.blocks, { from: event.start, until }] }
}

const readIcsLine = (state: IcsParseState, line: string): IcsParseState => {
  const separator = line.indexOf(':')
  if (separator < 0) {
    return state
  }
  const name = line.slice(0, separator).split(';')[0].trim().toUpperCase()
  const value = line.slice(separator + 1).trim()
  if (name === 'BEGIN' && value.toUpperCase() === 'VEVENT') {
    return { ...state, current: { start: null, end: null, cancelled: false } }
  }
  if (!state.current) {
    return state
  }
  if (name === 'END' && value.toUpperCase() === 'VEVENT') {
    return finishIcsEvent(state, state.current)
  }
  if (name === 'DTSTART') {
    return { ...state, current: { ...state.current, start: icsDay(value) } }
  }
  if (name === 'DTEND') {
    return { ...state, current: { ...state.current, end: icsDay(value) } }
  }
  if (name === 'STATUS') {
    return { ...state, current: { ...state.current, cancelled: value.toUpperCase() === 'CANCELLED' } }
  }
  return state
}

/**
 * The nights an iCal feed from Airbnb, Booking.com or Vrbo blocks. Each event is a stay: DTSTART is the first night
 * and DTEND the check-out day, which RFC 5545 leaves out; an event without an end blocks one night.
 */
export const parseIcsBlocks = (ics: string): NightSpan[] =>
  ics
    .replace(/\r?\n[ \t]/g, '')
    .split(/\r?\n/)
    .reduce<IcsParseState>(readIcsLine, { current: null, blocks: [] }).blocks
