import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { graphql } from 'graphql'
import type { PayloadRequest } from 'payload'
import type { Startup, User } from '@/payload-types'
import { ventureMembershipField } from '@/fields/ventureMembershipField'
import { validateInvolvedUsers } from '@/hooks/validateInvolvedUsers'
import { createMembershipSchema } from './membership/utils'

type MembershipHookArgs = Parameters<typeof validateInvolvedUsers>[0]

const createVenture = (
  involvedUsers: unknown,
  user: { id: string; role: Array<'admin' | 'user'> } | null,
) =>
  validateInvolvedUsers(
    mock<MembershipHookArgs>({
      data: { title: 'Venture', involvedUsers },
      operation: 'create',
      originalDoc: undefined,
      req: { user },
    }),
  )

describe('Venture membership boundaries', () => {
  it.each(['joinStartup', 'leaveStartup'])(
    '%s cannot read or mutate a venture hidden from the caller',
    async (operation) => {
      const req = mockDeep<PayloadRequest>()
      req.user = mock<User & { collection: 'users' }>({
        id: 'mallory',
        role: ['user'],
        collection: 'users',
      })
      const venture = Object.assign(mock<Startup>(), {
        id: 'private',
        name: 'Confidential venture',
        involvedUsers: operation === 'leaveStartup' ? ['mallory'] : [],
      })
      req.payload.findByID.mockImplementation(async (options) => {
        if (!options.overrideAccess) {
          throw new Error('This venture is not readable by the caller')
        }
        return venture
      })
      req.payload.update.mockResolvedValue(venture)
      const result = await graphql({
        schema: createMembershipSchema(),
        source: `mutation { ${operation}(id: "private") { startup { id name } } }`,
        contextValue: { req },
      })
      expect({
        denied: Boolean(result.errors),
        writes: req.payload.update.mock.calls.length,
      }).toEqual({ denied: true, writes: 0 })
    },
  )

  it.each([[['someone-else']], [['creator', 'someone-else']], [[{ id: 'someone-else' }]]])(
    'does not create a venture with other people as members: %j',
    (involvedUsers) => {
      expect(() => createVenture(involvedUsers, { id: 'creator', role: ['user'] })).toThrow(
        'Other people can join it themselves',
      )
    },
  )

  it.each([[undefined], [null], [[]], [['creator']]])(
    'creates a venture with no members or with its creator: %j',
    (involvedUsers) => {
      const data = createVenture(involvedUsers, { id: 'creator', role: ['user'] })
      expect(data).toMatchObject({ title: 'Venture' })
    },
  )

  it('lets administrators and server code create a venture with members', () => {
    expect(createVenture(['member'], { id: 'admin', role: ['admin'] })).toBeDefined()
    expect(createVenture(['member'], null)).toBeDefined()
  })

  it('copies a venture without its members', async () => {
    const field = ventureMembershipField()
    const hooks = 'hooks' in field ? field.hooks?.beforeDuplicate : undefined
    expect(await hooks?.[0](mock())).toEqual([])
  })
})
