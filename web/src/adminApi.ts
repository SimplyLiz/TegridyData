import type {
  AdminSessionView,
  ApiKeysView,
  KeyProvider,
  KeyTestView,
  ModelsInput,
  ModelsSavedView,
  ModelsView,
  UsageDays,
  UsageView,
} from '../../src/shared/admin.ts'
import { ApiFailure, json, withBody } from './api.ts'

let onAdminLost: () => void = () => {}
export function setAdminLostHandler(handler: () => void): void {
  onAdminLost = handler
}

/** Ein 403 heißt hier „Admin-Session abgelaufen“, nur beim Login „falsches Passwort“. */
async function guarded<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    return await json<T>(path, init)
  } catch (reason) {
    if (reason instanceof ApiFailure && reason.status === 403) onAdminLost()
    throw reason
  }
}

const keyPath = (keyId: string) => `/admin/keys/${encodeURIComponent(keyId)}`

export const adminApi = {
  session: () => json<AdminSessionView>('/admin/session'),
  login: (password: string) =>
    json<AdminSessionView>('/admin/login', withBody('POST', { password })),
  logout: () => guarded<AdminSessionView>('/admin/logout', { method: 'POST' }),
  keys: () => guarded<ApiKeysView>('/admin/keys'),
  createKey: (provider: KeyProvider, value: string) =>
    guarded<ApiKeysView>('/admin/keys', withBody('POST', { provider, value })),
  deleteKey: (keyId: string) => guarded<ApiKeysView>(keyPath(keyId), { method: 'DELETE' }),
  testKey: (keyId: string) => guarded<KeyTestView>(`${keyPath(keyId)}/test`, { method: 'POST' }),
  models: () => guarded<ModelsView>('/admin/models'),
  saveModels: (input: ModelsInput) =>
    guarded<ModelsSavedView>('/admin/models', withBody('PUT', input)),
  usage: (days: UsageDays, signal: AbortSignal) =>
    guarded<UsageView>(`/admin/usage?days=${days}`, { signal }),
}
