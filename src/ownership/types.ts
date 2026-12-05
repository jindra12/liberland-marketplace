import type { COMPANY_CHILD_COLLECTIONS } from './constants'
import type { z } from 'zod'
import type { pendingTransferSchema } from './schema'

export type CompanyChildCollection = (typeof COMPANY_CHILD_COLLECTIONS)[number]

export type OwnedCollection = 'companies' | CompanyChildCollection
export type PendingCompanyTransfer = z.infer<typeof pendingTransferSchema>

export type CompanyOwnershipTransfer = {
  companyID: string
  jobs: number
  newOwnerID: string
  previousOwnerID: string | null
  products: number
  ventures: number
}
