import { describe, expect, it, vi } from 'vitest'
import { createMongoSecurityFixture } from './mongo/utils'

vi.mock('@/utilities/sendAuthEmail', () => ({ sendAuthEmail: vi.fn() }))
vi.mock('next/cache', async (original) => ({
  ...(await original<typeof import('next/cache')>()),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}))
vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'isolated-email',
    defaultFromAddress: 'fixture@example.test',
    defaultFromName: 'Fixture',
    sendEmail: vi.fn(),
  }),
}))

const payload = await createMongoSecurityFixture()

describe('Initial administrator of a production install', () => {
  it('is the configured address, whoever signs up first', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const signUp = async (email: string) => {
      await payload.betterAuth.api.signUpEmail({
        body: { name: email, email, password: 'fixture-password' },
      })
      const { docs } = await payload.find({
        collection: 'users',
        where: { email: { equals: email } },
      })
      return docs[0]
    }

    vi.stubEnv('INITIAL_ADMIN_EMAIL', '')
    expect((await signUp('early@example.test')).role).toEqual(['user'])

    vi.stubEnv('INITIAL_ADMIN_EMAIL', 'Operator@example.test')
    expect((await signUp('visitor@example.test')).role).toEqual(['user'])
    const operator = await signUp('operator@example.test')
    expect(operator.role).toEqual(['admin'])
    expect(operator.emailVerified).toBe(false)

    vi.stubEnv('INITIAL_ADMIN_EMAIL', 'second@example.test')
    expect((await signUp('second@example.test')).role).toEqual(['user'])
  })
})
