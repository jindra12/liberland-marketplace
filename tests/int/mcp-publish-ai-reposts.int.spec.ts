import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'

import { MARKETPLACE_ACCESS_SCOPE } from '@/security/constants'
import { fetchPublicResource } from '@/security/utils'
import { toStringID } from '@/utilities/toStringID'

// Payload hooks call Next's cache revalidation, which only works inside a Next request.
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/security/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/security/utils')>()
  return { ...actual, fetchPublicResource: vi.fn(actual.fetchPublicResource) }
})

type TestUser = {
  id: string
  token: string
}

type ToolCallBody = {
  error?: { message?: string }
  result?: { content?: Array<{ text?: string; type: string }>; isError?: boolean }
}

type Outcome = {
  companyId: string
  postId: string | null
  reason: string | null
  status: string
  url: string
}

type RepostItem = {
  companyId: string
  description: string
  publishedAt?: string
  title: string
  url: string
}

const BOOT_TIMEOUT_MS = 120_000

const holder: {
  mcpPost?: (request: Request) => Promise<Response>
  payload?: Payload
} = {}
const created: Array<{
  collection: 'companies' | 'identities' | 'oauthAccessTokens' | 'posts' | 'users'
  id: string
}> = []

const getPayloadInstance = (): Payload => {
  if (!holder.payload) {
    throw new Error('Payload is not available.')
  }
  return holder.payload
}

const track = <T extends { id: number | string }>(
  collection: (typeof created)[number]['collection'],
  doc: T,
): T => {
  created.push({ collection, id: String(doc.id) })
  return doc
}

const createUser = async (label: string, role: 'admin' | 'user'): Promise<TestUser> => {
  const payload = getPayloadInstance()
  const user = track(
    'users',
    await payload.create({
      collection: 'users',
      data: { email: `${label}-${crypto.randomUUID()}@example.com`, emailVerified: false, name: label },
    }),
  )
  // Without a request user the update keeps these fields, which a create would sanitize away.
  await payload.update({ collection: 'users', data: { emailVerified: true, role: [role] }, id: user.id })
  const accessToken = `test-oidc-access-token-${crypto.randomUUID()}`
  track(
    'oauthAccessTokens',
    await payload.create({
      collection: 'oauthAccessTokens',
      data: {
        accessToken,
        accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        scopes: `openid profile email ${MARKETPLACE_ACCESS_SCOPE}`,
        user: user.id,
      },
    }),
  )
  return { id: String(user.id), token: accessToken }
}

/** The scheduled run publishes as the bot user; a fresh database may not have one yet. */
const ensureBotUser = async (): Promise<string> => {
  const payload = getPayloadInstance()
  const existing = await payload.find({
    collection: 'users',
    depth: 0,
    limit: 1,
    overrideAccess: true,
    where: { bot: { equals: true } },
  })
  const [bot] = existing.docs

  if (bot) {
    return String(bot.id)
  }

  const user = track(
    'users',
    await payload.create({
      collection: 'users',
      data: { email: `repost-bot-${crypto.randomUUID()}@example.com`, emailVerified: false, name: 'Repost bot' },
    }),
  )
  await payload.update({
    collection: 'users',
    data: { bot: true, emailVerified: true, role: ['user'] },
    id: user.id,
  })
  return String(user.id)
}

/** Posts one JSON-RPC tool call to the backend MCP route, the way the nswap.io gateway does. */
const callTool = async (
  args: { items: RepostItem[]; maxAgeDays?: number },
  actor: TestUser,
): Promise<{ isError: boolean; text: string }> => {
  if (!holder.mcpPost) {
    throw new Error('MCP route is not available.')
  }
  const response = await holder.mcpPost(
    new Request('http://localhost:3001/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${actor.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'publish_ai_reposts', arguments: args },
      }),
    }),
  )
  const body: ToolCallBody = await response.json()
  const text =
    body.result?.content?.find((item) => item.type === 'text')?.text ?? body.error?.message ?? ''
  return { isError: Boolean(body.result?.isError || body.error), text }
}

const toArticleHTML = (title: string, description: string, publishedAt: string): string =>
  [
    '<!doctype html><html><head>',
    `<title>${title}</title>`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="article:published_time" content="${publishedAt}">`,
    '</head><body></body></html>',
  ].join('')

describe('publish_ai_reposts MCP tool', () => {
  const fixture: {
    admin?: TestUser
    articleURL?: string
    botID?: string
    companyID?: string
    companyName?: string
    member?: TestUser
  } = {}

  beforeAll(async () => {
    const [{ getPayload }, configModule, mcpRouteModule] = await Promise.all([
      import('payload'),
      import('@/payload.config'),
      import('@/app/api/mcp/route'),
    ])
    holder.payload = await getPayload({ config: await configModule.default })
    holder.mcpPost = mcpRouteModule.POST
    const payload = getPayloadInstance()

    fixture.admin = await createUser('Repost Admin', 'admin')
    fixture.member = await createUser('Repost Member', 'user')
    fixture.botID = await ensureBotUser()

    const admin = await payload.findByID({ collection: 'users', id: fixture.admin.id })
    const suffix = crypto.randomUUID().slice(0, 8)
    const identity = track(
      'identities',
      await payload.create({
        collection: 'identities',
        data: { name: `Repost Tribe ${suffix}` },
        draft: false,
        user: admin,
      }),
    )
    fixture.companyName = `Quillfeather Robotics ${suffix}`
    const website = `https://quillfeather-${suffix}.example`
    const company = track(
      'companies',
      await payload.create({
        collection: 'companies',
        data: {
          _status: 'published',
          identity: String(identity.id),
          isPrivate: false,
          name: fixture.companyName,
          website,
        },
        draft: false,
        user: admin,
      }),
    )
    fixture.companyID = String(company.id)
    fixture.articleURL = `${website}/news/factory`

    const html = toArticleHTML(
      `${fixture.companyName} opens a factory`,
      `${fixture.companyName} opened a factory in Brno.`,
      new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    )
    const actualFetch = vi.mocked(fetchPublicResource).getMockImplementation()
    vi.mocked(fetchPublicResource).mockImplementation(async (url, maximumBytes) => {
      if (url.toString() === fixture.articleURL) {
        const bytes = new TextEncoder().encode(html)
        return {
          bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          response: new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
        }
      }
      if (!actualFetch) {
        throw new Error('fetchPublicResource has no implementation.')
      }
      return actualFetch(url, maximumBytes)
    })
  }, BOOT_TIMEOUT_MS)

  afterAll(async () => {
    const payload = holder.payload
    if (!payload) {
      return
    }
    await created.reverse().reduce(async (previous, doc) => {
      await previous
      await payload.delete({ collection: doc.collection, id: doc.id, overrideAccess: true })
    }, Promise.resolve())
  }, BOOT_TIMEOUT_MS)

  const article = (): RepostItem => ({
    companyId: fixture.companyID!,
    description: `${fixture.companyName} opened a factory in Brno that will build warehouse robots.`,
    title: `${fixture.companyName} opens a factory in Brno`,
    url: fixture.articleURL!,
  })

  it('refuses a signed-in user who is not an administrator', async () => {
    const call = await callTool({ items: [article()] }, fixture.member!)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('Only administrators can publish AI reposts.')
  })

  it('publishes a checked story as the bot user and reports why the others were skipped', async () => {
    const call = await callTool(
      {
        items: [
          article(),
          article(),
          { ...article(), url: 'https://unlisted-blog.example/quillfeather' },
          { ...article(), companyId: '000000000000000000000000' },
        ],
      },
      fixture.admin!,
    )

    expect(call.isError).toBe(false)
    const outcomes: Outcome[] = JSON.parse(call.text)
    expect(outcomes.map((outcome) => outcome.reason)).toEqual([
      null,
      'duplicate',
      'source-not-allowed',
      'company-not-found',
    ])

    const postID = outcomes[0]?.postId
    expect(postID).toBeTruthy()
    const post = track(
      'posts',
      await getPayloadInstance().findByID({ collection: 'posts', depth: 0, id: postID!, overrideAccess: true }),
    )
    expect(post._status).toBe('published')
    expect(toStringID(post.createdBy)).toBe(fixture.botID)
    expect(toStringID(post.company)).toBe(fixture.companyID)
    expect(post.repost).toBe(fixture.articleURL)
    expect(post.title).toBe(article().title)
  })
})
