import type { Member, Msg, NetStatus, OpenOptions, OpenResult, TransportHandlers, TransportKind } from './types'

/**
 * Contrato que cumple cada proveedor de red. El motor del juego solo habla con esta interfaz,
 * de modo que se puede cambiar Supabase por un servidor dedicado (o por el modo local)
 * sin tocar la lógica de partida.
 */
export interface Transport {
  readonly kind: TransportKind
  /** Identificador único de este jugador dentro de la sala. */
  selfId: string
  /** Crea o se une a una sala y deja el canal listo para enviar mensajes. */
  open(options: OpenOptions): Promise<OpenResult>
  send(msg: Msg): void
  close(): void
  dispose(): void
  handlers: TransportHandlers
}

export type RoomErrorCode = 'not_found' | 'full' | 'closed' | 'unavailable' | 'network' | 'invalid_code'

export class RoomError extends Error {
  constructor(readonly code: RoomErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'RoomError'
  }
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Código de invitación legible de 6 caracteres (sin letras/números ambiguos). */
export function randomCode(length = 6): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return out
}

export function sanitizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

/** Identificador por pestaña: dos pestañas del mismo navegador nunca comparten asiento. */
export function tabId(): string {
  const key = 'garaje.tab'
  try {
    const existing = sessionStorage.getItem(key)
    if (existing) return existing
    const id = crypto.randomUUID()
    sessionStorage.setItem(key, id)
    return id
  } catch {
    return crypto.randomUUID()
  }
}

/**
 * Modo local: un único jugador sin conexión. Usa exactamente el mismo protocolo que la red,
 * con el propio cliente haciendo de anfitrión, así la práctica funciona sin configurar nada.
 */
export class LocalTransport implements Transport {
  readonly kind = 'local' as const
  readonly selfId = tabId()
  handlers: TransportHandlers = { message: () => {}, status: () => {}, members: () => {} }
  private closed = false

  async open(options: OpenOptions): Promise<OpenResult> {
    this.closed = false
    this.handlers.status('connecting')
    await Promise.resolve()
    if (this.closed) throw new RoomError('closed')
    this.handlers.members([{ id: this.selfId, name: options.name }])
    this.handlers.status('online')
    return { code: 'LOCAL', hostId: this.selfId, hostName: options.name }
  }

  send(msg: Msg): void {
    if (this.closed) return
    // Se entrega en el siguiente microtask, igual que un mensaje de red real.
    queueMicrotask(() => {
      if (!this.closed) this.handlers.message(msg, this.selfId)
    })
  }

  close(): void {
    this.closed = true
    this.handlers.members([])
    this.handlers.status('closed')
  }

  dispose(): void {
    this.close()
  }
}

/** Utilidades de estado compartidas por los adaptadores. */
export function emitStatus(handlers: TransportHandlers, status: NetStatus, detail?: string): void {
  handlers.status(status, detail)
}

export function membersFrom(names: Map<string, string>): Member[] {
  return [...names.entries()].map(([id, name]) => ({ id, name }))
}
