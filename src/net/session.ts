import { MATCH, NET, type UpgradeId } from '../config/gameConfig'
import { HostAuthority } from './host'
import { LocalTransport } from './transport'
import type { LobbyPlayer, MatchEvent, Member, Msg, NetStatus, PlayerId, Pose, Snapshot, TransportHandlers } from './types'
import type { Transport } from './transport'

export type LobbyState = {
  code: string
  hostId: PlayerId
  players: LobbyPlayer[]
  started: boolean
}

export type SessionCallbacks = {
  lobby: (state: LobbyState) => void
  snapshot: (snap: Snapshot) => void
  pose: (id: PlayerId, pose: Pose) => void
  event: (event: MatchEvent) => void
  status: (status: NetStatus, detail?: string) => void
  /** El anfitrión abandonó: la partida termina para todos. */
  hostLeft: () => void
}

/**
 * Une el transporte (Supabase, servidor dedicado o local) con la sala, el lobby y la
 * autoridad del anfitrión. El motor del juego solo ve esta clase.
 */
export class RoomSession {
  selfId = ''
  hostId = ''
  code = ''
  isHost = false
  started = false
  snapshot: Snapshot | null = null
  status: NetStatus = 'idle'
  kind: Transport['kind'] = 'local'
  lobby: LobbyState | null = null

  private transport: Transport
  private names = new Map<PlayerId, string>()
  private ready = new Map<PlayerId, boolean>()
  private members: Member[] = []
  private host: HostAuthority | null = null
  private hostTimer = 0
  private lastSeen = new Map<PlayerId, number>()
  private callbacks: SessionCallbacks
  private startedAt = 0

  constructor(callbacks: SessionCallbacks, transport?: Transport) {
    this.callbacks = callbacks
    this.transport = transport ?? new LocalTransport()
    this.transport.handlers = this.handlers()
    this.kind = this.transport.kind
    this.selfId = this.transport.selfId
  }

  get playerCount(): number {
    return Math.max(1, this.lobby?.players.length ?? 1)
  }

  get localEconomy() {
    return this.snapshot?.players[this.selfId] ?? null
  }

  private handlers(): TransportHandlers {
    return {
      message: (msg, from) => this.onMessage(msg, from),
      status: (status, detail) => {
        this.status = status
        this.callbacks.status(status, detail)
      },
      members: members => this.onMembers(members),
    }
  }

  async createLobby(name: string, autoStart = false): Promise<string> {
    const result = await this.transport.open({ name, create: true })
    this.applyOpen(result, name)
    this.ready.set(this.selfId, true)
    if (autoStart) this.startMatch()
    return result.code
  }

  async joinLobby(code: string, name: string): Promise<void> {
    const result = await this.transport.open({ name, code, create: false })
    this.applyOpen(result, name)
    this.transport.send({ t: 'hello', name })
  }

  private applyOpen(result: { code: string; hostId: PlayerId; hostName: string }, name: string): void {
    this.code = result.code
    this.selfId = this.transport.selfId
    this.hostId = result.hostId
    this.isHost = result.hostId === this.selfId
    this.names.set(this.selfId, name)
    this.names.set(result.hostId, result.hostName)
    this.started = false
    this.snapshot = null
    this.host = null
    if (this.isHost) {
      this.members = [{ id: this.selfId, name }]
      this.publishLobby()
    }
  }

  private onMembers(members: Member[]): void {
    const previous = new Set(this.members.map(m => m.id))
    this.members = members
    for (const m of members) {
      this.names.set(m.id, m.name)
      if (!previous.has(m.id)) this.lastSeen.set(m.id, performance.now())
      this.lastSeen.set(m.id, performance.now())
    }
    // Si el anfitrión desaparece del canal (Supabase no envía un aviso explícito), la
    // partida termina igual que con el relé.
    if (!this.isHost && this.started && this.hostId && !members.some(m => m.id === this.hostId)) {
      this.endBecauseHostLeft()
      return
    }
    if (this.isHost) {
      for (const m of members) this.ready.set(m.id, this.ready.get(m.id) ?? false)
      for (const id of [...this.ready.keys()]) if (!members.some(m => m.id === id)) this.ready.delete(id)
      this.publishLobby()
      this.syncHostRoster()
    }
  }

  private publishLobby(): void {
    const players: LobbyPlayer[] = this.members.map(m => ({
      id: m.id,
      name: m.name,
      ready: this.ready.get(m.id) ?? false,
      connected: true,
    }))
    this.lobby = { code: this.code, hostId: this.hostId, players, started: this.started }
    this.callbacks.lobby(this.lobby)
    this.transport.send({ t: 'lobby', players, started: this.started })
  }

  private syncHostRoster(): void {
    if (!this.host) return
    const ids = new Set(this.members.map(m => m.id))
    for (const id of ids) this.host.setConnected(id, true)
  }

  private onMessage(msg: Msg, from: PlayerId): void {
    switch (msg.t) {
      case 'hello':
        this.names.set(from, msg.name)
        if (this.isHost) {
          this.ready.set(from, this.ready.get(from) ?? false)
          this.publishLobby()
        }
        break
      case 'ready':
        if (this.isHost) {
          this.ready.set(from, msg.ready)
          this.publishLobby()
        }
        break
      case 'lobby':
        if (!this.isHost) {
          this.lobby = { code: this.code, hostId: this.hostId, players: msg.players, started: msg.started }
          this.started = msg.started
          this.callbacks.lobby(this.lobby)
        }
        break
      case 'start':
        if (!this.isHost || this.transport.kind === 'colyseus') this.beginClientMatch()
        break
      case 'pose':
        if (from !== this.selfId) this.callbacks.pose(from, msg.pose)
        this.host?.onPose(from, msg.pose)
        break
      case 'shoot':
        this.host?.onShoot(from, msg)
        break
      case 'throwCoins':
        this.host?.onThrowCoins(from, msg)
        break
      case 'heal':
        this.host?.onHeal(from)
        break
      case 'reload':
        this.host?.onReload(from, msg.weapon ?? 'pistol')
        break
      case 'buy':
        this.host?.onBuy(from, msg.id)
        break
      case 'buyWeapon':
        this.host?.onBuyWeapon(from, msg.weapon)
        break
      case 'snap':
        if (!this.isHost || this.transport.kind === 'colyseus') this.applySnapshot(msg.snap)
        break
      case 'event':
        this.callbacks.event(msg.event)
        break
      case 'left':
        if (this.host) this.host.removePlayer(msg.id)
        break
      case 'hostLeft':
        this.endBecauseHostLeft()
        break
      case 'again':
        if (!this.isHost) {
          this.started = false
          this.snapshot = null
          this.host = null
        }
        break
    }
  }

  private endBecauseHostLeft(): void {
    if (this.isHost) return
    this.started = false
    this.snapshot = null
    this.host = null
    this.callbacks.hostLeft()
  }

  private beginClientMatch(): void {
    this.started = true
    this.startedAt = performance.now()
    this.snapshot = null
  }

  private applySnapshot(snap: Snapshot): void {
    if (this.snapshot && snap.seq <= this.snapshot.seq) return
    this.snapshot = snap
    if (!this.started) this.started = true
    this.callbacks.snapshot(snap)
  }

  setReady(value: boolean): void {
    this.ready.set(this.selfId, value)
    this.transport.send({ t: 'ready', ready: value })
    if (this.isHost) this.publishLobby()
  }

  /** El anfitrión inicia la partida con los jugadores presentes. */
  startMatch(): void {
    if (!this.isHost || this.started) return
    const roster = this.members.map(m => ({ id: m.id, name: this.names.get(m.id) ?? 'Empleado' }))
    if (roster.length === 0) return
    if (this.transport.kind === 'colyseus') {
      this.transport.send({ t: 'start', roster: roster.map(r => r.id) })
      return
    }
    this.started = true
    this.startedAt = performance.now()
    this.host = new HostAuthority(roster, msg => this.transport.send(msg))
    this.transport.send({ t: 'start', roster: roster.map(r => r.id) })
    this.publishLobby()
    this.host.sendSnapshot()
    this.snapshot = this.host.snapshot()
    this.callbacks.snapshot(this.snapshot)
  }

  /** El anfitrión vuelve a la sala de espera para otra partida. */
  backToLobby(): void {
    if (!this.isHost) return
    this.host = null
    this.started = false
    this.snapshot = null
    this.transport.send({ t: 'again' })
    this.publishLobby()
  }

  update(dt: number): void {
    if (this.host) {
      this.host.update(dt)
      this.hostTimer += dt
      const interval = 1 / NET.snapshotHz
      if (this.hostTimer >= interval) {
        this.hostTimer = 0
        this.host.sendSnapshot()
        this.snapshot = this.host.snapshot()
        this.callbacks.snapshot(this.snapshot)
      }
      // Reconexión: los ausentes tienen un tiempo de gracia antes de quedar fuera.
      const now = performance.now()
      for (const p of this.lobby?.players ?? []) {
        if (p.id === this.selfId) continue
        if (p.connected) continue
        const seen = this.lastSeen.get(p.id) ?? now
        if ((now - seen) / 1000 > NET.reconnectGraceSeconds) {
          this.host?.removePlayer(p.id)
          this.ready.delete(p.id)
        }
      }
    }
  }

  sendPose(pose: Pose): void {
    this.transport.send({ t: 'pose', pose })
  }

  sendShoot(seq: number, origin: [number, number, number], dir: [number, number, number], weapon: import('../config/gameConfig').WeaponId = 'pistol', rays?: Array<[number, number, number]>): void {
    this.transport.send({ t: 'shoot', seq, ox: origin[0], oy: origin[1], oz: origin[2], dx: dir[0], dy: dir[1], dz: dir[2], weapon, rays })
  }

  sendReload(weapon: import('../config/gameConfig').WeaponId = 'pistol'): void {
    this.transport.send({ t: 'reload', weapon })
  }

  sendThrowCoins(dir: [number, number, number]): void {
    this.transport.send({ t: 'throwCoins', dx: dir[0], dy: dir[1], dz: dir[2] })
  }

  sendHeal(): void {
    this.transport.send({ t: 'heal' })
  }

  buy(id: UpgradeId): void {
    this.transport.send({ t: 'buy', id })
  }

  buyWeapon(weapon: import('../config/gameConfig').WeaponId): void {
    this.transport.send({ t: 'buyWeapon', weapon })
  }

  leave(): void {
    if (this.code && !this.isHost) this.transport.send({ t: 'left', id: this.selfId })
    this.transport.close()
    this.host = null
    this.started = false
    this.snapshot = null
    this.lobby = null
    this.names.clear()
    this.ready.clear()
    this.members = []
  }

  get elapsedSeconds(): number {
    return this.snapshot?.elapsed ?? 0
  }

  get remainingSeconds(): number {
    return Math.max(0, MATCH.durationSeconds - this.elapsedSeconds)
  }

  get sinceStartSeconds(): number {
    return this.startedAt ? (performance.now() - this.startedAt) / 1000 : 0
  }
}
