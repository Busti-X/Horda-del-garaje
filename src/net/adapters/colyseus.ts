import { Client, type Room } from '@colyseus/sdk'
import { RoomError, emitStatus, type Transport } from '../transport'
import type { Member, Msg, NetStatus, OpenOptions, OpenResult, TransportHandlers } from '../types'

type Welcome = { code: string; hostId: string; hostName: string }
type Envelope = { from: string; m: Msg }
type LanRoom = Room

function playerKey(): string {
  const key = 'garaje.lan.playerKey'
  try {
    const old = sessionStorage.getItem(key)
    if (old) return old
    const value = crypto.randomUUID()
    sessionStorage.setItem(key, value)
    return value
  } catch {
    return crypto.randomUUID()
  }
}

function explain(error: unknown): RoomError {
  const text = error instanceof Error ? error.message : String(error)
  const normalized = text.toLowerCase()
  if (normalized.includes('locked')) return new RoomError('full', 'La sala está llena o la partida ya comenzó.')
  if (normalized.includes('full') || normalized.includes('maxclients') || normalized.includes('seat reservation')) return new RoomError('full')
  if (normalized.includes('not found') || normalized.includes('roomid') || normalized.includes('room id')) return new RoomError('not_found')
  if (normalized.includes('already') || normalized.includes('duplicate')) return new RoomError('closed', 'Este jugador ya está conectado a esa sala.')
  if (normalized.includes('auth') || normalized.includes('not allowed')) return new RoomError('closed', 'No se pudo entrar: la sala puede haber iniciado o este jugador ya está conectado.')
  return new RoomError('network', `No se pudo conectar a ${text || 'el servidor LAN'}. Comprueba la IP, el puerto 2567 y el firewall.`)
}

export class ColyseusTransport implements Transport {
  readonly kind = 'colyseus' as const
  selfId = ''
  handlers: TransportHandlers = { message: () => {}, status: () => {}, members: () => {} }
  private room: LanRoom | null = null
  private closed = false

  constructor(private readonly serverUrl: string) {}

  async open(options: OpenOptions): Promise<OpenResult> {
    this.closed = false
    emitStatus(this.handlers, 'connecting')
    try {
      const client = new Client(this.serverUrl)
      const room = options.create
        ? await client.create('garage', { name: options.name, playerKey: playerKey() })
        : await client.joinById(options.code ?? '', { name: options.name, playerKey: playerKey() })
      this.room = room
      this.selfId = room.sessionId
      const welcome = await new Promise<Welcome>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new RoomError('network', 'El servidor LAN no respondió.')), 8000)
        room.onMessage('welcome', (data: Welcome) => {
          window.clearTimeout(timeout)
          resolve(data)
        })
        room.onMessage('members', (members: Member[]) => this.handlers.members(Array.isArray(members) ? members : []))
        room.onMessage('action', (envelope: Envelope) => {
          if (envelope && envelope.m && typeof envelope.m.t === 'string') this.handlers.message(envelope.m, String(envelope.from ?? 'server'))
        })
        room.onLeave((code, reason) => {
          if (!this.closed) emitStatus(this.handlers, 'closed', code === 1000 ? 'Sala cerrada' : (reason || 'Se perdió la conexión LAN'))
        })
        room.onError((_code, message) => emitStatus(this.handlers, 'error', message || 'Error del servidor LAN'))
        room.send('sync', {})
      })
      emitStatus(this.handlers, 'online')
      return { code: welcome.code, hostId: welcome.hostId, hostName: welcome.hostName }
    } catch (error) {
      this.room?.leave()
      this.room = null
      const mapped = error instanceof RoomError ? error : explain(error)
      emitStatus(this.handlers, 'error', mapped.message)
      throw mapped
    }
  }

  send(msg: Msg): void {
    if (this.room && !this.closed) this.room.send('action', msg)
  }

  close(): void {
    this.closed = true
    const room = this.room
    this.room = null
    if (room) void room.leave()
    this.handlers.members([])
    emitStatus(this.handlers, 'closed')
  }

  dispose(): void { this.close() }
}

export type { NetStatus }
