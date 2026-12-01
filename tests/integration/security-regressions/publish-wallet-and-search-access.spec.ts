import { GRAPHQL_POST } from '@payloadcms/next/routes'
import { ObjectId } from 'mongodb'
import { createLocalReq } from 'payload'
import { describe, expect, it, vi } from 'vitest'
import { createMongoSecurityFixture, registerMongoOAuthGrant } from './mongo/utils'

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
const graphqlPost = GRAPHQL_POST(Promise.resolve(payload.config))

type Wallet = { chain: string | null; address: string | null } | null
type WalletDoc = { id: string; cryptoAddresses: Wallet }
type GraphQLResult = { errors?: Array<{ message: string }>; data?: Record<string, WalletDoc | null> }

// Mirrors the publish forms: an empty optional wallet is sent as `cryptoAddresses: null`.
const graphql = async (accessToken: string, query: string): Promise<GraphQLResult> => {
  const response = await graphqlPost(
    new Request('https://backend.example/api/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ query }),
    }),
  )
  return response.json()
}

const createIdentity = async () => {
  const _id = new ObjectId()
  await payload.db.collections.identities.collection.insertOne({ _id, name: `Tribe ${_id}` })
  return _id.toHexString()
}

const createUserReq = async (role: string[]) => {
  const _id = new ObjectId()
  await payload.db.collections.users.collection.insertOne({
    _id,
    email: `${_id}@example.test`,
    name: 'Search user',
    role,
    emailVerified: true,
  })
  const user = await payload.findByID({ collection: 'users', id: _id.toHexString() })
  return createLocalReq({ user: { ...user, collection: 'users' } }, payload)
}

const emptyWallet = (wallet: Wallet) => !wallet?.chain && !wallet?.address

describe('Optional payout wallet and search index access', () => {
  it('publishes a company and a product when the optional wallet is sent as null', async () => {
    const grant = await registerMongoOAuthGrant(payload)
    const identity = await createIdentity()
    const company = await graphql(
      grant.accessToken,
      `mutation { createCompany(data: { name: "Walletless company", identity: "${identity}", cryptoAddresses: null, _status: published }) { id cryptoAddresses { chain address } } }`,
    )
    expect(company.errors).toBeUndefined()
    expect(emptyWallet(company.data?.createCompany?.cryptoAddresses ?? null)).toBe(true)

    const product = await graphql(
      grant.accessToken,
      `mutation { createProduct(data: { name: "Walletless product", company: "${company.data?.createCompany?.id}", priceInUSD: 1250, cryptoAddresses: null, _status: published }) { id cryptoAddresses { chain address } } }`,
    )
    expect(product.errors).toBeUndefined()
    expect(emptyWallet(product.data?.createProduct?.cryptoAddresses ?? null)).toBe(true)
  })

  it('clears a saved wallet when the client sends null', async () => {
    const grant = await registerMongoOAuthGrant(payload)
    const identity = await createIdentity()
    const created = await graphql(
      grant.accessToken,
      `mutation { createCompany(data: { name: "Wallet company", identity: "${identity}", cryptoAddresses: { chain: ethereum, address: "0x000000000000000000000000000000000000dEaD" }, _status: published }) { id cryptoAddresses { chain address } } }`,
    )
    expect(created.errors).toBeUndefined()
    expect(created.data?.createCompany?.cryptoAddresses?.chain).toBe('ethereum')

    const cleared = await graphql(
      grant.accessToken,
      `mutation { updateCompany(id: "${created.data?.createCompany?.id}", data: { cryptoAddresses: null }) { id cryptoAddresses { chain address } } }`,
    )
    expect(cleared.errors).toBeUndefined()
    expect(emptyWallet(cleared.data?.updateCompany?.cryptoAddresses ?? null)).toBe(true)
  })

  it('only lets admins edit or delete search index entries', async () => {
    const inserted = await payload.db.collections.search.collection.insertOne({
      title: 'Indexed company',
      doc: { relationTo: 'companies', value: new ObjectId() },
    })
    const id = inserted.insertedId.toHexString()
    const user = await createUserReq(['user'])

    await expect(
      payload.update({ collection: 'search', id, data: { title: 'Defaced' }, overrideAccess: false, req: user }),
    ).rejects.toThrow()
    await expect(payload.delete({ collection: 'search', id, overrideAccess: false, req: user })).rejects.toThrow()

    const admin = await createUserReq(['admin'])
    const updated = await payload.update({
      collection: 'search',
      id,
      data: { title: 'Corrected' },
      overrideAccess: false,
      req: admin,
    })
    expect(updated.title).toBe('Corrected')
  })
})
