import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import type { ConnectionConfig } from '../config'
import { RoomError, emitStatus, membersFrom, tabId, type Transport } from '../transport'
import type { Member, Msg, NetStatus, OpenOptions, OpenResult, TransportHandlers } from '../types'

type RpcRoom = { ok: boolean; code?: string; host_id?: string; host_name?: string; error?: string }

const HEARTBEAT_MS = 25_000

/**
 * Adaptador Supabase:
 *  - `gh_rooms` / `gh_room_players` (Database) guardan la sala y quién está dentro.
 *  - Un canal de Realtime `room:<código>` transporta poses, instantáneas y eventos.
 *  - La presencia de Realtime informa de quién sigue conectado.
 * Ningún fotograma se escribe en la base de datos: solo datos de sala y un latido.
 */
export class SupabaseTransport implements Transport {
  readonly kind = 'supabase' as const
  readonly selfId: string
  handlers: TransportHandlers = { message: () => {}, status: () => {}, members: () => {} }

  private client: SupabaseClient
  private channel: RealtimeChannel | null = null
  private name = ''
  private code = ''
  private closed = false
  private privateChannels = false
  private retry = 0
  private retryTimer = 0
  private heartbeat = 0
  private subscribing = false

  constructor(config: ConnectionConfig) {
    this.client = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
      realtime: { params: { eventsPerSecond: 40 } },
    })
    this.selfId = tabId()
  }

  async open(options: OpenOptions): Promise<OpenResult> {
    this.closed = false
    this.name = options.name
    emitStatus(this.handlers, 'connecting')
    await this.ensureIdentity()

    const rpc = options.create
      ? await this.client.rpc('gh_create_room', { p_player_id: this.selfId, p_player_name: options.name })
      : await this.client.rpc('gh_join_room', { p_code: options.code ?? '', p_player_id: this.selfId, p_player_name: options.name })

    if (rpc.error) {
      // Sin las funciones instaladas no hay forma de usar salas: se informa, no se simula.
      const missing = /does not exist|schema cache|Could not find/i.test(rpc.error.message)
      throw new RoomError('unavailable', missing ? 'Faltan las funciones SQL de la sala (ver supabase/schema.sql).' : rpc.error.message)
    }
    const room = rpc.data as RpcRoom
    if (!room?.ok) {
      const code = room?.error === 'full' ? 'full' : room?.error === 'closed' ? 'closed' : 'not_found'
      throw new RoomError(code)
    }
    this.code = room.code ?? ''
    await this.subscribe()
    this.startHeartbeat()
    return { code: this.code, hostId: room.host_id ?? this.selfId, hostName: room.host_name ?? options.name }
  }

  /** Inicia sesión anónima si el proyecto la tiene activada; así el canal puede ser privado. */
  private async ensureIdentity(): Promise<void> {
    try {
      const { data } = await this.client.auth.getSession()
      if (!data.session) await this.client.auth.signInAnonymously()
      const after = await this.client.auth.getSession()
      this.privateChannels = !!after.data.session
    } catch {
      this.privateChannels = false
    }
  }

  private async subscribe(): Promise<void> {
    if (this.closed || this.subscribing) return
    this.subscribing = true
    const channel = this.client.channel(`room:${this.code}`, {
      config: {
        private: this.privateChannels,
        broadcast: { self: false, ack: false },
        presence: { key: this.selfId },
      },
    })
    channel
      .on('broadcast', { event: 'msg' }, ({ payload }) => {
        const from = (payload as { from?: string }).from
        const msg = (payload as { m?: Msg }).m
        if (typeof from === 'string' && msg) this.handlers.message(msg, from)
      })
      .on('presence', { event: 'sync' }, () => this.handlers.members(this.presenceMembers()))

    const status = await new Promise<{ ok: boolean; detail?: string }>(resolve => {
      const timer = window.setTimeout(() => resolve({ ok: false, detail: 'timeout' }), 8000)
      channel.subscribe(async state => {
        if (state === 'SUBSCRIBED') {
          window.clearTimeout(timer)
          resolve({ ok: true })
        } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
          window.clearTimeout(timer)
          resolve({ ok: false, detail: state })
        }
      })
    })
    this.subscribing = false

    if (!status.ok) {
      await this.client.removeChannel(channel)
      // Si el canal privado falla (falta la política RLS), se reintenta en modo público
      // y se avisa de que el código de sala actúa como secreto de acceso.
      if (this.privateChannels) {
        this.privateChannels = false
        emitStatus(this.handlers, 'connecting', 'Canal privado no disponible: se usa el canal público con código como secreto.')
        return this.subscribe()
      }
      this.scheduleReconnect()
      throw new RoomError('network', 'No se pudo abrir el canal en tiempo real.')
    }

    this.channel = channel
    this.retry = 0
    await channel.track({ name: this.name })
    emitStatus(this.handlers, 'online')
    this.handlers.members(this.presenceMembers())
  }

  private scheduleReconnect(): void {
    if (this.closed) return
    this.retry += 1
    emitStatus(this.handlers, 'reconnecting')
    window.clearTimeout(this.retryTimer)
    this.retryTimer = window.setTimeout(() => {
      void this.subscribe().catch(() => this.scheduleReconnect())
    }, Math.min(8000, 700 * this.retry))
  }

  private presenceMembers(): Member[] {
    if (!this.channel) return []
    const state = this.channel.presenceState() as Record<string, Array<{ name?: string }>>
    const names = new Map<string, string>()
    for (const [key, entries] of Object.entries(state)) {
      const name = entries[0]?.name ?? 'Empleado'
      names.set(key, name)
    }
    return membersFrom(names)
  }

  private startHeartbeat(): void {
    window.clearInterval(this.heartbeat)
    this.heartbeat = window.setInterval(() => {
      if (this.closed) return
      void this.client.rpc('gh_heartbeat', { p_code: this.code, p_player_id: this.selfId }).then(() => undefined)
    }, HEARTBEAT_MS)
  }

  send(msg: Msg): void {
    if (this.closed) return
    // Un mensaje por pulsación; si el canal no está listo se descarta (se recupera con la
    // siguiente instantánea del anfitrión).
    void this.channel?.send({ type: 'broadcast', event: 'msg', payload: { from: this.selfId, m: msg } })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    window.clearTimeout(this.retryTimer)
    window.clearInterval(this.heartbeat)
    const channel = this.channel
    this.channel = null
    if (this.code) void this.client.rpc('gh_leave_room', { p_code: this.code, p_player_id: this.selfId }).then(() => undefined)
    if (channel) void this.client.removeChannel(channel)
    this.handlers.members([])
    emitStatus(this.handlers, 'closed')
  }

  dispose(): void {
    this.close()
  }
}

export type { NetStatus }
