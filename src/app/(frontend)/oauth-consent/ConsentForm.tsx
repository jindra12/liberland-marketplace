'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { isClientRedirectAddress } from '@/security/oauth/utils'

type ConsentResponse = {
  redirectURI?: string
  error?: string
  message?: string
}

export const ConsentForm = (props: { consentCode: string }) => {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submitConsent = async (accept: boolean) => {
    setError('')
    setLoading(true)

    try {
      const response = await fetch('/api/auth/oauth2/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accept, consent_code: props.consentCode }),
      })
      const result = (await response.json()) as ConsentResponse

      if (!response.ok || !result.redirectURI) {
        setError(result.message || result.error || 'Unable to process consent.')
        setLoading(false)
        return
      }
      if (!isClientRedirectAddress(result.redirectURI)) {
        setError('This application did not provide a valid return address.')
        setLoading(false)
        return
      }

      window.location.assign(result.redirectURI)
    } catch (requestError) {
      console.error('OAuth consent request failed.', requestError)
      setError('Unable to process consent.')
      setLoading(false)
    }
  }

  return (
    <>
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          submitConsent(true)
        }}
        className="flex gap-3"
      >
        <Button type="submit" disabled={loading} className="flex-1">
          Allow
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => submitConsent(false)}
          className="flex-1"
        >
          Deny
        </Button>
      </form>

      {error && <p className="text-destructive mt-4 text-sm">{error}</p>}
    </>
  )
}
