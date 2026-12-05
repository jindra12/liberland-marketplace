import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MaxBufferError } from 'get-stream'
import type { Payload } from 'payload'
import sharp from 'sharp'

import { MCP_MEDIA_SOURCE_MESSAGE, MCP_MEDIA_UNSUPPORTED_MESSAGE } from '@/mcp/constants'
import { MARKETPLACE_ACCESS_SCOPE, PUBLIC_IMAGE_MAX_BYTES } from '@/security/constants'
import { fetchPublicResource } from '@/security/utils'
import { toStringID } from '@/utilities/toStringID'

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

type UploadedMedia = {
  alt: string | null
  filename: string | null
  height: number | null
  id: string
  mimeType: string | null
  url: string | null
  width: number | null
}

type ToolArguments = Record<string, string | Record<string, string>>

const BOOT_TIMEOUT_MS = 120_000

const holder: {
  mcpPost?: (request: Request) => Promise<Response>
  payload?: Payload
} = {}
const created: Array<{
  collection: 'companies' | 'identities' | 'media' | 'oauthAccessTokens' | 'users'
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

const createUser = async (label: string): Promise<TestUser> => {
  const payload = getPayloadInstance()
  const user = track(
    'users',
    await payload.create({
      collection: 'users',
      data: { email: `${label}-${crypto.randomUUID()}@example.com`, emailVerified: false, name: label },
    }),
  )
  await payload.update({ collection: 'users', data: { emailVerified: true }, id: user.id })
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

/** Posts one JSON-RPC tool call to the backend MCP route, the way the nswap.io gateway does. */
const callTool = async (
  name: string,
  args: ToolArguments,
  actor?: TestUser,
): Promise<{ isError: boolean; text: string }> => {
  if (!holder.mcpPost) {
    throw new Error('MCP route is not available.')
  }
  const response = await holder.mcpPost(
    new Request('http://localhost:3001/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(actor ? { authorization: `Bearer ${actor.token}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    }),
  )
  const body: ToolCallBody = await response.json()
  const text =
    body.result?.content?.find((item) => item.type === 'text')?.text ?? body.error?.message ?? ''
  return { isError: Boolean(body.result?.isError || body.error), text }
}

const uploadMedia = async (args: ToolArguments, actor?: TestUser) => {
  const call = await callTool('upload_media', args, actor)
  if (!call.isError) {
    track('media', JSON.parse(call.text))
  }
  return call
}

const countMedia = async (): Promise<number> =>
  (await getPayloadInstance().count({ collection: 'media', overrideAccess: true })).totalDocs

const createPng = (): Promise<Buffer> =>
  sharp({ create: { background: '#d33', channels: 3, height: 3, width: 4 } }).png().toBuffer()

describe('upload_media MCP tool', () => {
  const fixture: { companyID?: string; owner?: TestUser } = {}

  beforeAll(async () => {
    const [{ getPayload }, configModule, mcpRouteModule] = await Promise.all([
      import('payload'),
      import('@/payload.config'),
      import('@/app/api/mcp/route'),
    ])
    holder.payload = await getPayload({ config: await configModule.default })
    holder.mcpPost = mcpRouteModule.POST
    const payload = getPayloadInstance()

    fixture.owner = await createUser('Media Owner')
    const owner = await payload.findByID({ collection: 'users', id: fixture.owner.id })
    const identity = track(
      'identities',
      await payload.create({
        collection: 'identities',
        data: { name: `Media Tribe ${crypto.randomUUID()}` },
        draft: false,
      }),
    )
    const company = track(
      'companies',
      await payload.create({
        collection: 'companies',
        data: { _status: 'published', identity: String(identity.id), name: 'Media company' },
        draft: false,
        user: owner,
      }),
    )
    fixture.companyID = String(company.id)
  }, BOOT_TIMEOUT_MS)

  afterAll(async () => {
    const payload = holder.payload
    if (!payload) {
      return
    }
    await created.reverse().reduce(async (previous, entry) => {
      await previous
      await payload.delete({ collection: entry.collection, id: entry.id, overrideAccess: true })
    }, Promise.resolve())
  }, BOOT_TIMEOUT_MS)

  it('refuses callers who are not signed in, before downloading anything', async () => {
    const before = await countMedia()
    vi.mocked(fetchPublicResource).mockClear()

    const call = await uploadMedia({ sourceUrl: 'https://example.com/logo.png' })

    expect(call.isError).toBe(true)
    expect(call.text).toContain('Log in to this backend')
    expect(fetchPublicResource).not.toHaveBeenCalled()
    expect(await countMedia()).toBe(before)
  })

  it('stores a base64 image as the signed-in user, and the id works as a company image', async () => {
    const owner = fixture.owner
    if (!owner || !fixture.companyID) {
      throw new Error('Fixture is not ready.')
    }

    const call = await uploadMedia(
      {
        alt: 'Atlas Yachts logo',
        base64: (await createPng()).toString('base64'),
        // The declared name and type are only hints: the stored type comes from the bytes.
        filename: 'atlas logo.webp',
        mimeType: 'image/webp',
      },
      owner,
    )

    expect(call.isError, call.text).toBe(false)
    const media: UploadedMedia = JSON.parse(call.text)
    expect(media).toMatchObject({ alt: 'Atlas Yachts logo', height: 3, mimeType: 'image/png', width: 4 })
    expect(media.filename).toMatch(/^atlas-logo(-\d+)?\.png$/)
    expect(media.url).toMatch(/^https?:\/\/[^/]+\/api\/media\/file\/atlas-logo(-\d+)?\.png$/)
    const stored = await getPayloadInstance().findByID({
      collection: 'media',
      depth: 0,
      id: media.id,
      overrideAccess: true,
    })
    expect(toStringID(stored.createdBy)).toBe(owner.id)

    const update = await callTool(
      'update_entity',
      { data: { image: media.id }, entity: 'companies', id: fixture.companyID },
      owner,
    )
    expect(update.isError, update.text).toBe(false)
    const company = await getPayloadInstance().findByID({
      collection: 'companies',
      depth: 0,
      id: fixture.companyID,
      overrideAccess: true,
    })
    expect(toStringID(company.image)).toBe(media.id)
  })

  it('downloads sourceUrl images through the public-fetch guard and names them from the URL', async () => {
    const jpeg = await sharp({ create: { background: '#36c', channels: 3, height: 2, width: 5 } })
      .jpeg()
      .toBuffer()
    vi.mocked(fetchPublicResource).mockResolvedValueOnce({
      bytes: new Uint8Array(jpeg).buffer,
      response: new Response(null, { headers: { 'content-type': 'application/octet-stream' } }),
    })

    const call = await uploadMedia(
      { sourceUrl: 'https://example.com/images/floorplan_deck-2.jpeg?v=3' },
      fixture.owner,
    )

    expect(call.isError, call.text).toBe(false)
    expect(fetchPublicResource).toHaveBeenLastCalledWith(
      'https://example.com/images/floorplan_deck-2.jpeg?v=3',
      PUBLIC_IMAGE_MAX_BYTES,
    )
    const media: UploadedMedia = JSON.parse(call.text)
    expect(media).toMatchObject({ height: 2, mimeType: 'image/jpeg', width: 5 })
    expect(media.filename).toMatch(/^floorplan_deck-2(-\d+)?\.jpg$/)
  })

  it('refuses private-network URLs', async () => {
    const before = await countMedia()

    const call = await uploadMedia({ sourceUrl: 'http://127.0.0.1:27018/logo.png' }, fixture.owner)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('could not be fetched')
    expect(await countMedia()).toBe(before)
  })

  it('reports downloads over the size cap', async () => {
    vi.mocked(fetchPublicResource).mockRejectedValueOnce(new MaxBufferError())

    const call = await uploadMedia({ sourceUrl: 'https://example.com/huge.png' }, fixture.owner)

    expect(call.isError).toBe(true)
    expect(call.text).toContain(`larger than ${PUBLIC_IMAGE_MAX_BYTES} bytes`)
  })

  it('refuses failed downloads', async () => {
    vi.mocked(fetchPublicResource).mockResolvedValueOnce({
      bytes: new ArrayBuffer(0),
      response: new Response(null, { status: 404 }),
    })

    const call = await uploadMedia({ sourceUrl: 'https://example.com/missing.png' }, fixture.owner)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('HTTP 404')
  })

  it('refuses content that is not an image whatever type it declares', async () => {
    const before = await countMedia()

    const call = await uploadMedia(
      {
        base64: Buffer.from('<html><script>alert(1)</script></html>').toString('base64'),
        filename: 'logo.png',
        mimeType: 'image/png',
      },
      fixture.owner,
    )

    expect(call.isError).toBe(true)
    expect(call.text).toContain(MCP_MEDIA_UNSUPPORTED_MESSAGE)
    expect(await countMedia()).toBe(before)
  })

  it('keeps Payload refusing SVGs with scripts', async () => {
    const before = await countMedia()
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>alert(1)</script><rect width="4" height="4"/></svg>'

    const call = await uploadMedia(
      { base64: Buffer.from(svg).toString('base64'), filename: 'logo.svg', mimeType: 'image/svg+xml' },
      fixture.owner,
    )

    expect(call.isError).toBe(true)
    expect(call.text).toContain('field is invalid: file')
    expect(await countMedia()).toBe(before)
  })

  const missingSources: Array<{ args: ToolArguments; label: string }> = [
    { label: 'both sources', args: { base64: 'aGk=', filename: 'a.png', mimeType: 'image/png', sourceUrl: 'https://example.com/a.png' } },
    { label: 'base64 without a filename', args: { base64: 'aGk=', mimeType: 'image/png' } },
    { label: 'no source', args: { alt: 'Nothing' } },
  ]
  it.each(missingSources)('refuses $label', async (scenario) => {
    const call = await uploadMedia(scenario.args, fixture.owner)

    expect(call.isError).toBe(true)
    expect(call.text).toContain(MCP_MEDIA_SOURCE_MESSAGE)
  })

  const invalidInputs: Array<{ args: ToolArguments; label: string }> = [
    { label: 'a non-http sourceUrl', args: { sourceUrl: 'file:///etc/passwd' } },
    { label: 'a non-image mimeType', args: { base64: 'aGk=', filename: 'a.txt', mimeType: 'text/plain' } },
    { label: 'malformed base64', args: { base64: 'not base64!', filename: 'a.png', mimeType: 'image/png' } },
  ]
  it.each(invalidInputs)('validates input: refuses $label', async (scenario) => {
    const call = await uploadMedia(scenario.args, fixture.owner)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('Input validation error')
  })
})
