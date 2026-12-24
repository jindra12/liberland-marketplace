import configPromise from '@payload-config'
import { getPayload } from 'payload'

/** Reads the one redirect that starts at `from`; the field is unique and indexed. */
export const getRedirect = async (from: string) => {
  const payload = await getPayload({ config: configPromise })

  const { docs } = await payload.find({
    collection: 'redirects',
    depth: 1,
    limit: 1,
    pagination: false,
    where: { from: { equals: from } },
  })

  return docs[0]
}
