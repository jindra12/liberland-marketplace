import { describe, expect, it } from 'vitest'

import { createActionQuota } from '@/security/quota/utils'

const anonymous = (address: string) => ({
  headers: new Headers({ 'x-real-ip': address }),
  user: null,
})

describe('action quotas', () => {
  it('rejects a caller past the quota with 429 and leaves other callers alone', async () => {
    const consume = createActionQuota({ action: 'spec-a', points: 2, durationSeconds: 60 })
    await consume(anonymous('203.0.113.1'))
    await consume(anonymous('203.0.113.1'))
    await expect(consume(anonymous('203.0.113.1'))).rejects.toMatchObject({ status: 429 })
    await expect(consume(anonymous('203.0.113.2'))).resolves.toBeUndefined()
  })

  it('keeps separate actions apart', async () => {
    const first = createActionQuota({ action: 'spec-b', points: 1, durationSeconds: 60 })
    const second = createActionQuota({ action: 'spec-c', points: 1, durationSeconds: 60 })
    await first(anonymous('203.0.113.1'))
    await expect(second(anonymous('203.0.113.1'))).resolves.toBeUndefined()
  })
})
