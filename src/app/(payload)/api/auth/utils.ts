import { getTrustedBrowserOrigins } from '@/security/utils'

const isTrustedURL = (url: string | null): boolean => {
  try {
    return Boolean(url) && getTrustedBrowserOrigins().includes(new URL(url ?? '').origin)
  } catch {
    return false
  }
}

/**
 * Whether a browser was sent here to sign out by this marketplace itself: the frontend's redirect, another page of
 * the same site, a typed address, or the confirmation form below. Images, frames and other embedded requests do not
 * count.
 */
export const isTrustedSignOut = (headers: Headers): boolean => {
  if (!['document', null].includes(headers.get('sec-fetch-dest'))) {
    return false
  }
  if (headers.has('origin')) {
    return isTrustedURL(headers.get('origin'))
  }
  return (
    ['same-origin', 'same-site', 'none'].includes(headers.get('sec-fetch-site') ?? '') ||
    isTrustedURL(headers.get('referer'))
  )
}

export const isSignOutForm = (request: Request): boolean =>
  request.method === 'POST' &&
  Boolean(request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))

/** Asks someone who followed a sign-out link on another site. The form posts back to the same address. */
export const confirmSignOut = (): Response =>
  new Response(
    `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign out</title></head>
<body style="font-family: system-ui, sans-serif; margin: 4rem auto; max-width: 24rem; padding: 0 1rem">
<h1>Sign out?</h1>
<p>You are about to sign out of the marketplace.</p>
<form method="post"><button type="submit">Sign out</button></form>
</body>
</html>`,
    {
      headers: {
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        'Content-Type': 'text/html; charset=utf-8',
      },
    },
  )
