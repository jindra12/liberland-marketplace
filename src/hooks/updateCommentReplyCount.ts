import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeDeleteHook,
  PayloadRequest,
} from 'payload'

import type { Comment } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'

type ReplyRequestContext = {
  deletedReplyParentIDs?: Record<string, string | null>
}

const MAX_RECOUNTS = 10

const countReplies = async (req: PayloadRequest, commentID: string): Promise<number> => {
  const { totalDocs } = await req.payload.count({
    collection: 'comments',
    overrideAccess: true,
    req,
    where: { replyComment: { equals: commentID } },
  })
  return totalDocs
}

/**
 * The stored replies are the only source of the number. Counting again after the write makes the
 * request that writes last include every reply saved by the others in the meantime.
 */
const storeReplyCount = async (
  req: PayloadRequest,
  commentID: string,
  replyCount: number,
  recountsLeft = MAX_RECOUNTS,
): Promise<void> => {
  await req.payload.db.updateOne({
    collection: 'comments',
    id: commentID,
    req,
    data: { replyCount },
    returning: false,
  })
  const latest = await countReplies(req, commentID)
  if (latest !== replyCount && recountsLeft > 0) {
    await storeReplyCount(req, commentID, latest, recountsLeft - 1)
  }
}

const recountReplies = async (
  req: PayloadRequest,
  commentIDs: (string | null)[],
): Promise<void> => {
  const ids = [...new Set(commentIDs)].filter((id) => id !== null)
  await Promise.all(ids.map(async (id) => storeReplyCount(req, id, await countReplies(req, id))))
}

/**
 * `doc` holds only the fields the caller selected, so the parents come from the saved data and the
 * previous document.
 */
export const updateCommentReplyCountAfterChange: CollectionAfterChangeHook<Comment> = async ({
  data,
  doc,
  previousDoc,
  req,
}) => {
  await recountReplies(
    req,
    [data, previousDoc].map((comment) => toStringID(comment?.replyComment)),
  )
  return doc
}

/** A deleted reply is narrowed to the caller's selection too, so its parent is read beforehand. */
export const rememberReplyParentBeforeDelete: CollectionBeforeDeleteHook = async ({
  context,
  id,
  req,
}) => {
  const reply = await req.payload.findByID({
    collection: 'comments',
    id,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
    req,
  })
  const replyContext: ReplyRequestContext = context
  replyContext.deletedReplyParentIDs = {
    ...replyContext.deletedReplyParentIDs,
    [id]: toStringID(reply?.replyComment),
  }
}

export const updateCommentReplyCountAfterDelete: CollectionAfterDeleteHook<Comment> = async ({
  context,
  doc,
  id,
  req,
}) => {
  const replyContext: ReplyRequestContext = context
  await recountReplies(req, [replyContext.deletedReplyParentIDs?.[id] ?? null])
  return doc
}
