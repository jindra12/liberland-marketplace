import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import {
  buildVersionCollectionFields,
  createLocalReq,
  validateQueryPaths,
  type Payload,
  type PayloadRequest,
} from 'payload'
import type { User } from '@/payload-types'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'unit-test-email',
    defaultFromAddress: 'unit@example.test',
    defaultFromName: 'Unit tests',
    sendEmail: vi.fn(),
  }),
}))

vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-secret-not-a-production-credential')
vi.stubEnv('PAYLOAD_SECRET', 'unit-test-payload-secret')
vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
// Loading the configuration does not initialize Payload or connect to MongoDB.
const config = await (await import('@/payload.config')).default
afterAll(() => vi.unstubAllEnvs())

const payload = mockDeep<Payload>()
Object.assign(payload, {
  config,
  collections: Object.fromEntries(
    config.collections.map((entry) => [entry.slug, { config: entry }]),
  ),
  db: { defaultIDType: 'text' },
})

const buildRequest = (role: 'admin' | 'user') =>
  createLocalReq(
    {
      req: { i18n: mock<PayloadRequest['i18n']>() },
      user: mock<User & { collection: 'users' }>({
        id: 'reader',
        role: [role],
        collection: 'users',
      }),
    },
    payload,
  )

/** The check Payload runs on every client `where`, and on `sort` with an `exists` condition. */
const queryPath = async (args: {
  collection: string
  path: string
  role: 'admin' | 'user'
  versions?: boolean
}) => {
  const collectionConfig = config.collections.find((entry) => entry.slug === args.collection)
  if (!collectionConfig) {
    throw new Error(`Missing configured ${args.collection} collection`)
  }
  await validateQueryPaths({
    collectionConfig,
    overrideAccess: false,
    req: await buildRequest(args.role),
    versionFields: args.versions
      ? buildVersionCollectionFields(config, collectionConfig, true)
      : undefined,
    where: { [args.path]: { exists: true } },
  })
}

const PRIVATE_PATHS = [
  'email',
  'emailVerified',
  'identity',
  'phone',
  'role',
  'shippingAddress.addressLine1',
  'wallets.address',
]

describe('Private account fields', () => {
  it.each(
    ['companies', 'products', 'jobs', 'startups', 'comments'].flatMap((collection) =>
      PRIVATE_PATHS.map((path) => ({ collection, path: `createdBy.${path}` })),
    ),
  )('cannot be queried by regular users as $collection $path', async (fixture) => {
    await expect(queryPath({ ...fixture, role: 'user' })).rejects.toMatchObject({ status: 400 })
  })

  it.each(['companies', 'products', 'jobs', 'startups', 'posts'])(
    'cannot be queried by regular users through %s drafts',
    async (collection) => {
      await expect(
        queryPath({ collection, path: 'version.createdBy.email', role: 'user', versions: true }),
      ).rejects.toMatchObject({ status: 400 })
    },
  )

  it('keeps ownership filters and administrator queries available', async () => {
    await expect(
      queryPath({ collection: 'companies', path: 'createdBy', role: 'user' }),
    ).resolves.toBeUndefined()
    await expect(
      queryPath({ collection: 'companies', path: 'createdBy.email', role: 'admin' }),
    ).resolves.toBeUndefined()
    await expect(
      queryPath({ collection: 'users', path: 'email', role: 'admin' }),
    ).resolves.toBeUndefined()
  })

  it.each(['email', 'emailVerified', 'identity', 'phone', 'role', 'shippingAddress', 'wallets'])(
    'lets only the account itself and administrators read %s',
    async (name) => {
      const fields = config.collections.find((entry) => entry.slug === 'users')?.flattenedFields
      const field = fields?.find((entry) => entry.name === name)
      const read = field && 'access' in field ? field.access?.read : undefined
      if (!read) {
        throw new Error(`Missing configured read access policy for ${name}`)
      }
      const [user, admin] = [await buildRequest('user'), await buildRequest('admin')]
      expect(await read({ id: 'reader', doc: { id: 'reader' }, req: user })).toBe(true)
      expect(await read({ id: 'someone-else', doc: { id: 'someone-else' }, req: user })).toBe(false)
      expect(await read({ id: 'someone-else', doc: { id: 'someone-else' }, req: admin })).toBe(true)
    },
  )
})
