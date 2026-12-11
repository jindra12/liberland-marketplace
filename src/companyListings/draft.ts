import * as cheerio from 'cheerio'

import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { fetchPublicResource } from '@/security/utils'
import {
  GENERIC_TITLE_SEGMENTS,
  LISTING_CONTACT_MAX_LENGTH,
  LISTING_DESCRIPTION_MAX_LENGTH,
  LISTING_PARAGRAPH_MIN_LENGTH,
  NESTED_ORGANIZATION_PROPERTIES,
  NON_ORGANIZATION_TYPES,
  ORGANIZATION_TYPE_PATTERN,
  UNSUPPORTED_IMAGE_EXTENSIONS,
} from './constants'
import type { JsonLdNode, SiteDetails } from './types'
import { nameFromHost, truncateText } from './utils'

const EMAIL_PATTERN = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[a-z]{2,}$/i

const isRecord = (value: unknown): value is JsonLdNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const cleanText = (value: string): string => value.replace(/\s+/g, ' ').trim()

const readString = (value: unknown): string | null =>
  typeof value === 'string' && cleanText(value) ? cleanText(value) : null

const flattenJsonLd = (value: unknown): JsonLdNode[] => {
  if (Array.isArray(value)) {
    return value.flatMap(flattenJsonLd)
  }
  if (!isRecord(value)) {
    return []
  }
  return [value, ...NESTED_ORGANIZATION_PROPERTIES.flatMap((property) => flattenJsonLd(value[property]))]
}

const readJsonLdNodes = ($: cheerio.CheerioAPI): JsonLdNode[] =>
  $('script[type="application/ld+json"]')
    .toArray()
    .flatMap((script) => {
      try {
        return flattenJsonLd(JSON.parse($(script).text()))
      } catch {
        return []
      }
    })

const readTypes = (node: JsonLdNode): string[] => {
  const type = node['@type']
  if (Array.isArray(type)) {
    return type.filter((entry): entry is string => typeof entry === 'string')
  }
  return typeof type === 'string' ? [type] : []
}

const findOrganization = (nodes: JsonLdNode[]): JsonLdNode | null =>
  nodes.find(
    (node) => readString(node.name) && readTypes(node).some((type) => ORGANIZATION_TYPE_PATTERN.test(type)),
  ) ??
  nodes.find(
    (node) =>
      readString(node.name) &&
      (node.address !== undefined || node.telephone !== undefined) &&
      !readTypes(node).some((type) => NON_ORGANIZATION_TYPES.includes(type)),
  ) ??
  null

const readImageValue = (value: unknown): string | null => {
  if (Array.isArray(value)) {
    return value.map(readImageValue).find((entry) => entry !== null) ?? null
  }
  if (isRecord(value)) {
    return readString(value.url) ?? readString(value.contentUrl)
  }
  return readString(value)
}

/** Reads a property from the node itself or from its contactPoint entries. */
const readContactValue = (node: JsonLdNode | null, property: 'email' | 'telephone'): string | null => {
  if (!node) {
    return null
  }
  const contactPoints = Array.isArray(node.contactPoint) ? node.contactPoint : [node.contactPoint]
  return [node[property], ...contactPoints.map((point) => (isRecord(point) ? point[property] : null))]
    .map(readString)
    .find((entry) => entry !== null) ?? null
}

const getMeta = ($: cheerio.CheerioAPI, selectors: string[]): string | null =>
  selectors.map((selector) => readString($(selector).first().attr('content'))).find(Boolean) ?? null

const resolveImageURL = (value: string | null, baseURL: URL): string | null => {
  if (!value) {
    return null
  }
  try {
    const url = new URL(value, baseURL)
    if (!['http:', 'https:'].includes(url.protocol)) {
      return null
    }
    const path = url.pathname.toLowerCase()
    return UNSUPPORTED_IMAGE_EXTENSIONS.some((extension) => path.endsWith(extension)) ? null : url.toString()
  } catch {
    return null
  }
}

const readIconSize = (sizes: string | undefined): number =>
  Math.max(0, ...(sizes ?? '').split(/\s+/).map((size) => Number(size.split('x')[0]) || 0))

const getLargestIcon = ($: cheerio.CheerioAPI, selector: string): string | null =>
  $(selector)
    .toArray()
    .map((link) => ({ href: $(link).attr('href') ?? null, size: readIconSize($(link).attr('sizes')) }))
    .sort((left, right) => right.size - left.size)
    .map((icon) => icon.href)
    .find(Boolean) ?? null

const compact = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '')

/** "Home | Acme Bakery - Fresh bread daily" becomes "Acme Bakery" for acmebakery.com. */
export const pickSiteName = (title: string, host: string): string | null => {
  const segments = cleanText(title)
    .split(/\s+[|·•–—-]\s+|\s*::\s*|\s+:\s+/)
    .map(cleanText)
    .filter((segment) => segment && !GENERIC_TITLE_SEGMENTS.includes(segment.toLowerCase()))
  const hostLabel = compact(host.replace(/^www\./, '').split('.')[0] ?? '')
  const matching = segments.find((segment) => {
    const key = compact(segment)
    return key.length >= 3 && hostLabel.length >= 3 && (key.includes(hostLabel) || hostLabel.includes(key))
  })
  return matching ?? segments[0] ?? null
}

const getLongestParagraph = ($: cheerio.CheerioAPI): string | null =>
  $('main p, article p, p')
    .toArray()
    .map((paragraph) => cleanText($(paragraph).text()))
    .filter((text) => text.length >= LISTING_PARAGRAPH_MIN_LENGTH)
    .reduce<string | null>((longest, text) => (!longest || text.length > longest.length ? text : longest), null)

const readEmail = (value: string | null): string | null => {
  const email = value?.replace(/^mailto:/i, '').split('?')[0]?.trim() ?? ''
  try {
    const decoded = decodeURIComponent(email)
    return EMAIL_PATTERN.test(decoded) && decoded.length <= LISTING_CONTACT_MAX_LENGTH ? decoded : null
  } catch {
    return null
  }
}

const readPhone = (value: string | null): string | null => {
  const phone = value?.replace(/^tel:/i, '').trim() ?? ''
  try {
    const decoded = cleanText(decodeURIComponent(phone))
    return /\d{3}/.test(decoded) && decoded.length <= LISTING_CONTACT_MAX_LENGTH ? decoded : null
  } catch {
    return null
  }
}

const isOnHost = (email: string, host: string): boolean => {
  const domain = email.split('@')[1]?.toLowerCase() ?? ''
  const site = host.replace(/^www\./, '')
  return domain === site || domain.endsWith(`.${site}`) || site.endsWith(`.${domain}`)
}

/** Prefers an address on the business's own domain over, say, the web agency's in the footer. */
const pickEmail = (candidates: Array<string | null>, host: string): string | null => {
  const emails = candidates.map(readEmail).filter((email): email is string => email !== null)
  return emails.find((email) => isOnHost(email, host)) ?? emails[0] ?? null
}

/** Reads a business's name, description, logo and contacts from its homepage, preferring its JSON-LD. */
export const extractSiteDetails = ({ html, pageURL }: { html: string; pageURL: string }): SiteDetails => {
  const baseURL = new URL(pageURL)
  const $ = cheerio.load(html)
  const organization = findOrganization(readJsonLdNodes($))
  const name =
    readString(organization?.name) ??
    getMeta($, ['meta[property="og:site_name"]', 'meta[name="application-name"]']) ??
    pickSiteName($('title').first().text() || getMeta($, ['meta[property="og:title"]']) || '', baseURL.hostname) ??
    readString($('h1').first().text()) ??
    nameFromHost(baseURL.hostname)
  const description =
    readString(organization?.description) ??
    getMeta($, ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) ??
    getLongestParagraph($) ??
    ''
  const imageUrl = [
    readImageValue(organization?.logo),
    getMeta($, ['meta[property="og:image"]', 'meta[property="og:image:url"]', 'meta[name="twitter:image"]']),
    getLargestIcon($, 'link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]'),
    readImageValue(organization?.image),
    getLargestIcon($, 'link[rel="icon"], link[rel="shortcut icon"]'),
  ]
    .map((candidate) => resolveImageURL(candidate, baseURL))
    .find((candidate) => candidate !== null) ?? null
  const mailtoLinks = $('a[href^="mailto:" i]').toArray().map((link) => $(link).attr('href') ?? null)
  const telLinks = $('a[href^="tel:" i]').toArray().map((link) => $(link).attr('href') ?? null)

  return {
    description: truncateText(description, LISTING_DESCRIPTION_MAX_LENGTH),
    email: pickEmail([readContactValue(organization, 'email'), ...mailtoLinks], baseURL.hostname),
    imageUrl,
    name: truncateText(name, TEXT_INPUT_MAX_LENGTH),
    phone: [readContactValue(organization, 'telephone'), ...telLinks].map(readPhone).find(Boolean) ?? null,
  }
}

const fetchHomepage = async (url: URL): Promise<SiteDetails | null> => {
  const resource = await fetchPublicResource(url)
  const contentType = resource.response.headers.get('content-type') ?? ''
  if (!resource.response.ok || !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    return null
  }
  return extractSiteDetails({
    html: new TextDecoder().decode(resource.bytes),
    pageURL: resource.response.url || url.toString(),
  })
}

/** Reads the homepage over HTTPS, then plain HTTP for small sites without a certificate. Never throws. */
export const readSiteDetails = async (url: URL): Promise<SiteDetails | null> => {
  const attempts = url.protocol === 'https:' ? [url, new URL(url.toString().replace(/^https:/, 'http:'))] : [url]
  return attempts.reduce<Promise<SiteDetails | null>>(async (previous, attempt) => {
    const found = await previous
    if (found) {
      return found
    }
    try {
      return await fetchHomepage(attempt)
    } catch {
      return null
    }
  }, Promise.resolve(null))
}

export const fallbackSiteDetails = (url: URL): SiteDetails => ({
  description: '',
  email: null,
  imageUrl: null,
  name: nameFromHost(url.hostname),
  phone: null,
})
