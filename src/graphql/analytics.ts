import type { GraphQLExtension, PayloadRequest } from 'payload'
import { createActionQuota } from '@/security/quota/utils'
import { ANALYTICS_BYTES_PER_POINT, ANALYTICS_POINTS_PER_HOUR } from '@/utilities/analytics/constants'
import {
  type AnalyticsTrackInput,
  analyticsTrackInputSchema,
  trackAnalyticsRequest,
} from '@/utilities/analytics/tracking'

type AnalyticsTrackMutationArgs = {
  input: unknown
}

type AnalyticsTrackMutationContext = {
  req: PayloadRequest
}

const consumeAnalyticsQuota = createActionQuota({
  action: 'analytics-event',
  points: ANALYTICS_POINTS_PER_HOUR,
  durationSeconds: 60 * 60,
})

const getEventPoints = (input: AnalyticsTrackInput): number =>
  Math.ceil(Buffer.byteLength(JSON.stringify(input)) / ANALYTICS_BYTES_PER_POINT)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseMetadataValue = (value: unknown): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw new Error('Analytics metadata must be a JSON object.')
  }

  return value
}

export const analyticsGraphQLMutations: GraphQLExtension = (graphQL) => {
  const metadataScalar = new graphQL.GraphQLScalarType({
    description: 'Analytics metadata as a JSON object.',
    name: 'AnalyticsMetadata',
    parseLiteral(ast, variables) {
      return parseMetadataValue(graphQL.valueFromASTUntyped(ast, variables))
    },
    parseValue(value) {
      return parseMetadataValue(value)
    },
    serialize(value) {
      return parseMetadataValue(value)
    },
  })

  const analyticsTrackInputType = new graphQL.GraphQLInputObjectType({
    fields: {
      distinctId: {
        type: graphQL.GraphQLString,
      },
      metadata: {
        type: metadataScalar,
      },
      route: {
        type: graphQL.GraphQLString,
      },
      sessionId: {
        type: graphQL.GraphQLString,
      },
      type: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
    },
    name: 'AnalyticsTrackInput',
  })

  const analyticsTrackIdentifiersType = new graphQL.GraphQLObjectType({
    fields: {
      distinctId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      eventId: {
        type: graphQL.GraphQLString,
      },
      sessionId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
    },
    name: 'AnalyticsTrackIdentifiers',
  })

  const analyticsTrackResultType = new graphQL.GraphQLObjectType({
    fields: {
      analytics: {
        type: new graphQL.GraphQLNonNull(analyticsTrackIdentifiersType),
      },
      success: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
    },
    name: 'AnalyticsTrackResult',
  })

  return {
    trackAnalyticsEvent: {
      args: {
        input: {
          type: new graphQL.GraphQLNonNull(analyticsTrackInputType),
        },
      },
      resolve: async (
        _source: unknown,
        args: AnalyticsTrackMutationArgs,
        context: AnalyticsTrackMutationContext,
      ) => {
        const parsed = analyticsTrackInputSchema.safeParse(args.input)

        if (!parsed.success) {
          throw new graphQL.GraphQLError('Invalid analytics payload.', {
            extensions: {
              issues: parsed.error.flatten(),
            },
          })
        }

        await consumeAnalyticsQuota(context.req, getEventPoints(parsed.data))

        try {
          return await trackAnalyticsRequest({
            input: parsed.data,
            req: context.req,
          })
        } catch {
          throw new graphQL.GraphQLError('Analytics is temporarily unavailable.', {
            extensions: {
              code: 'SERVICE_UNAVAILABLE',
            },
          })
        }
      },
      type: new graphQL.GraphQLNonNull(analyticsTrackResultType),
    },
  }
}
