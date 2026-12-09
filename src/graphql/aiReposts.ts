import type { GraphQLExtension, PayloadRequest } from 'payload'

import { publishManualAiReposts } from '@/ai/reposts/manual'
import type { ManualAiRepostItem } from '@/ai/reposts/types'

type AiRepostSubmissionArgs = {
  items: Array<Omit<ManualAiRepostItem, 'publishedAt'> & { publishedAt?: string | null }>
  maxAgeDays?: number | null
}

type GraphQLContext = {
  req: PayloadRequest
}

export const aiRepostGraphQLMutations: GraphQLExtension = (graphQL) => {
  const submissionType = new graphQL.GraphQLInputObjectType({
    name: 'AiRepostSubmission',
    fields: {
      companyId: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      url: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      title: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      description: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      publishedAt: { type: graphQL.GraphQLString },
    },
  })

  const outcomeType = new graphQL.GraphQLObjectType({
    name: 'AiRepostOutcome',
    fields: {
      companyId: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      url: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      status: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      reason: { type: graphQL.GraphQLString },
      postId: { type: graphQL.GraphQLString },
    },
  })

  return {
    publishAiReposts: {
      args: {
        items: {
          type: new graphQL.GraphQLNonNull(
            new graphQL.GraphQLList(new graphQL.GraphQLNonNull(submissionType)),
          ),
        },
        maxAgeDays: { type: graphQL.GraphQLInt },
      },
      resolve: async (_source: null, args: AiRepostSubmissionArgs, context: GraphQLContext) =>
        publishManualAiReposts({
          items: args.items.map((item) => ({ ...item, publishedAt: item.publishedAt ?? null })),
          maxAgeDays: args.maxAgeDays ?? undefined,
          req: context.req,
        }),
      type: new graphQL.GraphQLNonNull(
        new graphQL.GraphQLList(new graphQL.GraphQLNonNull(outcomeType)),
      ),
    },
  }
}
