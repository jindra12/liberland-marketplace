import { describe, expect, it } from 'vitest'

import type { ListingData } from '@/listings/types'
import {
  activeListingWhere,
  fromWallTime,
  listingDateRangeBounds,
  listingExpiry,
  nextListingSession,
  normalizeListingData,
  toWallTime,
  validateListingEnd,
  validateListingTimeZone,
  validateRepeatUntil,
} from '@/listings/utils'

/** Every Tuesday 18:00-21:00 in Vienna, starting Tuesday 15 December 2026 (UTC+1 in winter). */
const tuesdayMeetup: ListingData = {
  listingType: 'event',
  location: 'Gornja Siga',
  recurrence: 'weekly',
  repeatDays: ['tue'],
  startsAt: '2026-12-15T17:00:00.000Z',
  endsAt: '2026-12-15T20:00:00.000Z',
  timeZone: 'Europe/Vienna',
}

const sessionOf = (listing: ListingData, now: string) => {
  const session = nextListingSession(listing, new Date(now))
  return session ? [session.startsAt.toISOString(), session.endsAt.toISOString()] : null
}

describe('time zones', () => {
  it('reads and writes wall-clock time across daylight saving', () => {
    expect(toWallTime(new Date('2027-07-01T16:00:00.000Z'), 'Europe/Vienna')).toMatchObject({ day: 1, hour: 18 })
    expect(
      fromWallTime({ year: 2027, month: 7, day: 1, hour: 18, minute: 0, second: 0 }, 'Europe/Vienna').toISOString(),
    ).toBe('2027-07-01T16:00:00.000Z')
    expect(
      fromWallTime({ year: 2027, month: 1, day: 5, hour: 18, minute: 0, second: 0 }, 'Europe/Vienna').toISOString(),
    ).toBe('2027-01-05T17:00:00.000Z')
  })
})

describe('weekly events', () => {
  it('finds the next Tuesday once this week’s session is over', () => {
    expect(sessionOf(tuesdayMeetup, '2026-12-16T10:00:00.000Z')).toEqual([
      '2026-12-22T17:00:00.000Z',
      '2026-12-22T20:00:00.000Z',
    ])
  })

  it('returns the session that is on right now', () => {
    expect(sessionOf(tuesdayMeetup, '2026-12-22T19:00:00.000Z')).toEqual([
      '2026-12-22T17:00:00.000Z',
      '2026-12-22T20:00:00.000Z',
    ])
  })

  it('starts with the first session when the series has not begun', () => {
    expect(sessionOf(tuesdayMeetup, '2026-12-01T00:00:00.000Z')).toEqual([
      '2026-12-15T17:00:00.000Z',
      '2026-12-15T20:00:00.000Z',
    ])
  })

  it('keeps 18:00 local time after the clocks go forward', () => {
    expect(sessionOf(tuesdayMeetup, '2027-03-29T00:00:00.000Z')).toEqual([
      '2027-03-30T16:00:00.000Z',
      '2027-03-30T19:00:00.000Z',
    ])
    expect(
      sessionOf(
        { ...tuesdayMeetup, timeZone: 'America/New_York', startsAt: '2026-12-16T00:00:00.000Z', endsAt: '2026-12-16T02:00:00.000Z' },
        '2027-03-15T12:00:00.000Z',
      ),
    ).toEqual(['2027-03-16T23:00:00.000Z', '2027-03-17T01:00:00.000Z'])
  })

  it('moves to the next chosen weekday', () => {
    expect(sessionOf({ ...tuesdayMeetup, repeatDays: ['tue', 'thu'] }, '2026-12-22T21:00:00.000Z')).toEqual([
      '2026-12-24T17:00:00.000Z',
      '2026-12-24T20:00:00.000Z',
    ])
  })

  it('never expires without an end date, and expires after the last session with one', () => {
    expect(listingExpiry(tuesdayMeetup)).toBeNull()
    expect(listingExpiry({ ...tuesdayMeetup, repeatUntil: '2027-01-31T12:00:00.000Z' })).toBe('2027-01-26T20:00:00.000Z')
    expect(sessionOf({ ...tuesdayMeetup, repeatUntil: '2027-01-31T12:00:00.000Z' }, '2027-01-27T00:00:00.000Z')).toBeNull()
  })
})

describe('one-off events and rents', () => {
  const concert: ListingData = {
    listingType: 'event',
    location: 'Prague',
    startsAt: '2026-12-20T18:00:00.000Z',
    endsAt: '2026-12-20T22:00:00.000Z',
  }

  it('lists a one-off event until it ends', () => {
    expect(listingExpiry(concert)).toBe('2026-12-20T22:00:00.000Z')
    expect(sessionOf(concert, '2026-12-20T20:00:00.000Z')).toEqual([concert.startsAt, concert.endsAt])
    expect(sessionOf(concert, '2026-12-21T00:00:00.000Z')).toBeNull()
  })

  it('keeps a rent with no end listed for good', () => {
    expect(listingExpiry({ listingType: 'rent', location: 'Cabin' })).toBeNull()
    expect(
      listingExpiry({ listingType: 'rent', location: 'Cabin', availability: [{ from: '2027-01-02', until: '2027-01-10' }] }),
    ).toBe('2027-01-10T00:00:00.000Z')
    expect(validateListingEnd(null, { listingType: 'rent', location: 'Cabin' })).toBe(true)
  })
})

describe('saving', () => {
  it('fills in the weekday, the noon-UTC end day and expiresAt', () => {
    expect(
      normalizeListingData({ ...tuesdayMeetup, repeatDays: [], repeatUntil: '2027-01-31' }, undefined),
    ).toMatchObject({
      repeatDays: ['tue'],
      repeatUntil: '2027-01-31T12:00:00.000Z',
      expiresAt: '2027-01-26T20:00:00.000Z',
    })
  })

  it('works out expiresAt from the stored listing on a partial update', () => {
    expect(normalizeListingData({ repeatUntil: '2027-02-28' }, tuesdayMeetup)).toMatchObject({
      expiresAt: '2027-02-23T20:00:00.000Z',
    })
    expect(
      normalizeListingData({ endsAt: null }, { listingType: 'rent', location: 'Cabin', endsAt: '2027-01-10T00:00:00.000Z' }),
    ).toMatchObject({ endsAt: null, expiresAt: null })
  })

  it('drops event-only fields from rents and everything from plain products', () => {
    expect(normalizeListingData({ listingType: 'rent' }, tuesdayMeetup)).toMatchObject({
      recurrence: null,
      repeatDays: null,
      repeatUntil: null,
      startsAt: null,
      endsAt: null,
      availability: [{ from: '2026-12-15T12:00:00.000Z', until: '2026-12-15T12:00:00.000Z' }],
    })
    expect(normalizeListingData({ listingType: 'product' }, tuesdayMeetup)).toMatchObject({
      endsAt: null,
      expiresAt: null,
      location: null,
      recurrence: null,
      startsAt: null,
      timeZone: null,
    })
  })
})

describe('validation', () => {
  it('requires an end for events and caps weekly sessions at a day', () => {
    expect(validateListingEnd(null, { listingType: 'event' })).toMatch(/Events need an end/)
    expect(validateListingEnd('2026-12-17T17:00:00.000Z', tuesdayMeetup)).toMatch(/at most 24 hours/)
    expect(validateListingEnd('2026-12-15T16:00:00.000Z', tuesdayMeetup)).toMatch(/after the start/)
  })

  it('requires a real time zone for weekly events', () => {
    expect(validateListingTimeZone(null, tuesdayMeetup)).toMatch(/need a time zone/)
    expect(validateListingTimeZone('Mars/Olympus', tuesdayMeetup)).toMatch(/IANA/)
    expect(validateListingTimeZone('Europe/Vienna', tuesdayMeetup)).toBe(true)
  })

  it('rejects a repeat-until day with no session on or before it', () => {
    expect(validateRepeatUntil('2026-12-14', tuesdayMeetup)).toMatch(/No session/)
    expect(validateRepeatUntil('2026-12-15', tuesdayMeetup)).toBe(true)
  })
})

describe('filters', () => {
  it('treats a missing expiresAt as never expiring', () => {
    expect(activeListingWhere(new Date('2026-12-11T00:00:00.000Z'))).toEqual({
      or: [{ expiresAt: { exists: false } }, { expiresAt: { greater_than_equal: '2026-12-11T00:00:00.000Z' } }],
    })
  })

  it('narrows weekly events to the weekdays of a short range', () => {
    expect(listingDateRangeBounds({ from: '2026-12-19', to: '2026-12-20' })).toEqual({
      expiresFrom: '2026-12-19T00:00:00.000Z',
      startsBy: '2026-12-20T23:59:59.999Z',
      weekdays: ['sun', 'sat'],
    })
    expect(listingDateRangeBounds({ from: '2026-12-19', to: '2026-12-25' }).weekdays).toBeNull()
    expect(listingDateRangeBounds({ from: '2026-12-19' })).toEqual({
      expiresFrom: '2026-12-19T00:00:00.000Z',
      startsBy: null,
      weekdays: null,
    })
  })
})
