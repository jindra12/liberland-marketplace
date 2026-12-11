import { describe, expect, it } from 'vitest'

import { readClaimToken, signClaimToken } from '@/companyListings/claimToken'
import { extractSiteDetails, pickSiteName } from '@/companyListings/draft'
import {
  buildClaimConfirmURL,
  escapeHTML,
  formatWebsite,
  isSameWebsite,
  nameFromHost,
  normalizeWebsite,
  truncateText,
} from '@/companyListings/utils'

const page = (head: string, body = ''): string => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`

const claim = {
  address: 'hello@acme-bakery.com',
  claimantID: 'user-1',
  companyID: 'company-1',
  expiresAt: Date.UTC(2026, 11, 12),
  previousOwnerID: 'admin-1',
}

describe('company listings from a website', () => {
  it('accepts the website forms owners and assistants type', () => {
    expect(formatWebsite(normalizeWebsite('www.acme-bakery.com')!)).toBe('https://www.acme-bakery.com')
    expect(formatWebsite(normalizeWebsite(' https://Acme-Bakery.com/shop/?utm=1#top ')!)).toBe('https://acme-bakery.com/shop')
    expect(formatWebsite(normalizeWebsite('http://acme.com/')!)).toBe('http://acme.com')
    expect(normalizeWebsite('acme')).toBeNull()
    expect(normalizeWebsite('ftp://acme.com')).toBeNull()
    expect(normalizeWebsite('javascript:alert(1)')).toBeNull()
    expect(normalizeWebsite('https://user:secret@acme.com')).toBeNull()
    expect(normalizeWebsite('')).toBeNull()
  })

  it('matches a listing by its website, but only the exact page on shared hosts', () => {
    expect(isSameWebsite('https://www.atlas.yachts/', 'atlas.yachts')).toBe(true)
    expect(isSameWebsite('atlas.yachts/models', 'https://atlas.yachts')).toBe(true)
    expect(isSameWebsite('atlas.yachts/models', 'atlas.yachts/blog')).toBe(false)
    expect(isSameWebsite('newsletter.atlas.yachts', 'atlas.yachts')).toBe(false)
    expect(isSameWebsite('facebook.com/acmebakery', 'https://www.facebook.com/AcmeBakery/')).toBe(true)
    expect(isSameWebsite('facebook.com/acmebakery', 'facebook.com')).toBe(false)
    expect(isSameWebsite('facebook.com/acmebakery', 'facebook.com/otherbakery')).toBe(false)
  })

  it('names a business from its address and cuts long text at a sentence end', () => {
    expect(nameFromHost('www.acme-bakery.co.uk')).toBe('Acme Bakery')
    expect(truncateText('First sentence here. Second one is long.', 30)).toBe('First sentence here.')
    expect(truncateText('One. Two three four five.', 12)).toBe('One. Two…')
    expect(truncateText('Short.', 12)).toBe('Short.')
    expect(truncateText('averyveryverylongwordwithoutspaces', 10)).toBe('averyveryv…')
  })

  it('picks the business name out of a page title', () => {
    expect(pickSiteName('Home | Acme Bakery - Fresh bread daily', 'acmebakery.com')).toBe('Acme Bakery')
    expect(pickSiteName('Welcome – Sunrise Yoga', 'example.org')).toBe('Sunrise Yoga')
    expect(pickSiteName('Fresh bread daily | Acme Bakery', 'www.acme-bakery.com')).toBe('Acme Bakery')
    expect(pickSiteName('Home', 'acme.com')).toBeNull()
  })

  it('prefers the JSON-LD organization for name, description, logo and contacts', () => {
    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', name: 'Acme Website' },
        {
          '@type': ['Organization', 'Bakery'],
          name: 'Acme Bakery',
          description: 'Sourdough   and pastries baked every morning.',
          logo: { '@type': 'ImageObject', url: '/logo.png' },
          contactPoint: [{ '@type': 'ContactPoint', email: 'orders@acme-bakery.com', telephone: '+1 555 0100' }],
        },
      ],
    }
    const details = extractSiteDetails({
      html: page(
        `<title>Home | Something else</title><meta property="og:image" content="/social.jpg"><script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`,
        '<a href="mailto:agency@webstudio.example">Site by Web Studio</a>',
      ),
      pageURL: 'https://acme-bakery.com/en/',
    })
    expect(details).toEqual({
      description: 'Sourdough and pastries baked every morning.',
      email: 'orders@acme-bakery.com',
      imageUrl: 'https://acme-bakery.com/logo.png',
      name: 'Acme Bakery',
      phone: '+1 555 0100',
    })
  })

  it('finds a local business by its address even when its type is a specific trade', () => {
    const jsonLd = { '@type': 'Dentist', name: 'Bright Smile', address: { streetAddress: '1 Main St' } }
    const details = extractSiteDetails({
      html: page(`<script type="application/ld+json">${JSON.stringify(jsonLd)}</script><script type="application/ld+json">{not json</script>`),
      pageURL: 'https://brightsmile.example',
    })
    expect(details.name).toBe('Bright Smile')
  })

  it('falls back to meta tags, the title, links and icons', () => {
    const details = extractSiteDetails({
      html: page(
        '<title>Home | Sunrise Yoga</title><meta name="description" content="Classes for every level."><link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" sizes="120x120" href="/small.png"><link rel="apple-touch-icon" sizes="180x180" href="/large.png">',
        '<a href="mailto:studio@gmail.com">Mail</a><a href="mailto:hello@sunriseyoga.example?subject=Hi">Hello</a><a href="tel:+421%20905%20123%20456">Call</a>',
      ),
      pageURL: 'https://www.sunriseyoga.example',
    })
    expect(details).toEqual({
      description: 'Classes for every level.',
      email: 'hello@sunriseyoga.example',
      imageUrl: 'https://www.sunriseyoga.example/large.png',
      name: 'Sunrise Yoga',
      phone: '+421 905 123 456',
    })
  })

  it('uses the longest paragraph and the address when a page has no metadata, and skips .ico logos', () => {
    const details = extractSiteDetails({
      html: page(
        '<link rel="shortcut icon" href="/favicon.ico">',
        '<p>Cookies</p><p>We repair bicycles of every kind and sell parts from local makers.</p>',
      ),
      pageURL: 'https://bike-fix.example',
    })
    expect(details).toEqual({
      description: 'We repair bicycles of every kind and sell parts from local makers.',
      email: null,
      imageUrl: null,
      name: 'Bike Fix',
      phone: null,
    })
  })

  it('ignores image and contact values that are not web addresses or real contacts', () => {
    const details = extractSiteDetails({
      html: page(
        '<title>Acme</title><meta property="og:image" content="data:image/png;base64,AAAA">',
        '<a href="mailto:not-an-email">x</a><a href="tel:call-us">y</a>',
      ),
      pageURL: 'https://acme.example',
    })
    expect(details.imageUrl).toBeNull()
    expect(details.email).toBeNull()
    expect(details.phone).toBeNull()
  })

  it('signs claim links and refuses tampered, expired or foreign ones', () => {
    const token = signClaimToken(claim, 'secret-a')
    expect(readClaimToken(token, 'secret-a', Date.UTC(2026, 11, 11))).toEqual(claim)
    expect(readClaimToken(token, 'secret-b', Date.UTC(2026, 11, 11))).toBeNull()
    expect(readClaimToken(token, 'secret-a', Date.UTC(2026, 11, 13))).toBeNull()
    const [body, signature] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ ...claim, claimantID: 'attacker' }), 'utf8').toString('base64url')
    expect(readClaimToken(`${forged}.${signature}`, 'secret-a', Date.UTC(2026, 11, 11))).toBeNull()
    expect(readClaimToken(`${body}.${signature}.extra`, 'secret-a', Date.UTC(2026, 11, 11))).toBeNull()
    expect(readClaimToken('garbage', 'secret-a')).toBeNull()
  })

  it('links the confirmation page on the frontend and escapes names in emails', () => {
    const url = new URL(buildClaimConfirmURL('abc.def'))
    expect(url.pathname).toBe('/list/confirm')
    expect(url.searchParams.get('token')).toBe('abc.def')
    expect(url.searchParams.get('serverUrl')).toBeTruthy()
    expect(escapeHTML(`<b onclick="x">Tom & Jerry's</b>`)).toBe('&lt;b onclick=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/b&gt;')
  })
})
