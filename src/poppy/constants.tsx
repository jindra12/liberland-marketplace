export const POPPY_SCOPE_DESCRIPTIONS = {
  'marketplace:read': 'Read public marketplace records and discover their schemas.',
  'marketplace:write':
    'Create, edit or delete marketplace content within your existing account permissions. Payout settings and company transfers also need account:write.',
  'account:read':
    'Read your private orders, saved addresses and payment-wallet capabilities, and your unpublished listings and other details that only you can see.',
  'account:write':
    'Change your carts, orders, subscriptions, reports, saved addresses, seller fulfillment and profile (name, phone, picture and wallets) within your existing permissions. Together with marketplace:write, also change payout wallets and payment settings and, for administrators, transfer companies to another user.',
}
export const POPPY_WRITE_SCOPES = ['marketplace:write', 'account:write']
/** Changes that need both write permissions, in the space-separated form of an OAuth scope. */
export const POPPY_ALL_WRITE_SCOPES = POPPY_WRITE_SCOPES.join(' ')
export const POPPY_COLLECTION = 'poppy-protocol-state'
export const POPPY_MAX_REQUEST_BYTES = 64 * 1024
export const PUBLIC_MCP_ENTITIES = new Set([
  'companies',
  'products',
  'jobs',
  'ventures',
  'identities',
  'posts',
  'comments',
  'media',
  'syndications',
])
export const PUBLIC_MCP_TOOLS = new Set([
  'describe_backend',
  'describe_entity_schema',
  'list_syndicated_servers',
])
export const ENTITY_READ_TOOLS = new Set([
  'list_entities',
  'search_entities',
  'get_entity',
  'find_related_entities',
])
export const ENTITY_WRITE_TOOLS = new Set(['create_entity', 'update_entity', 'delete_entity'])
export const ACCOUNT_READ_TOOLS = new Set([
  'cart_get',
  'wallet_capabilities',
  'list_shipping_addresses',
  'list_seller_orders',
  'prepare_payment',
])
export const ACCOUNT_WRITE_TOOLS = new Set([
  'cart_add_item',
  'cart_set_item_quantity',
  'cart_remove_item',
  'cart_clear',
  'save_shipping_address',
  'update_shipping_address',
  'delete_shipping_address',
  'mark_seller_order_item_fulfilled',
  'mark_seller_order_item_rejected',
  'subscribe',
  'unsubscribe',
  'create_report',
  'create_information_request',
])
export const MARKETPLACE_WRITE_TOOLS = new Set([
  ...ENTITY_WRITE_TOOLS,
  'create_comment',
  'create_post',
  'update_post',
  'reply_to_comment',
  'edit_comment',
  'delete_comment',
  'upload_media',
  'publish_ai_reposts',
  'like_entity',
  'subscribe_to_entity',
])
export const PUBLIC_RECORDS_NOTE =
  'Public records only. Unpublished listings and details that only this account can see need the account:read scope.'
/** What an agent may change on the account it works for. Sign-in details and roles stay with the marketplace itself. */
export const PROFILE_FIELDS = ['name', 'phone', 'image', 'shippingAddress', 'wallets']
export const ACCOUNT_CHANGE_REFUSAL = `Agents can only update the profile of the account they work for, and only these fields: ${PROFILE_FIELDS.join(', ')}. Other changes to accounts are made by a person who is signed in to the marketplace.`
/** Entity fields that decide where money and payment messages go. */
export const PAYOUT_FIELDS = new Set([
  'cryptoAddresses',
  'acceptThirdwebPayments',
  'acceptThirdwebDonations',
  'paymentWebhookUrl',
  'contractDeployments',
])
export const OWNERSHIP_TOOLS = new Set(['transfer_company'])
/** A tool is offered to Poppy agents only once it is listed under the permission it needs. */
export const POPPY_TOOLS = new Set([
  ...PUBLIC_MCP_TOOLS,
  ...ENTITY_READ_TOOLS,
  ...ACCOUNT_READ_TOOLS,
  ...ACCOUNT_WRITE_TOOLS,
  ...MARKETPLACE_WRITE_TOOLS,
  ...OWNERSHIP_TOOLS,
])
