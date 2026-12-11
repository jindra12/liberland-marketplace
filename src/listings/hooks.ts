import type { CollectionAfterChangeHook } from 'payload'

import { CALENDAR_QUEUE } from './constants'
import type { ListingData } from './types'

const calendarLinks = (doc: ListingData | undefined): string =>
  (doc?.calendarImports ?? []).map((source) => source.url ?? '').join('\n')

/** A rent whose calendar links changed is synced within minutes instead of at the next three-hourly run. */
export const queueRentCalendarSync: CollectionAfterChangeHook = async ({ doc, previousDoc, req }) => {
  if (doc.listingType === 'rent' && calendarLinks(doc) && calendarLinks(doc) !== calendarLinks(previousDoc)) {
    await req.payload.jobs.queue({
      task: 'syncRentCalendars',
      queue: CALENDAR_QUEUE,
      input: { productId: String(doc.id) },
      req,
    })
  }
  return doc
}
