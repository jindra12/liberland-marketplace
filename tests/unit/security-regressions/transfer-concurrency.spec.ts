import { describe, expect, it } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
import { Media } from '@/collections/Media'
import { createConcurrencyLimit } from '@/security/concurrency/utils'
import { MEDIA_UPLOADS_PER_HOUR } from '@/security/constants'

const settle = () => new Promise((resolve) => setImmediate(resolve))

const createTasks = () => {
  const started: string[] = []
  const finish: Record<string, () => void> = {}
  const run = (name: string) => () => {
    started.push(name)
    return new Promise<string>((resolve) => {
      finish[name] = () => resolve(name)
    })
  }
  return { finish, run, started }
}

describe('Simultaneous transfers', () => {
  it('starts waiting work as soon as a turn is free, without letting one caller take every turn', async () => {
    const limited = createConcurrencyLimit({ running: 3, runningPerCaller: 2, waitingPerCaller: 5 })
    const { finish, run, started } = createTasks()
    const first = limited('a', run('a1'))
    const rest = [limited('a', run('a2')), limited('a', run('a3')), limited('b', run('b1')), limited('b', run('b2'))]
    await settle()
    expect(started).toEqual(['a1', 'a2', 'b1'])
    finish.a1()
    expect(await first).toBe('a1')
    await settle()
    expect(started).toEqual(['a1', 'a2', 'b1', 'a3'])
    finish.a2()
    await settle()
    expect(started).toEqual(['a1', 'a2', 'b1', 'a3', 'b2'])
    finish.a3()
    finish.b1()
    finish.b2()
    expect(await Promise.all(rest)).toEqual(['a2', 'a3', 'b1', 'b2'])
  })

  it('gives the next turn to the caller with the least work in progress', async () => {
    const limited = createConcurrencyLimit({ running: 2, runningPerCaller: 2, waitingPerCaller: 5 })
    const { finish, run, started } = createTasks()
    const work = [limited('a', run('a1')), limited('a', run('a2')), limited('a', run('a3')), limited('b', run('b1'))]
    await settle()
    finish.a1()
    await settle()
    expect(started).toEqual(['a1', 'a2', 'b1'])
    finish.a2()
    await settle()
    finish.a3()
    finish.b1()
    await Promise.all(work)
  })

  it('frees the turn of work that fails', async () => {
    const limited = createConcurrencyLimit({ running: 1, runningPerCaller: 1, waitingPerCaller: 1 })
    await expect(limited('a', () => Promise.reject(new Error('fixture')))).rejects.toThrow('fixture')
    await expect(limited('a', async () => 'next')).resolves.toBe('next')
  })

  it('tells a caller with too much waiting work to retry later', async () => {
    const limited = createConcurrencyLimit({ running: 1, runningPerCaller: 1, waitingPerCaller: 1 })
    const { finish, run } = createTasks()
    const work = [limited('a', run('a1')), limited('a', run('a2'))]
    await expect(limited('a', run('a3'))).rejects.toMatchObject({ status: 429 })
    await settle()
    finish.a1()
    await settle()
    finish.a2()
    expect(await Promise.all(work)).toEqual(['a1', 'a2'])
  })
})

describe('Media uploads per account', () => {
  const upload = async (user: { bot?: boolean; id: string; role: string[] }) => {
    const req = mockDeep<PayloadRequest>()
    Object.assign(req, { user })
    const hook = Media.hooks?.beforeOperation?.[0]
    if (!hook) {
      throw new Error('Media has no upload limit.')
    }
    return hook(Object.assign(mockDeep<Parameters<typeof hook>[0]>(), { args: {}, operation: 'create' as const, req }))
  }

  it('limits an ordinary account by the hour and leaves administrators and the bot alone', async () => {
    const seller = { id: 'seller', role: ['user'] }
    await Promise.all(Array.from({ length: MEDIA_UPLOADS_PER_HOUR }, () => upload(seller)))
    await expect(upload(seller)).rejects.toMatchObject({ status: 429 })
    await expect(upload({ id: 'other', role: ['user'] })).resolves.toEqual({})
    const unlimited = [{ id: 'admin', role: ['admin'] }, { bot: true, id: 'bot', role: ['user'] }]
    await Promise.all(
      unlimited.flatMap((user) => Array.from({ length: MEDIA_UPLOADS_PER_HOUR + 1 }, () => upload(user))),
    )
  })
})
