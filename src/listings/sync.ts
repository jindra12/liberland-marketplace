import { randomBytes } from 'node:crypto'

import { guardedFetchText } from 'guarded-fetch'
import type { Payload } from 'payload'

import { bookableNights, calendarHorizon, dayAtNoon, parseIcsBlocks } from './calendar'
import { CALENDAR_FETCH_TIMEOUT_MS, CALENDAR_SYNC_PAGE_SIZE, ICS_MAX_BYTES } from './constants'
import type { BlockedNights, CalendarImport, ListingData } from './types'

type RentCalendarDoc = ListingData & { id: string }

type ImportResult = {
  source: CalendarImport
  blocks: BlockedNights[] | null
  error: string | null
}

const rowId = (): string => randomBytes(12).toString('hex')

const errorMessage = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : 'The calendar could not be read.'

/** One imported calendar's blocked nights from today to the horizon; past stays are dropped to keep the rent small. */
const fetchImportBlocks = async (source: CalendarImport, now: Date): Promise<ImportResult> => {
  if (!source.url) {
    return { source, blocks: [], error: null }
  }
  try {
    const ics = await guardedFetchText(source.url, {
      httpsOnly: true,
      maxRedirects: 3,
      timeoutMs: CALENDAR_FETCH_TIMEOUT_MS,
      maxResponseBytes: ICS_MAX_BYTES,
      throwOnHttpError: true,
      headers: { Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1' },
    })
    if (!ics.includes('BEGIN:VCALENDAR')) {
      return { source, blocks: null, error: 'The link did not return an iCal calendar.' }
    }
    const horizon = calendarHorizon(now)
    const blocks = parseIcsBlocks(ics)
      .filter((block) => block.until > horizon.from && block.from < horizon.until)
      .map((block) => ({
        id: rowId(),
        from: dayAtNoon(block.from),
        until: dayAtNoon(block.until),
        importId: source.id,
        label: source.label,
      }))
    return { source, blocks, error: null }
  } catch (error) {
    return { source, blocks: null, error: errorMessage(error) }
  }
}

/**
 * Re-reads every calendar a rent imports and replaces each one's blocked nights, so a cancelled booking frees its
 * nights at the next sync. A calendar that cannot be read keeps its last blocks and reports the error. Writes go
 * straight to the database: a sync is not an edit, so it sends no update notifications and makes no new version.
 */
export const syncRentCalendar = async (payload: Payload, rent: RentCalendarDoc, now: Date): Promise<void> => {
  const results = await Promise.all((rent.calendarImports ?? []).map((source) => fetchImportBlocks(source, now)))
  const blockedNights = results.flatMap(
    (result) => result.blocks ?? (rent.blockedNights ?? []).filter((block) => block.importId === result.source.id),
  )
  const calendarImports = results.map((result) => ({
    ...result.source,
    lastSyncedAt: result.error ? result.source.lastSyncedAt : now.toISOString(),
    lastError: result.error,
  }))
  await payload.db.updateOne({
    collection: 'products',
    id: rent.id,
    data: {
      blockedNights,
      calendarImports,
      availableNights: bookableNights(rent.availability ?? [], blockedNights, now),
    },
  })
}

/** A rent without imported calendars only needs its bookable nights moved on as days pass. */
const refreshBookableNights = async (payload: Payload, rent: RentCalendarDoc, now: Date): Promise<void> => {
  const availableNights = bookableNights(rent.availability ?? [], rent.blockedNights ?? [], now)
  if (availableNights[0] === rent.availableNights?.[0] && availableNights.length === rent.availableNights?.length) {
    return
  }
  await payload.db.updateOne({ collection: 'products', id: rent.id, data: { availableNights } })
}

const syncRent = (payload: Payload, rent: RentCalendarDoc, now: Date): Promise<void> =>
  rent.calendarImports?.length ? syncRentCalendar(payload, rent, now) : refreshBookableNights(payload, rent, now)

const findRents = (payload: Payload, page: number, productId?: string | null) =>
  payload.find({
    collection: 'products',
    where: productId
      ? { and: [{ id: { equals: productId } }, { listingType: { equals: 'rent' } }] }
      : { listingType: { equals: 'rent' } },
    depth: 0,
    limit: CALENDAR_SYNC_PAGE_SIZE,
    page,
    overrideAccess: true,
    select: { availability: true, availableNights: true, blockedNights: true, calendarImports: true },
  })

const toRentCalendarDoc = (doc: { id: string | number } & ListingData): RentCalendarDoc => ({ ...doc, id: String(doc.id) })

/** Syncs one rent, or every rent page by page, today's date fixed for the whole run. */
export const syncRentCalendars = async (
  payload: Payload,
  productId?: string | null,
  page = 1,
  now = new Date(),
): Promise<number> => {
  const result = await findRents(payload, page, productId)
  await Promise.all(result.docs.map((doc) => syncRent(payload, toRentCalendarDoc(doc), now)))
  return result.hasNextPage
    ? result.docs.length + (await syncRentCalendars(payload, productId, page + 1, now))
    : result.docs.length
}

