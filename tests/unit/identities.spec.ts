import { describe, expect, it } from 'vitest'

import { Identities } from '@/collections/Identities'

describe('Identities collection', () => {
  it('keeps the shared Tribe ID as a required, unique, indexed text field', () => {
    const tribeID = Identities.fields.find((field) => 'name' in field && field.name === 'id')

    expect(tribeID).toMatchObject({ type: 'text', required: true, unique: true, index: true })
  })
})
