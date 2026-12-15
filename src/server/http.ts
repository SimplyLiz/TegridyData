/** Fehler und Eingaben, gemeinsam für alle Routen. */
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { z } from 'zod'
import type { ApiError } from '../shared/api.ts'

export type ErrorCode = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500

export function fail(c: Context, status: ErrorCode, error: string) {
  return c.json<ApiError>({ error }, status)
}

/** Abbruch aus einer Hilfsfunktion; `onError` macht daraus JSON. */
export function refuse(status: ErrorCode, message: string): never {
  throw new HTTPException(status, { message })
}

export async function readJson<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  if (!/^application\/json\b/i.test(c.req.header('content-type') ?? '')) {
    refuse(415, 'Erwartet wird application/json.')
  }
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined))
  if (!parsed.success) refuse(400, 'Die Anfrage ist ungültig.')
  return parsed.data
}
