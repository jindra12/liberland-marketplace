import type { McpEntity } from './types'

export type McpFieldSchema = {
  type: 'string' | 'number' | 'boolean' | 'date' | 'relation' | 'array' | 'json'
  operators: string[]
  description: string
}

export type EntityDefinition = {
  collection: string
  root: string
  item: string
  selection: string
}

const definitions: Record<McpEntity, EntityDefinition> = {
  companies: { collection: 'companies', root: 'Companies', item: 'Company', selection: 'id serverURL name description website phone email isPrivate verification likeCount cryptoAddresses { chain address } image { id url alt filename width height mimeType } gallery { id url alt filename width height mimeType } identity { id serverURL name description website }' },
  products: { collection: 'products', root: 'Products', item: 'Product', selection: 'id serverURL name description url listingType location locationPoint startsAt endsAt recurrence repeatDays repeatUntil timeZone rentPeriod availability { from until } calendarImports { id label url lastSyncedAt lastError } blockedNights { from until label } upcomingAvailability expiresAt isExpired nextStartsAt nextEndsAt inventory orderable likeCount priceInUSD priceInETH priceInSOL priceInTRX cryptoAddresses { chain address } parameters { id name values { id key name default } } relatedProducts { id serverURL name } company { id serverURL name description cryptoAddresses { chain address } } image { id url alt filename width height mimeType } gallery { id url alt filename width height mimeType }' },
  jobs: { collection: 'jobs', root: 'Jobs', item: 'Job', selection: 'id serverURL title description location employmentType positions postedAt isActive applyUrl likeCount company { id serverURL name description } image { id url alt filename width height mimeType }' },
  ventures: { collection: 'ventures', root: 'Startups', item: 'Startup', selection: 'id serverURL title description stage lookingFor alreadyHave likeCount fundsNeeded { amount currency } company { id serverURL name description } identity { id serverURL name description } image { id url alt filename width height mimeType }' },
  identities: { collection: 'identities', root: 'Identities', item: 'Identity', selection: 'id serverURL name description website likeCount itemCount image { id url alt filename width height mimeType }' },
  posts: { collection: 'posts', root: 'Posts', item: 'Post', selection: 'id serverURL title slug content repost publishedAt likeCount company { id serverURL name description } heroImage { id url alt filename width height mimeType } meta { title description }' },
  comments: { collection: 'comments', root: 'Comments', item: 'Comment', selection: 'id content createdAt updatedAt likeCount replyCount company { id serverURL name } createdBy { id name email } replyPostRelationTo replyPostValue' },
  orders: { collection: 'orders', root: 'Orders', item: 'Order', selection: 'id status payerAddress currency amount customerEmail createdAt updatedAt customer { id name email } items { id quantity product { id serverURL name } variant { id title } }' },
  carts: { collection: 'carts', root: 'Carts', item: 'Cart', selection: 'id status currency subtotal createdAt updatedAt purchasedAt customer { id name email } items { id quantity product { id serverURL name } variant { id title } }' },
  users: { collection: 'users', root: 'Users', item: 'User', selection: 'id name email phone createdAt updatedAt' },
  media: { collection: 'media', root: 'Media', item: 'Media', selection: 'id url alt filename width height mimeType filesize createdAt updatedAt' },
  syndications: { collection: 'syndications', root: 'Syndications', item: 'Syndication', selection: 'id name url description autoEnable nsfw _status createdAt updatedAt' },
  reports: { collection: 'reports', root: 'Reports', item: 'Report', selection: 'id userId contentLink reason status createdAt updatedAt' },
  'information-requests': { collection: 'information-requests', root: 'InformationRequests', item: 'InformationRequest', selection: 'id reason createdAt updatedAt user { id name email }' },
  'notification-subscriptions': { collection: 'notification-subscriptions', root: 'NotificationSubscriptions', item: 'NotificationSubscription', selection: 'id targetCollection targetID createdAt updatedAt' },
  subscribers: { collection: 'subscribers', root: 'Subscribers', item: 'Subscriber', selection: 'id email isActive createdAt updatedAt' },
}

export const getEntityDefinition = (entity: McpEntity): EntityDefinition => definitions[entity]
export const getEntityCatalog = (): McpEntity[] => Object.keys(definitions) as McpEntity[]

const textOperators = ['equals', 'not_equals', 'contains', 'exists']
const numericOperators = ['equals', 'not_equals', 'greater_than', 'less_than', 'exists']
const relationOperators = ['equals', 'not_equals', 'exists']

export const getEntitySchema = (entity: McpEntity): { searchableFields: string[]; fields: Record<string, McpFieldSchema> } => {
  const common: Record<string, McpFieldSchema> = {
    id: { type: 'string', operators: ['equals', 'not_equals', 'in'], description: 'Entity identifier.' },
    createdAt: { type: 'date', operators: ['equals', 'greater_than', 'less_than'], description: 'Creation timestamp.' },
    updatedAt: { type: 'date', operators: ['equals', 'greater_than', 'less_than'], description: 'Last update timestamp.' },
  }

  switch (entity) {
    case 'products':
      return { searchableFields: ['name', 'description', 'url'], fields: { ...common,
        name: { type: 'string', operators: textOperators, description: 'Product or service name.' },
        listingType: { type: 'string', operators: ['equals', 'not_equals', 'in'], description: 'product (default), rent, or event. Rents and events need a location. Set it, and the fields below, with create_entity or update_entity.' },
        location: { type: 'string', operators: textOperators, description: 'Address or place name of a rent or event.' },
        locationPoint: { type: 'string', operators: ['within', 'exists'], description: 'Map position [longitude, latitude] of a rent or event; needed for near searches. within takes a GeoJSON Polygon; list_entities also accepts near { longitude, latitude, radiusKm }.' },
        startsAt: { type: 'date', operators: ['greater_than', 'less_than', 'exists'], description: 'When an event or its first session begins (required for events), or from when a rent is available (optional).' },
        endsAt: { type: 'date', operators: ['greater_than', 'less_than', 'exists'], description: 'When an event or its first session ends (required for events, at most 24 hours after startsAt when weekly), or until when a rent is available (optional: without it the rent never expires).' },
        recurrence: { type: 'string', operators: ['equals', 'not_equals'], description: 'Events only: none (one-off, the default) or weekly. A weekly event repeats at the local time of its first session.' },
        repeatDays: { type: 'string', operators: ['in', 'all', 'exists'], description: 'Weekly events: the weekdays it repeats on, as mon, tue, wed, thu, fri, sat, sun. Defaults to the weekday of startsAt.' },
        repeatUntil: { type: 'date', operators: ['greater_than', 'less_than', 'exists'], description: 'Weekly events: the last day (YYYY-MM-DD) a session can fall on. Without it the event repeats until removed.' },
        timeZone: { type: 'string', operators: ['equals'], description: 'IANA time zone of a rent or event, such as Europe/Vienna. Required for weekly events, so sessions keep their local time across daylight saving.' },
        expiresAt: { type: 'date', operators: ['greater_than', 'less_than', 'exists'], description: 'Read-only, worked out on save: when the listing drops out of lists and search and can no longer be ordered. Empty means never.' },
        rentPeriod: { type: 'string', operators: ['equals', 'in'], description: 'Rents: what the price covers, as hour, night, day, week or month.' },
        availability: { type: 'array', operators: [], description: 'Rents: when they can be booked, as [{ from, until }] calendar days (YYYY-MM-DD); until is the check-out day and may be left out for "for good". Several windows are allowed, e.g. [{ from: "2027-01-02", until: "2027-01-14" }, { from: "2027-01-20" }]. No windows: always available. Updating replaces the whole list.' },
        calendarImports: { type: 'array', operators: [], description: 'Rents: other booking sites\' iCal export links to block their booked nights, as [{ label, url }] (https, usually ending in .ics), e.g. [{ label: "Airbnb", url: "https://www.airbnb.com/calendar/ical/123.ics?s=..." }]. Synced within minutes of a change and every three hours; lastSyncedAt and lastError report each sync. Visible only to the owner. Updating replaces the whole list.' },
        blockedNights: { type: 'array', operators: [], description: 'Read-only: nights the synced calendars report as booked, as [{ from, until, label }] with until the check-out day.' },
        availableNights: { type: 'string', operators: ['all', 'in'], description: 'Read-only: every night (YYYY-MM-DD) a rent is free over the next two years. list_entities stay { checkIn, checkOut } filters on it.' },
        upcomingAvailability: { type: 'json', operators: [], description: 'Read-only: the next free stretches of a rent as [{ from, until }]; until null means free for good.' },
        url: { type: 'string', operators: textOperators, description: 'Link to the item\'s own page. For a rent, the external page where it is booked (its Airbnb, Booking.com or own site listing): NSwap lists rents but does not take bookings or payments for them.' },
        orderable: { type: 'boolean', operators: ['equals'], description: 'Whether the item can be ordered through NSwap checkout. Always false for rents, which are booked through their url.' },
        priceInETH: { type: 'string', operators: ['equals', 'exists'], description: 'Whether an ETH price is configured.' },
        priceInSOL: { type: 'string', operators: ['equals', 'exists'], description: 'Whether a SOL price is configured.' },
        priceInTRX: { type: 'string', operators: ['equals', 'exists'], description: 'Whether a TRX price is configured.' },
        inventory: { type: 'number', operators: numericOperators, description: 'Available inventory.' },
        cryptoAddresses__chain: { type: 'string', operators: ['equals', 'in', 'exists'], description: 'Payment chain configured for the product.' },
        cryptoAddresses__address: { type: 'string', operators: ['equals', 'exists'], description: 'Payment address configured for the product.' },
        company: { type: 'relation', operators: relationOperators, description: 'Owning company identifier.' },
      } }
    case 'companies':
      return { searchableFields: ['name', 'description', 'website'], fields: { ...common,
        name: { type: 'string', operators: textOperators, description: 'Company name.' },
        cryptoAddresses__chain: { type: 'string', operators: ['equals', 'in', 'exists'], description: 'Payment chain configured for the company.' },
        cryptoAddresses__address: { type: 'string', operators: ['equals', 'exists'], description: 'Payment address configured for the company.' },
        identity: { type: 'relation', operators: relationOperators, description: 'Owning identity identifier.' },
      } }
    case 'jobs':
      return { searchableFields: ['title', 'description', 'location'], fields: { ...common,
        title: { type: 'string', operators: textOperators, description: 'Job title.' },
        isActive: { type: 'boolean', operators: ['equals'], description: 'Whether the job is active.' },
        company: { type: 'relation', operators: relationOperators, description: 'Hiring company identifier.' },
      } }
    default:
      return { searchableFields: ['title', 'name', 'description'], fields: common }
  }
}
