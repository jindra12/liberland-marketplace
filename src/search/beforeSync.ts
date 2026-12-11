import { BeforeSync, DocToSync } from '@payloadcms/plugin-search/types'

import { buildSearchKeywords } from './keywords'

export const beforeSyncWithSearch: BeforeSync = async ({ req, originalDoc, searchDoc }) => {
  const {
    doc: { relationTo: collection },
  } = searchDoc

  const { slug, id, categories, title, name, meta } = originalDoc
  const resolvedTitle =
    (typeof title === 'string' && title) ||
    (typeof name === 'string' && name) ||
    (typeof meta?.title === 'string' && meta.title) ||
    searchDoc.title ||
    ''

  const modifiedDoc: DocToSync = {
    ...searchDoc,
    title: resolvedTitle,
    slug,
    meta: {
      ...meta,
      title: resolvedTitle,
      image: meta?.image?.id || meta?.image,
      description: meta?.description,
    },
    categories: [],
    expiresAt: typeof originalDoc.expiresAt === 'string' ? originalDoc.expiresAt : null,
  }

  if (categories && Array.isArray(categories) && categories.length > 0) {
    const populatedCategories: { id: string | number; title: string }[] = []
    for (const category of categories) {
      if (!category) {
        continue
      }

      if (typeof category === 'object') {
        populatedCategories.push(category)
        continue
      }

      const doc = await req.payload.findByID({
        collection: 'categories',
        id: category,
        disableErrors: true,
        depth: 0,
        select: { title: true },
        req,
      })

      if (doc !== null) {
        const categoryTitle = typeof doc.title === 'string' ? doc.title : null

        if (categoryTitle !== null) {
          populatedCategories.push({
            id: doc.id,
            title: categoryTitle,
          })
        }
      } else {
        console.error(
          `Failed. Category not found when syncing collection '${collection}' with id: '${id}' to search.`,
        )
      }
    }

    modifiedDoc.categories = populatedCategories.map((each) => ({
      relationTo: 'categories',
      categoryID: String(each.id),
      title: each.title,
    }))
  }

  return {
    ...modifiedDoc,
    keywords: buildSearchKeywords([
      resolvedTitle,
      typeof originalDoc.description === 'string' ? originalDoc.description : null,
      typeof originalDoc.content === 'string' ? originalDoc.content : null,
      typeof meta?.description === 'string' ? meta.description : null,
      ...(modifiedDoc.categories ?? []).map((category: { title: string }) => category.title),
    ]),
  }
}
