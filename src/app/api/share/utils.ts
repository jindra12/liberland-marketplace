import type * as cheerio from 'cheerio'

import type { Where } from 'payload'
import { loadPublicHTML } from './html'

export class ShareApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ShareApiError'
    this.status = status
  }
}

export type ShareMetadata = {
  description: string
  imageURL: string | null
  isSinglePageApp: boolean
  title: string
}

export type ShareCompany = {
  createdBy?: string | { id?: string | number } | null
  id: string
  name: string
  noAutoPost?: boolean | null
}

export type ShareUser = {
  bot?: boolean | null
  id: string | number
  role?: string[] | null
}

export type SharePayload = {
  find: (options: {
    collection: 'companies'
    depth: number
    limit: number
    overrideAccess: boolean
    pagination?: boolean
    sort?: string
    user: ShareUser
    where?: Where
  }) => Promise<unknown>
  findByID: (options: {
    collection: 'companies'
    depth: number
    id: string
    overrideAccess: boolean
    user: ShareUser
  }) => Promise<unknown>
}

const getMetaValue = (
  $: cheerio.CheerioAPI,
  selectors: string[],
  attributeName: 'content' | 'href' = 'content',
): string | null => {
  const element = selectors.map((selector) => $(selector).first()).find((entry) => entry.length > 0)

  if (!element) {
    return null
  }

  const value = element.attr(attributeName)

  return value || null
}

const normalizeText = (value: string): string => {
  return value.replace(/\s+/g, ' ').replace(/&nbsp;/g, ' ')
}

const resolveURL = (value: string | null, baseURL: URL): string | null => {
  if (!value) {
    return null
  }

  try {
    return new URL(value, baseURL).toString()
  } catch {
    return null
  }
}

/** Paragraphs that do not nest hold no more text than the page, so reading stops once that much was read. */
const getLargestParagraph = ($: cheerio.CheerioAPI, pageLength: number): string | null =>
  $('p')
    .toArray()
    .reduce(
      (found, paragraph) => {
        if (found.readLength > pageLength) {
          return found
        }
        const text = $(paragraph).text()
        const readLength = found.readLength + text.length
        const current = text.length > found.largest.length ? normalizeText(text) : ''
        return { largest: current.length > found.largest.length ? current : found.largest, readLength }
      },
      { largest: '', readLength: 0 },
    ).largest || null

const getFirstHeading = ($: cheerio.CheerioAPI): string | null => {
  const heading = $('h1').first().text()

  return heading || null
}

const getLargestImageURL = ($: cheerio.CheerioAPI, baseURL: URL): string | null => {
  const largestImage = $('img')
    .toArray()
    .map((image, index) => {
      const $image = $(image)
      const width = Number($image.attr('width') || 0)
      const height = Number($image.attr('height') || 0)
      const area = width > 0 && height > 0 ? width * height : 0
      const src = $image.attr('src') || $image.attr('data-src') || ''

      return {
        area,
        index,
        src,
      }
    })
    .sort((left, right) => right.area - left.area || left.index - right.index)[0]

  return resolveURL(largestImage?.src || null, baseURL)
}

const detectSinglePageApp = ($: cheerio.CheerioAPI): boolean => {
  const appShellMarkers = $('#root, #app, #__next, [data-reactroot], [data-spa-root]')

  return appShellMarkers.length > 0
}

export const extractShareMetadataFromHTML = async ({
  html,
  pageURL,
}: {
  html: string
  pageURL: string
}): Promise<ShareMetadata> => {
  const baseURL = new URL(pageURL)
  const $ = await loadPublicHTML(html)

  const headTitle =
    getMetaValue($, ['meta[property="og:title"]', 'meta[name="twitter:title"]']) ||
    $('title').first().text() ||
    null
  const headDescription = getMetaValue($, [
    'meta[name="description"]',
    'meta[property="og:description"]',
    'meta[name="twitter:description"]',
  ])
  const headImage = resolveURL(
    getMetaValue(
      $,
      ['meta[property="og:image"]', 'meta[name="twitter:image"]', 'link[rel="image_src"]'],
      'content',
    ) || getMetaValue($, ['link[rel="image_src"]'], 'href'),
    baseURL,
  )
  const isSinglePageApp = detectSinglePageApp($) || (!headTitle && !headDescription && !headImage)

  return {
    description: headDescription || getLargestParagraph($, html.length) || '',
    imageURL: headImage || getLargestImageURL($, baseURL),
    isSinglePageApp,
    title: headTitle || getFirstHeading($) || baseURL.hostname,
  }
}

export const resolveShareCompany = async ({
  companyId,
  payload,
  user,
}: {
  companyId: string | null
  payload: SharePayload
  user: ShareUser | null
}): Promise<ShareCompany> => {
  if (!user) {
    throw new ShareApiError('Unauthorized.', 401)
  }

  if (user.role?.includes('admin') || Boolean(user.bot)) {
    if (companyId) {
      return (await payload.findByID({
        collection: 'companies',
        depth: 0,
        id: companyId,
        overrideAccess: false,
        user,
      })) as ShareCompany
    }

    const companyResult = (await payload.find({
      collection: 'companies',
      depth: 0,
      limit: 1,
      overrideAccess: false,
      sort: 'createdAt',
      user,
    })) as unknown as { docs: ShareCompany[]; totalDocs: number }

    const company = companyResult.docs[0]

    if (!company) {
      throw new ShareApiError('No company was found for the current user.', 404)
    }

    return company
  }

  const ownedCompanyWhere: Where = {
    createdBy: {
      equals: user.id,
    },
  }

  const where: Where = companyId
    ? {
        and: [
          ownedCompanyWhere,
          {
            id: {
              equals: companyId,
            },
          },
        ],
      }
    : ownedCompanyWhere

  const companyResult = (await payload.find({
    collection: 'companies',
    depth: 0,
    limit: 1,
    overrideAccess: false,
    sort: 'createdAt',
    user,
    where,
  })) as unknown as { docs: ShareCompany[]; totalDocs: number }

  const company = companyResult.docs[0]

  if (!company) {
    throw new ShareApiError(
      companyId ? 'You do not own that company.' : 'No company was found for the current user.',
      companyId ? 403 : 404,
    )
  }

  return company
}
