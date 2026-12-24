import { describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeDeleteHook,
  PayloadRequest,
} from 'payload'

import {
  rememberReplyParentBeforeDelete,
  updateCommentReplyCountAfterChange,
  updateCommentReplyCountAfterDelete,
} from '@/hooks/updateCommentReplyCount'
import type { Comment } from '@/payload-types'

type StoredComment = Pick<Comment, 'id' | 'replyCount'> & { replyComment?: string | null }

/** Holds comments the way the database does, including in-place increments of the stored number. */
const createCommentStore = (comments: StoredComment[]) => {
  const req = mockDeep<PayloadRequest>()
  const store = { comments }
  const find = (id: number | string | undefined) =>
    store.comments.find((comment) => comment.id === id)
  req.context = {}
  req.payload.count.mockImplementation(async (args) => {
    const parent = args.where?.replyComment
    return {
      totalDocs: store.comments.filter(
        (comment) => parent && !Array.isArray(parent) && comment.replyComment === parent.equals,
      ).length,
    }
  })
  req.payload.findByID.mockImplementation(async (args) => mock<Comment>(find(String(args.id))))
  const write = async (args: Parameters<PayloadRequest['payload']['db']['updateOne']>[0]) => {
    const comment = find(args.id)
    const { replyCount } = args.data
    if (comment && typeof replyCount === 'number') {
      comment.replyCount = replyCount
    }
    if (comment && replyCount && typeof replyCount === 'object' && '$inc' in replyCount) {
      comment.replyCount = (comment.replyCount ?? 0) + Number(replyCount.$inc)
    }
    return mock<Document>()
  }
  req.payload.db.updateOne.mockImplementation(write)
  return { req, find, store, write }
}

const saveReply = (
  req: PayloadRequest,
  change: { before?: string | null; after: string | null; doc?: Partial<Comment> },
) =>
  updateCommentReplyCountAfterChange(
    Object.assign(mock<Parameters<CollectionAfterChangeHook<Comment>>[0]>(), {
      req,
      context: req.context,
      operation: change.before === undefined ? ('create' as const) : ('update' as const),
      data: { replyComment: change.after },
      doc: change.doc ?? { id: 'reply', replyComment: change.after },
      previousDoc: change.before === undefined ? {} : { id: 'reply', replyComment: change.before },
    }),
  )

describe('Comment reply counts', () => {
  it('does not change when a reply is saved with a partial field selection', async () => {
    const { req, find } = createCommentStore([
      { id: 'parent', replyCount: 1 },
      { id: 'reply', replyComment: 'parent' },
    ])
    const save = () =>
      saveReply(req, { before: 'parent', after: 'parent', doc: { id: 'reply', content: 'Same' } })
    await save()
    await save()
    expect(find('parent')?.replyCount).toBe(1)
  })

  it('follows the stored replies when several requests move the same reply', async () => {
    const { req, find } = createCommentStore([
      { id: 'first', replyCount: 1 },
      { id: 'second', replyCount: 0 },
      { id: 'reply', replyComment: 'second' },
    ])
    await Promise.all(
      Array.from({ length: 5 }, () => saveReply(req, { before: 'first', after: 'second' })),
    )
    expect(find('first')?.replyCount).toBe(0)
    expect(find('second')?.replyCount).toBe(1)
  })

  it('includes a reply that is saved while another request stores its count', async () => {
    const { req, find, store, write } = createCommentStore([
      { id: 'parent', replyCount: 0 },
      { id: 'reply', replyComment: 'parent' },
    ])
    const release = vi.fn<() => void>()
    const gate = new Promise<void>((resolve) => release.mockImplementation(resolve))
    req.payload.db.updateOne.mockImplementationOnce(async (args) => {
      await gate
      return write(args)
    })
    const slow = saveReply(req, { after: 'parent' })
    await vi.waitFor(() => expect(req.payload.db.updateOne).toHaveBeenCalled())
    store.comments = [...store.comments, { id: 'later', replyComment: 'parent' }]
    await saveReply(req, { after: 'parent' })
    release()
    await slow
    expect(find('parent')?.replyCount).toBe(2)
  })

  it('drops by one when a reply is deleted with a partial field selection', async () => {
    const { req, find, store } = createCommentStore([
      { id: 'parent', replyCount: 2 },
      { id: 'reply', replyComment: 'parent' },
      { id: 'other', replyComment: 'parent' },
    ])
    await rememberReplyParentBeforeDelete(
      Object.assign(mock<Parameters<CollectionBeforeDeleteHook>[0]>(), {
        req,
        context: req.context,
        id: 'reply',
      }),
    )
    store.comments = store.comments.filter((comment) => comment.id !== 'reply')
    await updateCommentReplyCountAfterDelete(
      Object.assign(mock<Parameters<CollectionAfterDeleteHook<Comment>>[0]>(), {
        req,
        context: req.context,
        id: 'reply',
        doc: { id: 'reply', content: 'Deleted' },
      }),
    )
    expect(find('parent')?.replyCount).toBe(1)
  })
})
