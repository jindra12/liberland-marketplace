import { describe, expect, it } from 'vitest'
import { buildMediaFilename, getMcpImageType } from '@/mcp/utils'

describe('MCP media helpers', () => {
  it.each([
    { format: 'jpeg' as const, mimeType: 'image/jpeg', extension: 'jpg' },
    { format: 'png' as const, mimeType: 'image/png', extension: 'png' },
    { format: 'webp' as const, mimeType: 'image/webp', extension: 'webp' },
    { format: 'gif' as const, mimeType: 'image/gif', extension: 'gif' },
    { format: 'svg' as const, mimeType: 'image/svg+xml', extension: 'svg' },
  ])('maps the $format format to $mimeType', (scenario) => {
    expect(getMcpImageType({ format: scenario.format })).toMatchObject({
      extension: scenario.extension,
      mimeType: scenario.mimeType,
    })
  })

  it('reads AVIF from HEIF with AV1 compression and refuses other HEIF, TIFF and JPEG 2000', () => {
    expect(getMcpImageType({ format: 'heif', compression: 'av1' })?.mimeType).toBe('image/avif')
    expect(getMcpImageType({ format: 'heif', compression: 'hevc' })).toBeUndefined()
    expect(getMcpImageType({ format: 'tiff' })).toBeUndefined()
    expect(getMcpImageType({ format: 'jp2' })).toBeUndefined()
  })

  it.each([
    { source: 'atlas logo.webp', extension: 'png', expected: 'atlas-logo.png' },
    { source: '/images/floorplan_deck-2.jpeg', extension: 'jpg', expected: 'floorplan_deck-2.jpg' },
    { source: 'C:\\photos\\..\\boat.final.gif', extension: 'gif', expected: 'boat-final.gif' },
    { source: '/', extension: 'svg', expected: 'image.svg' },
    { source: '%%%.png', extension: 'png', expected: 'image.png' },
    { source: `${'a'.repeat(200)}.png`, extension: 'png', expected: `${'a'.repeat(80)}.png` },
  ])('names $source as $expected', (scenario) => {
    expect(buildMediaFilename(scenario.source, scenario.extension)).toBe(scenario.expected)
  })
})
