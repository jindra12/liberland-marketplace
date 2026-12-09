import { GRAPHQL_POST } from '@payloadcms/next/routes'
import { ObjectId } from 'mongodb'
import { createLocalReq } from 'payload'
import { describe, expect, it, vi } from 'vitest'
import { createMongoSecurityFixture } from './mongo/utils'

vi.mock('@/utilities/sendAuthEmail', () => ({ sendAuthEmail: vi.fn() }))
vi.mock('next/cache', async (original) => ({
  ...(await original<typeof import('next/cache')>()),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}))

const payload = await createMongoSecurityFixture()
const graphqlPost = GRAPHQL_POST(Promise.resolve(payload.config))

const insertUser = async (role: string) => {
  const _id = new ObjectId()
  await payload.db.collections.users.collection.insertOne({
    _id,
    email: `${_id}@example.test`,
    name: `${role} user`,
    role: [role],
    emailVerified: true,
  })
  const user = await payload.findByID({ collection: 'users', id: _id.toHexString() })
  return createLocalReq({ user: { ...user, collection: 'users' } }, payload)
}

const createCatalogue = async () => {
  const seller = await insertUser('user')
  const companyID = new ObjectId()
  const tribeID = new ObjectId()
  await payload.db.collections.identities.collection.insertOne({ _id: tribeID, name: 'Draft tribe' })
  await payload.db.collections.companies.collection.insertOne({
    _id: companyID,
    name: 'Draft seller',
    createdBy: new ObjectId(String(seller.user?.id)),
    identity: tribeID,
    isPrivate: false,
    _status: 'published',
  })
  const create = (name: string, _status: 'draft' | 'published') =>
    payload.create({
      collection: 'products',
      data: { name, company: companyID.toHexString(), _status },
      draft: _status === 'draft',
      overrideAccess: false,
      req: seller,
    })
  const published = await create('Published product', 'published')
  const draft = await create('Draft product', 'draft')
  const unpublished = await create('Unpublished product', 'published')
  await payload.update({
    collection: 'products',
    id: unpublished.id,
    data: { _status: 'draft' },
    overrideAccess: false,
    req: seller,
  })
  return { draft, published, seller, unpublished }
}

const readNames = async (ids: string[], req?: Awaited<ReturnType<typeof insertUser>>) => {
  const result = await payload.find({
    collection: 'products',
    where: { id: { in: ids } },
    overrideAccess: false,
    ...(req ? { req } : {}),
  })
  return result.docs.map((product) => product.name).sort()
}

describe('Draft product visibility', () => {
  it('hides draft and unpublished products from anonymous readers and other users', async () => {
    const { draft, published, unpublished } = await createCatalogue()
    const ids = [draft.id, published.id, unpublished.id]
    const other = await insertUser('user')

    expect(await readNames(ids)).toEqual(['Published product'])
    expect(await readNames(ids, other)).toEqual(['Published product'])
    await expect(
      payload.findByID({ collection: 'products', id: unpublished.id, overrideAccess: false }),
    ).rejects.toThrow()

    const response = await graphqlPost(
      new Request('https://backend.example/api/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: `query { Products(where: { id: { in: ${JSON.stringify(ids)} } }) { docs { name } } }`,
        }),
      }),
    )
    const body: { data?: { Products: { docs: Array<{ name: string }> } } } = await response.json()
    expect(body.data?.Products.docs.map((product) => product.name)).toEqual(['Published product'])
  })

  it('still shows drafts to their seller and to administrators', async () => {
    const { draft, published, seller, unpublished } = await createCatalogue()
    const ids = [draft.id, published.id, unpublished.id]
    const all = ['Draft product', 'Published product', 'Unpublished product']

    expect(await readNames(ids, seller)).toEqual(all)
    expect(await readNames(ids, await insertUser('admin'))).toEqual(all)
    const editable = await payload.findByID({
      collection: 'products',
      id: unpublished.id,
      draft: true,
      overrideAccess: false,
      req: seller,
    })
    expect(editable.name).toBe('Unpublished product')
  })
})
