/* THIS FILE WAS GENERATED AUTOMATICALLY BY PAYLOAD. */
/* DO NOT MODIFY IT BECAUSE IT COULD BE REWRITTEN AT ANY TIME. */
import config from '@payload-config'
import '@payloadcms/next/css'
import {
  REST_DELETE,
  REST_GET,
  REST_OPTIONS,
  REST_PATCH,
  REST_POST,
  REST_PUT,
} from '@payloadcms/next/routes'
import { limitRestRequest } from '@/security/publicReads/utils'

export const dynamic = 'force-dynamic'

const restGet = REST_GET(config)
const restPost = REST_POST(config)

export const GET: typeof restGet = async (request, context) =>
  (await limitRestRequest(request)) ?? restGet(request, context)
// Payload also accepts reads as POST requests with a method override.
export const POST: typeof restPost = async (request, context) =>
  (await limitRestRequest(request)) ?? restPost(request, context)
export const DELETE = REST_DELETE(config)
export const PATCH = REST_PATCH(config)

export const PUT = REST_PUT(config)
export const OPTIONS = REST_OPTIONS(config)
