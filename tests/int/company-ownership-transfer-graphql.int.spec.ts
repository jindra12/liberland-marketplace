import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'

import { MARKETPLACE_ACCESS_SCOPE } from '@/security/constants'
import { toStringID } from '@/utilities/toStringID'

type TestUser = {
  id: string
  token: string
}

type TransferResponseBody = {
  data?: {
    transferCompanyOwnership?: {
      company?: { id: string; name: string } | null
      jobs: number
      newOwner?: { id: string } | null
      previousOwner?: { id: string } | null
      products: number
      ventures: number
    } | null
  }
  errors?: Array<{ message?: string }>
}

type MeResponseBody = {
  data?: { meUser?: { user?: { id: string } | null } | null }
}

const TRANSFER_MUTATION = `
  mutation TransferCompanyOwnership($id: String!, $newOwner: String!) {
    transferCompanyOwnership(id: $id, newOwner: $newOwner) {
      company { id name }
      previousOwner { id }
      newOwner { id }
      products
      jobs
      ventures
    }
  }
`

const BOOT_TIMEOUT_MS = 120_000

const holder: {
  graphqlPost?: (request: Request) => Promise<Response>
  payload?: Payload
} = {}
const created: Array<{ collection: 'companies' | 'identities' | 'jobs' | 'oauthAccessTokens' | 'users'; id: string }> = []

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

const postGraphQL = async <T,>(
  actor: TestUser,
  query: string,
  variables: Record<string, string>,
): Promise<T> => {
  if (!holder.graphqlPost) {
    throw new Error('GraphQL route is not available.')
  }
  const response = await holder.graphqlPost(
    new Request('http://localhost:3001/api/graphql', {
      method: 'POST',
      headers: { authorization: `Bearer ${actor.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    }),
  )
  return response.json()
}

const transfer = (actor: TestUser, companyID: string, newOwnerID: string) =>
  postGraphQL<TransferResponseBody>(actor, TRANSFER_MUTATION, { id: companyID, newOwner: newOwnerID })

const readSignedInUserID = async (actor: TestUser): Promise<string | undefined> => {
  const body = await postGraphQL<MeResponseBody>(actor, 'query { meUser { user { id } } }', {})
  return body.data?.meUser?.user?.id
}

const readOwner = async (collection: 'companies' | 'jobs', id: string): Promise<string | null> => {
  const doc = await getPayloadInstance().findByID({ collection, depth: 0, id, overrideAccess: true })
  return toStringID(doc.createdBy)
}

describe('transferCompanyOwnership GraphQL mutation', () => {
  const fixture: {
    admin?: TestUser
    adminJobID?: string
    companyID?: string
    owner?: TestUser
    ownerJobID?: string
    target?: TestUser
  } = {}

  beforeAll(async () => {
    const [{ getPayload }, configModule, graphqlRouteModule] = await Promise.all([
      import('payload'),
      import('@/payload.config'),
      import('@/app/(payload)/api/graphql/route'),
    ])
    holder.payload = await getPayload({ config: await configModule.default })
    holder.graphqlPost = graphqlRouteModule.POST
    const payload = getPayloadInstance()

    fixture.admin = await createUser('Transfer Admin', 'admin')
    fixture.owner = await createUser('Transfer Owner', 'user')
    fixture.target = await createUser('Transfer Target', 'user')

    const [admin, owner] = await Promise.all([
      payload.findByID({ collection: 'users', id: fixture.admin.id }),
      payload.findByID({ collection: 'users', id: fixture.owner.id }),
    ])
    const identity = track(
      'identities',
      await payload.create({
        collection: 'identities',
        data: { name: `Transfer Tribe ${crypto.randomUUID()}` },
        draft: false,
        user: admin,
      }),
    )
    const company = track(
      'companies',
      await payload.create({
        collection: 'companies',
        data: { _status: 'published', identity: String(identity.id), name: 'Published name' },
        draft: false,
        user: owner,
      }),
    )
    // A pending draft must survive the transfer without being published.
    await payload.update({
      collection: 'companies',
      data: { name: 'Pending draft name' },
      draft: true,
      id: company.id,
      user: owner,
    })
    const jobData = {
      _status: 'published' as const,
      company: String(company.id),
      employmentType: 'full-time' as const,
      positions: 1,
      postedAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
    }
    const ownerJob = track(
      'jobs',
      await payload.create({
        collection: 'jobs',
        data: { ...jobData, title: 'Owner job' },
        draft: false,
        user: owner,
      }),
    )
    const adminJob = track(
      'jobs',
      await payload.create({
        collection: 'jobs',
        data: { ...jobData, title: 'Admin job' },
        draft: false,
        user: admin,
      }),
    )

    fixture.companyID = String(company.id)
    fixture.ownerJobID = String(ownerJob.id)
    fixture.adminJobID = String(adminJob.id)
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

  it('refuses a transfer requested by a non-admin, even the owner', async () => {
    expect(await readSignedInUserID(fixture.owner!)).toBe(fixture.owner!.id)
    const body = await transfer(fixture.owner!, fixture.companyID!, fixture.target!.id)

    expect(body.errors?.[0]?.message).toContain('Only administrators can transfer companies.')
    expect(await readOwner('companies', fixture.companyID!)).toBe(fixture.owner!.id)
  })

  it('refuses a transfer to the current owner', async () => {
    const body = await transfer(fixture.admin!, fixture.companyID!, fixture.owner!.id)

    expect(body.errors?.[0]?.message).toContain('That user already owns this company.')
  })

  it('moves the company and the previous owner listings without publishing the pending draft', async () => {
    const payload = getPayloadInstance()
    const body = await transfer(fixture.admin!, fixture.companyID!, fixture.target!.id)

    expect(body.errors).toBeUndefined()
    expect(body.data?.transferCompanyOwnership).toMatchObject({
      company: { id: fixture.companyID },
      jobs: 1,
      newOwner: { id: fixture.target!.id },
      previousOwner: { id: fixture.owner!.id },
      products: 0,
      ventures: 0,
    })

    expect(await readOwner('companies', fixture.companyID!)).toBe(fixture.target!.id)
    expect(await readOwner('jobs', fixture.ownerJobID!)).toBe(fixture.target!.id)
    expect(await readOwner('jobs', fixture.adminJobID!)).toBe(fixture.admin!.id)

    const live = await payload.findByID({
      collection: 'companies',
      depth: 0,
      id: fixture.companyID!,
      overrideAccess: true,
    })
    expect(live._status).toBe('published')
    expect(live.name).toBe('Published name')

    const latest = await payload.findByID({
      collection: 'companies',
      depth: 0,
      draft: true,
      id: fixture.companyID!,
      overrideAccess: true,
    })
    expect(latest.name).toBe('Pending draft name')

    const versions = await payload.findVersions({
      collection: 'companies',
      depth: 0,
      overrideAccess: true,
      pagination: false,
      where: { parent: { equals: fixture.companyID! } },
    })
    expect(versions.docs.length).toBeGreaterThan(1)
    expect(versions.docs.map((version) => toStringID(version.version.createdBy))).toEqual(
      versions.docs.map(() => fixture.target!.id),
    )
  })

  it('gives edit rights to the new owner and takes them from the previous one', async () => {
    const payload = getPayloadInstance()
    const [target, owner] = await Promise.all([
      payload.findByID({ collection: 'users', id: fixture.target!.id }),
      payload.findByID({ collection: 'users', id: fixture.owner!.id }),
    ])

    const updated = await payload.update({
      collection: 'companies',
      data: { name: 'Pending draft name, edited by new owner' },
      draft: true,
      id: fixture.companyID!,
      overrideAccess: false,
      user: target,
    })
    expect(toStringID(updated.createdBy)).toBe(fixture.target!.id)

    await expect(
      payload.update({
        collection: 'companies',
        data: { name: 'Edited by previous owner' },
        draft: true,
        id: fixture.companyID!,
        overrideAccess: false,
        user: owner,
      }),
    ).rejects.toThrow()
  })
})
