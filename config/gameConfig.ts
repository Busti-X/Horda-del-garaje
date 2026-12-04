/**
 * Todos los parámetros ajustables del juego viven aquí.
 * Cambiar estos valores (o sobreescribirlos desde `src/config/override.ts`) basta para
 * reequilibrar la partida sin tocar la lógica de los módulos.
 */

export const ARENA = {
  /** Ancho interior del garaje (eje X) en metros. */
  width: 34,
  /** Fondo interior del garaje (eje Z) en metros. */
  depth: 26,
  height: 5.2,
  /** Anchura del portón por el que entran los robots. */
  gateWidth: 8,
  wallThickness: 0.6,
}

export const MATCH = {
  /** Duración total exacta de la partida. */
  durationSeconds: 13 * 60,
  /** Duración de cada oleada. */
  waveSeconds: 60,
  /** Descanso entre oleadas. */
  restSeconds: 25,
  maxPlayers: 4,
}

export const PLAYER = {
  maxHp: 100,
  radius: 0.42,
  height: 1.75,
  walkSpeed: 4.3,
  sprintSpeed: 7.2,
  acceleration: 46,
  /** Aceleración al pasar a correr: muy alta para que Shift responda casi al instante. */
  sprintAcceleration: 110,
  damping: 12,
  staminaMax: 100,
  /** Stamina consumida por segundo al correr. */
  staminaDrain: 16,
  /** Stamina recuperada por segundo al no correr. */
  staminaRegen: 11,
  /** Con la barra por debajo de este valor no se puede volver a correr. */
  sprintThreshold: 22,
  /** Espera antes de que la stamina empiece a regenerarse tras correr. */
  regenDelay: 0.35,
  respawnSeconds: 0,
}

export const WEAPON = {
  name: 'Pistola de servicio',
  /** Daño base antes de dividir entre jugadores y aplicar mejoras. */
  baseDamage: 40,
  magazine: 12,
  /** Tiempo de recarga base en segundos. */
  reloadSeconds: 1.6,
  /** Cadencia mínima entre disparos. */
  fireInterval: 0.24,
  range: 45,
  /** Dispersión en radianes al disparar sin apuntar: muy volátil a propósito. */
  spreadHip: 0.2,
  /** Dispersión en radianes al disparar en modo apuntado: casi nula. */
  spreadAim: 0.003,
  /** Precio de un cargador nuevo. */
  magazinePrice: 20,
}

export type WeaponId = 'pistol' | 'smg' | 'shotgun'
export type WeaponStats = {
  name: string
  baseDamage: number
  magazine: number
  reloadSeconds: number
  fireInterval: number
  range: number
  spreadHip: number
  spreadAim: number
  pelletCount: number
  magazinePrice: number
  shopPrice: number
  automatic: boolean
}

/** Todas las armas usan las mismas mejoras y el mismo reparto de daño por jugadores. */
export const WEAPONS: Record<WeaponId, WeaponStats> = {
  pistol: {
    name: WEAPON.name, baseDamage: WEAPON.baseDamage, magazine: WEAPON.magazine,
    reloadSeconds: WEAPON.reloadSeconds, fireInterval: WEAPON.fireInterval, range: WEAPON.range,
    spreadHip: WEAPON.spreadHip, spreadAim: WEAPON.spreadAim, pelletCount: 1,
    magazinePrice: WEAPON.magazinePrice, shopPrice: 0, automatic: false,
  },
  smg: {
    name: 'Subfusil', baseDamage: 20, magazine: 18, reloadSeconds: 2.25,
    fireInterval: 0.095, range: 38, spreadHip: 0.16, spreadAim: 0.022,
    pelletCount: 1, magazinePrice: 28, shopPrice: 180, automatic: true,
  },
  shotgun: {
    name: 'Escopeta', baseDamage: 76, magazine: 4, reloadSeconds: WEAPON.reloadSeconds,
    fireInterval: 0.78, range: 55, spreadHip: 0.105, spreadAim: 0.06,
    pelletCount: 8, magazinePrice: 34, shopPrice: 230, automatic: false,
  },
}

export const WEAPON_ORDER: WeaponId[] = ['pistol', 'smg', 'shotgun']

export const ECONOMY = {
  startCoins: 140,
  coinsPerKill: 18,
  /** Monedas extra por sobrevivir una oleada completa. */
  coinsPerWave: 25,
}

export const ENEMY = {
  maxHp: 80,
  speed: 1.5,
  radius: 0.5,
  /** Daño por golpe al jugador. */
  damage: 10,
  /** Distancia a la que golpea. */
  attackRange: 1.5,
  attackCooldown: 1.1,
  /** Duración de la animación de golpe. */
  swingSeconds: 0.35,
  /** Altura del volumen que usan los disparos. */
  height: 1.9,
  /** Monedas que paga cada baja. */
  coinsPerKill: 18,
  /** Separación mínima entre robots para que no se apilen. */
  separation: 1.05,
  spawnMargin: 0.6,
}

/**
 * Golem: el segundo enemigo. Mucho más grande, lento y resistente, y golpea mucho más
 * fuerte. Los parámetros están separados de los del robot y son configurables.
 */
export const GOLEM = {
  maxHp: 360,
  speed: 0.95,
  radius: 0.85,
  damage: 26,
  attackRange: 2.3,
  attackCooldown: 1.9,
  swingSeconds: 0.7,
  height: 2.8,
  coinsPerKill: 55,
  separation: 2.0,
  spawnMargin: 0.6,
}

/** Perro robot: veloz, frágil y de golpes rápidos pero más débiles. */
export const DOG = {
  maxHp: 56,
  speed: 3.4,
  radius: 0.43,
  damage: 5,
  attackRange: 0.95,
  attackCooldown: 0.58,
  swingSeconds: 0.24,
  height: 0.95,
  coinsPerKill: 22,
  separation: 0.9,
  spawnMargin: 0.6,
}

export type EnemyKind = 'robot' | 'golem' | 'dog'

export type EnemyStats = typeof ENEMY | typeof GOLEM | typeof DOG

/** Parámetros del enemigo según su tipo. */
export function enemyStats(kind: EnemyKind): EnemyStats {
  return kind === 'golem' ? GOLEM : kind === 'dog' ? DOG : ENEMY
}

/** Rosario: recuperación lenta y gradual de salud. */
export const ROSARY = {
  /** Puntos de salud recuperados por tick. */
  hpPerTick: 10,
  /** Segundos que tarda cada tick. */
  secondsPerTick: 7,
}

/** Monedas lanzadas: objetos físicos, separados del saldo gastado en la tienda. */
export const COIN = {
  throwCount: 10,
  throwCost: 10,
  throwInterval: 0.5,
  speed: 6.5,
  lift: 3.1,
  lifeSeconds: 12,
}

/** Cámara: tercera persona centrada y versión sobre el hombro al apuntar. */
export const CAMERA = {
  fov: 72,
  aimFov: 66,
  pivotHeight: 1.5,
  normalDistance: 4.3,
  aimDistance: 3.4,
  aimHeight: 1.55,
  /** Desplazamiento lateral hacia el hombro derecho al apuntar. */
  aimSide: 0.8,
  minHeight: 0.85,
  /** Suavizado del seguimiento (más alto = más pegada a la posición deseada). */
  followRate: 18,
  /** Suavizado del cambio entre tercera persona y hombro. */
  aimRate: 9,
}

/** Oleada n: aumenta cantidad y frecuencia, y el perro se incorpora gradualmente. */
export function waveSettings(wave: number) {
  const w = Math.max(1, wave)
  return {
    /** Segundos entre apariciones. */
    interval: Math.max(0.42, 2.5 - 0.2 * (w - 1)),
    /** Robots vivos al mismo tiempo. */
    maxAlive: Math.min(30, 5 + 3 * w),
    /** Segundos de partida a partir de los que aparece el primer golem. */
    golemFirstSeconds: 95,
    /** Segundos entre golems; se acorta en las oleadas avanzadas. */
    golemInterval: Math.max(25, 62 - 5 * w),
    /** Golems vivos al mismo tiempo. */
    maxGolems: Math.min(5, Math.floor(w / 2)),
    /** Máximo de perros activos; aparecen a partir de la oleada 3. */
    maxDogs: w < 3 ? 0 : Math.min(8, Math.floor((w - 1) / 2)),
    /** Probabilidad de que una aparición no-golem sea perro. */
    dogChance: w < 3 ? 0 : Math.min(0.48, 0.12 + (w - 3) * 0.045),
  }
}

export type UpgradeId = 'damage' | 'reload' | 'stamina'

export type UpgradeDef = {
  id: UpgradeId
  name: string
  description: string
  maxLevel: number
  /** Coste de pasar del nivel `level` al siguiente. */
  cost: (level: number) => number
  /** Texto del beneficio que aporta el nivel indicado. */
  benefit: (level: number) => string
}

export const UPGRADES: UpgradeDef[] = [
  {
    id: 'damage',
    name: 'Daño',
    description: 'Aumenta el daño de la pistola. El escalado por cantidad de jugadores se sigue aplicando encima.',
    maxLevel: 5,
    cost: level => 90 + level * 60,
    benefit: level => `+${level * 20}% de daño (${formatPercent(1 + level * 0.2)} del daño base)`,
  },
  {
    id: 'reload',
    name: 'Recarga',
    description: 'Reduce el tiempo que tarda la pistola en recargar un cargador nuevo.',
    maxLevel: 4,
    cost: level => 70 + level * 55,
    benefit: level => `−${level * 12}% de tiempo de recarga`,
  },
  {
    id: 'stamina',
    name: 'Stamina',
    description: 'Mejora la eficiencia de la barra: cada punto rinde más tiempo corriendo.',
    maxLevel: 4,
    cost: level => 65 + level * 50,
    benefit: level => `−${level * 15}% de consumo al correr`,
  },
]

export function upgradeCost(id: UpgradeId, level: number): number | null {
  const def = UPGRADES.find(u => u.id === id)
  if (!def || level >= def.maxLevel) return null
  return def.cost(level)
}

/** Daño de un disparo: base × mejora ÷ jugadores en la partida. */
export function shotDamage(damageLevel: number, playerCount: number): number {
  return weaponDamage('pistol', damageLevel, playerCount)
}

export function weaponDamage(id: WeaponId, damageLevel: number, playerCount: number): number {
  const players = Math.min(MATCH.maxPlayers, Math.max(1, playerCount))
  return (WEAPONS[id].baseDamage * (1 + damageLevel * 0.2)) / players
}

export function reloadTime(reloadLevel: number): number {
  return reloadTimeFor('pistol', reloadLevel)
}

export function reloadTimeFor(id: WeaponId, reloadLevel: number): number {
  return Math.max(0.5, WEAPONS[id].reloadSeconds * (1 - reloadLevel * 0.12))
}

export function staminaDrain(staminaLevel: number): number {
  return PLAYER.staminaDrain * (1 - staminaLevel * 0.15)
}

/** Porcentaje del daño base que hace cada jugador según cuántos juegan. */
export function damageShare(playerCount: number): number {
  return 1 / Math.min(MATCH.maxPlayers, Math.max(1, playerCount))
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`
}

/** Parámetros de red. */
export const NET = {
  /** Frecuencia de las poses del jugador local. */
  poseHz: 20,
  /** Frecuencia de las instantáneas del anfitrión. */
  snapshotHz: 12,
  /** Tiempo máximo que se proyecta a otro jugador. */
  maxLeadSeconds: 0.2,
  /** Suavizado del salto entre poses. */
  smoothSeconds: 0.06,
  /** Distancia a la que se salta en vez de interpolar. */
  snapDistance: 2.2,
  /** Tiempo de gracia para reconectar. */
  reconnectGraceSeconds: 45,
}
