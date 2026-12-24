import { EventEmitter } from 'node:events'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import { mongooseAdapter } from '@payloadcms/db-mongodb'
import mongoose from 'mongoose'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'unit-test-email',
    defaultFromAddress: 'unit@example.test',
    defaultFromName: 'Unit tests',
    sendEmail: vi.fn(),
  }),
}))
vi.mock('@payloadcms/db-mongodb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@payloadcms/db-mongodb')>()
  return { ...actual, mongooseAdapter: vi.fn(actual.mongooseAdapter) }
})

vi.stubEnv('PAYLOAD_DEBUG', 'true')
vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-secret-not-a-production-credential')
vi.stubEnv('PAYLOAD_SECRET', 'unit-test-payload-secret')
vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
// Loading the configuration does not initialize Payload or connect to MongoDB.
await (
  await import('@/payload.config')
).default
const openConnection = vi.mocked(mongooseAdapter).mock.calls[0]?.[0].afterOpenConnection

const STORED_VALUE = 'stored-fixture-value'

const serializeError = (_key: string, value: string | number | object) =>
  value instanceof Error ? value.message : value

/** Runs the configured connection callback on a stand-in client and replays one operation. */
const replayOperation = async (environment: string) => {
  vi.stubEnv('NODE_ENV', environment)
  if (!openConnection) {
    throw new Error('Missing configured database connection callback')
  }
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const client = new EventEmitter()
  await openConnection(
    Object.assign(mock<Parameters<typeof openConnection>[0]>(), {
      connection: { getClient: () => client },
    }),
  )
  const debug = mongoose.get('debug')
  if (typeof debug !== 'function') {
    throw new Error('Missing configured database debug callback')
  }
  debug('verifications', 'insertOne', { identifier: STORED_VALUE }, { value: STORED_VALUE })
  client.emit('commandStarted', {
    commandName: 'insert',
    databaseName: 'fixture',
    command: { documents: [{ value: STORED_VALUE }] },
  })
  client.emit('commandSucceeded', {
    commandName: 'find',
    duration: 3,
    reply: { cursor: { firstBatch: [{ value: STORED_VALUE }] } },
  })
  client.emit('commandFailed', {
    commandName: 'insert',
    duration: 4,
    failure: new Error(`duplicate key: ${STORED_VALUE}`),
  })
  return log.mock.calls.map((call) => ({
    event: String(call[0]),
    text: call.map((entry) => JSON.stringify(entry, serializeError)).join(' '),
  }))
}

describe('Database debug log', () => {
  afterAll(() => {
    mongoose.set('debug', false)
    vi.unstubAllEnvs()
  })

  it('names operations without their contents in production', async () => {
    const entries = await replayOperation('production')
    expect(entries.map((entry) => entry.event)).toEqual([
      '[mongo] mongoose',
      '[mongo] commandStarted',
      '[mongo] commandSucceeded',
      '[mongo] commandFailed',
    ])
    expect(entries[0].text).toContain('verifications')
    expect(entries.filter((entry) => entry.text.includes(STORED_VALUE))).toEqual([])
  })

  it('keeps full contents available in development', async () => {
    const entries = await replayOperation('development')
    expect(entries.every((entry) => entry.text.includes(STORED_VALUE))).toBe(true)
  })
})
