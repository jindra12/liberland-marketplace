import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ConsentForm } from './ConsentForm'
import { findConsentRequest } from './utils'

export const dynamic = 'force-dynamic'

const OAuthConsentPage = async (props: {
  searchParams: Promise<{ consent_code?: string | string[] }>
}) => {
  const consentCode = (await props.searchParams).consent_code
  const request = typeof consentCode === 'string' ? await findConsentRequest(consentCode) : null

  return (
    <div className="container flex min-h-[60vh] items-center justify-center py-20">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Authorize MCP access</CardTitle>
          <CardDescription>
            {request
              ? 'An application asks for access to your Nswap account. Nswap has not verified it, so only allow it if you started this yourself and recognize where the access goes.'
              : 'This request is no longer valid. Go back to the application and connect again.'}
          </CardDescription>
        </CardHeader>
        {request && typeof consentCode === 'string' && (
          <CardContent>
            <dl className="mb-6 space-y-4 text-sm">
              <div>
                <dt className="font-medium">Application name (unverified)</dt>
                <dd className="break-words">
                  <bdi>{request.applicationName}</bdi>
                </dd>
              </div>
              <div>
                <dt className="font-medium">Access goes to</dt>
                <dd className="break-all">{request.destination}</dd>
              </div>
              <div>
                <dt className="font-medium">It will be able to</dt>
                <dd>
                  <ul className="list-disc pl-5">
                    {request.permissions.map((permission) => (
                      <li key={permission}>{permission}</li>
                    ))}
                  </ul>
                </dd>
              </div>
            </dl>
            <ConsentForm consentCode={consentCode} />
          </CardContent>
        )}
      </Card>
    </div>
  )
}

export default OAuthConsentPage
