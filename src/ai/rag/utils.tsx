import { createHash } from 'node:crypto'
import { OpenAIEmbedding } from '@llamaindex/openai'
import chunk from 'lodash/chunk.js'
import type { Payload } from 'payload'
import {
  RAG_EMBEDDING_DELETE_BATCH_SIZE,
  RAG_EMBEDDING_KEY_PREFIX,
  RAG_IGNORED_FIELDS,
  RAG_RECORD_PART_MAX_LENGTH,
} from './constants'
import type { RagRecord } from './types'

const isPopulatedRecord = (value: unknown): value is RagRecord =>
  typeof value === 'object' && value !== null && 'id' in value && 'updatedAt' in value

/** A related record (the company of a job, an image) is indexed on its own; here only its name matters. */
const summarizeRelation = (_key: string, value: unknown): unknown =>
  isPopulatedRecord(value) ? (value.name ?? value.title ?? undefined) : value

/** The listing's own facts, one per line, without the fields that change on their own. */
export const getRecordFields = (record: RagRecord): string =>
  Object.entries(record)
    .filter(([key]) => !RAG_IGNORED_FIELDS.includes(key))
    .map(([key, value]) => ({ key, text: JSON.stringify(value, summarizeRelation) }))
    .filter((field) => field.text !== undefined && field.text !== 'null')
    .map((field) => `${field.key}: ${field.text}`)
    .join('\n')
    .slice(0, RAG_RECORD_PART_MAX_LENGTH)

/**
 * Cache document vectors separately, avoiding MongoDB's per-document size limit. The cache keys an index build reads
 * or writes are added to `usedKeys`.
 */
export const createPersistedEmbeddingModel = (
  payload: Pick<Payload, 'kv'>,
  options: ConstructorParameters<typeof OpenAIEmbedding>[0],
  usedKeys: Set<string>,
): OpenAIEmbedding => {
  const model = new OpenAIEmbedding(options)
  const generate = model.getTextEmbeddings
  model.getTextEmbeddings = async (texts) => {
    const entries = await Promise.all(texts.map(async (text) => {
      const hash = createHash('sha256').update(JSON.stringify([model.model, text])).digest('hex')
      const key = `${RAG_EMBEDDING_KEY_PREFIX}${hash}`
      usedKeys.add(key)
      return { text, key, vector: await payload.kv.get<number[]>(key) }
    }))
    const missing = entries.filter((entry) => !entry.vector)
    const generated = missing.length ? await generate(missing.map((entry) => entry.text)) : []
    if (generated.length !== missing.length) {
      throw new Error('The embedding provider returned an incomplete document batch.')
    }
    await Promise.all(missing.map((entry, index) => payload.kv.set(entry.key, generated[index])))
    const newlyStored = new Map(missing.map((entry, index) => [entry.key, generated[index]]))
    return entries.map((entry) => entry.vector || newlyStored.get(entry.key)!)
  }
  return model
}

/** Vectors of listings that were edited or removed since; the index that was just built no longer reads them. */
export const deleteUnusedEmbeddings = async (
  payload: Pick<Payload, 'kv'>,
  usedKeys: Set<string>,
): Promise<void> => {
  const unused = (await payload.kv.keys()).filter(
    (key) => key.startsWith(RAG_EMBEDDING_KEY_PREFIX) && !usedKeys.has(key),
  )
  await chunk(unused, RAG_EMBEDDING_DELETE_BATCH_SIZE).reduce(async (previous, keys) => {
    await previous
    await Promise.all(keys.map((key) => payload.kv.delete(key)))
  }, Promise.resolve())
}
