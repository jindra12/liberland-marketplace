import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import * as graphQL from 'graphql'
import type { GraphQLExtension, PaginatedDocs, PayloadRequest } from 'payload'

import { likesGraphQLMutations } from '@/likes/graphql'
import type { Company, CompanyLike, User } from '@/payload-types'

const companyID = '69f3ab00cd00ef0000000001'

/** Resolves company IDs in any letter case, as MongoDB does, and keeps likes exactly as they are written. */
const createLikeStore = (likes: Pick<CompanyLike, 'id' | 'targetID'>[]) => {
  const req = mockDeep<PayloadRequest>()
  req.context = {}
  req.user = mock<User & { collection: 'users' }>({
    id: 'reader',
    role: ['user'],
    emailVerified: true,
    collection: 'users',
  })
  const store = { likes }
  req.payload.findByID.mockImplementation(async (args) => {
    if (String(args.id).toLowerCase() !== companyID) {
      throw new Error('Not Found')
    }
    return mock<Company>({ id: companyID, likeCount: store.likes.length })
  })
  req.payload.find.mockImplementation(async (args) => {
    const conditions = args.where?.and ?? []
    const wanted = conditions
      .map((condition) => condition.targetID)
      .find((value) => value && !Array.isArray(value))
    return mock<PaginatedDocs<CompanyLike>>({
      docs: store.likes
        .filter((like) => !wanted || ('equals' in wanted && wanted.equals === like.targetID))
        .map((like) => mock<CompanyLike>(like)),
    })
  })
  req.payload.create.mockImplementation(async (args) => {
    const like = {
      id: `like-${store.likes.length + 1}`,
      targetID: 'targetID' in args.data ? String(args.data.targetID) : '',
    }
    store.likes = [...store.likes, like]
    return mock<CompanyLike>(like)
  })
  req.payload.delete.mockImplementation(async (args) => {
    store.likes = store.likes.filter((like) => like.id !== args.id)
    return { docs: [], errors: [] }
  })
  return { req, store }
}

const setLikeState = async (req: PayloadRequest, id: string, liked: boolean) => {
  const mutation = new graphQL.GraphQLObjectType({
    name: 'Mutation',
    fields: likesGraphQLMutations(
      graphQL,
      mock<Parameters<GraphQLExtension>[1]>(),
    ) as graphQL.GraphQLFieldConfigMap<null, { req: PayloadRequest }>,
  })
  const query = new graphQL.GraphQLObjectType({
    name: 'Query',
    fields: { ready: { type: graphQL.GraphQLBoolean } },
  })
  const result = await graphQL.graphql({
    schema: new graphQL.GraphQLSchema({ query, mutation }),
    source: `mutation { setLikeState(collection: companies, id: "${id}", liked: ${liked}) { hasLiked likeCount } }`,
    contextValue: { req },
  })
  expect(result.errors).toBeUndefined()
  return result.data?.setLikeState
}

describe('Like state', () => {
  it('keeps one like per reader for every spelling of a document ID', async () => {
    const { req, store } = createLikeStore([])
    await setLikeState(req, companyID, true)
    await setLikeState(req, companyID.toUpperCase(), true)
    expect(await setLikeState(req, companyID.replace('f', 'F'), true)).toEqual({
      hasLiked: true,
      likeCount: 1,
    })
    expect(store.likes.map((like) => like.targetID)).toEqual([companyID])
  })

  it('recognizes and removes likes stored earlier under another spelling', async () => {
    const { req, store } = createLikeStore([
      { id: 'like-1', targetID: companyID },
      { id: 'like-2', targetID: companyID.toUpperCase() },
    ])
    expect(await setLikeState(req, companyID, true)).toMatchObject({ hasLiked: true })
    expect(store.likes).toHaveLength(2)
    expect(await setLikeState(req, companyID, false)).toEqual({ hasLiked: false, likeCount: 0 })
    expect(store.likes).toEqual([])
  })
})
