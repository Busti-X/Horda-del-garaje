/**
 * Configuración de conexión. NUNCA se guardan aquí claves secretas: solo la URL del proyecto
 * y la clave `anon` pública, que están pensadas para ejecutarse en el navegador.
 *
 * Orden de prioridad:
 *  1. Variables de compilación `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`.
 *  2. `window.__GARAJE_CONFIG__` (archivo `public/config.js`, útil en GitHub Pages).
 *  3. Valores guardados en este navegador desde la pantalla de conexión.
 */
export type ConnectionConfig = {
  supabaseUrl: string
  supabaseAnonKey: string
  /** URL wss:// de un servidor dedicado opcional. */
  wsUrl: string
  /** URL HTTP(S) del servidor Colyseus LAN; vacía usa el host actual y el puerto 2567. */
  lanUrl: string
}

const KEY = 'garaje.connection'

const env = import.meta.env as Record<string, string | undefined>

declare global {
  interface Window {
    __GARAJE_CONFIG__?: Partial<ConnectionConfig>
  }
}

export function loadConnectionConfig(): ConnectionConfig {
  const base: ConnectionConfig = { supabaseUrl: '', supabaseAnonKey: '', wsUrl: '', lanUrl: '' }
  const fromEnv: ConnectionConfig = {
    supabaseUrl: env.VITE_SUPABASE_URL ?? '',
    supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY ?? '',
    wsUrl: env.VITE_GAME_WS_URL ?? '',
    lanUrl: env.VITE_GAME_LAN_URL ?? '',
  }
  const fromWindow = typeof window !== 'undefined' ? window.__GARAJE_CONFIG__ ?? {} : {}
  let stored: Partial<ConnectionConfig> = {}
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ConnectionConfig>
  } catch {
    stored = {}
  }
  for (const part of [fromEnv, fromWindow, stored]) {
    base.supabaseUrl ||= (part.supabaseUrl ?? '').trim()
    base.supabaseAnonKey ||= (part.supabaseAnonKey ?? '').trim()
    base.wsUrl ||= (part.wsUrl ?? '').trim()
    base.lanUrl ||= (part.lanUrl ?? '').trim()
  }
  return base
}

/** Detecta el servidor combinado por su healthz; si el juego se sirve aparte, usa el puerto LAN estándar. */
export async function resolveLanServerUrl(config: ConnectionConfig): Promise<string> {
  const configured = config.lanUrl.trim()
  if (configured) return (configured.includes('://') ? configured : `http://${configured}`).replace(/\/$/, '')
  if (typeof window === 'undefined') return 'http://localhost:2567'
  const origin = window.location.origin
  try {
    const response = await fetch(`${origin}/healthz`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    })
    if (response.ok && (await response.json() as { ok?: unknown }).ok === true) return origin
  } catch {
    // Al servir solo el frontend, el endpoint no existe aquí: usa el puerto LAN predeterminado.
  }
  const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:'
  return `${protocol}//${window.location.hostname}:2567`
}

export function saveConnectionConfig(config: ConnectionConfig): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(config))
  } catch {
    // Navegación privada: la configuración solo dura la sesión.
  }
}

export function supabaseReady(config: ConnectionConfig): boolean {
  return /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.supabaseUrl) && config.supabaseAnonKey.length > 20
}

/** La clave service_role nunca debe llegar al navegador. */
export function looksLikeServiceKey(key: string): boolean {
  try {
    const payload = JSON.parse(atob(key.split('.')[1] ?? '')) as { role?: string }
    return payload.role === 'service_role'
  } catch {
    return false
  }
}
