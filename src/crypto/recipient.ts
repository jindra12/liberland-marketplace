import BigNumber from 'bignumber.js'
import { APIError, type Payload, type PayloadRequest } from 'payload'
import type { SupportedChain } from './types'
import type { Company, Order, Product, Variant } from '@/payload-types'
import { isListingExpired } from '@/listings/utils'
import { toStringID } from '@/utilities/toStringID'

type PayloadLike = Pick<Payload, 'findByID'>
type WalletCollection = 'companies' | 'products' | 'variants'

type ProductWalletDoc = Pick<
  Product,
  | 'company'
  | 'cryptoAddresses'
  | 'priceInUSD'
  | 'priceInUSDEnabled'
  | 'orderable'
  | 'expiresAt'
  | 'inventory'
  | 'unlimitedInventory'
>

type CompanyWalletDoc = Pick<Company, 'cryptoAddresses'>

type VariantWalletDoc = Pick<Variant, 'product' | 'priceInUSD' | 'priceInUSDEnabled' | 'inventory'>
type OrderItem = NonNullable<Order['items']>[number]

type ResolvedWallet = {
  address: string
  chain: SupportedChain
}

const USD_BASE_DIVISOR = 100

export type ProductPaymentTarget = {
  chain: SupportedChain
  normalizedRecipientAddress: string
  productID: string
  quantity: number
  recipientAddress: string
  stableAmount: number
  unitAmount: number
}

const toDocID = (value: unknown): string =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? String((value as { id: unknown }).id)
    : String(value)

const parseWallet = (wallet: Product['cryptoAddresses']): ResolvedWallet | null => {
  return wallet?.address && wallet.chain ? { address: wallet.address, chain: wallet.chain } : null
}

const normalizeAddressForComparison = async ({
  address,
  chain,
}: {
  address: string
  chain: SupportedChain
}): Promise<string> => {
  if (chain === 'ethereum') {
    const { normalizeEthereumAddress } = await import('./ethereum')
    return normalizeEthereumAddress(address)
  }

  if (chain === 'solana') {
    const { PublicKey } = await import('@solana/web3.js')
    return new PublicKey(address).toBase58()
  }

  const { normalizeTronAddress } = await import('./tron')
  return normalizeTronAddress(address)
}

const findByID = async ({
  collection,
  id,
  payload,
  req,
}: {
  collection: WalletCollection
  id: string
  payload: PayloadLike
  req?: PayloadRequest
}) => {
  return payload.findByID({
    collection,
    id,
    depth: 0,
    ...(req ? { req, overrideAccess: false } : {}),
  })
}

const loadVariant = async ({
  cache,
  payload,
  req,
  variantID,
}: {
  cache: Map<string, VariantWalletDoc>
  payload: PayloadLike
  req?: PayloadRequest
  variantID: string
}): Promise<VariantWalletDoc> => {
  const cached = cache.get(variantID)
  if (cached) {
    return cached
  }

  const variant = (await findByID({
    collection: 'variants',
    id: variantID,
    payload,
    req,
  })) as VariantWalletDoc

  cache.set(variantID, variant)
  return variant
}

const loadProduct = async ({
  cache,
  payload,
  productID,
  req,
}: {
  cache: Map<string, ProductWalletDoc>
  payload: PayloadLike
  productID: string
  req?: PayloadRequest
}): Promise<ProductWalletDoc> => {
  const cached = cache.get(productID)
  if (cached) {
    return cached
  }

  const product = (await findByID({
    collection: 'products',
    id: productID,
    payload,
    req,
  })) as ProductWalletDoc

  cache.set(productID, product)
  return product
}

const loadCompany = async ({
  cache,
  companyID,
  payload,
  req,
}: {
  cache: Map<string, CompanyWalletDoc>
  companyID: string
  payload: PayloadLike
  req?: PayloadRequest
}): Promise<CompanyWalletDoc> => {
  const cached = cache.get(companyID)
  if (cached) {
    return cached
  }

  const company = (await findByID({
    collection: 'companies',
    id: companyID,
    payload,
    req,
  })) as CompanyWalletDoc

  cache.set(companyID, company)
  return company
}

const resolveProductIDFromItem = async ({
  item,
  payload,
  req,
  variantCache,
}: {
  item: unknown
  payload: PayloadLike
  req?: PayloadRequest
  variantCache: Map<string, VariantWalletDoc>
}): Promise<string> => {
  const rawItem = item as OrderItem
  const productID = toStringID(rawItem.product)
  const variantID = toStringID(rawItem.variant)
  if (variantID) {
    const variant = await loadVariant({ cache: variantCache, payload, req, variantID })
    const parentID = toStringID(variant.product)
    if (!parentID || (productID && productID !== parentID)) {
      throw new APIError('The variant must belong to the ordered product.', 400)
    }
    return parentID
  }
  if (!productID) {
    throw new APIError('Each order item must include a product or a linked variant.', 400)
  }
  return productID
}

const resolveWalletForProduct = async ({
  companyCache,
  payload,
  product,
  req,
}: {
  companyCache: Map<string, CompanyWalletDoc>
  payload: PayloadLike
  product: ProductWalletDoc
  req?: PayloadRequest
}): Promise<ResolvedWallet> => {
  const productWallet = parseWallet(product.cryptoAddresses)
  if (productWallet) {
    return productWallet
  }

  const companyID = toDocID(product.company)

  const company = await loadCompany({
    cache: companyCache,
    companyID,
    payload,
    req,
  })

  const companyWallet = parseWallet(company.cryptoAddresses)
  if (!companyWallet) {
    throw new APIError('The product and its company have no complete payment wallet.', 400)
  }
  return companyWallet
}

const getProductUnitAmount = (product: ProductWalletDoc, variant?: VariantWalletDoc): number => {
  const priced =
    typeof variant?.priceInUSD === 'number' && variant.priceInUSDEnabled !== false
      ? variant
      : product
  // An empty price means no price was set. Only a stored 0 makes an item free.
  const amount = priced.priceInUSD
  if (
    priced.priceInUSDEnabled === false ||
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    amount < 0
  ) {
    throw new APIError('The ordered item has no enabled, finite USD price.', 400)
  }
  return new BigNumber(amount).div(USD_BASE_DIVISOR).toNumber()
}

export const resolveProductIDsForItems = async ({
  items,
  payload,
  req,
}: {
  items: unknown
  payload: PayloadLike
  req?: PayloadRequest
}): Promise<string[]> => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new APIError('No order/cart items available to resolve products.', 400)
  }

  const variantCache = new Map<string, VariantWalletDoc>()
  const seenProductIDs = new Set<string>()
  const productIDs: string[] = []

  for (let index = 0; index < items.length; index += 1) {
    const productID = await resolveProductIDFromItem({
      item: items[index],
      payload,
      req,
      variantCache,
    })

    if (!seenProductIDs.has(productID)) {
      seenProductIDs.add(productID)
      productIDs.push(productID)
    }
  }

  return productIDs
}

export const resolveProductPaymentTargetsFromItems = async ({
  items,
  payload,
  req,
}: {
  items: unknown
  payload: PayloadLike
  req?: PayloadRequest
}): Promise<ProductPaymentTarget[]> => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new APIError('No order/cart items available to resolve payout recipients.', 400)
  }

  const variantCache = new Map<string, VariantWalletDoc>()
  const productCache = new Map<string, ProductWalletDoc>()
  const companyCache = new Map<string, CompanyWalletDoc>()
  const paymentByProductID = new Map<string, ProductPaymentTarget>()
  const requestedQuantities = new Map<string, number>()

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const rawItem = item as OrderItem

    const quantity = Number(rawItem.quantity)
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new APIError(`Item at index ${index} must have a positive integer quantity.`, 400)
    }

    const productID = await resolveProductIDFromItem({
      item,
      payload,
      req,
      variantCache,
    })

    const product = await loadProduct({
      cache: productCache,
      payload,
      productID,
      req,
    })

    const variantID = toStringID(rawItem.variant)
    const variant = variantID
      ? await loadVariant({ cache: variantCache, payload, req, variantID })
      : undefined
    const unitAmount = getProductUnitAmount(product, variant)
    if (product.orderable === false) {
      throw new APIError('This product is not orderable.', 400)
    }
    if (isListingExpired(product.expiresAt, new Date())) {
      throw new APIError('This rent or event has ended and can no longer be ordered.', 400)
    }
    const stock = typeof variant?.inventory === 'number' ? variant.inventory : product.inventory
    const stockKey = typeof variant?.inventory === 'number' && variantID ? variantID : productID
    const requested = (requestedQuantities.get(stockKey) || 0) + quantity
    if (product.unlimitedInventory === false && (typeof stock !== 'number' || stock < requested)) {
      throw new APIError('The ordered quantity exceeds the available inventory.', 409)
    }
    requestedQuantities.set(stockKey, requested)

    const wallet = await resolveWalletForProduct({
      companyCache,
      payload,
      product,
      req,
    })

    const normalizedRecipientAddress = await normalizeAddressForComparison({
      address: wallet.address,
      chain: wallet.chain,
    })

    const stableAmount = new BigNumber(unitAmount).times(quantity).toNumber()
    const existing = paymentByProductID.get(productID)

    if (existing) {
      if (
        existing.chain !== wallet.chain ||
        existing.normalizedRecipientAddress !== normalizedRecipientAddress
      ) {
        throw new Error(
          `Product ${productID} resolved to inconsistent payout wallets within the same order.`,
        )
      }

      existing.quantity += quantity
      existing.stableAmount = new BigNumber(existing.stableAmount).plus(stableAmount).toNumber()
      continue
    }

    paymentByProductID.set(productID, {
      chain: wallet.chain,
      normalizedRecipientAddress,
      productID,
      quantity,
      recipientAddress: wallet.address,
      stableAmount,
      unitAmount,
    })
  }

  return Array.from(paymentByProductID.values())
}

export const resolveRecipientAddressForItems = async ({
  chain,
  items,
  payload,
  req,
}: {
  chain: SupportedChain
  items: unknown
  payload: PayloadLike
  req?: PayloadRequest
}): Promise<string> => {
  const recipients = await resolveRecipientAddressesForItems({
    chain,
    items,
    payload,
    req,
  })

  return recipients[0]
}

export const resolveRecipientAddressesForItems = async ({
  chain,
  items,
  payload,
  req,
}: {
  chain: SupportedChain
  items: unknown
  payload: PayloadLike
  req?: PayloadRequest
}): Promise<string[]> => {
  const productTargets = await resolveProductPaymentTargetsFromItems({
    items,
    payload,
    req,
  })

  const recipientsByNormalizedAddress = new Map<string, string>()

  for (const target of productTargets) {
    if (target.chain !== chain) {
      continue
    }

    if (!recipientsByNormalizedAddress.has(target.normalizedRecipientAddress)) {
      recipientsByNormalizedAddress.set(target.normalizedRecipientAddress, target.recipientAddress)
    }
  }

  if (recipientsByNormalizedAddress.size === 0) {
    throw new APIError(`No ${chain} payout wallets were resolved from this order/cart.`, 400)
  }

  return Array.from(recipientsByNormalizedAddress.values())
}
