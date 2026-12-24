import { BROWSER_INTERNAL_SCHEMES } from './constants'

/**
 * Whether an OAuth client may receive codes at this address: a website, a loopback address or an app's own
 * scheme such as `cursor://`. Parsing is what the browser does before it navigates, so both see one scheme.
 */
export const isClientRedirectAddress = (value: string): boolean =>
  URL.canParse(value) && !BROWSER_INTERNAL_SCHEMES.includes(new URL(value).protocol)
