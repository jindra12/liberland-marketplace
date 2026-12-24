import type { Search } from '@/payload-types'
import type { PayloadRequest } from 'payload'
import { buildSearchKeywords } from './keywords'
import { removeSearchEntries, replaceSearchIndex } from './replacement/utils'
import { toStringID } from '@/utilities/toStringID'

import { indexedCollections } from './constants'
import type {
  SearchIndexedCollectionSlug,
  SearchReindexDoc,
  SearchReindexService,
  SearchableDoc,
} from './types'

export const createSearchReindexService = (req: PayloadRequest): SearchReindexService => ({
  req,
  payload: {
    replace: (docs) => replaceSearchIndex(req, docs),
    remove: (collection, ids) => removeSearchEntries(req, collection, ids),
    find: (args) => req.payload.find({ ...args, req }),
    findByID: (args) => req.payload.findByID({ ...args, req }),
    logger: req.payload.logger,
  },
})

const createSearchDoc = (relationTo: Search['doc']['relationTo'], value: string): Search['doc'] => {
  const searchDoc: Search['doc'] = {
    relationTo,
    value,
  }

  return searchDoc
}

const loadAllDocs = async (
  service: SearchReindexService,
  collection: SearchIndexedCollectionSlug,
  page = 1,
  accumulated: SearchableDoc[] = [],
): Promise<SearchableDoc[]> => {
  const result = await service.payload.find({
    collection,
    depth: 0,
    limit: 100,
    overrideAccess: true,
    page,
  })

  const docs = [...accumulated, ...result.docs]

  if (result.hasNextPage) {
    return loadAllDocs(service, collection, page + 1, docs)
  }

  return docs
}

const resolveTitle = (doc: SearchableDoc): string => {
  return doc.title ?? doc.name ?? doc.meta?.title ?? ''
}

const resolveCategories = async (
  service: SearchReindexService,
  doc: SearchableDoc,
): Promise<SearchReindexDoc['categories']> => {
  const categories = doc.categories

  if (!Array.isArray(categories) || categories.length === 0) {
    return []
  }

  return categories.reduce(async (previous, category) => {
    const resolved = await previous
    if (typeof category === 'object' && category !== null) {
      const title = category.title ?? ''
      return title.length > 0
        ? [
            ...resolved,
            {
              relationTo: 'categories' as const,
              categoryID: String(category.id),
              title,
            },
          ]
        : resolved
    }

    const foundCategory = await service.payload.findByID({
      collection: 'categories',
      depth: 0,
      id: category,
      overrideAccess: true,
      select: {
        title: true,
      },
    })

    if (
      !foundCategory ||
      typeof foundCategory.title !== 'string' ||
      foundCategory.title.length === 0
    ) {
      return resolved
    }

    return [
      ...resolved,
      {
        relationTo: 'categories' as const,
        categoryID: String(foundCategory.id),
        title: foundCategory.title,
      },
    ]
  }, Promise.resolve<NonNullable<SearchReindexDoc['categories']>>([]))
}

const buildSearchReindexDoc = async (
  service: SearchReindexService,
  collection: SearchIndexedCollectionSlug,
  doc: SearchableDoc,
): Promise<SearchReindexDoc> => {
  const searchDoc = createSearchDoc(collection, String(doc.id))
  const resolvedCategories = await resolveCategories(service, doc)

  return {
    doc: searchDoc,
    title: resolveTitle(doc),
    slug: doc.slug,
    meta: doc.meta
      ? {
          title: resolveTitle(doc),
          description: doc.meta?.description,
          image: toStringID(doc.meta.image),
        }
      : undefined,
    categories: resolvedCategories,
    expiresAt: doc.expiresAt ?? null,
    keywords: buildSearchKeywords([
      resolveTitle(doc),
      doc.description,
      doc.content,
      doc.meta?.description,
      ...(resolvedCategories ?? []).map((category) => category.title),
    ]),
    priority: 0,
  }
}

const prepareSearchCollection = async (
  service: SearchReindexService,
  collection: SearchIndexedCollectionSlug,
): Promise<SearchReindexDoc[]> => {
  const docs = await loadAllDocs(service, collection)
  const publishedDocs = docs.filter((doc) => doc._status !== 'draft')
  return publishedDocs.reduce(
    async (previous, doc) => [
      ...(await previous),
      await buildSearchReindexDoc(service, collection, doc),
    ],
    Promise.resolve<SearchReindexDoc[]>([]),
  )
}

/**
 * Records may be unpublished or deleted while the index is rebuilt, after they were read. The rebuilt index is live by
 * now, so later changes reach it on their own.
 */
const removeWithdrawnDocs = async (
  service: SearchReindexService,
  collection: SearchIndexedCollectionSlug,
  indexed: SearchReindexDoc[],
): Promise<string[]> => {
  if (indexed.length === 0) {
    return []
  }
  const docs = await loadAllDocs(service, collection)
  const publishedIDs = new Set(
    docs.filter((doc) => doc._status !== 'draft').map((doc) => String(doc.id)),
  )
  const withdrawn = indexed
    .map((entry) => String(toStringID(entry.doc.value)))
    .filter((id) => !publishedIDs.has(id))
  if (withdrawn.length > 0) {
    await service.payload.remove(collection, withdrawn)
  }
  return withdrawn
}

export const reindexSearch = async (
  service: SearchReindexService,
): Promise<Array<{ collection: SearchIndexedCollectionSlug; count: number }>> => {
  const prepared = await indexedCollections.reduce(
    async (previous, collection) => [
      ...(await previous),
      { collection, docs: await prepareSearchCollection(service, collection) },
    ],
    Promise.resolve<Array<{ collection: SearchIndexedCollectionSlug; docs: SearchReindexDoc[] }>>(
      [],
    ),
  )
  await service.payload.replace(prepared.flatMap((item) => item.docs))
  return prepared.reduce(
    async (previous, { collection, docs }) => {
      const counts = await previous
      const withdrawn = await removeWithdrawnDocs(service, collection, docs)
      return [...counts, { collection, count: docs.length - withdrawn.length }]
    },
    Promise.resolve<Array<{ collection: SearchIndexedCollectionSlug; count: number }>>([]),
  )
}
