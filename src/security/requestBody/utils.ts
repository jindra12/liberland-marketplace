import { getStreamAsArrayBuffer, MaxBufferError } from 'get-stream'

/** Reads a request body without ever holding more than the limit. Gives null when the body is larger. */
export const readBoundedText = async (
  request: Request,
  maximumBytes: number,
): Promise<string | null> => {
  if (Number(request.headers.get('content-length')) > maximumBytes) {
    return null
  }
  if (!request.body) {
    return ''
  }
  try {
    const bytes = await getStreamAsArrayBuffer(request.body, { maxBuffer: maximumBytes })
    return new TextDecoder().decode(bytes)
  } catch (error) {
    if (error instanceof MaxBufferError) {
      return null
    }
    throw error
  }
}
