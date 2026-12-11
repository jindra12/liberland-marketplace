import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Payload, SanitizedConfig } from 'payload'
import sharp from 'sharp'

import { MARKETPLACE_ACCESS_SCOPE } from '@/security/constants'
import { fetchPublicResource } from '@/security/utils'
import { sendAuthEmail } from '@/utilities/sendAuthEmail'
import { toStringID } from '@/utilities/toStringID'

vi.mock('@/security/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/security/utils')>()
  return { ...actual, fetchPublicResource: vi.fn(actual.fetchPublicResource) }
})

vi.mock('@/utilities/sendAuthEmail', () => ({ sendAuthEmail: vi.fn(async () => undefined) }))

type TestUser = { id: string; token: string }
type Tracked = 'companies' | 'identities' | 'information-requests' | 'media' | 'oauthAccessTokens' | 'products' | 'users'
type JsonBody = Record<string, unknown>

const BOOT_TIMEOUT_MS = 120_000
const RUN = crypto.randomUUID().slice(0, 8)
const NEW_SITE = `new-bakery-${RUN}.example`
const CATALOGUED_SITE = `catalogued-${RUN}.example`
const SILENT_SITE = `silent-${RUN}.example`

const holder: { config?: SanitizedConfig; payload?: Payload } = {}
const created: Array<{ collection: Tracked; id: string }> = []
const fixture: {
  admin?: TestUser
  claimant?: TestUser
  identityID?: string
  owner?: TestUser
} = {}

const getPayloadInstance = (): Payload => {
  if (!holder.payload) {
    throw new Error('Payload is not available.')
  }
  return holder.payload
}

const track = <T extends { id: number | string }>(collection: Tracked, doc: T): T => {
  created.push({ collection, id: String(doc.id) })
  return doc
}

const required = <T>(value: T | undefined): T => {
  if (value === undefined) {
    throw new Error('Fixture is not ready.')
  }
  return value
}

const createUser = async (label: string, role: Array<'admin' | 'user'> = ['user']): Promise<TestUser> => {
  const payload = getPayloadInstance()
  const user = track(
    'users',
    await payload.create({
      collection: 'users',
      data: { email: `${label}-${RUN}-${crypto.randomUUID()}@example.com`, emailVerified: false, name: label },
    }),
  )
  // Users are created without a role; the update grants the role and the verified email.
  await payload.update({ collection: 'users', data: { emailVerified: true, role }, id: user.id })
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

const callEndpoint = async (
  method: 'GET',
  path: string,
  options: { query?: Record<string, string> } = {},
): Promise<{ body: JsonBody; status: number }> => {
  const { REST_GET } = await import('@payloadcms/next/routes')
  const url = new URL(`http://localhost:3001/api/${path}`)
  Object.entries(options.query ?? {}).forEach(([key, value]) => url.searchParams.set(key, value))
  const response = await REST_GET(required(holder.config))(new Request(url, { method }), {
    params: Promise.resolve({ slug: path.split('/') }),
  })
  return { body: await response.json(), status: response.status }
}

type GraphQLResult = { data?: Record<string, JsonBody | null> | null; errors?: Array<{ extensions?: { statusCode?: number }; message: string }> }

const callGraphQL = async (query: string, variables: JsonBody, actor?: TestUser): Promise<GraphQLResult> => {
  const { POST } = await import('@/app/(payload)/api/graphql/route')
  const response = await POST(
    new Request('http://localhost:3001/api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(actor ? { authorization: `Bearer ${actor.token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    }),
  )
  return response.json()
}

const PUBLISH = `mutation Publish($data: CompanyListingInput!) {
  publishCompanyListing(data: $data) { id name url imageError }
}`
const CLAIM = 'mutation Claim($id: String!) { claimCompanyListing(id: $id) { status sentTo } }'
const CONFIRM = 'mutation Confirm($token: String!) { confirmCompanyClaim(token: $token) { id name url } }'
const PREVIEW = 'query Preview($token: String!) { CompanyClaimPreview(token: $token) { claimantName companyName sentTo } }'

const errorStatus = (result: GraphQLResult): number | undefined => result.errors?.[0]?.extensions?.statusCode

const htmlResource = (html: string) => ({
  bytes: new TextEncoder().encode(html).buffer,
  response: new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
})

const createCompany = async (owner: TestUser, data: { email?: string; name: string; website: string }) => {
  const payload = getPayloadInstance()
  const user = await payload.findByID({ collection: 'users', id: owner.id })
  return track(
    'companies',
    await payload.create({
      collection: 'companies',
      data: { _status: 'published', identity: required(fixture.identityID), isPrivate: false, ...data },
      draft: false,
      user,
    }),
  )
}

const readOwner = async (collection: 'companies' | 'products', id: string): Promise<string | null> =>
  toStringID((await getPayloadInstance().findByID({ collection, depth: 0, id, overrideAccess: true })).createdBy)

describe('company listings from a website', () => {
  beforeAll(async () => {
    const [{ getPayload }, configModule] = await Promise.all([import('payload'), import('@/payload.config')])
    holder.config = await configModule.default
    holder.payload = await getPayload({ config: holder.config })
    const png = await sharp({ create: { background: '#c60', channels: 3, height: 8, width: 8 } }).png().toBuffer()
    vi.mocked(fetchPublicResource).mockImplementation(async (input) => {
      const url = new URL(input.toString())
      if (url.pathname === '/logo.png') {
        return { bytes: new Uint8Array(png).buffer, response: new Response(new Uint8Array(png)) }
      }
      if (url.hostname.endsWith(NEW_SITE)) {
        return htmlResource(
          `<html><head><title>Home | New Bakery</title><meta name="description" content="Bread from a wood oven."><meta property="og:image" content="/logo.png"></head><body><a href="mailto:hello@${NEW_SITE}">Mail</a></body></html>`,
        )
      }
      return htmlResource('<html><head><title>Quiet site</title></head><body><p>No contact here.</p></body></html>')
    })

    fixture.admin = await createUser('Catalogue Admin', ['admin'])
    fixture.owner = await createUser('New Owner')
    fixture.claimant = await createUser('Claiming Owner')
    fixture.identityID = String(
      track(
        'identities',
        await getPayloadInstance().create({
          collection: 'identities',
          data: { name: `Listing Tribe ${RUN}` },
          draft: false,
        }),
      ).id,
    )
  }, BOOT_TIMEOUT_MS)

  afterAll(async () => {
    const payload = holder.payload
    if (!payload) {
      return
    }
    const owner = fixture.owner
    if (owner) {
      const media = await payload.find({
        collection: 'media',
        overrideAccess: true,
        where: { createdBy: { equals: owner.id } },
      })
      media.docs.forEach((doc) => created.push({ collection: 'media', id: String(doc.id) }))
    }
    await created.reverse().reduce(async (previous, entry) => {
      await previous
      await payload.delete({ collection: entry.collection, id: entry.id, overrideAccess: true }).catch(() => null)
    }, Promise.resolve())
  }, BOOT_TIMEOUT_MS)

  it('drafts a listing from the website without signing in', async () => {
    const { body, status } = await callEndpoint('GET', 'company-listings/draft', { query: { website: `www.${NEW_SITE}` } })

    expect(status).toBe(200)
    expect(body).toMatchObject({
      description: 'Bread from a wood oven.',
      email: `hello@${NEW_SITE}`,
      existing: [],
      fetched: true,
      imageUrl: `https://www.${NEW_SITE}/logo.png`,
      name: 'New Bakery',
      website: `https://www.${NEW_SITE}`,
    })
  })

  it('rejects an address that is not a website', async () => {
    const { status } = await callEndpoint('GET', 'company-listings/draft', { query: { website: 'not a site' } })
    expect(status).toBe(400)
  })

  it('publishes the confirmed listing as the signed-in owner, with the logo, and only once', async () => {
    const listing = {
      description: 'Bread from a wood oven.',
      identity: required(fixture.identityID),
      imageUrl: `https://www.${NEW_SITE}/logo.png`,
      name: 'New Bakery',
      website: `www.${NEW_SITE}`,
    }

    expect(errorStatus(await callGraphQL(PUBLISH, { data: listing }))).toBe(401)

    const published = await callGraphQL(PUBLISH, { data: listing }, required(fixture.owner))
    expect(published.errors).toBeUndefined()
    const result = published.data?.publishCompanyListing
    expect(result?.imageError).toBeNull()
    const companyID = String(result?.id)
    track('companies', { id: companyID })
    const company = await getPayloadInstance().findByID({ collection: 'companies', depth: 0, id: companyID, overrideAccess: true })
    expect(company).toMatchObject({ _status: 'published', name: 'New Bakery', website: `https://www.${NEW_SITE}` })
    expect(toStringID(company.createdBy)).toBe(required(fixture.owner).id)
    expect(company.image).toBeTruthy()

    const duplicate = await callGraphQL(
      PUBLISH,
      { data: { ...listing, website: `https://${NEW_SITE}/` } },
      required(fixture.claimant),
    )
    expect(errorStatus(duplicate)).toBe(409)
    const lookup = await callEndpoint('GET', 'company-listings/existing', { query: { website: NEW_SITE } })
    expect(lookup.body.existing).toEqual([
      expect.objectContaining({ claimable: false, id: companyID, name: 'New Bakery' }),
    ])
  })

  it('lets the owner claim a catalogued listing after the business confirms by email', async () => {
    const company = await createCompany(required(fixture.admin), {
      email: `info@${CATALOGUED_SITE}`,
      name: 'Catalogued Shop',
      website: `https://${CATALOGUED_SITE}`,
    })
    const admin = await getPayloadInstance().findByID({ collection: 'users', id: required(fixture.admin).id })
    const product = track(
      'products',
      await getPayloadInstance().create({
        collection: 'products',
        data: { _status: 'draft', company: String(company.id), name: 'Catalogued product' },
        draft: true,
        user: admin,
      }),
    )
    const lookup = await callEndpoint('GET', 'company-listings/existing', { query: { website: `www.${CATALOGUED_SITE}` } })
    expect(lookup.body.existing).toEqual([expect.objectContaining({ claimable: true, id: String(company.id) })])

    vi.mocked(sendAuthEmail).mockClear()
    const claim = await callGraphQL(CLAIM, { id: String(company.id) }, required(fixture.claimant))
    expect(claim.data?.claimCompanyListing).toEqual({ sentTo: `info@${CATALOGUED_SITE}`, status: 'sent' })
    expect(sendAuthEmail).toHaveBeenCalledTimes(1)
    const email = vi.mocked(sendAuthEmail).mock.calls[0]?.[0]
    expect(email?.to).toBe(`info@${CATALOGUED_SITE}`)
    const link = new URL(/href="([^"]+)"/.exec(email?.html ?? '')?.[1]?.replace(/&amp;/g, '&') ?? '')
    const token = link.searchParams.get('token') ?? ''
    expect(link.pathname).toBe('/list/confirm')

    const preview = await callGraphQL(PREVIEW, { token })
    expect(preview.data?.CompanyClaimPreview).toMatchObject({ claimantName: 'Claiming Owner', companyName: 'Catalogued Shop' })
    expect(await readOwner('companies', String(company.id))).toBe(required(fixture.admin).id)

    expect(errorStatus(await callGraphQL(CONFIRM, { token: `${token}x` }))).toBe(400)

    const confirmed = await callGraphQL(CONFIRM, { token })
    expect(confirmed.errors).toBeUndefined()
    expect(await readOwner('companies', String(company.id))).toBe(required(fixture.claimant).id)
    expect(await readOwner('products', String(product.id))).toBe(required(fixture.claimant).id)

    expect((await callGraphQL(CONFIRM, { token })).errors).toBeUndefined()
  })

  it('does not let anyone claim a listing its owner already manages', async () => {
    const company = await createCompany(required(fixture.owner), {
      email: `owner@owned-${RUN}.example`,
      name: 'Owned Shop',
      website: `https://owned-${RUN}.example`,
    })
    expect(errorStatus(await callGraphQL(CLAIM, { id: String(company.id) }, required(fixture.claimant)))).toBe(403)
  })

  it('asks administrators to review a claim when the business has no contact address', async () => {
    const company = await createCompany(required(fixture.admin), {
      name: 'Silent Shop',
      website: `https://${SILENT_SITE}`,
    })
    vi.mocked(sendAuthEmail).mockClear()
    const claim = await callGraphQL(CLAIM, { id: String(company.id) }, required(fixture.claimant))
    expect(claim.data?.claimCompanyListing).toEqual({ sentTo: null, status: 'review' })
    expect(sendAuthEmail).not.toHaveBeenCalled()
    const requests = await getPayloadInstance().find({
      collection: 'information-requests',
      overrideAccess: true,
      where: { user: { equals: required(fixture.claimant).id } },
    })
    requests.docs.forEach((doc) => track('information-requests', doc))
    expect(requests.docs.map((doc) => doc.reason)).toEqual([`Ownership claim ${String(company.id)}: Silent Shop, no contact address`])
  })
})
