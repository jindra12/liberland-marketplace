import { describe, expect, it, vi } from 'vitest'
import type { PayloadRequest } from 'payload'

import { Identities } from '@/collections/Identities'
import {
  pickAvailableTribeSlug,
  populateIdentitySlug,
  slugifyTribeName,
  validateTribeSlug,
} from '@/tribes/slug'

type SlugHookArgs = Parameters<typeof populateIdentitySlug>[0]

const runSlugHook = (args: Partial<SlugHookArgs>, takenSlugs: string[] = []) => {
  const find = vi.fn().mockResolvedValue({ docs: takenSlugs.map((slug) => ({ slug })) })
  const req = { payload: { find } } as unknown as PayloadRequest

  return {
    find,
    result: populateIdentitySlug({
      collection: Identities as SlugHookArgs['collection'],
      context: {},
      operation: 'create',
      req,
      ...args,
    } as SlugHookArgs),
  }
}

describe('Identities collection', () => {
  it('keeps the shared Tribe ID as a required, unique, indexed text field', () => {
    const tribeID = Identities.fields.find((field) => 'name' in field && field.name === 'id')

    expect(tribeID).toMatchObject({ type: 'text', required: true, unique: true, index: true })
  })

  it('stores the URL slug as an optional, unique, indexed text field', () => {
    const slug = Identities.fields.find((field) => 'name' in field && field.name === 'slug')

    expect(slug).toMatchObject({ type: 'text', unique: true, index: true })
    expect(slug).not.toHaveProperty('required', true)
  })
})

describe('tribe slugs', () => {
  it('turns tribe names into lowercase hyphenated ASCII', () => {
    expect(slugifyTribeName('Liberland')).toBe('liberland')
    expect(slugifyTribeName('  Free Republic of   Liberland! ')).toBe('free-republic-of-liberland')
    expect(slugifyTribeName('Próspera ZEDE')).toBe('prospera-zede')
    expect(slugifyTribeName('***')).toBe('tribe')
    expect(slugifyTribeName('699af07de3cc9546fc95dd12')).toBe('699af07de3cc9546fc95dd12-tribe')
  })

  it('accepts only lowercase hyphenated slugs that cannot be read as tribe IDs', () => {
    expect(validateTribeSlug('liberland')).toBe(true)
    expect(validateTribeSlug(undefined)).toBe(true)
    expect(validateTribeSlug('Liberland')).toEqual(expect.any(String))
    expect(validateTribeSlug('free--republic')).toEqual(expect.any(String))
    expect(validateTribeSlug('699af07de3cc9546fc95dd12')).toEqual(expect.any(String))
  })

  it('suffixes a taken slug with the next free number', () => {
    const taken = new Set(['liberland', 'liberland-2'])

    expect(pickAvailableTribeSlug('liberland', (slug) => taken.has(slug))).toBe('liberland-3')
    expect(pickAvailableTribeSlug('sealand', (slug) => taken.has(slug))).toBe('sealand')
  })

  it('generates a free slug from the name when a tribe is created without one', async () => {
    const { result } = runSlugHook({ data: { name: 'Liberland' } }, ['liberland'])

    await expect(result).resolves.toMatchObject({ slug: 'liberland-2' })
  })

  it('keeps an existing slug when a tribe is renamed', async () => {
    const { find, result } = runSlugHook({
      data: { name: 'Free Republic of Liberland' },
      operation: 'update',
      originalDoc: { id: 'tribe-1', name: 'Liberland', slug: 'liberland' },
    })

    await expect(result).resolves.toEqual({ name: 'Free Republic of Liberland' })
    expect(find).not.toHaveBeenCalled()
  })

  it('lowercases a slug typed by an editor and leaves uniqueness to the index', async () => {
    const { find, result } = runSlugHook({ data: { name: 'Liberland', slug: 'Liberland' } })

    await expect(result).resolves.toMatchObject({ slug: 'liberland' })
    expect(find).not.toHaveBeenCalled()
  })
})
