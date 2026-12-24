import { describe, expect, it, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import type { KVAdapter } from 'payload'

import type { RagRecord } from '@/ai/rag/types'
import {
  createPersistedEmbeddingModel,
  deleteUnusedEmbeddings,
  getRecordFields,
} from '@/ai/rag/utils'

vi.mock('@llamaindex/openai', () => ({
  OpenAIEmbedding: class {
    model = 'test-embedding'
    getTextEmbeddings = async (texts: string[]) => texts.map((text) => [text.length])
  },
}))

const createStore = () => {
  const entries = new Map<string, object>()
  const kv = mock<KVAdapter>()
  kv.get.mockImplementation(async (key) => entries.get(key) ?? null)
  kv.set.mockImplementation(async (key, value) => {
    entries.set(key, Object(value))
  })
  kv.keys.mockImplementation(async () => [...entries.keys()])
  kv.delete.mockImplementation(async (key) => {
    entries.delete(key)
  })
  return { entries, kv }
}

describe('AI search embedding cache', () => {
  it('keeps only the vectors the newest index uses and leaves other cached values alone', async () => {
    const { entries, kv } = createStore()
    entries.set('crypto-rates', {})
    const build = async (texts: string[]) => {
      const usedKeys = new Set<string>()
      await createPersistedEmbeddingModel({ kv }, {}, usedKeys).getTextEmbeddings(texts)
      await deleteUnusedEmbeddings({ kv }, usedKeys)
      return usedKeys
    }

    await build(['first version', 'unchanged'])
    kv.set.mockClear()
    const used = await build(['second version', 'unchanged'])

    expect(kv.set).toHaveBeenCalledTimes(1)
    expect([...entries.keys()].sort()).toEqual(['crypto-rates', ...used].sort())
  })
})

describe('AI search record text', () => {
  const job: RagRecord & Record<string, unknown> = {
    id: 'job',
    title: 'Deckhand',
    location: 'Split',
    employmentType: 'full-time',
    company: {
      id: 'company',
      name: 'Atlas Yachts',
      description: 'A very long company description',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    properties: [{ id: 'row', key: 'Season', value: 'Summer' }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    contentRankScore: 4,
    priceInETH: '0.5',
  }

  it('holds the listing’s own facts and only the name of related records', () => {
    const text = getRecordFields(job)

    expect(text).toContain('location: "Split"')
    expect(text).toContain('company: "Atlas Yachts"')
    expect(text).toContain('"value":"Summer"')
    expect(text).not.toContain('very long company description')
  })

  it('stays the same when only counters, dates or computed prices change', () => {
    const later: typeof job = {
      ...job,
      contentRankScore: 9,
      priceInETH: '0.6',
      updatedAt: '2026-02-01T00:00:00.000Z',
    }
    expect(getRecordFields(later)).toBe(getRecordFields(job))
  })
})
