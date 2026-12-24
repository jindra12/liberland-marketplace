import { describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { createLocalReq, type CollectionAfterChangeHook } from 'payload'
import { mock } from 'vitest-mock-extended'
import { calculateContentRankScore } from '@/hooks/computeContentRanking'
import { updateCommentReplyCountAfterChange } from '@/hooks/updateCommentReplyCount'
import { up as recountContentCounters } from '@/migrations/20261208_120000_recount_content_counters'
import type { Comment } from '@/payload-types'
import { createMongoSecurityFixture } from './mongo/utils'

vi.mock('@/utilities/sendAuthEmail', () => ({ sendAuthEmail: vi.fn() }))
vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'isolated-email', defaultFromAddress: 'fixture@example.test',
    defaultFromName: 'Fixture', sendEmail: vi.fn(),
  }),
}))

const payload = await createMongoSecurityFixture()

describe('Persisted content counters', () => {
  it('updates the real company counter and ranking on like creation and reverses the count on deletion', async () => {
    const owner = new ObjectId()
    const company = new ObjectId()
    await payload.db.collections.users.collection.insertOne({
      _id: owner, email: 'counter-owner@example.test', name: 'Counter owner',
      role: ['user'], emailVerified: true,
    })
    await payload.db.collections.companies.collection.insertOne({
      _id: company, name: 'Counter company', createdBy: owner,
      _status: 'published', likeCount: 0,
    })
    const user = await payload.findByID({ collection: 'users', id: owner.toHexString(), depth: 0 })
    const req = await createLocalReq({ user: { ...user, collection: 'users' } }, payload)
    const like = await payload.create({
      collection: 'company-likes', data: { targetID: company.toHexString(), userId: owner.toHexString() },
      overrideAccess: true, req,
    })
    const liked = await payload.findByID({ collection: 'companies', id: company.toHexString(), depth: 0 })
    expect(liked.likeCount).toBe(1)
    expect(liked.lastLikeAt).toBe(like.createdAt)
    await payload.delete({ collection: 'company-likes', id: like.id, overrideAccess: true, req })
    const unliked = await payload.findByID({ collection: 'companies', id: company.toHexString(), depth: 0 })
    expect(unliked.likeCount).toBe(0)
    expect(unliked.lastLikeAt).toBeNull()
  })

  it('keeps likes made since the last save when a company with drafts is edited', async () => {
    const owner = new ObjectId()
    await payload.db.collections.users.collection.insertOne({
      _id: owner, email: 'edited-company-owner@example.test', name: 'Edited company owner',
      role: ['user'], emailVerified: true,
    })
    const tribe = new ObjectId()
    await payload.db.collections.identities.collection.insertOne({ _id: tribe, name: 'Edited tribe' })
    const user = await payload.findByID({ collection: 'users', id: owner.toHexString(), depth: 0 })
    const req = await createLocalReq({ user: { ...user, collection: 'users' } }, payload)
    const company = await payload.create({
      collection: 'companies',
      data: { name: 'Edited company', identity: tribe.toHexString(), _status: 'published' },
      overrideAccess: true, req,
    })
    const like = await payload.create({
      collection: 'company-likes', data: { targetID: company.id, userId: owner.toHexString() },
      overrideAccess: true, req,
    })
    const edited = await payload.update({
      collection: 'companies', id: company.id, data: { name: 'Edited company, renamed' },
      overrideAccess: true, req,
    })
    const stored = await payload.findByID({ collection: 'companies', id: company.id, depth: 0 })
    expect(stored.name).toBe('Edited company, renamed')
    expect(stored.likeCount).toBe(1)
    expect(stored.lastLikeAt).toBe(like.createdAt)
    expect(edited.likeCount).toBe(1)
    expect(stored.contentRankScore).toBe(edited.contentRankScore)
    expect(stored.contentRankScore).toBeGreaterThan(
      calculateContentRankScore({ ...stored, likeCount: 0, lastLikeAt: null }),
    )
  })

  it('recounts likes and subscribers that earlier edits overwrote', async () => {
    const company = new ObjectId()
    const firstLike = new Date('2026-11-01T10:00:00.000Z')
    const lastLike = new Date('2026-11-02T10:00:00.000Z')
    await payload.db.collections.companies.collection.insertOne({
      _id: company, name: 'Recounted company', _status: 'published',
      likeCount: 0, lastLikeAt: null, subscriberCount: 0,
    })
    await payload.db.collections['company-likes'].collection.insertMany([
      { targetID: company.toHexString(), userId: new ObjectId(), createdAt: firstLike },
      { targetID: company.toHexString(), userId: new ObjectId(), createdAt: lastLike },
    ])
    await payload.db.collections['notification-subscriptions'].collection.insertOne({
      targetCollection: 'companies', targetID: company.toHexString(), email: 'fan@example.test',
    })
    await recountContentCounters({ payload, req: await createLocalReq({}, payload) })
    const stored = await payload.db.collections.companies.collection.findOne({ _id: company })
    expect(stored?.likeCount).toBe(2)
    expect(stored?.lastLikeAt).toEqual(lastLike)
    expect(stored?.subscriberCount).toBe(1)
  })

  it('atomically retains overlapping replies against the persisted parent rather than updating a string-ID shadow', async () => {
    const parent = new ObjectId()
    const comments = payload.db.collections.comments.collection
    await comments.insertOne({ _id: parent, replyCount: 0 })
    const req = await createLocalReq({}, payload)
    await Promise.all([new ObjectId(), new ObjectId()].map(async (id) => {
      await comments.insertOne({ _id: id, replyComment: parent })
      await updateCommentReplyCountAfterChange(
        Object.assign(mock<Parameters<CollectionAfterChangeHook<Comment>>[0]>(), {
          req, operation: 'create', data: { replyComment: parent.toHexString() },
          doc: { id: id.toHexString() }, previousDoc: {},
        }),
      )
    }))
    const stored = await comments.findOne({ _id: parent })
    expect(stored?.replyCount).toBe(2)
    expect(await comments.countDocuments({})).toBe(3)
  })

  it('keeps the reply count right when replies are saved and deleted with a partial selection', async () => {
    const owner = new ObjectId()
    const company = new ObjectId()
    const parent = new ObjectId()
    const reply = new ObjectId()
    const comments = payload.db.collections.comments.collection
    await payload.db.collections.companies.collection.insertOne({
      _id: company, name: 'Replying company', createdBy: owner, _status: 'published',
    })
    const comment = {
      content: 'Fixture comment', company, createdBy: owner,
      replyPost: { relationTo: 'companies', value: company },
    }
    await comments.insertMany([
      { ...comment, _id: parent, replyCount: 1 },
      { ...comment, _id: reply, replyComment: parent },
    ])
    const update = () => payload.update({
      collection: 'comments', id: reply.toHexString(), data: { content: 'Edited reply' },
      select: { content: true },
    })
    await update()
    await update()
    expect((await comments.findOne({ _id: parent }))?.replyCount).toBe(1)
    await payload.delete({
      collection: 'comments', id: reply.toHexString(), select: { replyComment: false },
    })
    expect((await comments.findOne({ _id: parent }))?.replyCount).toBe(0)
  })
})
