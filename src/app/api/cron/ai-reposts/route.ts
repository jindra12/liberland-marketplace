import config from '@payload-config'
import { getPayload } from 'payload'

import { loadAiRepostRunner } from '@/ai/reposts'
import { getCronSecret, isCronAuthorized } from '@/security/cron/utils'

const isAdminAuthorized = async (request: Request): Promise<boolean> => {
  const payload = await getPayload({ config })
  const auth = await payload.auth({ headers: request.headers })

  return Boolean(auth.user?.role?.includes('admin'))
}

const runAiRepostJob = async (trigger: 'admin' | 'cron'): Promise<Response> => {
  const startedAt = Date.now()

  console.info('[ai-reposts] run started', { trigger })

  try {
    const runner = await loadAiRepostRunner()

    if (!runner) {
      const result = {
        created: 0,
        companiesScanned: 0,
        skipped: true,
        skippedReason: 'missing-chatgpt-key',
      } as const

      console.info('[ai-reposts] run skipped', { ...result, durationMs: Date.now() - startedAt, trigger })

      return Response.json(result)
    }

    const payload = await getPayload({ config })
    const result = await runner.runAiRepostCycle({ payload })

    console.info('[ai-reposts] run completed', {
      ...result,
      durationMs: Date.now() - startedAt,
      trigger,
    })

    return Response.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    console.error('[ai-reposts] run failed', {
      durationMs: Date.now() - startedAt,
      error: message,
      trigger,
    })

    return Response.json(
      { error: `AI repost run failed: ${message}` },
      { status: 500 },
    )
  }
}

/**
 * Whether this server process is already running the job. A run outlives a cron request that timed out, so a
 * retried request (or an administrator's) must not start a second run that competes for the same OpenAI quota.
 */
let isRunInProgress = false

const runAiRepostJobOnce = async (trigger: 'admin' | 'cron'): Promise<Response> => {
  if (isRunInProgress) {
    const result = {
      created: 0,
      companiesScanned: 0,
      skipped: true,
      skippedReason: 'already-running',
    } as const

    console.info('[ai-reposts] run skipped', { ...result, trigger })

    return Response.json(result)
  }

  isRunInProgress = true

  try {
    return await runAiRepostJob(trigger)
  } finally {
    isRunInProgress = false
  }
}

export const GET = async (request: Request): Promise<Response> => {
  if (!getCronSecret()) {
    return Response.json(
      { error: 'Missing CRON_SECRET environment variable.' },
      { status: 500 },
    )
  }

  if (!isCronAuthorized(request)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  return runAiRepostJobOnce('cron')
}

export const POST = async (request: Request): Promise<Response> => {
  if (!(await isAdminAuthorized(request))) {
    return Response.json({ error: 'Admin access required.' }, { status: 403 })
  }

  return runAiRepostJobOnce('admin')
}
