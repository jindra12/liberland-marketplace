import type { GraphQLExtension, PayloadRequest } from 'payload'

import { transferCompanyOwnership } from '@/ownership/utils'

type TransferCompanyOwnershipArgs = {
  id: string
  newOwner: string
}

type GraphQLContext = {
  req: PayloadRequest
}

export const companyOwnershipGraphQLMutations: GraphQLExtension = (graphQL, context) => {
  const transferType = new graphQL.GraphQLObjectType({
    name: 'CompanyOwnershipTransfer',
    fields: {
      company: { type: context.Query.fields.Company.type },
      previousOwner: { type: context.Query.fields.User.type },
      newOwner: { type: context.Query.fields.User.type },
      products: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt) },
      jobs: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt) },
      ventures: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt) },
    },
  })

  return {
    transferCompanyOwnership: {
      args: {
        id: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
        newOwner: { type: new graphQL.GraphQLNonNull(graphQL.GraphQLString) },
      },
      resolve: async (
        _source: null,
        args: TransferCompanyOwnershipArgs,
        resolverContext: GraphQLContext,
      ) => {
        const req = resolverContext.req
        const transfer = await transferCompanyOwnership({
          companyID: args.id,
          newOwnerID: args.newOwner,
          req,
        })
        const [company, previousOwner, newOwner] = await Promise.all([
          req.payload.findByID({
            collection: 'companies',
            depth: 0,
            draft: true,
            id: transfer.companyID,
            overrideAccess: false,
            req,
          }),
          transfer.previousOwnerID
            ? req.payload.findByID({
                collection: 'users',
                depth: 0,
                disableErrors: true,
                id: transfer.previousOwnerID,
                overrideAccess: false,
                req,
              })
            : null,
          req.payload.findByID({
            collection: 'users',
            depth: 0,
            id: transfer.newOwnerID,
            overrideAccess: false,
            req,
          }),
        ])

        return {
          company,
          jobs: transfer.jobs,
          newOwner,
          previousOwner,
          products: transfer.products,
          ventures: transfer.ventures,
        }
      },
      type: transferType,
    },
  }
}
