import type { TaskConfig } from 'payload'

import { CALENDAR_QUEUE, CALENDAR_SYNC_CRON } from './constants'
import { syncRentCalendars } from './sync'

/**
 * Keeps rent calendars current: every three hours it re-reads every imported calendar (Airbnb, Booking.com, Vrbo)
 * and moves each rent's bookable nights on; when a rent's calendar links change it syncs that rent alone.
 */
export const syncRentCalendarsTask: TaskConfig<'syncRentCalendars'> = {
  slug: 'syncRentCalendars',
  inputSchema: [{ name: 'productId', type: 'text' }],
  outputSchema: [{ name: 'rents', type: 'number' }],
  schedule: [{ cron: CALENDAR_SYNC_CRON, queue: CALENDAR_QUEUE }],
  retries: { attempts: 2 },
  handler: async ({ input, req }) => ({
    output: { rents: await syncRentCalendars(req.payload, input.productId) },
  }),
}
