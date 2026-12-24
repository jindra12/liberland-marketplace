import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PaginatedDocs, PayloadRequest } from 'payload'

import { getAdminNotificationEmails } from '@/hooks/adminNotificationEmails'
import type { User } from '@/payload-types'

/** Answers a users query the way the database does: newest first, after the role filter and the limit. */
const mockUsers = (req: ReturnType<typeof mockDeep<PayloadRequest>>, users: Partial<User>[]) => {
  req.payload.find.mockImplementation(async (args) => {
    const role = args.where?.role
    const wanted = role && !Array.isArray(role) && Array.isArray(role.in) ? role.in : null
    const matching = users.filter(
      (user) => !wanted || user.role?.some((value) => wanted.includes(value)),
    )
    return mock<PaginatedDocs<User>>({
      docs: (args.limit ? matching.slice(0, args.limit) : matching).map((user) => mock<User>(user)),
    })
  })
}

describe('Administrator notifications', () => {
  it('reaches an administrator whose account is older than a thousand others', async () => {
    const req = mockDeep<PayloadRequest>()
    mockUsers(req, [
      ...Array.from({ length: 1500 }, (_, index) => ({
        email: `member-${index}@example.test`,
        role: ['user' as const],
      })),
      { email: 'admin@example.test', role: ['admin'] },
    ])
    expect(await getAdminNotificationEmails({ req })).toEqual(['admin@example.test'])
  })

  it('logs an error when nobody can be told', async () => {
    const req = mockDeep<PayloadRequest>()
    mockUsers(req, [])
    expect(await getAdminNotificationEmails({ req })).toEqual([])
    expect(req.payload.logger.error).toHaveBeenCalled()
  })
})
