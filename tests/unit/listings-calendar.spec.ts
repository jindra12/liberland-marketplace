import { describe, expect, it, vi } from 'vitest'

import {
  bookableNights,
  parseIcsBlocks,
  rentExpiry,
  stayNights,
  upcomingAvailability,
} from '@/listings/calendar'
import { listingFields } from '@/listings/fields'
import type { AvailabilityWindow, BlockedNights, ListingData } from '@/listings/types'
import { normalizeListingData } from '@/listings/utils'

const now = new Date('2026-12-11T10:00:00.000Z')

/** Free 2 Jan (check-out 14 Jan) 2027, then from 20 Jan for good. */
const windows: AvailabilityWindow[] = [
  { from: '2027-01-02T12:00:00.000Z', until: '2027-01-14T12:00:00.000Z' },
  { from: '2027-01-20T12:00:00.000Z', until: null },
]

/** An Airbnb booking: check-in 5 Jan, check-out 8 Jan. */
const airbnbStay: BlockedNights[] = [
  { from: '2027-01-05T12:00:00.000Z', until: '2027-01-08T12:00:00.000Z', importId: 'airbnb', label: 'Airbnb' },
]

const airbnbFeed = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN',
  'BEGIN:VEVENT',
  'DTEND;VALUE=DATE:20270108',
  'DTSTART;VALUE=DATE:20270105',
  'UID:1418fb94e984-3a1f1c3a2f4b@airbnb.com',
  'DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/HMABCDEFGH\\nPhone Number (La',
  ' st 4 Digits): 1234',
  'SUMMARY:Reserved',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20270110',
  'SUMMARY:Airbnb (Not available)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Europe/Vienna:20270111T150000',
  'DTEND;TZID=Europe/Vienna:20270112T110000',
  'STATUS:CANCELLED',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART:20270115T140000Z',
  'DTEND:20270117T100000Z',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

describe('rent calendar', () => {
  it('books the nights inside the windows: 2 to 13 January, then from 20 January on', () => {
    const nights = bookableNights(windows, [], now)
    expect(nights[0]).toBe('2027-01-02')
    expect(nights).toContain('2027-01-13')
    expect(nights).not.toContain('2027-01-14')
    expect(nights).not.toContain('2027-01-19')
    expect(nights).toContain('2027-01-20')
    // Two years of nights: 2028 is a leap year, so the last check-out is 10 December 2028.
    expect(nights.at(-1)).toBe('2028-12-09')
  })

  it('takes out the nights a synced booking holds, leaving check-out day free', () => {
    const nights = bookableNights(windows, airbnbStay, now)
    expect(nights).not.toContain('2027-01-05')
    expect(nights).not.toContain('2027-01-07')
    expect(nights).toContain('2027-01-08')
    expect(upcomingAvailability(windows, airbnbStay, now)).toEqual([
      { from: '2027-01-02', until: '2027-01-05' },
      { from: '2027-01-08', until: '2027-01-14' },
      { from: '2027-01-20', until: null },
    ])
  })

  it('joins windows and blocks that overlap or touch, in any order', () => {
    const overlapping: AvailabilityWindow[] = [
      { from: '2027-01-10', until: '2027-01-14' },
      { from: '2027-01-02', until: '2027-01-08' },
      { from: '2027-01-08', until: '2027-01-11' },
      { from: '2027-01-03', until: '2027-01-04' },
      { from: '2020-01-01', until: '2020-02-01' },
    ]
    const blocks: BlockedNights[] = [
      { from: '2027-01-06', until: '2027-01-07', importId: 'booking' },
      { from: '2027-01-05', until: '2027-01-08', importId: 'airbnb' },
    ]
    expect(upcomingAvailability(overlapping, [], now)).toEqual([{ from: '2027-01-02', until: '2027-01-14' }])
    expect(bookableNights(overlapping, blocks, now)).toEqual([
      '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-08', '2027-01-09',
      '2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13',
    ])
  })

  it('works out each night once, however many windows cover it', () => {
    const toDay = vi.spyOn(Date.prototype, 'toISOString')
    const covering = Array.from({ length: 500 }, () => ({ from: '2020-01-01', until: null }))
    expect(upcomingAvailability(covering, [], now)).toEqual([{ from: '2026-12-11', until: null }])
    expect(toDay.mock.calls.length).toBeLessThan(5000)
    toDay.mockRestore()
  })

  it('takes a window of its own for every night of a year', () => {
    const field = listingFields.find((entry) => 'name' in entry && entry.name === 'availability')
    expect(field && 'maxRows' in field ? field.maxRows : 0).toBeGreaterThanOrEqual(366)
    expect(field && 'maxRows' in field ? field.maxRows : Infinity).toBeLessThanOrEqual(1000)
  })

  it('is always available without windows', () => {
    expect(bookableNights([], [], now)).toHaveLength(730)
    expect(upcomingAvailability([], [], now)).toEqual([{ from: '2026-12-11', until: null }])
  })

  it('expires after the last window only when every window ends', () => {
    expect(rentExpiry(windows)).toBeNull()
    expect(rentExpiry([])).toBeNull()
    expect(rentExpiry([windows[0], { from: '2027-02-01', until: '2027-02-10' }])).toBe('2027-02-10T00:00:00.000Z')
  })

  it('searches stays night by night', () => {
    expect(stayNights({ checkIn: '2027-01-02', checkOut: '2027-01-05' })).toEqual(['2027-01-02', '2027-01-03', '2027-01-04'])
    expect(() => stayNights({ checkIn: '2027-01-05', checkOut: '2027-01-05' })).toThrow(/after check-in/)
    expect(() => stayNights({ checkIn: '2027-01-01', checkOut: '2027-06-01' })).toThrow(/up to 90 nights/)
  })
})

describe('iCal', () => {
  it('reads Airbnb-style feeds: end is check-out, no end is one night, cancelled is free', () => {
    expect(parseIcsBlocks(airbnbFeed)).toEqual([
      { from: '2027-01-05', until: '2027-01-08' },
      { from: '2027-01-10', until: '2027-01-11' },
      { from: '2027-01-15', until: '2027-01-17' },
    ])
  })

})

describe('saving a rent', () => {
  it('stores the windows as days, the bookable nights and expiresAt', () => {
    const saved = normalizeListingData<ListingData & { name?: string }>(
      { listingType: 'rent', location: 'Cabin', availability: [{ from: '2027-01-20' }, { from: '2027-01-02', until: '2027-01-14' }] },
      undefined,
      now,
    )
    expect(saved?.availability).toEqual([
      { from: '2027-01-02T12:00:00.000Z', until: '2027-01-14T12:00:00.000Z' },
      { from: '2027-01-20T12:00:00.000Z', until: null },
    ])
    expect(saved?.availableNights?.[0]).toBe('2027-01-02')
    expect(saved?.expiresAt).toBeNull()
  })

  it('is listed only: never ordered through NSwap checkout, while events still can be', () => {
    expect(normalizeListingData<ListingData & { orderable?: boolean }>({ listingType: 'rent', location: 'Cabin', orderable: true }, undefined, now))
      .toMatchObject({ orderable: false })
    expect(normalizeListingData<ListingData & { orderable?: boolean }>({ listingType: 'event', location: 'Hall', orderable: true }, undefined, now))
      .toMatchObject({ orderable: true })
  })

  it('turns start and end dates into one window', () => {
    const saved = normalizeListingData<ListingData & { name?: string }>(
      { listingType: 'rent', location: 'Cabin', startsAt: '2027-01-02T12:00:00.000Z', endsAt: '2027-01-14T12:00:00.000Z' },
      undefined,
      now,
    )
    expect(saved).toMatchObject({
      startsAt: null,
      endsAt: null,
      availability: [{ from: '2027-01-02T12:00:00.000Z', until: '2027-01-14T12:00:00.000Z' }],
      expiresAt: '2027-01-14T00:00:00.000Z',
    })
  })

  it('keeps blocks from synced calendars, drops those of removed ones, and ignores blocks sent by clients', () => {
    const stored = {
      listingType: 'rent' as const,
      location: 'Cabin',
      availability: windows,
      calendarImports: [{ id: 'airbnb', label: 'Airbnb', url: 'https://www.airbnb.com/calendar/ical/1.ics' }],
      blockedNights: airbnbStay,
    }
    expect(normalizeListingData<ListingData & { name?: string }>({ name: 'Cabin' }, stored, now)?.availableNights).not.toContain('2027-01-05')
    expect(normalizeListingData<ListingData & { name?: string }>({ calendarImports: [] }, stored, now)?.availableNights).toContain('2027-01-05')
    expect(
      normalizeListingData<ListingData & { name?: string }>({ blockedNights: [{ from: '2027-01-02', until: '2027-01-14', importId: 'airbnb' }] }, stored, now)
        ?.availableNights,
    ).toContain('2027-01-02')
  })
})

describe('synced calendar links', () => {
  const stored: ListingData = {
    listingType: 'rent',
    location: 'Cabin',
    calendarImports: [
      { id: 'airbnb', label: 'Airbnb', url: 'https://a.test/1.ics', lastSyncedAt: '2026-12-11T09:00:00.000Z', lastError: null },
    ],
    blockedNights: airbnbStay,
  }

  it('keeps a link sent back without its id, with its blocks and last sync', () => {
    const saved = normalizeListingData<ListingData>(
      { calendarImports: [{ label: 'Airbnb', url: 'https://a.test/1.ics', lastSyncedAt: '2030-01-01T00:00:00.000Z' }] },
      stored,
      now,
    )
    expect(saved?.calendarImports?.[0]).toMatchObject({ id: 'airbnb', lastSyncedAt: '2026-12-11T09:00:00.000Z' })
    expect(saved?.availableNights).not.toContain('2027-01-05')
  })

  it('starts a changed link blank', () => {
    const saved = normalizeListingData<ListingData>(
      { calendarImports: [{ id: 'airbnb', label: 'Airbnb', url: 'https://a.test/2.ics' }] },
      stored,
      now,
    )
    expect(saved?.calendarImports?.[0]).toMatchObject({ lastSyncedAt: null, lastError: null })
  })
})
