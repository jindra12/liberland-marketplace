import type { PayloadRequest } from 'payload'

export const getAdminNotificationEmails = async ({
  req,
}: {
  req: PayloadRequest
}): Promise<string[]> => {
  const result = await req.payload.find({
    collection: 'users',
    depth: 0,
    overrideAccess: true,
    pagination: false,
    req,
    select: {
      email: true,
    },
    where: { role: { in: ['admin'] } },
  })

  const emails = result.docs
    .map((user) => user.email)
    .filter((email): email is string => Boolean(email))

  if (emails.length === 0) {
    req.payload.logger.error('No administrator has an email address for moderation notices.')
  }

  return emails
}
