import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APIError } from 'payload'
import { mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
import { ventureChainIndexEndpoint } from '@/endpoints/ventureChainIndex'
import { getVentureIndex } from '@/venture/marketService'

vi.mock('@/venture/marketService', () => ({ getVentureIndex: vi.fn() }))

const requestIndex = () => {
  const req = mockDeep<PayloadRequest>()
  req.routeParams = { id: 'venture' }
  req.query = { deploymentId: 'deployment' }
  return ventureChainIndexEndpoint.handler(req)
}

describe('Venture index error responses', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => vi.restoreAllMocks())

  it('explains a problem with the deployment itself', async () => {
    vi.mocked(getVentureIndex).mockRejectedValue(new APIError('Deployment not found.', 404))
    const response = await requestIndex()
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Deployment not found.' })
  })

  it('keeps the details of a failed provider call in the server log', async () => {
    const failure = new Error('could not detect network (requestBody="{}", url="https://provider.example")')
    vi.mocked(getVentureIndex).mockRejectedValue(failure)
    const response = await requestIndex()
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Venture indexing failed. Please retry later.' })
    expect(console.error).toHaveBeenCalledWith(failure)
  })
})
