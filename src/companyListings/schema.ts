import { z } from 'zod'

import { TEXT_INPUT_MAX_LENGTH, TEXTAREA_MAX_LENGTH } from '@/fields/constants'
import { LISTING_WEBSITE_MAX_LENGTH } from './constants'

const emptyToUndefined = (value: unknown): unknown =>
  value === '' || value === null ? undefined : value

export const companyListingInputSchema = z.object({
  website: z.string().trim().min(1).max(LISTING_WEBSITE_MAX_LENGTH),
  name: z.string().trim().min(1).max(TEXT_INPUT_MAX_LENGTH),
  description: z.preprocess(emptyToUndefined, z.string().trim().max(TEXTAREA_MAX_LENGTH).optional()),
  identity: z.string().trim().min(1).max(64),
  email: z.preprocess(emptyToUndefined, z.email().max(254).optional()),
  phone: z.preprocess(emptyToUndefined, z.string().trim().max(TEXT_INPUT_MAX_LENGTH).optional()),
  imageUrl: z.preprocess(emptyToUndefined, z.url().max(LISTING_WEBSITE_MAX_LENGTH).optional()),
})

export const claimRequestSchema = z.object({
  companyId: z.string().trim().min(1).max(64),
})

export const claimConfirmSchema = z.object({
  token: z.string().trim().min(1).max(4096),
})

export const claimTokenSchema = z.object({
  address: z.email(),
  claimantID: z.string().min(1),
  companyID: z.string().min(1),
  expiresAt: z.number().int().positive(),
  previousOwnerID: z.string().min(1).nullable(),
})
