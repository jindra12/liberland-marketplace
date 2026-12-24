import type { GraphQLObjectType, GraphQLOutputType } from 'graphql'
import type { GraphQLExtension, PayloadRequest } from 'payload'

import { calculateHotScore } from '@/ranking/utils'
import { findTribeRankedDocs, getTribeNetwork } from '@/tribes/utils'
import type { TribeFeedArgs } from '@/tribes/types'

import { getExistingQueryFieldType, protectGraphQLRequest } from './utils'

type GraphQLContext = {
  req: PayloadRequest
}

type TribeNetworkArgs = {
  tribeId: string
}

type GraphQLFactory = Parameters<GraphQLExtension>[0]

const buildRankedPageType = ({
  docType,
  graphQL,
  name,
}: {
  docType: GraphQLOutputType
  graphQL: GraphQLFactory
  name: string
}): GraphQLObjectType => {
  const itemType = new graphQL.GraphQLObjectType({
    fields: {
      distance: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      doc: {
        type: new graphQL.GraphQLNonNull(graphQL.getNullableType(docType)),
      },
      score: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLFloat),
      },
    },
    name: `TribeRanked${name}`,
  })

  return new graphQL.GraphQLObjectType({
    fields: {
      docs: {
        type: new graphQL.GraphQLNonNull(new graphQL.GraphQLList(new graphQL.GraphQLNonNull(itemType))),
      },
      hasNextPage: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      limit: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      page: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      totalDocs: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
    },
    name: `TribeRanked${name}Page`,
  })
}

export const tribeGraphQLQueries: GraphQLExtension = (graphQL, context) => {
  const getDocType = (name: string) => getExistingQueryFieldType({ fields: context.Query.fields, name })
  const tribeDistanceInputType = new graphQL.GraphQLInputObjectType({
    fields: {
      distance: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      id: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
    },
    name: 'TribeDistanceInput',
  })
  const tribeNetworkEntryType = new graphQL.GraphQLObjectType({
    fields: {
      distance: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      tribe: {
        type: new graphQL.GraphQLNonNull(graphQL.getNullableType(getDocType('Identity'))),
      },
    },
    name: 'TribeNetworkEntry',
  })
  const feedArgs = {
    limit: {
      type: graphQL.GraphQLInt,
    },
    page: {
      type: graphQL.GraphQLInt,
    },
    tribes: {
      type: new graphQL.GraphQLNonNull(
        new graphQL.GraphQLList(new graphQL.GraphQLNonNull(tribeDistanceInputType)),
      ),
    },
  }

  return {
    TribeNetwork: {
      args: {
        tribeId: {
          type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
        },
      },
      resolve: async (_source: unknown, args: TribeNetworkArgs, resolverContext: GraphQLContext) => {
        await protectGraphQLRequest(resolverContext.req, 'tribes')
        const network = await getTribeNetwork({ req: resolverContext.req, tribeId: args.tribeId })
        const tribes = await resolverContext.req.payload.find({
          collection: 'identities',
          depth: 0,
          overrideAccess: false,
          pagination: false,
          req: resolverContext.req,
          where: {
            id: {
              in: network.map((entry) => entry.id),
            },
          },
        })

        return network.flatMap((entry) => {
          const tribe = tribes.docs.find((doc) => doc.id === entry.id)

          return tribe ? [{ distance: entry.distance, tribe }] : []
        })
      },
      type: new graphQL.GraphQLNonNull(
        new graphQL.GraphQLList(new graphQL.GraphQLNonNull(tribeNetworkEntryType)),
      ),
    },
    TribeCompanies: {
      args: feedArgs,
      resolve: async (_source: unknown, args: TribeFeedArgs, resolverContext: GraphQLContext) => {
        await protectGraphQLRequest(resolverContext.req, 'tribes')

        return findTribeRankedDocs({
          args,
          collection: 'companies',
          getScore: (doc) => doc.contentRankScore ?? 0,
          req: resolverContext.req,
          scoreField: 'contentRankScore',
        })
      },
      type: new graphQL.GraphQLNonNull(
        buildRankedPageType({ docType: getDocType('Company'), graphQL, name: 'Companies' }),
      ),
    },
    TribeJobs: {
      args: feedArgs,
      resolve: async (_source: unknown, args: TribeFeedArgs, resolverContext: GraphQLContext) => {
        await protectGraphQLRequest(resolverContext.req, 'tribes')

        return findTribeRankedDocs({
          args,
          collection: 'jobs',
          getScore: (doc) => doc.contentRankScore ?? 0,
          req: resolverContext.req,
          scoreField: 'contentRankScore',
        })
      },
      type: new graphQL.GraphQLNonNull(buildRankedPageType({ docType: getDocType('Job'), graphQL, name: 'Jobs' })),
    },
    TribePosts: {
      args: feedArgs,
      resolve: async (_source: unknown, args: TribeFeedArgs, resolverContext: GraphQLContext) => {
        await protectGraphQLRequest(resolverContext.req, 'tribes')

        return findTribeRankedDocs({
          args,
          collection: 'posts',
          getScore: (doc) => doc.hotScore ?? calculateHotScore(doc),
          req: resolverContext.req,
          scoreField: 'hotScore',
        })
      },
      type: new graphQL.GraphQLNonNull(buildRankedPageType({ docType: getDocType('Post'), graphQL, name: 'Posts' })),
    },
    TribeProducts: {
      args: feedArgs,
      resolve: async (_source: unknown, args: TribeFeedArgs, resolverContext: GraphQLContext) => {
        await protectGraphQLRequest(resolverContext.req, 'tribes')

        return findTribeRankedDocs({
          args,
          collection: 'products',
          getScore: (doc) => doc.contentRankScore ?? 0,
          req: resolverContext.req,
          scoreField: 'contentRankScore',
        })
      },
      type: new graphQL.GraphQLNonNull(
        buildRankedPageType({ docType: getDocType('Product'), graphQL, name: 'Products' }),
      ),
    },
    TribeStartups: {
      args: feedArgs,
      resolve: async (_source: unknown, args: TribeFeedArgs, resolverContext: GraphQLContext) => {
        await protectGraphQLRequest(resolverContext.req, 'tribes')

        return findTribeRankedDocs({
          args,
          collection: 'startups',
          getScore: (doc) => doc.contentRankScore ?? 0,
          req: resolverContext.req,
          scoreField: 'contentRankScore',
        })
      },
      type: new graphQL.GraphQLNonNull(
        buildRankedPageType({ docType: getDocType('Startup'), graphQL, name: 'Startups' }),
      ),
    },
  }
}
