import { describe, expect, it } from 'vitest'
import { mock } from 'vitest-mock-extended'
import sharp from 'sharp'
import type { CollectionBeforeOperationHook } from 'payload'

import { Media } from '@/collections/Media'
import { prepareMediaFile } from '@/hooks/prepareMediaFile'
import {
  MEDIA_DAILY_MEGABYTES,
  MEDIA_FILE_REQUIRED_MESSAGE,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_MEGABYTES,
  MEDIA_MIME_TYPES,
  MEDIA_TOO_LARGE_MESSAGE,
} from '@/media/constants'
import type { User } from '@/payload-types'

import nextConfig from '../../../next.config.mjs'

type HookArgs = Parameters<CollectionBeforeOperationHook>[0]

const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"><rect width="8" height="4"/></svg>'

const createPhoto = () =>
  sharp({ create: { width: 4, height: 3, channels: 3, background: 'red' } })

const upload = async (
  file: { data: Buffer; mimetype: string; name: string } | null,
  options: { duplicateFromID?: string; id?: string; signedIn?: boolean } = {},
) => {
  const { duplicateFromID, id = 'seller', signedIn = true } = options
  const req = mock<HookArgs['req']>()
  Object.assign(req, {
    file: file ? { ...file, size: file.data.byteLength } : undefined,
    user: signedIn
      ? mock<User & { collection: 'users' }>({
          id,
          role: ['user'],
          bot: false,
          collection: 'users',
        })
      : null,
  })
  await prepareMediaFile(
    Object.assign(mock<Extract<HookArgs, { operation: 'create' }>>(), {
      args: { duplicateFromID },
      overrideAccess: false,
      operation: 'create' as const,
      req,
    }),
  )
  return req.file
}

describe('Media files', () => {
  it('are checked before every media operation and limited to picture formats', () => {
    expect(Media.hooks?.beforeOperation ?? []).toContain(prepareMediaFile)
    expect(Media.upload).toMatchObject({ mimeTypes: MEDIA_MIME_TYPES })
    expect(MEDIA_MIME_TYPES).not.toContain('image/svg+xml')
  })

  it('take their type and extension from the content', async () => {
    const data = await createPhoto().jpeg().toBuffer()
    expect(await upload({ data, mimetype: 'text/plain', name: 'My photo.txt' })).toMatchObject({
      data,
      mimetype: 'image/jpeg',
      name: 'My photo.jpg',
      size: data.byteLength,
    })
  })

  it.each(['png', 'webp', 'gif', 'avif'] as const)('keep %s images as they are', async (format) => {
    const data = await createPhoto().toFormat(format).toBuffer()
    const file = await upload({ data, mimetype: `image/${format}`, name: `photo.${format}` })
    expect(file).toMatchObject({ data, mimetype: `image/${format}`, name: `photo.${format}` })
  })

  it('store an SVG drawing as PNG', async () => {
    const file = await upload({
      data: Buffer.from(DRAWING),
      mimetype: 'image/svg+xml',
      name: 'logo.svg',
    })
    expect(file).toMatchObject({ mimetype: 'image/png', name: 'logo.png' })
    expect(await sharp(file?.data).metadata()).toMatchObject({
      format: 'png',
      height: 512,
      width: 1024,
    })
  })

  it('refuse other content with a hint', async () => {
    await expect(
      upload({ data: Buffer.from('<note/>'), mimetype: 'image/png', name: 'photo.png' }),
    ).rejects.toThrow('Upload a JPEG, PNG, WebP, GIF, AVIF or SVG image.')
    await expect(upload(null)).rejects.toThrow(MEDIA_FILE_REQUIRED_MESSAGE)
  })

  it('are refused above the size and pixel limits', async () => {
    const large = Buffer.alloc(MEDIA_MAX_BYTES + 1)
    await expect(
      upload({ data: large, mimetype: 'image/png', name: 'photo.png' }),
    ).rejects.toMatchObject({ message: MEDIA_TOO_LARGE_MESSAGE, status: 413 })

    const wide = await sharp({
      create: { width: 16000, height: 8000, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer()
    await expect(
      upload({ data: wide, mimetype: 'image/png', name: 'photo.png' }),
    ).rejects.toThrow('up to 120 megapixels')
  })

  it('are counted against a daily allowance for each account', async () => {
    const data = Buffer.concat([await createPhoto().png().toBuffer(), Buffer.alloc(MEDIA_MAX_BYTES)])
    const file = {
      data: data.subarray(0, MEDIA_MAX_BYTES),
      mimetype: 'image/png',
      name: 'photo.png',
    }
    const uploads = MEDIA_DAILY_MEGABYTES / MEDIA_MAX_MEGABYTES
    await Array.from({ length: uploads }).reduce<Promise<void>>(async (previous) => {
      await previous
      await upload(file, { id: 'collector' })
    }, Promise.resolve())

    await expect(upload(file, { id: 'collector' })).rejects.toMatchObject({ status: 429 })
    await expect(upload(file, { id: 'neighbour' })).resolves.toMatchObject({ name: 'photo.png' })
  })

  it('leave visitors to the access rules and copies to Payload', async () => {
    const file = { data: Buffer.from('<note/>'), mimetype: 'image/png', name: 'photo.png' }
    await expect(upload(file, { signedIn: false })).resolves.toMatchObject(file)
    await expect(upload(null, { duplicateFromID: 'media-1' })).resolves.toBeUndefined()
  })

  it('are served as plain pictures', async () => {
    const rules = (await nextConfig.headers?.()) ?? []
    const sources = ['/media/:path*', '/api/media/file/:path*']
    expect(sources.map((source) => rules.find((rule) => rule.source === source)?.headers)).toEqual(
      sources.map(() => [
        {
          key: 'Content-Security-Policy',
          value: expect.stringMatching(/^default-src 'none';.*sandbox$/),
        },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ]),
    )
  })
})
