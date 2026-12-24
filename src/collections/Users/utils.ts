import type { PayloadRequest, Where } from 'payload'

type UserCreateData = {
  bot?: boolean
  emailVerified?: boolean
  role?: string[]
}

const EXISTING_ADMINISTRATOR: Where = {
  or: [{ role: { equals: 'admin' } }, { initialAdministrator: { exists: true } }],
}
const EXISTING_USER: Where = { bot: { not_equals: true } }

/**
 * Decides whether a new account becomes the first administrator of this installation. With
 * INITIAL_ADMIN_EMAIL set, only that address can. Without it the first account does, except in
 * production, where nobody does.
 */
export const isInitialAdministrator = async ({
  email,
  req,
}: {
  email?: string | null
  req: PayloadRequest
}): Promise<boolean> => {
  const configuredEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase()
  if (configuredEmail && email?.toLowerCase() !== configuredEmail) {
    return false
  }

  const existing = await req.payload.find({
    collection: 'users',
    limit: 1,
    pagination: false,
    where: configuredEmail ? EXISTING_ADMINISTRATOR : EXISTING_USER,
  })
  if (existing.totalDocs > 0) {
    return false
  }
  if (!configuredEmail && process.env.NODE_ENV === 'production') {
    req.payload.logger.warn(
      'No administrator was created. Set INITIAL_ADMIN_EMAIL, then sign up with that address.',
    )
    return false
  }
  return true
}

export const sanitizeUserCreateData = ({
  data,
  initialAdministrator,
  isAdmin,
  verifiedByAuthService = false,
}: {
  data?: UserCreateData | null
  initialAdministrator: boolean
  isAdmin: boolean
  verifiedByAuthService?: boolean
}): UserCreateData | undefined => {
  if (!data) {
    return undefined
  }

  if (initialAdministrator) {
    return {
      ...data,
      bot: false,
      emailVerified: verifiedByAuthService ? data.emailVerified : false,
      role: ['admin'],
    }
  }

  if (isAdmin) {
    return data
  }

  return {
    ...data,
    bot: false,
    emailVerified: verifiedByAuthService ? data.emailVerified : false,
    role: ['user'],
  }
}
