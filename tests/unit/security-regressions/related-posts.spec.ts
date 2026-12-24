import { configToSchema } from '@payloadcms/graphql'
// The same build of the package that Payload's schema builder loads.
import { parse, validate } from 'graphql/index.js'
import { afterAll, describe, expect, it, vi } from 'vitest'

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
// Load configuration during module setup, not inside a timed test hook.
// This does not initialize Payload or connect to MongoDB.
const config = await (await import('@/payload.config')).default
const { schema, validationRules } = configToSchema(config)
afterAll(() => vi.unstubAllEnvs())

const nestRelatedPosts = (levels: number): string =>
  levels === 0
    ? 'id title'
    : `id title relatedPosts { relationTo value { ... on Post { ${nestRelatedPosts(levels - 1)} } } }`

const check = (query: string) => {
  const document = parse(query)
  return validate(schema, document, validationRules({ document, schema, variableValues: {} }))
}

describe('Related posts', () => {
  it('can be read with a post, and once more with each related post', () => {
    expect(check(`{ Posts { docs { ${nestRelatedPosts(1)} } } }`)).toEqual([])
    expect(check(`{ Posts { docs { ${nestRelatedPosts(2)} } } }`)).toEqual([])
  })

  it('are not expanded further in one GraphQL query', () => {
    const [error] = check(`{ Posts { docs { ${nestRelatedPosts(3)} } } }`)

    expect(error?.message).toMatch(/exceeds the maximum/i)
  })

  it('are bounded in number and REST depth', () => {
    const posts = config.collections.find(({ slug }) => slug === 'posts')
    const field = posts?.flattenedFields.find(({ name }) => name === 'relatedPosts')

    expect(field).toMatchObject({ maxDepth: 2, maxRows: 20 })
  })
})
