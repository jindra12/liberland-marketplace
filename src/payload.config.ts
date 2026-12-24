import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { CALENDAR_QUEUE, CALENDAR_QUEUE_CRON } from '@/listings/constants'
import { syncRentCalendarsTask } from '@/listings/task'
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import sharp from 'sharp'
import path from 'path'
import { buildConfig, PayloadRequest } from 'payload'
import { fileURLToPath } from 'url'
import mongoose from 'mongoose'

import { Categories } from './collections/Categories'
import { Media } from './collections/Media'
import { Pages } from './collections/Pages'
import { Posts } from './collections/Posts'
import { Users } from './collections/Users'
import { Footer } from './Footer/config'
import { Header } from './Header/config'
import { plugins } from './plugins'
import { defaultLexical } from '@/fields/defaultLexical'
import { Identities } from './collections/Identities'
import { Companies } from './collections/Companies'
import { Jobs } from './collections/Jobs'
import { sendNotificationEmailTask } from './tasks/sendNotificationEmail'
import { PaymentSettlements } from './collections/PaymentSettlements'
import { CheckoutSessions, PaymentWebhookCredentials } from './payments/collections'
import { checkoutEndpoints } from './payments/endpoints'
import { deliverPaymentWebhookTask } from './payments/task'
import { confirmThirdwebOrderTask } from './payments/orderCheckout/task'
import { MarketplacePayments } from './payments/config'
import CommentLikes from './collections/CommentLikes'
import { Startups } from './collections/Startups'
import { VentureChainIndexes } from './collections/VentureChainIndexes'
import { VentureDeploymentRecoveries } from './collections/VentureDeploymentRecoveries'
import { ventureTestRpcEndpoint } from './endpoints/ventureChainIndex'
import { Syndications } from './collections/Syndications'
import { backfillEndpoint } from './endpoints/backfill'
import { confirmCryptoOrderEndpoint } from './endpoints/confirmCryptoOrder'
import { analyticsConfigEndpoint } from './endpoints/analytics/config'
import { analyticsSearchDemandEndpoint } from './endpoints/analytics/searchDemand'
import { publicSearchDemandEndpoint } from './endpoints/analytics/publicSearchDemand'
import { NotificationSubscriptions } from './collections/NotificationSubscriptions'
import { Subscribers } from './collections/Subscribers'
import { analyticsGraphQLMutations } from './graphql/analytics'
import { sellerOrderGraphQLMutations, sellerOrderGraphQLQueries } from './graphql/sellerOrders'
import { permissionsGraphQLQueries } from './graphql/permissions'
import { tribeGraphQLQueries } from './graphql/tribes'
import {
  companyPaymentGraphQLMutations,
  companyPaymentGraphQLQueries,
} from './graphql/companyPayments'
import { shareGraphQLMutations } from './graphql/share'
import { startupGraphQLMutations } from './graphql/startups'
import {
  ventureContractGraphQLMutations,
  ventureContractGraphQLQueries,
} from './graphql/ventureContracts'
import { hostedCheckoutGraphQLMutations, hostedCheckoutGraphQLQueries } from './payments/graphql'
import { semanticSearchGraphQLQueries } from './ai/rag/graphql'
import { userGraphQLMutations, userGraphQLQueries } from './graphql/users'
import { companyOwnershipGraphQLMutations } from './graphql/companyOwnership'
import { restrictDocumentLocks } from './security/documentLocks/utils'
import { aiRepostGraphQLMutations } from './graphql/aiReposts'
import { Reports } from './collections/Reports'
import { InformationRequests } from './collections/InformationRequests'
import { PoppyProtocolState } from './collections/PoppyProtocolState'
import { ensurePoppyIndexes } from './poppy/collection/utils'
import { getTrustedBrowserOrigins, stripErrorStackInProduction } from './security/utils'
import { logDatabaseActivity } from './security/logging/utils'
import { adminOnly, isAdminUser } from './access/admin'
import { limitPayloadInternals } from './access/payloadInternals'
import {
  MEDIA_MAX_BYTES,
  MEDIA_REQUEST_MAX_BYTES,
  MEDIA_TOO_LARGE_MESSAGE,
} from './media/constants'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const enablePayloadLivePreview =
  process.env.NODE_ENV === 'production' || process.env.PAYLOAD_ENABLE_LIVE_PREVIEW === 'true'
const payloadDebug = process.env.PAYLOAD_DEBUG === 'true'
const payloadSecret = process.env.PAYLOAD_SECRET

if (!payloadSecret) {
  throw new Error('Missing PAYLOAD_SECRET environment variable')
}

const builtConfig = buildConfig({
  onInit: ensurePoppyIndexes,
  admin: {
    ...(enablePayloadLivePreview
      ? {
          livePreview: {
            breakpoints: [
              {
                label: 'Mobile',
                name: 'mobile',
                width: 375,
                height: 667,
              },
              {
                label: 'Tablet',
                name: 'tablet',
                width: 768,
                height: 1024,
              },
              {
                label: 'Desktop',
                name: 'desktop',
                width: 1440,
                height: 900,
              },
            ],
          },
        }
      : {}),
    components: {
      // The `BeforeLogin` component renders a message that you see while logging into your admin panel.
      // Feel free to delete this at any time. Simply remove the line below.
      beforeLogin: ['@/components/BeforeLogin'],
      Nav: '@/components/AdminAnalyticsNavLink',
      views: {
        analytics: {
          Component: '@/components/AdminAnalyticsView',
          exact: true,
          meta: {
            title: 'Analytics',
          },
          path: '/analytics',
        },
      },
      // The `BeforeDashboard` component renders the 'welcome' block that you see after logging into your admin panel.
      // Feel free to delete this at any time. Simply remove the line below.
      beforeDashboard: ['@/components/BeforeDashboard'],
    },
    importMap: {
      baseDir: path.resolve(dirname),
    },
    user: Users.slug,
  },
  // This config helps us configure global or default features that the other editors can inherit
  editor: defaultLexical,
  db: mongooseAdapter({
    ensureIndexes: true,
    transactionOptions: false,
    url: process.env.DATABASE_URL || '',
    afterCreateConnection: (adapter) => {
      if (!payloadDebug) return

      console.log('[mongo] afterCreateConnection', {
        dbName: adapter.connection.db?.databaseName,
      })
    },
    afterOpenConnection: (adapter) => {
      if (!payloadDebug) return

      mongoose.set('debug', (collectionName, method, query, doc, options) => {
        logDatabaseActivity('mongoose', { collectionName, method }, { query, doc, options })
      })

      const client = adapter.connection.getClient()
      client.removeAllListeners('commandStarted')
      client.removeAllListeners('commandSucceeded')
      client.removeAllListeners('commandFailed')
      client.on('commandStarted', (event) => {
        if (
          event.commandName === 'insert' ||
          event.commandName === 'update' ||
          event.commandName === 'find'
        ) {
          logDatabaseActivity(
            'commandStarted',
            { commandName: event.commandName, databaseName: event.databaseName },
            { command: event.command },
          )
        }
      })
      client.on('commandSucceeded', (event) => {
        if (
          event.commandName === 'insert' ||
          event.commandName === 'update' ||
          event.commandName === 'find'
        ) {
          logDatabaseActivity(
            'commandSucceeded',
            { commandName: event.commandName, duration: event.duration },
            { reply: event.reply },
          )
        }
      })
      client.on('commandFailed', (event) => {
        logDatabaseActivity(
          'commandFailed',
          {
            commandName: event.commandName,
            duration: event.duration,
            failureName: event.failure.name,
            requestId: event.requestId,
          },
          { failure: event.failure, connectionId: event.connectionId },
        )
      })
    },
  }),
  email: nodemailerAdapter({
    defaultFromAddress: process.env.SMTP_FROM_ADDRESS || 'noreply@liberland.org',
    defaultFromName: process.env.SMTP_FROM_NAME || 'Liberland Marketplace',
    transportOptions: {
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    },
  }),
  collections: [
    Pages,
    Posts,
    Media,
    Categories,
    Users,
    Identities,
    Companies,
    Jobs,
    CommentLikes,
    Startups,
    VentureChainIndexes,
    VentureDeploymentRecoveries,
    Syndications,
    Reports,
    InformationRequests,
    Subscribers,
    NotificationSubscriptions,
    PoppyProtocolState,
    PaymentSettlements,
    CheckoutSessions,
    PaymentWebhookCredentials,
  ],
  cors: '*',
  folders: {
    collectionOverrides: [
      ({ collection }) => ({
        ...collection,
        access: {
          create: adminOnly,
          delete: adminOnly,
          read: adminOnly,
          readVersions: adminOnly,
          update: adminOnly,
        },
      }),
    ],
  },
  // Public bearer/anonymous federation remains cross-origin; cookie auth is origin-scoped.
  csrf: getTrustedBrowserOrigins(),
  endpoints: [
    analyticsConfigEndpoint,
    analyticsSearchDemandEndpoint,
    publicSearchDemandEndpoint,
    backfillEndpoint,
    confirmCryptoOrderEndpoint,
    ventureTestRpcEndpoint,
    ...checkoutEndpoints,
  ],
  globals: [Header, Footer, MarketplacePayments],
  plugins,
  debug: payloadDebug,
  hooks: {
    afterError: [stripErrorStackInProduction],
  },
  logger: {
    options: {
      level: process.env.PAYLOAD_LOG_LEVEL || 'info',
    },
  },
  secret: payloadSecret,
  sharp,
  upload: {
    limits: { files: 1, fileSize: MEDIA_MAX_BYTES },
    requestSizeLimit: MEDIA_REQUEST_MAX_BYTES,
    responseOnLimit: MEDIA_TOO_LARGE_MESSAGE,
  },
  typescript: {
    declare: {},
    outputFile: path.resolve(dirname, 'payload-types.ts'),
    schema: [
      ({ jsonSchema }) => {
        const commentsSchema = jsonSchema.definitions?.comments
        if (commentsSchema && 'properties' in commentsSchema) {
          commentsSchema.properties = {
            ...commentsSchema.properties,
            replyCount: {
              type: ['number', 'null'],
            },
            serverUrl: {
              type: ['string', 'null'],
            },
          }
        }

        const commentsSelectSchema = jsonSchema.definitions?.comments_select
        if (commentsSelectSchema && 'properties' in commentsSelectSchema) {
          commentsSelectSchema.properties = {
            ...commentsSelectSchema.properties,
            replyCount: {
              type: 'boolean',
            },
            serverUrl: {
              type: 'boolean',
            },
          }
        }

        return jsonSchema
      },
    ],
  },
  jobs: {
    enableConcurrencyControl: true,
    autoRun: [
      { cron: '* * * * *', queue: 'notifications', limit: 20 },
      { cron: CALENDAR_QUEUE_CRON, queue: CALENDAR_QUEUE, limit: 5 },
    ],
    jobsCollectionOverrides: ({ defaultJobsCollection }) => ({
      ...defaultJobsCollection,
      access: {
        create: ({ req }) => isAdminUser(req.user),
        read: ({ req }) => isAdminUser(req.user),
        update: ({ req }) => isAdminUser(req.user),
        delete: ({ req }) => isAdminUser(req.user),
      },
    }),
    access: {
      queue: ({ req }) => isAdminUser(req.user),
      cancel: ({ req }) => isAdminUser(req.user),
      run: ({ req }: { req: PayloadRequest }): boolean => {
        if (isAdminUser(req.user)) {
          return true
        }

        const secret = process.env.CRON_SECRET
        if (!secret) return false

        // If there is no logged in user, then check
        // for the Vercel Cron secret to be present as an
        // Authorization header:
        const authHeader = req.headers.get('authorization')
        return authHeader === `Bearer ${secret}`
      },
    },
    tasks: [sendNotificationEmailTask, deliverPaymentWebhookTask, confirmThirdwebOrderTask, syncRentCalendarsTask],
  },
  graphQL: {
    disable: false,
    disableIntrospectionInProduction: false,
    disablePlaygroundInProduction: false,
    mutations: (graphQL, context) => ({
      ...hostedCheckoutGraphQLMutations(graphQL, context),
      ...ventureContractGraphQLMutations(graphQL, context),
      ...companyPaymentGraphQLMutations(graphQL, context),
      ...analyticsGraphQLMutations(graphQL, context),
      ...shareGraphQLMutations(graphQL, context),
      ...sellerOrderGraphQLMutations(graphQL, context),
      ...startupGraphQLMutations(graphQL, context),
      ...userGraphQLMutations(graphQL, context),
      ...companyOwnershipGraphQLMutations(graphQL, context),
      ...aiRepostGraphQLMutations(graphQL, context),
    }),
    queries: (graphQL, context) => ({
      ...hostedCheckoutGraphQLQueries(graphQL, context),
      ...ventureContractGraphQLQueries(graphQL, context),
      ...semanticSearchGraphQLQueries(graphQL, context),
      ...companyPaymentGraphQLQueries(graphQL, context),
      ...permissionsGraphQLQueries(graphQL, context),
      ...sellerOrderGraphQLQueries(graphQL, context),
      ...userGraphQLQueries(graphQL, context),
      ...tribeGraphQLQueries(graphQL, context),
    }),
  },
})

export default restrictDocumentLocks(limitPayloadInternals(builtConfig))
