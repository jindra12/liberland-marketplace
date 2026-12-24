import type { Field } from 'payload'

import { canReadCalendarImports } from './access'
import { upcomingAvailability } from './calendar'
import {
  CALENDAR_IMPORT_URL_MAX_LENGTH,
  CALENDAR_LABEL_MAX_LENGTH,
  EVENT_RECURRENCE_OPTIONS,
  LISTING_LOCATION_MAX_LENGTH,
  MAX_AVAILABILITY_WINDOWS,
  MAX_CALENDAR_IMPORTS,
  LISTING_TYPE_OPTIONS,
  RENT_PERIOD_OPTIONS,
  WEEKDAY_OPTIONS,
} from './constants'
import type { ListingData } from './types'
import {
  isListingExpired,
  isTimeBoundListingType,
  nextListingSession,
  validateListingEnd,
  validateListingLocation,
  validateListingStart,
  validateAvailabilityUntil,
  validateCalendarImportUrl,
  validateListingTimeZone,
  validateRepeatDays,
  validateRepeatUntil,
} from './utils'

type ListingValidateOptions = { siblingData: ListingData }

const showForTimeBoundListings = (_data: ListingData, siblingData: ListingData): boolean =>
  isTimeBoundListingType(siblingData.listingType)

const showForEvents = (_data: ListingData, siblingData: ListingData): boolean => siblingData.listingType === 'event'

const showForRents = (_data: ListingData, siblingData: ListingData): boolean => siblingData.listingType === 'rent'

const showForWeeklyEvents = (_data: ListingData, siblingData: ListingData): boolean =>
  siblingData.listingType === 'event' && siblingData.recurrence === 'weekly'

const computedField = {
  virtual: true,
  access: {
    create: () => false,
    update: () => false,
  },
  admin: {
    hidden: true,
    readOnly: true,
  },
} as const

/**
 * Rents and events: products that happen at a place. A rent may have an availability window; an event happens once or
 * every week. expiresAt, worked out on save, is when the listing drops out of lists and search; none means never.
 */
export const listingFields: Field[] = [
  {
    name: 'listingType',
    label: 'Listing type',
    type: 'select',
    defaultValue: 'product',
    index: true,
    options: LISTING_TYPE_OPTIONS,
    admin: {
      position: 'sidebar',
      description: 'Rents and events need a location. They are hidden once they end; a rent with no end stays listed.',
    },
  },
  {
    name: 'location',
    label: 'Location',
    type: 'text',
    maxLength: LISTING_LOCATION_MAX_LENGTH,
    validate: (value: string | null | undefined, options: ListingValidateOptions) =>
      validateListingLocation(value, options.siblingData),
    admin: {
      condition: showForTimeBoundListings,
      description: 'Address or place name, shown on the listing and matched by text search.',
    },
  },
  {
    name: 'locationPoint',
    label: 'Map position',
    type: 'point',
    admin: {
      condition: showForTimeBoundListings,
      description: 'Longitude and latitude, used to find listings near a place.',
    },
  },
  {
    name: 'recurrence',
    label: 'Repeats',
    type: 'select',
    options: EVENT_RECURRENCE_OPTIONS,
    admin: {
      condition: showForEvents,
      description: 'A weekly event repeats at the time of its first session on the chosen weekdays.',
    },
  },
  {
    type: 'row',
    fields: [
      {
        name: 'startsAt',
        label: 'Starts',
        type: 'date',
        index: true,
        validate: (value: Date | string | null | undefined, options: ListingValidateOptions) =>
          validateListingStart(value, options.siblingData),
        admin: {
          condition: showForTimeBoundListings,
          date: { pickerAppearance: 'dayAndTime' },
          description: 'When the event or its first session begins, or from when the rent is available.',
        },
      },
      {
        name: 'endsAt',
        label: 'Ends',
        type: 'date',
        index: true,
        validate: (value: Date | string | null | undefined, options: ListingValidateOptions) =>
          validateListingEnd(value, options.siblingData),
        admin: {
          condition: showForTimeBoundListings,
          date: { pickerAppearance: 'dayAndTime' },
          description: 'When the event or its first session ends. Optional for rents: without it the rent stays listed.',
        },
      },
    ],
  },
  {
    name: 'repeatDays',
    label: 'Repeats on',
    type: 'select',
    hasMany: true,
    options: WEEKDAY_OPTIONS,
    validate: (value: string[] | null | undefined, options: ListingValidateOptions) =>
      validateRepeatDays(value, options.siblingData),
    admin: {
      condition: showForWeeklyEvents,
      description: 'Left empty, the weekday of the first session.',
    },
  },
  {
    name: 'repeatUntil',
    label: 'Repeats until',
    type: 'date',
    validate: (value: Date | string | null | undefined, options: ListingValidateOptions) =>
      validateRepeatUntil(value, options.siblingData),
    admin: {
      condition: showForWeeklyEvents,
      date: { pickerAppearance: 'dayOnly' },
      description: 'The last day a session can fall on. Left empty, the event repeats until it is removed.',
    },
  },
  {
    name: 'timeZone',
    label: 'Time zone',
    type: 'text',
    validate: (value: string | null | undefined, options: ListingValidateOptions) =>
      validateListingTimeZone(value, options.siblingData),
    admin: {
      condition: showForTimeBoundListings,
      description: 'IANA name such as Europe/Vienna. Weekly sessions keep their local time across daylight saving.',
    },
  },
  {
    name: 'rentPeriod',
    label: 'Price per',
    type: 'select',
    options: RENT_PERIOD_OPTIONS,
    admin: {
      condition: showForRents,
    },
  },
  {
    name: 'availability',
    label: 'Availability',
    type: 'array',
    maxRows: MAX_AVAILABILITY_WINDOWS,
    labels: { singular: 'Window', plural: 'Windows' },
    admin: {
      condition: showForRents,
      description:
        'When the rent can be booked: each window from a day until a check-out day, or for good if Until is empty. ' +
        'No windows means always available.',
    },
    fields: [
      {
        type: 'row',
        fields: [
          {
            name: 'from',
            label: 'From',
            type: 'date',
            required: true,
            admin: { date: { pickerAppearance: 'dayOnly' } },
          },
          {
            name: 'until',
            label: 'Until (check-out)',
            type: 'date',
            validate: (value: Date | string | null | undefined, options: { siblingData: { from?: string | null } }) =>
              validateAvailabilityUntil(value, options.siblingData),
            admin: { date: { pickerAppearance: 'dayOnly' }, description: 'Empty: available for good.' },
          },
        ],
      },
    ],
  },
  {
    name: 'calendarImports',
    label: 'Synced calendars',
    type: 'array',
    maxRows: MAX_CALENDAR_IMPORTS,
    access: { read: canReadCalendarImports },
    // A copy can belong to somebody else, who syncs their own calendars.
    disableDuplicate: true,
    labels: { singular: 'Calendar', plural: 'Calendars' },
    admin: {
      condition: showForRents,
      description:
        "Export links from Airbnb, Booking.com or Vrbo. Their booked nights are blocked here, synced every three hours. " +
        'The links stay private to you.',
    },
    fields: [
      {
        name: 'label',
        label: 'Site',
        type: 'text',
        maxLength: CALENDAR_LABEL_MAX_LENGTH,
        admin: { placeholder: 'Airbnb' },
      },
      {
        name: 'url',
        label: 'Calendar link (.ics)',
        type: 'text',
        maxLength: CALENDAR_IMPORT_URL_MAX_LENGTH,
        validate: (value: string | null | undefined) => validateCalendarImportUrl(value),
      },
      {
        type: 'row',
        fields: [
          { name: 'lastSyncedAt', label: 'Last synced', type: 'date', admin: { readOnly: true, date: { pickerAppearance: 'dayAndTime' } } },
          { name: 'lastError', label: 'Last error', type: 'text', admin: { readOnly: true } },
        ],
      },
    ],
  },
  {
    name: 'blockedNights',
    label: 'Blocked by synced calendars',
    type: 'array',
    access: { create: () => false, update: () => false },
    disableDuplicate: true,
    admin: {
      condition: showForRents,
      readOnly: true,
      description: 'Booked or blocked on the synced sites, from check-in to check-out. Replaced at every sync.',
    },
    fields: [
      {
        type: 'row',
        fields: [
          { name: 'from', label: 'From', type: 'date', admin: { date: { pickerAppearance: 'dayOnly' } } },
          { name: 'until', label: 'Until (check-out)', type: 'date', admin: { date: { pickerAppearance: 'dayOnly' } } },
          { name: 'label', label: 'Site', type: 'text' },
          { name: 'importId', type: 'text', admin: { hidden: true } },
        ],
      },
    ],
  },
  {
    // Every night the rent can be booked for two years, so a stay search is one query: { availableNights: { all } }.
    name: 'availableNights',
    type: 'text',
    hasMany: true,
    index: true,
    admin: { hidden: true },
  },
  {
    name: 'expiresAt',
    label: 'Listed until',
    type: 'date',
    index: true,
    admin: {
      condition: showForTimeBoundListings,
      position: 'sidebar',
      readOnly: true,
      date: { pickerAppearance: 'dayAndTime' },
      description: 'Worked out on save from the dates above. Empty means the listing never expires.',
    },
  },
  {
    ...computedField,
    name: 'isExpired',
    label: 'Expired',
    type: 'checkbox',
    hooks: {
      afterRead: [({ siblingData }) => isListingExpired(siblingData?.expiresAt, new Date())],
    },
  },
  {
    ...computedField,
    name: 'upcomingAvailability',
    label: 'Upcoming availability',
    type: 'json',
    hooks: {
      afterRead: [
        ({ siblingData }) =>
          siblingData?.listingType === 'rent'
            ? upcomingAvailability(siblingData.availability ?? [], siblingData.blockedNights ?? [], new Date())
            : null,
      ],
    },
  },
  {
    ...computedField,
    name: 'nextStartsAt',
    label: 'Next session starts',
    type: 'date',
    hooks: {
      afterRead: [({ siblingData }) => nextListingSession(siblingData ?? {}, new Date())?.startsAt.toISOString() ?? null],
    },
  },
  {
    ...computedField,
    name: 'nextEndsAt',
    label: 'Next session ends',
    type: 'date',
    hooks: {
      afterRead: [({ siblingData }) => nextListingSession(siblingData ?? {}, new Date())?.endsAt.toISOString() ?? null],
    },
  },
]
