import { RoomError, emitStatus, membersFrom, type Transport } from '../transport'
import type { Member, Msg, NetStatus, OpenOptions, OpenResult, TransportHandlers } from '../types'

type ServerMsg =
  | { type: 'joined'; code: string; id: string; hostId: string; hostName: string }
  | { type: 'members'; members: Member[] }
  | { type: 'msg'; from: string; m: Msg }
  | { type: 'pong'; t: number }
  | { type: 'error'; error: string }

/**
 * Adaptador para un servidor dedicado de WebSocket (relé con autoridad del anfitrión).
 * Es el mismo protocolo que Supabase: el servidor solo reparte mensajes y presencia.
 */
export class WebSocketTransport implements Transport {
  readonly kind = 'ws' as const
  selfId = ''
  handlers: TransportHandlers = { message: () => {}, status: () => {}, members: () => {} }

  private socket: WebSocket | null = null
  private code = ''
  private name = ''
  private closed = false
  private retry = 0
  private timer = 0
  private pingTimer = 0

  constructor(private readonly baseUrl: string) {}

  async open(options: OpenOptions): Promise<OpenResult> {
    this.closed = false
    this.name = options.name
    this.code = (options.code ?? '').toUpperCase()
    emitStatus(this.handlers, 'connecting')
    const joined = await this.connect(options.create)
    return joined
  }

  private url(create: boolean): string {
    const u = new URL(this.baseUrl)
    u.searchParams.set('room', this.code)
    u.searchParams.set('name', this.name)
    if (create) u.searchParams.set('create', '1')
    const resume = this.resumeToken()
    if (resume) u.searchParams.set('id', resume)
    return u.toString()
  }

  private resumeToken(): string {
    try {
      return sessionStorage.getItem(`garaje.ws.${this.code}`) ?? ''
    } catch {
      return ''
    }
  }

  private connect(create: boolean): Promise<OpenResult> {
    return new Promise((resolve, reject) => {
      let settled = false
      const socket = new WebSocket(this.url(create))
      this.socket = socket
      socket.onopen = () => {
        this.retry = 0
        this.startPing()
      }
      socket.onmessage = event => {
        let msg: ServerMsg
        try {
          msg = JSON.parse(String(event.data)) as ServerMsg
        } catch {
          return
        }
        if (msg.type === 'joined') {
          this.selfId = msg.id
          try {
            sessionStorage.setItem(`garaje.ws.${this.code}`, msg.id)
          } catch {
            // sin almacenamiento, la reconexión crea un asiento nuevo
          }
          emitStatus(this.handlers, 'online')
          if (!settled) {
            settled = true
            resolve({ code: msg.code, hostId: msg.hostId, hostName: msg.hostName })
          }
          return
        }
        if (msg.type === 'error') {
          if (!settled) {
            settled = true
            socket.close()
            reject(new RoomError(msg.error === 'full' ? 'full' : msg.error === 'closed' ? 'closed' : 'not_found'))
          }
          return
        }
        if (msg.type === 'members') {
          const names = new Map(msg.members.map(m => [m.id, m.name]))
          this.handlers.members(membersFrom(names))
          return
        }
        if (msg.type === 'msg') this.handlers.message(msg.m, msg.from)
      }
      socket.onclose = () => {
        this.stopPing()
        if (this.closed) return
        if (!settled) {
          settled = true
          reject(new RoomError('network'))
        }
        this.scheduleReconnect()
      }
      socket.onerror = () => {
        if (!settled) {
          settled = true
          reject(new RoomError('network'))
        }
      }
    })
  }

  private scheduleReconnect(): void {
    if (this.closed) return
    this.retry += 1
    emitStatus(this.handlers, 'reconnecting')
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      if (this.closed) return
      this.connect(false).catch(() => this.scheduleReconnect())
    }, Math.min(8000, 600 * this.retry))
  }

  private startPing(): void {
    this.stopPing()
    this.pingTimer = window.setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'ping', t: Date.now() }))
    }, 15_000)
  }

  private stopPing(): void {
    window.clearInterval(this.pingTimer)
  }

  send(msg: Msg): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'msg', m: msg }))
  }

  close(): void {
    this.closed = true
    window.clearTimeout(this.timer)
    this.stopPing()
    this.socket?.close()
    this.socket = null
    this.handlers.members([])
    emitStatus(this.handlers, 'closed')
  }

  dispose(): void {
    this.close()
  }
}

export type { NetStatus }
