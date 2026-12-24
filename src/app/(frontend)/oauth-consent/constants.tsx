import { MARKETPLACE_ACCESS_SCOPE } from '@/security/constants'

export const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]']

export const PERMISSION_DESCRIPTIONS: Partial<Record<string, string>> = {
  openid: 'Know which account is yours',
  profile: 'See your name and picture',
  email: 'See your email address',
  offline_access: 'Stay connected after you close it',
  [MARKETPLACE_ACCESS_SCOPE]:
    'Full access to your account: read private data such as your orders and addresses, and post, buy, change or delete anything you can',
}
