import createClient from 'openapi-fetch'
import type { components, paths } from './schema'

/** Typed client for the FastAPI backend. Paths, params and responses come from openapi.json. */
// Absolute base URL: same origin as the page (also lets tests build valid Request objects).
export const api = createClient<paths>({
  baseUrl: globalThis.location?.origin ?? '',
  // Look up fetch per request (not once at import) so tests and wrappers can replace it.
  fetch: (request) => globalThis.fetch(request),
})

export type Schemas = components['schemas']
export type Invoice = Schemas['InvoiceOut']
export type DashboardReport = Schemas['DashboardReport']
export type FlagBrief = Schemas['FlagBrief']
export type InvoiceStatus = Invoice['status']

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** Return the response data, or throw an ApiError carrying the backend's `detail` message. */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.data !== undefined) return result.data
  const detail =
    typeof result.error === 'object' && result.error !== null && 'detail' in result.error
      ? (result.error as { detail: unknown }).detail
      : undefined
  const message = typeof detail === 'string' ? detail : `Request failed (${result.response.status}).`
  throw new ApiError(message, result.response.status)
}
