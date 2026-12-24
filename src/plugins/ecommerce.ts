import { ecommercePlugin } from '@payloadcms/plugin-ecommerce'
import { canCreateContentWithPublicCompany } from '@/access/publicCompanyAccess'
import { authenticated } from '@/access/authenticated'
import { addressFields } from '@/fields/addressFields'
import { publishedOrOwnProductsOrAdmin } from '@/access/publishedOrOwnProductsOrAdmin'
import { onlyOwnProductsOrAdmin } from '@/access/onlyOwnProductsOrAdmin'
import { mergeProductCollectionFields, normalizeProductInventoryData } from '@/fields/productFields'
import { appendParametersToItemsField } from '@/fields/productParameterFields'
import { createLikeableFields } from '@/likes/fields'
import { orderFields } from '@/fields/orderFields'
import { computeContentRanking } from '@/hooks/computeContentRanking'
import {
  lazyAutoConfirmOrderOnPaymentProofAdd,
  lazyComputeOrderAmountOnCreate,
  lazyLockOrderCryptoPricesOnCreate,
  lazyPopulateProductCryptoPrices,
  lazySendOrderCompletedNotifications,
  lazySendItemUpdateNotifications,
  lazySendRelatedItemPublishedNotifications,
  lazyUpdateIdentityItemCountAfterChange,
  lazyUpdateIdentityItemCountAfterDelete,
  lazyUpdateProductPurchaseCountAfterOrderValidation,
} from '@/hooks/lazyCollectionHooks'
import { validateItemParametersBeforeChange } from '@/hooks/validateItemParameters'
import { requireOwnCompany } from '@/hooks/requireOwnCompany'
import { requirePublicCompany } from '@/hooks/requirePublicCompany'
import { requireVerifiedEmailToPublish } from '@/hooks/requireVerifiedEmailToPublish'
import { syncCompanyIdentityId } from '@/hooks/syncCompanyIdentityId'
import { cryptoAdapter } from '@/payments/cryptoAdapter'
import { mergeFields } from '@/utilities/mergeFields'
import { queueRentCalendarSync } from '@/listings/hooks'
import { normalizeListingData } from '@/listings/utils'
import { replaceEcommerceAdminComponentPaths } from './replaceEcommerceAdminComponentPaths'
import type { Field } from 'payload'
import type { PayloadRequest } from 'payload'
import type { AccessUser } from '@/access/types'
import { toStringID } from '@/utilities/toStringID'
import { operationalUpdatedAtField } from '@/fields/operationalUpdatedAtField'
import { authorizeCartRequest } from '@/hooks/authorizeCartRequest'
import { canSetCartCustomer } from '@/access/canSetCartCustomer'
import { limitDocumentCreation } from '@/hooks/limitDocumentCreation'
import { limitOrderItems } from '@/hooks/limitOrderItems'
import { CARTS_PER_HOUR, ORDERS_PER_HOUR } from '@/commerce/constants'

const nonAdminOrderUpdateKeys = new Set(['payerAddress', 'paymentProofs'])

const getOrderCustomerID = async ({
  id,
  req,
}: {
  id?: string | number | null
  req: PayloadRequest
}): Promise<string | null> => {
  if (!id) {
    return null
  }

  try {
    const order = await req.payload.findByID({
      collection: 'orders',
      depth: 0,
      id: String(id),
      overrideAccess: true,
      req,
      select: {
        customer: true,
      },
    })

    if (!order || typeof order !== 'object' || Array.isArray(order)) {
      return null
    }

    const customer = 'customer' in order ? order.customer : null
    if (typeof customer === 'string' || typeof customer === 'number') {
      return String(customer)
    }

    if (customer && typeof customer === 'object' && !Array.isArray(customer)) {
      const customerID = 'id' in customer ? customer.id : null
      if (typeof customerID === 'string' || typeof customerID === 'number') {
        return String(customerID)
      }
    }
  } catch {
    return null
  }

  return null
}

const canUpdateOrderCheckoutFields = async ({
  data,
  id,
  req,
}: {
  data?: unknown
  id?: string | number
  req: { user?: AccessUser } & PayloadRequest
}): Promise<boolean> => {
  const role = req.user?.role
  const isAdmin = role?.includes('admin') || false

  if (isAdmin) {
    return true
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false
  }

  const keys = Object.keys(data as Record<string, unknown>)

  if (keys.length === 0 || !keys.every((key) => nonAdminOrderUpdateKeys.has(key))) {
    return false
  }

  const userID = req.user?.id
  if (!userID) {
    return false
  }

  const orderCustomerID = await getOrderCustomerID({
    id,
    req,
  })

  return orderCustomerID === String(userID)
}

export const marketplaceEcommercePlugin = ecommercePlugin({
  access: {
    adminOnlyFieldAccess: ({ req }) => req.user?.role?.includes('admin') || false,
    adminOrPublishedStatus: ({ req }) =>
      req.user?.role?.includes('admin') ? true : { _status: { equals: 'published' } },
    isAdmin: ({ req }) => req.user?.role?.includes('admin') || false,
    isAuthenticated: authenticated,
    isCustomer: ({ req }) => !req.user?.role?.includes('admin'),
    isDocumentOwner: ({ req }) => {
      if (!req.user) {
        return false
      }
      return req.user.role?.includes('admin') ? true : { customer: { equals: req.user.id } }
    },
  },
  addresses: {
    addressFields: () => addressFields(),
  },
  customers: { slug: 'users' },
  carts: {
    cartsCollectionOverride: ({ defaultCollection }) => ({
      ...defaultCollection,
      fields: replaceEcommerceAdminComponentPaths(
        appendParametersToItemsField(defaultCollection.fields).map((field) => {
          if ('name' in field && field.name === 'secret') {
            const secretField = field as Field

            return {
              ...secretField,
              access: {
                // Only the server sets the secret.
                create: () => false,
                update: () => false,
                // Allow filtering carts by secret in GraphQL/Local API.
                read: () => true,
              },
            } as Field
          }

          if ('name' in field && field.name === 'customer') {
            return {
              ...field,
              access: { create: canSetCartCustomer, update: canSetCartCustomer },
            } as Field
          }

          return field
        }),
      ),
      hooks: {
        ...defaultCollection.hooks,
        beforeOperation: [
          limitOrderItems,
          limitDocumentCreation({
            action: 'create-cart',
            points: CARTS_PER_HOUR,
            durationSeconds: 3600,
          }),
          authorizeCartRequest,
          ...(defaultCollection.hooks?.beforeOperation ?? []),
        ],
        beforeChange: [
          validateItemParametersBeforeChange,
          ...(defaultCollection.hooks?.beforeChange ?? []),
        ],
        afterRead: [
          ...(defaultCollection.hooks?.afterRead ?? []),
          ({ doc, req }) => {
            // Keep secret only in the initial cart creation response.
            if (!req.context?.newCartSecret) {
              delete (doc as { secret?: string }).secret
            }

            return doc
          },
        ],
      },
    }),
  },
  products: {
    variants: {
      variantsCollectionOverride: ({ defaultCollection }) => ({
        ...defaultCollection,
        fields: replaceEcommerceAdminComponentPaths([
          operationalUpdatedAtField(),
          ...defaultCollection.fields,
          {
            name: 'inventoryApplications',
            type: 'text',
            hasMany: true,
            hidden: true,
            access: { create: () => false, update: () => false, read: () => false },
          },
        ]),
      }),
    },
    productsCollectionOverride: ({ defaultCollection }) => ({
      ...defaultCollection,
      defaultSort: '-contentRankScore',
      access: {
        ...defaultCollection.access,
        create: canCreateContentWithPublicCompany,
        read: publishedOrOwnProductsOrAdmin,
        update: onlyOwnProductsOrAdmin,
        delete: onlyOwnProductsOrAdmin,
      },
      admin: {
        ...defaultCollection.admin,
        useAsTitle: 'name',
        defaultColumns: [
          'name',
          ...((defaultCollection.admin?.defaultColumns || []).filter(
            (column) => column !== 'name',
          ) as string[]),
        ],
        components: {
          ...defaultCollection.admin?.components,
          edit: {
            ...defaultCollection.admin?.components?.edit,
            PublishButton: '@/components/VerifiedPublishButton',
          },
        },
      },
      fields: replaceEcommerceAdminComponentPaths(
        mergeFields(mergeProductCollectionFields(defaultCollection.fields), [
          ...createLikeableFields('products'),
          operationalUpdatedAtField(),
          {
            name: 'inventoryApplications',
            type: 'text',
            hasMany: true,
            hidden: true,
            access: { create: () => false, update: () => false, read: () => false },
          },
          {
            name: 'purchaseApplications',
            type: 'text',
            hasMany: true,
            hidden: true,
            access: { create: () => false, update: () => false, read: () => false },
          },
        ]),
      ),
      hooks: {
        ...defaultCollection.hooks,
        afterRead: [...(defaultCollection.hooks?.afterRead ?? []), lazyPopulateProductCryptoPrices],
        beforeChange: [
          requirePublicCompany,
          requireOwnCompany,
          syncCompanyIdentityId,
          ({ data }) => normalizeProductInventoryData(data),
          ({ data, originalDoc }) => normalizeListingData(data, originalDoc),
          computeContentRanking({
            fieldPaths: ['url', 'image', 'description', 'properties'],
          }),
          ...(defaultCollection.hooks?.beforeChange ?? []),
          requireVerifiedEmailToPublish,
        ],
        afterChange: [
          ...(defaultCollection.hooks?.afterChange ?? []),
          lazySendItemUpdateNotifications('products'),
          lazySendRelatedItemPublishedNotifications({
            childCollection: 'products',
            getParentID: (doc) =>
              typeof doc.company === 'string' ? doc.company : (doc.company?.id ?? null),
            parentCollection: 'companies',
          }),
          lazyUpdateIdentityItemCountAfterChange('companyIdentityId'),
          queueRentCalendarSync,
        ],
        afterDelete: [
          ...(defaultCollection.hooks?.afterDelete ?? []),
          lazyUpdateIdentityItemCountAfterDelete('companyIdentityId'),
        ],
      },
    }),
  },
  orders: {
    ordersCollectionOverride: ({ defaultCollection }) => ({
      ...defaultCollection,
      access: {
        ...defaultCollection.access,
        create: () => true,
        update: async ({ data, id, req }) =>
          canUpdateOrderCheckoutFields({
            data,
            id,
            req,
          }),
      },
      admin: {
        ...defaultCollection.admin,
        components: {
          ...defaultCollection.admin?.components,
          edit: {
            ...defaultCollection.admin?.components?.edit,
            beforeDocumentControls: [
              ...(defaultCollection.admin?.components?.edit?.beforeDocumentControls ?? []),
              '@/components/OrderConfirmButton',
              '@/components/OrderInventoryButton',
            ],
          },
        },
      },
      fields: replaceEcommerceAdminComponentPaths(
        mergeFields(appendParametersToItemsField(defaultCollection.fields), [
          ...orderFields,
          operationalUpdatedAtField(),
          {
            name: 'inventoryAppliedAt',
            type: 'date',
            hidden: true,
            access: { create: () => false, update: () => false },
          },
          {
            name: 'purchaseCountAppliedAt',
            type: 'date',
            hidden: true,
            access: { create: () => false, update: () => false },
          },
          {
            name: 'purchaseCountStartedAt',
            type: 'date',
            hidden: true,
            access: { create: () => false, update: () => false, read: () => false },
          },
        ]),
      ),
      hooks: {
        ...defaultCollection.hooks,
        beforeOperation: [
          limitOrderItems,
          limitDocumentCreation({
            action: 'create-order',
            points: ORDERS_PER_HOUR,
            durationSeconds: 3600,
          }),
          ...(defaultCollection.hooks?.beforeOperation ?? []),
        ],
        beforeChange: [
          // Only a new order is compared with the live products: later updates, such as adding a payment proof
          // or completing a paid order, must work whatever the seller has changed since.
          (args) =>
            args.operation === 'create' ? validateItemParametersBeforeChange(args) : args.data,
          ({ data, operation, req }) => {
            if (operation !== 'create' || !data) {
              return data
            }

            const isAdmin = req.user?.role?.includes('admin') || false

            if (isAdmin) {
              return data
            }

            const next = { ...data }

            // Non-admin checkout creates must not set lifecycle/admin fields.
            next.status = 'processing'
            next.transactions = []
            next.customer = req.user?.id ?? null

            return next
          },
          ...(defaultCollection.hooks?.beforeChange ?? []),
          lazyComputeOrderAmountOnCreate,
          lazyLockOrderCryptoPricesOnCreate,
          ({ data, originalDoc }) => {
            if (data.status === 'completed' && originalDoc?.status !== 'completed') {
              return {
                ...data,
                purchaseCountStartedAt:
                  originalDoc?.purchaseCountStartedAt || new Date().toISOString(),
              }
            }
            return data
          },
        ],
        afterChange: [
          ...(defaultCollection.hooks?.afterChange ?? []),
          lazyAutoConfirmOrderOnPaymentProofAdd,
          lazyUpdateProductPurchaseCountAfterOrderValidation,
          lazySendOrderCompletedNotifications,
        ],
      },
    }),
  },
  transactions: {
    transactionsCollectionOverride: ({ defaultCollection }) => ({
      ...defaultCollection,
      fields: replaceEcommerceAdminComponentPaths([
        ...defaultCollection.fields,
        {
          name: 'settlementKey',
          type: 'text',
          unique: true,
          hidden: true,
          access: { create: () => false, update: () => false, read: () => false },
        },
      ]),
      hooks: {
        ...defaultCollection.hooks,
        beforeChange: [
          ...(defaultCollection.hooks?.beforeChange || []),
          ({ data, req, operation, originalDoc }) => ({
            ...data,
            settlementKey:
              operation === 'create'
                ? req.context.verifiedCryptoSettlement && data.paymentMethod === 'crypto'
                  ? `crypto:${toStringID(data.order)}`
                  : undefined
                : originalDoc?.settlementKey,
          }),
        ],
      },
    }),
  },
  payments: {
    paymentMethods: [cryptoAdapter()],
  },
})
