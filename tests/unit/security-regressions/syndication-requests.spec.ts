import type { CollectionBeforeOperationHook, CollectionBeforeValidateHook } from 'payload'
import { describe, expect, it } from 'vitest'
import { mock } from 'vitest-mock-extended'

import { Syndications } from '@/collections/Syndications'
import { limitSyndicationRequests } from '@/hooks/limitSyndicationRequests'
import type { Syndication, User } from '@/payload-types'

type OperationArgs = Parameters<CollectionBeforeOperationHook>[0]
type ValidateArgs = Parameters<CollectionBeforeValidateHook<Syndication>>[0]

const createRequest = (address: string, isAdmin = false) =>
  Object.assign(mock<OperationArgs['req']>(), {
    headers: new Headers({ 'x-real-ip': address }),
    user: isAdmin
      ? mock<User & { collection: 'users' }>({ id: 'owner', role: ['admin'], collection: 'users' })
      : null,
  })

const submit = async (address: string, isAdmin?: boolean) =>
  limitSyndicationRequests(
    Object.assign(mock<Extract<OperationArgs, { operation: 'create' }>>(), {
      operation: 'create' as const,
      overrideAccess: false,
      req: createRequest(address, isAdmin),
    }),
  )

const submitTimes = async (count: number, address: string, isAdmin?: boolean) =>
  Array.from({ length: count }).reduce<Promise<void>>(async (previous) => {
    await previous
    await submit(address, isAdmin)
  }, Promise.resolve())

const validate = async (description: string, isAdmin?: boolean) => {
  const [hook] = Syndications.hooks?.beforeValidate ?? []
  return hook?.(
    Object.assign(mock<ValidateArgs>(), {
      data: { description, name: 'Harbour Market', url: 'https://market.example' },
      operation: 'create' as const,
      req: createRequest('192.0.2.1', isAdmin),
    }),
  )
}

describe('Marketplace syndication requests', () => {
  it('are counted per caller, except for administrators', async () => {
    expect(Syndications.hooks?.beforeOperation ?? []).toContain(limitSyndicationRequests)
    await submitTimes(20, '192.0.2.10')

    await expect(submit('192.0.2.10')).rejects.toMatchObject({ status: 429 })
    await expect(submit('192.0.2.11')).resolves.toBeUndefined()
    await expect(submitTimes(25, '192.0.2.10', true)).resolves.toBeUndefined()
  })

  it('carry a description of up to 5000 characters and wait for review', async () => {
    await expect(validate('a'.repeat(5000))).resolves.toMatchObject({
      _status: 'draft',
      autoEnable: false,
    })
    await expect(validate('a'.repeat(5001))).rejects.toMatchObject({
      data: { errors: [{ path: 'description' }] },
      status: 400,
    })
    await expect(validate('a'.repeat(5001), true)).resolves.not.toHaveProperty('autoEnable')
  })
})
