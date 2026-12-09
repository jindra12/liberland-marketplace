import type { CollectionBeforeValidateHook, PayloadRequest } from 'payload'

export const TRIBE_SLUG_MAX_LENGTH = 64
const TRIBE_SLUG_FALLBACK = 'tribe'
const TRIBE_SLUG_MAX_ATTEMPTS = 100
const TRIBE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** Tribe IDs are 24 hex characters; a slug shaped like one could be mistaken for an ID in URLs. */
const TRIBE_ID_PATTERN = /^[0-9a-f]{24}$/

/** Lowercase ASCII words joined by single hyphens, e.g. "Free Republic of Liberland" → "free-republic-of-liberland". */
export const slugifyTribeName = (value: string | null | undefined): string => {
  const slug = (value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, TRIBE_SLUG_MAX_LENGTH)
    .replace(/-+$/g, '')

  if (!slug) {
    return TRIBE_SLUG_FALLBACK
  }

  return TRIBE_ID_PATTERN.test(slug) ? `${slug.slice(0, TRIBE_SLUG_MAX_LENGTH - 6)}-tribe` : slug
}

export const validateTribeSlug = (value: unknown): string | true => {
  if (value === null || value === undefined || value === '') {
    return true
  }

  if (typeof value !== 'string' || !TRIBE_SLUG_PATTERN.test(value)) {
    return 'Use lowercase letters, numbers and single hyphens, e.g. "liberland".'
  }

  if (TRIBE_ID_PATTERN.test(value)) {
    return 'A slug cannot look like a tribe ID (24 hex characters).'
  }

  return true
}

/** `base`, then `base-2`, `base-3`, … until one is free. */
export const getTribeSlugCandidate = (base: string, attempt: number): string => {
  if (attempt <= 1) {
    return base
  }

  const suffix = `-${attempt}`
  return `${base.slice(0, TRIBE_SLUG_MAX_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`
}

export const pickAvailableTribeSlug = (base: string, isTaken: (slug: string) => boolean): string => {
  for (let attempt = 1; attempt <= TRIBE_SLUG_MAX_ATTEMPTS; attempt += 1) {
    const candidate = getTribeSlugCandidate(base, attempt)
    if (!isTaken(candidate)) {
      return candidate
    }
  }

  throw new Error(`No free tribe slug left for "${base}".`)
}

const findTakenTribeSlugs = async ({
  base,
  excludeID,
  req,
}: {
  base: string
  excludeID?: string
  req: PayloadRequest
}): Promise<Set<string>> => {
  const candidates = Array.from({ length: TRIBE_SLUG_MAX_ATTEMPTS }, (_, index) =>
    getTribeSlugCandidate(base, index + 1),
  )
  const taken = await req.payload.find({
    collection: 'identities',
    depth: 0,
    limit: candidates.length,
    overrideAccess: true,
    pagination: false,
    req,
    select: { slug: true },
    where: {
      and: [
        { slug: { in: candidates } },
        ...(excludeID ? [{ id: { not_equals: excludeID } }] : []),
      ],
    },
  })

  return new Set(taken.docs.flatMap((doc) => (doc.slug ? [doc.slug] : [])))
}

/**
 * Tribes get a readable URL slug from their name when none is given, made unique with a numeric suffix.
 * A slug is kept on rename so shared links keep working; an editor can still change it by hand.
 */
export const populateIdentitySlug: CollectionBeforeValidateHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (!data) {
    return data
  }

  if (typeof data.slug === 'string' && data.slug) {
    return { ...data, slug: data.slug.toLowerCase() }
  }

  if (operation === 'update' && originalDoc?.slug && data.slug === undefined) {
    return data
  }

  const base = slugifyTribeName(data.name ?? originalDoc?.name)
  const excludeID = typeof originalDoc?.id === 'string' ? originalDoc.id : undefined
  const taken = await findTakenTribeSlugs({ base, excludeID, req })

  return { ...data, slug: pickAvailableTribeSlug(base, (slug) => taken.has(slug)) }
}
