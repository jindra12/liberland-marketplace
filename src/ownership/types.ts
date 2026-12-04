import type { COMPANY_CHILD_COLLECTIONS } from './constants'

export type CompanyChildCollection = (typeof COMPANY_CHILD_COLLECTIONS)[number]

export type OwnedCollection = 'companies' | CompanyChildCollection

export type CompanyOwnershipTransfer = {
  companyID: string
  jobs: number
  newOwnerID: string
  previousOwnerID: string | null
  products: number
  ventures: number
}
