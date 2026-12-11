import { APIError, type GraphQLExtension, type PayloadRequest } from 'payload'
import { ZodError } from 'zod'

import { claimConfirmSchema, claimRequestSchema, companyListingInputSchema } from '@/companyListings/schema'
import {
  confirmCompanyClaim,
  previewCompanyClaim,
  publishCompanyListing,
  requestCompanyClaim,
} from '@/companyListings/service'

type GraphQLContext = {
  req: PayloadRequest
}

type GraphQLModule = Parameters<GraphQLExtension>[0]

/**
 * Payload's GraphQL handler answers with the thrown error's `status` (as `extensions.statusCode`) and keeps the
 * message only below 500, so owner-facing errors are thrown as APIError and anything unexpected stays generic.
 */
const runListingAction = async <T>(action: () => Promise<T>): Promise<T> => {
  try {
    return await action()
  } catch (error) {
    if (error instanceof ZodError) {
      throw new APIError(error.issues[0]?.message ?? 'The listing is not valid.', 400, null, true)
    }
    throw error
  }
}

const buildListingResultType = (graphQL: GraphQLModule) =>
  new graphQL.GraphQLObjectType({
    name: 'CompanyListingResult',
    fields: {
      id: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      imageError: { type: graphQL.GraphQLString },
      name: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      url: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
    },
  })

export const companyListingGraphQLMutations: GraphQLExtension = (graphQL) => {
  const resultType = buildListingResultType(graphQL)
  const inputType = new graphQL.GraphQLInputObjectType({
    name: 'CompanyListingInput',
    fields: {
      description: { type: graphQL.GraphQLString },
      email: { type: graphQL.GraphQLString },
      identity: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      imageUrl: { type: graphQL.GraphQLString },
      name: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      phone: { type: graphQL.GraphQLString },
      website: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
    },
  })
  const claimType = new graphQL.GraphQLObjectType({
    name: 'CompanyListingClaim',
    fields: {
      sentTo: { type: graphQL.GraphQLString },
      status: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
    },
  })

  return {
    publishCompanyListing: {
      args: { data: { type: new graphQL.GraphQLNonNull(inputType) } },
      resolve: (_source: null, args: { data: object }, context: GraphQLContext) =>
        runListingAction(async () =>
          publishCompanyListing(context.req, companyListingInputSchema.parse(args.data)),
        ),
      type: new graphQL.GraphQLNonNull(resultType),
    },
    claimCompanyListing: {
      args: { id: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) } },
      resolve: (_source: null, args: { id: string }, context: GraphQLContext) =>
        runListingAction(async () =>
          requestCompanyClaim(context.req, claimRequestSchema.parse({ companyId: args.id }).companyId),
        ),
      type: new graphQL.GraphQLNonNull(claimType),
    },
    confirmCompanyClaim: {
      args: { token: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) } },
      resolve: (_source: null, args: { token: string }, context: GraphQLContext) =>
        runListingAction(async () =>
          confirmCompanyClaim(context.req, claimConfirmSchema.parse(args).token),
        ),
      type: new graphQL.GraphQLNonNull(resultType),
    },
  }
}

export const companyListingGraphQLQueries: GraphQLExtension = (graphQL) => ({
  CompanyClaimPreview: {
    args: { token: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) } },
    resolve: (_source: null, args: { token: string }, context: GraphQLContext) =>
      runListingAction(async () =>
        previewCompanyClaim(context.req.payload, claimConfirmSchema.parse(args).token),
      ),
    type: new graphQL.GraphQLNonNull(
      new graphQL.GraphQLObjectType({
        name: 'CompanyClaimPreview',
        fields: {
          claimantEmail: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
          claimantName: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
          companyName: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
          expiresAt: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
          sentTo: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
          website: { type: graphQL.GraphQLString },
        },
      }),
    ),
  },
})
