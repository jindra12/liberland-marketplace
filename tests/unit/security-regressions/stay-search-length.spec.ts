import { describe, expect, it, vi } from 'vitest'

import { stayNights } from '@/listings/calendar'
import { MAX_STAY_NIGHTS } from '@/listings/constants'

describe('stay search length', () => {
  it('checks the length of a stay before listing its nights', () => {
    const formatDay = vi.spyOn(Date.prototype, 'toISOString')
    expect(() => stayNights({ checkIn: '2027-01-01', checkOut: '2037-01-01' })).toThrow(
      `up to ${MAX_STAY_NIGHTS} nights`,
    )
    expect(formatDay).not.toHaveBeenCalled()
  })

  it('names the expected format for a day that does not exist', () => {
    expect(() => stayNights({ checkIn: '2027-13-01', checkOut: '2027-13-05' })).toThrow(/YYYY-MM-DD/)
  })

  it('still lists every night of the longest allowed stay', () => {
    expect(stayNights({ checkIn: '2027-01-01', checkOut: '2027-04-01' })).toHaveLength(MAX_STAY_NIGHTS)
  })
})
