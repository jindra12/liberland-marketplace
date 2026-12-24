import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import { getPayload, type Payload } from 'payload'
import type { runAiRepostCycle } from '@/ai/reposts/run'
import { GET } from '@/app/api/cron/ai-reposts/route'

type RunResult = Awaited<ReturnType<typeof runAiRepostCycle>>

const runner = vi.hoisted(() => ({ runAiRepostCycle: vi.fn<typeof runAiRepostCycle>() }))

vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('@/ai/reposts', () => ({ loadAiRepostRunner: async () => runner }))
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  getPayload: vi.fn(),
}))

const completedRun: RunResult = {
  created: 1,
  companiesScanned: 1,
  failedDiscoveries: 0,
  heldForReview: [],
  skipped: false,
  skippedReason: null,
}

const createCronRequest = (): Request =>
  new Request('https://backend.example/api/cron/ai-reposts', {
    headers: { authorization: 'Bearer unit-test-cron-secret' },
  })

describe('AI repost run overlap', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('does not start a second run while the cron request that started the first one is retried', async () => {
    vi.stubEnv('CRON_SECRET', 'unit-test-cron-secret')
    vi.mocked(getPayload).mockResolvedValue(mockDeep<Payload>())
    const firstRun: { finish: (result: RunResult) => void } = { finish: () => undefined }
    runner.runAiRepostCycle.mockImplementationOnce(
      () =>
        new Promise<RunResult>((resolve) => {
          firstRun.finish = resolve
        }),
    )
    const timedOutRequest = GET(createCronRequest())
    await vi.waitFor(() => expect(runner.runAiRepostCycle).toHaveBeenCalledTimes(1))
    const retry = await GET(createCronRequest())
    expect(await retry.json()).toMatchObject({ skipped: true, skippedReason: 'already-running' })
    expect(runner.runAiRepostCycle).toHaveBeenCalledTimes(1)

    firstRun.finish(completedRun)
    expect(await (await timedOutRequest).json()).toEqual(completedRun)

    // Once the first run is over, the next scheduled request starts a new one.
    runner.runAiRepostCycle.mockResolvedValueOnce(completedRun)
    expect(await (await GET(createCronRequest())).json()).toEqual(completedRun)
    expect(runner.runAiRepostCycle).toHaveBeenCalledTimes(2)
  })
})
