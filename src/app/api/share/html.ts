import { setImmediate as nextTurn } from 'node:timers/promises'
import type { Writable } from 'node:stream'
import { stringStream, type CheerioAPI } from 'cheerio'

/** Small enough that reading one slice never holds up other requests. */
const SLICE_LENGTH = 4096
/** Real pages stay well under a hundred open elements. */
const MAX_OPEN_ELEMENTS = 256
/** Opening and closing tags together; a long article has a few thousand. */
const MAX_TAGS = 60_000
const MAX_PARSE_MS = 2000

type ParserStream = Writable & { parser: { openElements: { stackTop: number } } }

/** Cheerio returns parse5's stream, whose parser reports the elements still open. */
const isParserStream = (stream: Writable): stream is ParserStream => 'parser' in stream

const countOpenElements = (stream: Writable): number =>
  isParserStream(stream) ? stream.parser.openElements.stackTop + 1 : 0

const writeSlices = async (stream: Writable, html: string): Promise<void> => {
  const progress = { parseMs: 0, tags: 0 }
  await Array.from({ length: Math.ceil(html.length / SLICE_LENGTH) }).reduce<Promise<void>>(
    async (previous, _, index) => {
      await previous
      if (
        progress.parseMs > MAX_PARSE_MS ||
        progress.tags > MAX_TAGS ||
        countOpenElements(stream) > MAX_OPEN_ELEMENTS
      ) {
        return
      }
      const slice = html.slice(index * SLICE_LENGTH, (index + 1) * SLICE_LENGTH)
      const startedAt = performance.now()
      stream.write(slice)
      progress.parseMs += performance.now() - startedAt
      progress.tags += slice.split('<').length - 1
      await nextTurn()
    },
    Promise.resolve(),
  )
  stream.end()
}

/**
 * Parses a downloaded page slice by slice, giving other requests a turn in between. A page that nests too deeply,
 * has too many tags or takes too long is cut off there, which keeps its head and everything read so far.
 */
export const loadPublicHTML = (html: string): Promise<CheerioAPI> =>
  new Promise((resolve, reject) => {
    const stream = stringStream({}, (error, $) => (error ? reject(error) : resolve($)))
    writeSlices(stream, html).catch(reject)
  })
