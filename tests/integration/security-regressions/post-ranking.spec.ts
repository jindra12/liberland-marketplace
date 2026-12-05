import { describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { createLocalReq, type CollectionAfterChangeHook } from 'payload'
import { mock } from 'vitest-mock-extended'
import type { Post, PostLike } from '@/payload-types'
import { calculateHotScore } from '@/ranking/utils'
import { syncPostHotScoreAfterLikeChange } from '@/ranking/hooks'
import { createMongoSecurityFixture } from './mongo/utils'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'ranking-test-email',
    defaultFromAddress: 'ranking@example.test',
    defaultFromName: 'Ranking tests',
    sendEmail: vi.fn(),
  }),
}))

const payload = await createMongoSecurityFixture()
const posts = payload.db.connection.db!.collection(payload.db.collections.posts.collection.name)

describe('concurrent post ranking', () => {
  it('re-reads the current like count instead of overwriting a newer score', async () => {
    const id = new ObjectId()
    const publishedAt = new Date('2026-03-01T00:00:00Z')
    await posts.insertOne({
      _id: id,
      title: 'Concurrent likes',
      likeCount: 1,
      publishedAt,
      createdAt: publishedAt,
      _status: 'published',
    })
    const req = await createLocalReq({}, payload)
    const update = payload.db.updateOne.bind(payload.db)
    const attempts: number[] = []
    const spy = vi.spyOn(payload.db, 'updateOne').mockImplementation(async (args) => {
      if (args.collection === 'posts') {
        attempts.push(attempts.length + 1)
        if (attempts.length === 1) {
          await posts.updateOne(
            { _id: id },
            { $set: { likeCount: 2, hotScore: calculateHotScore({ likeCount: 2, publishedAt }) } },
          )
        }
      }
      return update(args)
    })
    try {
      await syncPostHotScoreAfterLikeChange(
        Object.assign(mock<Parameters<CollectionAfterChangeHook<PostLike>>[0]>(), {
          doc: mock<PostLike>({ targetID: id.toHexString() }),
          operation: 'create',
          req,
        }),
      )
      expect(attempts).toHaveLength(2)
      const current = await payload.db.findOne<Post>({
        collection: 'posts',
        where: { id: { equals: id.toHexString() } },
        req,
      })
      expect(current?.likeCount).toBe(2)
      expect(current?.hotScore).toBe(calculateHotScore({ likeCount: 2, publishedAt }))
    } finally {
      spy.mockRestore()
    }
  })
})
