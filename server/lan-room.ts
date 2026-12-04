import { randomInt } from 'node:crypto'
import { Room, type Client } from 'colyseus'
import { ARENA, NET, PLAYER } from '../src/config/gameConfig.ts'
import { HostAuthority } from '../src/net/host.ts'
import type { LobbyPlayer, MatchEvent, Msg, PlayerId, Pose, Snapshot } from '../src/net/types.ts'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_PLAYERS = Math.max(2, Math.min(4, Number(process.env.MAX_PLAYERS ?? 4) || 4))
const ROOM_IDS = new Set<string>()

type Member = { id: string; name: string; ready: boolean; playerKey: string }
type ActionEnvelope = { from: string; m: Msg }

function code6(): string {
  let code = ''
  for (let i = 0; i < 6; i++) code += ALPHABET[randomInt(ALPHABET.length)]
  return code
}

function cleanName(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/[<>\u0000-\u001f]/g, '').slice(0, 16) || 'Empleado' : 'Empleado'
}

function isFiniteTuple(value: unknown, count: number): value is number[] {
  return Array.isArray(value) && value.length === count && value.every(v => typeof v === 'number' && Number.isFinite(v))
}

export class LanRoom extends Room {
  maxClients = MAX_PLAYERS
  autoDispose = true
  private code = ''
  private hostId = ''
  private members = new Map<string, Member>()
  private poses = new Map<string, Pose>()
  private poseTimes = new Map<string, number>()
  private authority: HostAuthority | null = null
  private started = false
  private lastTick = 0

  onCreate(): void {
    for (let i = 0; i < 128; i++) {
      const candidate = code6()
      if (!ROOM_IDS.has(candidate)) {
        this.code = candidate
        this.roomId = candidate
        ROOM_IDS.add(candidate)
        break
      }
    }
    if (!this.code) throw new Error('No fue posible generar un código de sala único.')
    this.maxClients = MAX_PLAYERS
    this.maxMessagesPerSecond = 120
    this.setMetadata({ code: this.code })
    this.onMessage('sync', client => {
      const member = this.members.get(client.sessionId)
      if (!member) return
      client.send('welcome', { code: this.code, hostId: this.hostId, hostName: this.members.get(this.hostId)?.name ?? 'Anfitrión' })
      client.send('members', this.memberList())
      client.send('action', { from: 'server', m: { t: 'lobby', players: this.lobbyPlayers(), started: this.started } satisfies Msg })
      if (this.started && this.authority) {
        client.send('action', { from: 'server', m: { t: 'start', roster: [...this.members.keys()] } satisfies Msg })
        client.send('action', { from: 'server', m: { t: 'snap', snap: this.authority.snapshot() } satisfies Msg })
      }
    })
    this.onMessage('action', (client, raw) => this.handleAction(client, raw))
    this.clock.setInterval(() => this.tick(), 1000 / NET.snapshotHz)
  }

  onAuth(client: Client, options: unknown): boolean {
    if (this.started) return false
    if (!options || typeof options !== 'object') return false
    const o = options as { name?: unknown; playerKey?: unknown }
    const name = cleanName(o.name)
    if (name.length > 16 || typeof o.playerKey !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(o.playerKey)) return false
    for (const member of this.members.values()) if (member.playerKey === o.playerKey && member.id !== client.sessionId) return false
    return true
  }

  onJoin(client: Client, options: { name?: unknown; playerKey?: unknown }): void {
    if (!this.hostId) this.hostId = client.sessionId
    const member = { id: client.sessionId, name: cleanName(options?.name), ready: client.sessionId === this.hostId, playerKey: String(options?.playerKey ?? '') }
    this.members.set(client.sessionId, member)
    if (this.authority) this.authority.setConnected(client.sessionId, true)
    this.broadcastMembers(client)
    this.broadcastLobby(client)
  }

  onLeave(client: Client): void {
    const wasHost = client.sessionId === this.hostId
    this.members.delete(client.sessionId)
    this.poses.delete(client.sessionId)
    this.poseTimes.delete(client.sessionId)
    this.authority?.removePlayer(client.sessionId)
    if (wasHost) {
      this.broadcastAction('server', { t: 'hostLeft' })
      this.started = false
      this.authority = null
      for (const other of this.clients) other.leave(4000, 'El anfitrión cerró la sala')
      return
    }
    this.broadcastAction(client.sessionId, { t: 'left', id: client.sessionId })
    this.broadcastMembers()
    this.broadcastLobby()
  }

  onDispose(): void {
    ROOM_IDS.delete(this.code)
  }

  private memberList() {
    return [...this.members.values()].map(({ id, name }) => ({ id, name }))
  }

  private lobbyPlayers(): LobbyPlayer[] {
    return [...this.members.values()].map(m => ({ id: m.id, name: m.name, ready: m.ready, connected: true }))
  }

  private broadcastMembers(except?: Client): void {
    this.broadcast('members', this.memberList(), except ? { except } : undefined)
  }

  private broadcastLobby(except?: Client): void {
    this.broadcastAction('server', { t: 'lobby', players: this.lobbyPlayers(), started: this.started }, except)
  }

  private broadcastAction(from: string, m: Msg, except?: Client): void {
    this.broadcast('action', { from, m } satisfies ActionEnvelope, except ? { except } : undefined)
  }

  private handleAction(client: Client, raw: unknown): void {
    if (!this.members.has(client.sessionId) || !raw || typeof raw !== 'object') return
    const msg = raw as Msg
    if (!('t' in msg) || typeof msg.t !== 'string') return
    if (msg.t === 'hello') {
      const member = this.members.get(client.sessionId)!
      member.name = cleanName(msg.name)
      this.broadcastMembers()
      this.broadcastLobby()
      return
    }
    if (msg.t === 'ready') {
      if (typeof msg.ready !== 'boolean' || this.started) return
      this.members.get(client.sessionId)!.ready = msg.ready
      this.broadcastLobby()
      return
    }
    if (msg.t === 'start') {
      if (client.sessionId !== this.hostId || this.started || this.members.size < 1) return
      const roster = [...this.members.values()].map(({ id, name }) => ({ id, name }))
      this.started = true
      this.authority = new HostAuthority(roster, outgoing => this.broadcastAction('server', outgoing))
      this.lastTick = Date.now()
      this.broadcastAction('server', { t: 'start', roster: roster.map(p => p.id) })
      this.broadcastLobby()
      this.authority.sendSnapshot()
      return
    }
    if (msg.t === 'again') {
      if (client.sessionId !== this.hostId) return
      this.started = false
      this.authority = null
      this.broadcastAction('server', { t: 'again' })
      this.broadcastLobby()
      return
    }
    if (msg.t === 'pose') {
      if (!this.validPose(client.sessionId, msg.pose)) return
      this.poses.set(client.sessionId, msg.pose)
      this.poseTimes.set(client.sessionId, Date.now())
      this.authority?.onPose(client.sessionId, msg.pose)
      this.broadcastAction(client.sessionId, msg, client)
      return
    }
    if (!this.authority || !this.started) return
    switch (msg.t) {
      case 'shoot':
        if (!this.validShot(client.sessionId, msg)) return
        this.authority.onShoot(client.sessionId, msg)
        break
      case 'throwCoins':
        if (isFiniteTuple([msg.dx, msg.dy, msg.dz], 3)) this.authority.onThrowCoins(client.sessionId, msg)
        break
      case 'heal': this.authority.onHeal(client.sessionId); break
      case 'reload':
        if (msg.weapon === undefined || ['pistol', 'smg', 'shotgun'].includes(msg.weapon)) this.authority.onReload(client.sessionId, msg.weapon)
        break
      case 'buy':
        if (['damage', 'reload', 'stamina'].includes(msg.id)) this.authority.onBuy(client.sessionId, msg.id)
        break
      case 'buyWeapon':
        if (['pistol', 'smg', 'shotgun'].includes(msg.weapon)) this.authority.onBuyWeapon(client.sessionId, msg.weapon)
        break
    }
  }

  private validPose(id: string, pose: Pose): boolean {
    if (!pose || typeof pose !== 'object' || !Number.isSafeInteger(pose.seq) || pose.seq < 0) return false
    if (![pose.x, pose.z, pose.yaw, pose.pitch].every(Number.isFinite) || typeof pose.moving !== 'boolean' || typeof pose.sprinting !== 'boolean' || typeof pose.aiming !== 'boolean') return false
    if (Math.abs(pose.x) > ARENA.width / 2 + 1 || Math.abs(pose.z) > ARENA.depth / 2 + 1) return false
    if (pose.slot !== undefined && (!Number.isInteger(pose.slot) || pose.slot < 0 || pose.slot > 4)) return false
    const previous = this.poses.get(id)
    const last = this.poseTimes.get(id)
    if (previous && pose.seq <= previous.seq) return false
    if (previous && last !== undefined) {
      const elapsed = Math.max(0.03, Math.min(0.5, (Date.now() - last) / 1000))
      const allowed = (pose.sprinting ? PLAYER.sprintSpeed : PLAYER.walkSpeed) * elapsed + 1.2
      if (Math.hypot(pose.x - previous.x, pose.z - previous.z) > allowed) return false
    }
    return true
  }

  private validShot(id: string, msg: Extract<Msg, { t: 'shoot' }>): boolean {
    if (!isFiniteTuple([msg.ox, msg.oy, msg.oz, msg.dx, msg.dy, msg.dz], 6)) return false
    const pose = this.poses.get(id)
    if (!pose || Math.hypot(msg.ox - pose.x, msg.oz - pose.z) > 1.5 || msg.oy < 0.2 || msg.oy > 2.5) return false
    const len = Math.hypot(msg.dx, msg.dy, msg.dz)
    if (len < 0.5 || len > 1.5) return false
    if (!Number.isSafeInteger(msg.seq) || msg.seq < 0) return false
    if (msg.weapon !== undefined && !['pistol', 'smg', 'shotgun'].includes(msg.weapon)) return false
    if (msg.rays !== undefined && (!Array.isArray(msg.rays) || msg.rays.length > 8 || msg.rays.some(ray => !isFiniteTuple(ray, 3)))) return false
    return true
  }

  private tick(): void {
    if (!this.authority || !this.started) return
    const now = Date.now()
    const dt = Math.max(0, Math.min(0.1, (now - this.lastTick) / 1000))
    this.lastTick = now
    this.authority.update(dt)
    this.authority.sendSnapshot()
  }
}
