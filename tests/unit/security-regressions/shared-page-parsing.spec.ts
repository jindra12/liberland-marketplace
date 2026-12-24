import { describe, expect, it } from 'vitest'

import { loadPublicHTML } from '@/app/api/share/html'
import { extractShareMetadataFromHTML } from '@/app/api/share/utils'

const pageURL = 'https://news.example/article'
const head = '<html><head><title>Fixture</title></head><body>'

const longestTurn = async (run: () => Promise<object>): Promise<number> => {
  const observed = { last: performance.now(), longest: 0 }
  const timer = setInterval(() => {
    observed.longest = Math.max(observed.longest, performance.now() - observed.last)
    observed.last = performance.now()
  }, 5)
  await run()
  observed.longest = Math.max(observed.longest, performance.now() - observed.last)
  clearInterval(timer)
  return observed.longest
}

describe('Shared page parsing', () => {
  it('reads an ordinary page the same way whatever its length', async () => {
    const filler = '<div class="card"><p>Short teaser.</p><img src="/a.png"></div>'.repeat(5000)
    const metadata = await extractShareMetadataFromHTML({
      html: `${head}${filler}<div><p>The  longest <b>paragraph</b> of the whole page wins.</p></div></body></html>`,
      pageURL,
    })
    expect(metadata).toMatchObject({
      title: 'Fixture',
      description: 'The longest paragraph of the whole page wins.',
      imageURL: 'https://news.example/a.png',
    })
  })

  it('keeps the start of a page whose markup never closes', async () => {
    const $ = await loadPublicHTML(`${head}<p>Intro</p>${'<div>'.repeat(100_000)}`)
    expect($('title').text()).toBe('Fixture')
    expect($('p').first().text()).toBe('Intro')
    expect($('div').length).toBeLessThan(5000)
  })

  it('keeps answering other requests while it reads a page of nested paragraphs', async () => {
    const html = `${head}${'<p><object>'.repeat(200)}${'word '.repeat(350_000)}`
    const blockedMs = await longestTurn(() => extractShareMetadataFromHTML({ html, pageURL }))
    expect(blockedMs).toBeLessThan(1000)
  })
})
