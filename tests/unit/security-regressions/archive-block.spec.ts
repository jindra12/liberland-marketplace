import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ArchiveBlock } from '@/blocks/ArchiveBlock/Component'
import { ARCHIVE_MAX_POSTS } from '@/blocks/ArchiveBlock/constants'
import { getCachedGlobal } from '@/utilities/getGlobals'

const mocks = vi.hoisted(() => ({ find: vi.fn(), findGlobal: vi.fn() }))

vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('payload', () => ({
  getPayload: async () => ({ find: mocks.find, findGlobal: mocks.findGlobal }),
}))
vi.mock('next/cache', () => ({ unstable_cache: <T>(read: T): T => read }))
vi.mock('@/components/CollectionArchive', () => ({ CollectionArchive: () => null }))
vi.mock('@/components/RichText', () => ({ default: () => null }))

describe('Archive block', () => {
  beforeEach(() => {
    mocks.find.mockReset()
    mocks.find.mockResolvedValue({ docs: [] })
  })

  it('reads what a visitor may read, and only the fields a card shows', async () => {
    await ArchiveBlock({ blockType: 'archive', limit: 5, populateBy: 'collection' })

    expect(mocks.find).toHaveBeenCalledOnce()
    expect(mocks.find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'posts',
        limit: 5,
        overrideAccess: false,
        select: { categories: true, meta: true, slug: true, title: true },
      }),
    )
    expect(mocks.find.mock.calls[0]?.[0]).not.toHaveProperty('user')
  })

  it('shows a bounded number of posts', async () => {
    await ArchiveBlock({ blockType: 'archive', limit: 100_000, populateBy: 'collection' })

    expect(mocks.find).toHaveBeenCalledWith(expect.objectContaining({ limit: ARCHIVE_MAX_POSTS }))
  })
})

describe('Header and footer', () => {
  it('link to what a visitor may read', async () => {
    await getCachedGlobal('header', 1)()

    expect(mocks.findGlobal).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'header', overrideAccess: false }),
    )
  })
})
