import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { CollectionBeforeOperationHook, FieldAccess, Where } from 'payload'

import { Media } from '@/collections/Media'
import { limitMediaListing } from '@/hooks/limitMediaListing'
import type { User } from '@/payload-types'

type HookArgs = Parameters<CollectionBeforeOperationHook>[0]
type Role = 'admin' | 'user'

const createUser = (id: string, role: Role = 'user') =>
  mock<User & { collection: 'users' }>({ id, role: [role], collection: 'users' })

const list = async (
  where: Where | undefined,
  user: HookArgs['req']['user'],
  options: { id?: string; operation?: 'count' | 'read'; overrideAccess?: boolean } = {},
) => {
  const { id, operation = 'read', overrideAccess } = options
  const req = mock<HookArgs['req']>()
  Object.assign(req, { user })
  return limitMediaListing(
    Object.assign(mock<Extract<HookArgs, { operation: 'read' }>>(), {
      args: { id, where },
      operation,
      overrideAccess,
      req,
    }),
  )
}

describe('Browsing the media library', () => {
  it('runs before every media operation', () => {
    expect(Media.hooks?.beforeOperation ?? []).toContain(limitMediaListing)
  })

  it.each(['read', 'count'] as const)('asks visitors to sign in for a %s', async (operation) => {
    await expect(list(undefined, null, { operation })).rejects.toMatchObject({ status: 403 })
    await expect(
      list({ or: [{ id: { equals: 'media-1' } }, { alt: { exists: true } }] }, null, { operation }),
    ).rejects.toThrow('Sign in to list your own uploads.')
  })

  it('shows people their own uploads', async () => {
    const where = { alt: { like: 'boat' } }
    expect(await list(where, createUser('seller'))).toMatchObject({
      where: { and: [where, { createdBy: { equals: 'seller' } }] },
    })
  })

  it('leaves the images of listings, single images, administrators and server code alone', async () => {
    const listed = { id: { in: ['media-1', 'media-2'] } }
    expect(await list(listed, null)).toBeUndefined()
    expect(await list({ and: [listed] }, null, { overrideAccess: false })).toBeUndefined()
    expect(await list(undefined, null, { id: 'media-1' })).toBeUndefined()
    expect(await list(undefined, createUser('owner', 'admin'))).toBeUndefined()
    expect(await list(undefined, null, { overrideAccess: true })).toBeUndefined()
  })

  it('names the uploader to the uploader and administrators only', async () => {
    const field = Media.fields.find((entry) => 'name' in entry && entry.name === 'createdBy')
    const read = field && 'access' in field ? field.access?.read : undefined
    if (!read) {
      throw new Error('Missing read access on the uploader')
    }
    const canRead = async (user: HookArgs['req']['user']) => {
      const req = mockDeep<Parameters<FieldAccess>[0]['req']>()
      req.user = user
      return read({ doc: { id: 'media-1', createdBy: 'seller' }, req })
    }
    expect(await canRead(null)).toBe(false)
    expect(await canRead(createUser('neighbour'))).toBe(false)
    expect(await canRead(createUser('seller'))).toBe(true)
    expect(await canRead(createUser('owner', 'admin'))).toBe(true)
  })
})
