import type { EnemyKind, UpgradeId, WeaponId } from '../config/gameConfig'

/** Identificador efímero del jugador dentro de una sala. */
export type PlayerId = string

/** Espacios: 1-3 armas, 4 monedas y 5 rosario. */
export type HotbarSlot = 0 | 1 | 2 | 3 | 4

export const weaponForSlot = (slot: HotbarSlot): WeaponId | null =>
  slot === 0 ? 'pistol' : slot === 1 ? 'smg' : slot === 2 ? 'shotgun' : null

export type LobbyPlayer = {
  id: PlayerId
  name: string
  ready: boolean
  connected: boolean
}

export type Member = { id: PlayerId; name: string }

export type Pose = {
  /** Número de secuencia creciente; las poses viejas se descartan. */
  seq: number
  x: number
  z: number
  yaw: number
  pitch: number
  moving: boolean
  sprinting: boolean
  aiming: boolean
  /** Espacio de la hotbar seleccionado. */
  slot?: HotbarSlot
}

export type EnemyState = {
  id: number
  kind: EnemyKind
  x: number
  z: number
  hp: number
  /** 0 = vivo, 1 = muriendo (animación corta antes de desaparecer). */
  dying: boolean
  /** Progreso del golpe (1 = recién golpeado, baja hasta 0). */
  swing: number
}

/** Moneda lanzada: objeto físico compartido, no confundir con el saldo de la tienda. */
export type CoinState = {
  id: number
  x: number
  y: number
  z: number
}

export type PlayerEconomy = {
  hp: number
  alive: boolean
  coins: number
  mag: number
  reloading: boolean
  reloadLeft: number
  damageLevel: number
  reloadLevel: number
  staminaLevel: number
  kills: number
  /** El rosario está recuperando salud en este momento. */
  healing: boolean
  /** Avance hacia el próximo tramo de 10 puntos (0..1). */
  healProgress: number
  /** Inventario individual, incluida munición y recargas pendientes por arma. */
  weapons: Record<WeaponId, { owned: boolean; mag: number; reloading: boolean; reloadLeft: number }>
}

export type MatchPhase = 'lobby' | 'playing' | 'ended'

export type Snapshot = {
  seq: number
  phase: MatchPhase
  /** Segundos transcurridos de la partida (reloj del anfitrión). */
  elapsed: number
  wave: number
  /** Segundos restantes de la oleada o del descanso. */
  phaseLeft: number
  resting: boolean
  enemies: EnemyState[]
  coins: CoinState[]
  players: Record<PlayerId, PlayerEconomy>
  result: 'win' | 'lose' | null
}

export type MatchEvent =
  | { kind: 'wave'; wave: number }
  | { kind: 'rest'; wave: number }
  | { kind: 'kill'; id: number; by: PlayerId; enemy: EnemyKind }
  | { kind: 'shot'; by: PlayerId; ox: number; oy: number; oz: number; dx: number; dy: number; dz: number; weapon?: WeaponId; rays?: Array<[number, number, number]> }
  | { kind: 'coins'; by: PlayerId }
  | { kind: 'death'; id: PlayerId }
  | { kind: 'end'; result: 'win' | 'lose' }

export type Msg =
  | { t: 'hello'; name: string }
  | { t: 'ready'; ready: boolean }
  | { t: 'lobby'; players: LobbyPlayer[]; started: boolean }
  | { t: 'start'; roster: PlayerId[] }
  | { t: 'pose'; pose: Pose }
  | { t: 'shoot'; seq: number; ox: number; oy: number; oz: number; dx: number; dy: number; dz: number; weapon?: WeaponId; rays?: Array<[number, number, number]> }
  | { t: 'throwCoins'; dx: number; dy: number; dz: number }
  | { t: 'heal' }
  | { t: 'reload'; weapon?: WeaponId }
  | { t: 'buy'; id: UpgradeId }
  | { t: 'buyWeapon'; weapon: WeaponId }
  | { t: 'snap'; snap: Snapshot }
  | { t: 'event'; event: MatchEvent }
  | { t: 'left'; id: PlayerId }
  | { t: 'hostLeft' }
  | { t: 'again' }

export type NetStatus = 'idle' | 'connecting' | 'online' | 'reconnecting' | 'error' | 'closed'

export type TransportKind = 'local' | 'supabase' | 'ws' | 'colyseus'

export type OpenOptions = { name: string; code?: string; create: boolean }
export type OpenResult = { code: string; hostId: PlayerId; hostName: string }

export type TransportHandlers = {
  message: (msg: Msg, from: PlayerId) => void
  status: (status: NetStatus, detail?: string) => void
  members: (members: Member[]) => void
}
