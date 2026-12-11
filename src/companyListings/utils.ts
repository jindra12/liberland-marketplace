import { getFrontendURL, getServerSideURL } from '@/utilities/getURL'
import { LISTING_WEBSITE_MAX_LENGTH, SHARED_WEBSITE_HOSTS } from './constants'

/** Accepts what an owner or assistant types ("www.acme.com", "acme.com/shop", "https://acme.com/"). */
export const normalizeWebsite = (value: string): URL | null => {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > LISTING_WEBSITE_MAX_LENGTH) {
    return null
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) {
      return null
    }
    if (url.username || url.password) {
      return null
    }
    url.hash = ''
    url.search = ''
    return url
  } catch {
    return null
  }
}

/** The form stored on a listing: scheme, host and path, without a trailing slash. */
export const formatWebsite = (url: URL): string =>
  `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`

const getWebsiteParts = (value: string): { host: string; path: string } | null => {
  const url = normalizeWebsite(value)
  if (!url) {
    return null
  }
  return {
    host: url.hostname.toLowerCase().replace(/^www\./, ''),
    path: url.pathname.replace(/\/+$/, '').toLowerCase(),
  }
}

export const getWebsiteHost = (value: string): string | null => getWebsiteParts(value)?.host ?? null

const isSharedHost = (host: string): boolean =>
  SHARED_WEBSITE_HOSTS.some((shared) => host === shared || host.endsWith(`.${shared}`))

/**
 * Two addresses name the same business when host and path match. On a business's own domain a bare domain also
 * matches any page of it; on shared hosts (facebook.com, linktr.ee, ...) only the exact page does.
 */
export const isSameWebsite = (left: string, right: string): boolean => {
  const a = getWebsiteParts(left)
  const b = getWebsiteParts(right)
  if (!a || !b || a.host !== b.host) {
    return false
  }
  if (a.path === b.path) {
    return true
  }
  return !isSharedHost(a.host) && (a.path === '' || b.path === '')
}

/** "acme-bakery.co.uk" becomes "Acme Bakery": the name to use when the page itself gives none. */
export const nameFromHost = (host: string): string =>
  (host.replace(/^www\./, '').split('.')[0] ?? host)
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ') || host

/** Cuts at the last sentence end that fits, so a drafted description never stops mid-word. */
export const truncateText = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value
  }
  const cut = value.slice(0, maxLength)
  const sentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  if (sentenceEnd > maxLength / 2) {
    return cut.slice(0, sentenceEnd + 1)
  }
  const wordEnd = cut.lastIndexOf(' ')
  return `${cut.slice(0, wordEnd > 0 ? wordEnd : maxLength).trimEnd()}…`
}

/** The nswap.io page of a company on this backend, in the /companies/<id>/<hex server URL> form. */
export const buildFrontendCompanyURL = (companyID: string): string =>
  `${getFrontendURL().replace(/\/+$/, '')}/companies/${encodeURIComponent(companyID)}/${Buffer.from(
    getServerSideURL(),
    'utf8',
  ).toString('hex')}`

export const buildClaimConfirmURL = (token: string): string => {
  const url = new URL('/list/confirm', getFrontendURL())
  url.searchParams.set('token', token)
  url.searchParams.set('serverUrl', getServerSideURL())
  return url.toString()
}

const HTML_ENTITIES: Record<string, string> = {
  '"': '&quot;',
  '&': '&amp;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
}

export const escapeHTML = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character] ?? character)
