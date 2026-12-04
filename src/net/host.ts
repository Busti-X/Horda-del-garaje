import {
  ARENA, COIN, ECONOMY, MATCH, PLAYER, ROSARY, WEAPON, WEAPONS, enemyStats, reloadTimeFor, upgradeCost, waveSettings, weaponDamage,
  type EnemyKind, type UpgradeId, type WeaponId,
} from '../config/gameConfig'
import { COLLIDERS, PROPS, SPAWNS, gateSpawn, stepEnemy } from '../game/world'
import { weaponForSlot, type CoinState, type HotbarSlot, type MatchEvent, type Msg, type PlayerEconomy, type PlayerId, type Pose, type Snapshot } from './types'

type AmmoState = { owned: boolean; mag: number; reloadLeft: number; nextShotAt: number }

type SimPlayer = {
  id: PlayerId
  name: string
  connected: boolean
  pose: Pose
  hp: number
  alive: boolean
  coins: number
  mag: number
  reloadLeft: number
  nextShotAt: number
  damageLevel: number
  reloadLevel: number
  staminaLevel: number
  kills: number
  lastAttackAt: number
  slot: HotbarSlot
  healing: boolean
  healProgress: number
  lastThrowAt: number
  weapons: Record<WeaponId, AmmoState>
}

type SimEnemy = {
  id: number
  kind: EnemyKind
  x: number
  z: number
  hp: number
  dead: boolean
  dying: number
  swing: number
  target: PlayerId | null
  retargetAt: number
  wobble: number
  lastAttackAt: number
}

type SimCoin = { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }

const MAX_COINS = 120

/**
 * Autoridad del anfitrión. Solo corre en el navegador del creador de la sala (o en el modo
 * local) y decide enemigos, oleadas, reloj, daño, salud, monedas y munición. Los clientes
 * envían su pose, sus disparos, sus lanzamientos de monedas y el uso del rosario; reciben
 * instantáneas y eventos.
 */
export class HostAuthority {
  readonly startedAt: number
  private players = new Map<PlayerId, SimPlayer>()
  private enemies: SimEnemy[] = []
  private coins: SimCoin[] = []
  private nextEnemyId = 1
  private nextCoinId = 1
  private elapsed = 0
  private wave = 1
  private resting = false
  private spawnTimer = 0
  private nextWaveAt = 0
  private nextGolemAt = waveSettings(1).golemFirstSeconds
  private rng = mulberry32(Date.now() & 0xffffffff)
  private seq = 0
  private ended = false
  private result: 'win' | 'lose' | null = null
  private playerCount: number

  constructor(
    roster: Array<{ id: PlayerId; name: string }>,
    private readonly send: (msg: Msg) => void,
  ) {
    this.startedAt = Date.now()
    this.playerCount = Math.max(1, roster.length)
    roster.forEach((entry, index) => {
      const spawn = SPAWNS[index % SPAWNS.length]
      this.players.set(entry.id, {
        id: entry.id,
        name: entry.name,
        connected: true,
        pose: { seq: 0, x: spawn.x, z: spawn.z, yaw: spawn.yaw, pitch: 0, moving: false, sprinting: false, aiming: false, slot: 0 },
        hp: PLAYER.maxHp,
        alive: true,
        coins: ECONOMY.startCoins,
        mag: WEAPON.magazine,
        reloadLeft: 0,
        nextShotAt: 0,
        damageLevel: 0,
        reloadLevel: 0,
        staminaLevel: 0,
        kills: 0,
        lastAttackAt: 0,
        slot: 0,
        healing: false,
        healProgress: 0,
        lastThrowAt: -COIN.throwInterval,
        weapons: {
          pistol: { owned: true, mag: WEAPON.magazine, reloadLeft: 0, nextShotAt: 0 },
          smg: { owned: false, mag: WEAPONS.smg.magazine, reloadLeft: 0, nextShotAt: 0 },
          shotgun: { owned: false, mag: WEAPONS.shotgun.magazine, reloadLeft: 0, nextShotAt: 0 },
        },
      })
    })
    this.nextWaveAt = 0
  }

  get finished(): boolean {
    return this.ended
  }

  get matchResult(): 'win' | 'lose' | null {
    return this.result
  }

  get count(): number {
    return this.playerCount
  }

  setConnected(id: PlayerId, connected: boolean): void {
    const p = this.players.get(id)
    if (p) p.connected = connected
  }

  /** Un jugador abandonó definitivamente: su personaje muere y deja de contar para la victoria. */
  removePlayer(id: PlayerId): void {
    const p = this.players.get(id)
    if (!p) return
    p.connected = false
    p.alive = false
    p.healing = false
    this.players.delete(id)
    this.checkEnd()
  }

  update(dt: number): void {
    if (this.ended) return
    const step = Math.min(dt, 0.1)
    this.elapsed = Math.min(MATCH.durationSeconds, this.elapsed + step)
    this.tickEconomy(step)

    // Reloj general: manda sobre las oleadas.
    if (this.elapsed >= MATCH.durationSeconds) {
      this.finish()
      return
    }
    this.updatePhase()

    const cfg = waveSettings(this.wave)
    if (!this.resting) {
      // Golems: pocos y espaciados, pero desde la segunda oleada.
      if (this.elapsed >= this.nextGolemAt && this.aliveOf('golem') < cfg.maxGolems) {
        this.spawnEnemy('golem')
        this.nextGolemAt = this.elapsed + cfg.golemInterval
      }
      // Robots: el enemigo más frecuente.
      const alive = this.enemies.filter(e => !e.dead).length
      this.spawnTimer -= step
      if (this.spawnTimer <= 0 && alive < cfg.maxAlive) {
        const dogs = this.aliveOf('dog')
        const chooseDog = cfg.maxDogs > dogs && this.rng() < cfg.dogChance
        this.spawnEnemy(chooseDog ? 'dog' : 'robot')
        this.spawnTimer = cfg.interval
      }
    }

    // Movimiento y ataques.
    const aliveEnemies = this.enemies.filter(e => !e.dead)
    for (const enemy of aliveEnemies) {
      const stats = enemyStats(enemy.kind)
      if (enemy.retargetAt <= this.elapsed || !this.validTarget(enemy.target)) {
        enemy.target = this.nearestPlayer(enemy)
        enemy.retargetAt = this.elapsed + 0.6 + this.rng() * 0.4
      }
      const target = enemy.target ? this.players.get(enemy.target) : undefined
      if (!target || !target.alive) continue
      const d = Math.hypot(target.pose.x - enemy.x, target.pose.z - enemy.z)
      if (d > stats.attackRange) {
        stepEnemy(enemy, { x: target.pose.x, z: target.pose.z }, stats.speed, step, aliveEnemies, stats.radius, stats.separation)
      } else if (this.elapsed - enemy.lastAttackAt > stats.attackCooldown) {
        enemy.lastAttackAt = this.elapsed
        enemy.swing = 1
        this.damagePlayer(target, stats.damage)
      }
      enemy.wobble += step * (enemy.kind === 'golem' ? 2 : 4)
      enemy.swing = Math.max(0, enemy.swing - step / stats.swingSeconds)
    }

    this.stepCoins(step)

    // Limpieza de muertos: `dying` cuenta la animación de caída y luego desaparecen.
    for (const enemy of this.enemies) if (enemy.dead) enemy.dying -= step
    this.enemies = this.enemies.filter(e => !e.dead || e.dying > -0.6)

    this.checkEnd()
  }

  private aliveOf(kind: EnemyKind): number {
    return this.enemies.filter(e => !e.dead && e.kind === kind).length
  }

  private updatePhase(): void {
    const cycle = MATCH.waveSeconds + MATCH.restSeconds
    const index = Math.floor(this.elapsed / cycle)
    const within = this.elapsed - index * cycle
    const wave = index + 1
    const resting = within >= MATCH.waveSeconds
    if (wave !== this.wave) {
      this.wave = wave
      this.spawnTimer = 0
    }
    if (resting !== this.resting) {
      this.resting = resting
      if (resting) {
        // Recompensa por completar la oleada y respiro entre tandas.
        for (const p of this.players.values()) if (p.alive) p.coins += ECONOMY.coinsPerWave
        this.emit({ kind: 'rest', wave: this.wave })
        this.sendSnapshot()
      } else {
        this.emit({ kind: 'wave', wave: this.wave })
      }
    }
    this.nextWaveAt = resting ? cycle - within : MATCH.waveSeconds - within
  }

  private spawnEnemy(kind: EnemyKind): void {
    const point = gateSpawn(() => this.rng())
    this.enemies.push({
      id: this.nextEnemyId++,
      kind,
      x: point.x,
      z: point.z,
      hp: enemyStats(kind).maxHp,
      dead: false,
      dying: 0,
      swing: 0,
      target: null,
      retargetAt: 0,
      wobble: this.rng() * 6,
      lastAttackAt: -Infinity,
    })
  }

  private validTarget(id: PlayerId | null): boolean {
    const p = id ? this.players.get(id) : undefined
    return !!p && p.alive && p.connected
  }

  private nearestPlayer(enemy: SimEnemy): PlayerId | null {
    let best: PlayerId | null = null
    let bestD = Infinity
    for (const p of this.players.values()) {
      if (!p.alive) continue
      const d = Math.hypot(p.pose.x - enemy.x, p.pose.z - enemy.z)
      if (d < bestD) {
        bestD = d
        best = p.id
      }
    }
    return best
  }

  onPose(id: PlayerId, pose: Pose): void {
    const p = this.players.get(id)
    if (!p) return
    if (pose.seq < p.pose.seq) return
    const candidate = pose.slot ?? 0
    const slot: HotbarSlot = Number.isInteger(candidate) && candidate >= 0 && candidate <= 4 ? candidate : p.slot
    const weapon = weaponForSlot(slot)
    const safeSlot: HotbarSlot = weapon && !p.weapons[weapon].owned ? 0 : slot
    p.pose = { ...pose, slot: safeSlot }
    p.slot = safeSlot
    p.connected = true
  }

  onShoot(id: PlayerId, msg: Extract<Msg, { t: 'shoot' }>): void {
    const p = this.players.get(id)
    if (!p || !p.alive || this.ended) return
    const weapon = msg.weapon ?? weaponForSlot(p.slot) ?? 'pistol'
    if (!Object.hasOwn(WEAPONS, weapon)) return
    const ammo = p.weapons[weapon]
    if (!ammo?.owned || weaponForSlot(p.slot) !== weapon || ammo.reloadLeft > 0 || ammo.mag <= 0) return
    const stats = WEAPONS[weapon]
    if (this.elapsed < ammo.nextShotAt) return
    ammo.nextShotAt = this.elapsed + stats.fireInterval
    ammo.mag -= 1
    if (weapon === 'pistol') p.mag = ammo.mag

    const suppliedRays = Array.isArray(msg.rays) ? msg.rays.slice(0, stats.pelletCount) : []
    const rays: Array<[number, number, number]> = suppliedRays.length
      ? suppliedRays
      : [[msg.dx, msg.dy, msg.dz]]
    // Cada proyectil de la escopeta resuelve su propio impacto; el total nominal no excede
    // el daño de arma y la mejora/reparto se aplican proporcionalmente a cada pellet.
    const hits = new Map<number, number>()
    for (const ray of rays) {
      if (!Array.isArray(ray) || ray.length !== 3 || !ray.every(Number.isFinite)) continue
      const hit = this.raycast(msg.ox, msg.oy, msg.oz, ray[0], ray[1], ray[2], stats.range)
      if (hit) hits.set(hit.id, (hits.get(hit.id) ?? 0) + 1)
    }
    this.emit({ kind: 'shot', by: id, ox: msg.ox, oy: msg.oy, oz: msg.oz, dx: msg.dx, dy: msg.dy, dz: msg.dz, weapon, rays })
    let changed = false
    const perPellet = weaponDamage(weapon, p.damageLevel, this.playerCount) / stats.pelletCount
    for (const [enemyId, count] of hits) {
      const enemy = this.enemies.find(e => e.id === enemyId && !e.dead)
      if (!enemy) continue
      enemy.hp = Math.max(0, enemy.hp - perPellet * count)
      changed = true
      if (enemy.hp <= 0) {
        enemy.dead = true
        enemy.dying = 0.9
        p.kills += 1
        p.coins += enemyStats(enemy.kind).coinsPerKill
        this.emit({ kind: 'kill', id: enemy.id, by: id, enemy: enemy.kind })
      }
    }
    if (changed) this.sendSnapshot()
  }

  /** Lanza 10 monedas físicas; se descuentan del saldo al instante. */
  onThrowCoins(id: PlayerId, msg: Extract<Msg, { t: 'throwCoins' }>): void {
    const p = this.players.get(id)
    if (!p || !p.alive || this.ended) return
    if (p.coins < COIN.throwCost) return
    if (this.elapsed - p.lastThrowAt < COIN.throwInterval) return
    p.lastThrowAt = this.elapsed
    p.coins -= COIN.throwCost

    const len = Math.hypot(msg.dx, msg.dz)
    const nx = len > 1e-4 ? msg.dx / len : -Math.sin(p.pose.yaw)
    const nz = len > 1e-4 ? msg.dz / len : -Math.cos(p.pose.yaw)
    for (let i = 0; i < COIN.throwCount; i += 1) {
      const spread = 0.35
      this.coins.push({
        id: this.nextCoinId++,
        x: p.pose.x + nx * 0.45,
        y: 1.3,
        z: p.pose.z + nz * 0.45,
        vx: nx * COIN.speed + (this.rng() - 0.5) * spread * COIN.speed,
        vy: COIN.lift + (this.rng() - 0.5) * 0.8,
        vz: nz * COIN.speed + (this.rng() - 0.5) * spread * COIN.speed,
        life: COIN.lifeSeconds,
      })
    }
    if (this.coins.length > MAX_COINS) this.coins.splice(0, this.coins.length - MAX_COINS)
    this.emit({ kind: 'coins', by: id })
    this.sendSnapshot()
  }

  /** Alterna la recuperación del rosario del jugador que lo pide. */
  onHeal(id: PlayerId): void {
    const p = this.players.get(id)
    if (!p || !p.alive || this.ended) return
    p.healing = !p.healing
    p.healProgress = 0
    this.sendSnapshot()
  }

  onReload(id: PlayerId, weapon: WeaponId = 'pistol'): void {
    const p = this.players.get(id)
    if (!Object.hasOwn(WEAPONS, weapon)) return
    const ammo = p?.weapons[weapon]
    const stats = WEAPONS[weapon]
    if (!p || !p.alive || !ammo?.owned || weaponForSlot(p.slot) !== weapon || ammo.reloadLeft > 0 || ammo.mag === stats.magazine) return
    if (p.coins < stats.magazinePrice) return
    p.coins -= stats.magazinePrice
    ammo.reloadLeft = reloadTimeFor(weapon, p.reloadLevel)
    if (weapon === 'pistol') p.reloadLeft = ammo.reloadLeft
    this.sendSnapshot()
  }

  onBuyWeapon(id: PlayerId, weapon: WeaponId): void {
    const p = this.players.get(id)
    if (!p || !p.alive || !Object.hasOwn(WEAPONS, weapon) || weapon === 'pistol') return
    const stats = WEAPONS[weapon]
    const ammo = p.weapons[weapon]
    if (ammo.owned || p.coins < stats.shopPrice) return
    p.coins -= stats.shopPrice
    ammo.owned = true
    this.sendSnapshot()
  }

  onBuy(id: PlayerId, upgrade: UpgradeId): void {
    const p = this.players.get(id)
    if (!p || !p.alive) return
    const level = upgrade === 'damage' ? p.damageLevel : upgrade === 'reload' ? p.reloadLevel : p.staminaLevel
    const cost = upgradeCost(upgrade, level)
    if (cost === null || p.coins < cost) return
    p.coins -= cost
    if (upgrade === 'damage') p.damageLevel += 1
    else if (upgrade === 'reload') p.reloadLevel += 1
    else p.staminaLevel += 1
    this.sendSnapshot()
  }

  /** Avanza la recarga, la curación del rosario y las monedas; se llama desde `update`. */
  tickEconomy(dt: number): void {
    const healRate = ROSARY.hpPerTick / ROSARY.secondsPerTick
    for (const p of this.players.values()) {
      for (const id of Object.keys(p.weapons) as WeaponId[]) {
        const ammo = p.weapons[id]
        if (ammo.reloadLeft > 0) {
          ammo.reloadLeft = Math.max(0, ammo.reloadLeft - dt)
          if (ammo.reloadLeft === 0) ammo.mag = WEAPONS[id].magazine
        }
        if (id === 'pistol') {
          p.reloadLeft = ammo.reloadLeft
          p.mag = ammo.mag
        }
      }
      if (!p.healing) continue
      if (!p.alive || p.hp >= PLAYER.maxHp) {
        p.healing = false
        p.healProgress = 0
        continue
      }
      p.hp = Math.min(PLAYER.maxHp, p.hp + healRate * dt)
      p.healProgress += dt / ROSARY.secondsPerTick
      if (p.healProgress >= 1) p.healProgress -= 1
      if (p.hp >= PLAYER.maxHp) {
        p.hp = PLAYER.maxHp
        p.healing = false
        p.healProgress = 0
      }
    }
  }

  private stepCoins(dt: number): void {
    for (const coin of this.coins) {
      coin.vy -= 14 * dt
      coin.x += coin.vx * dt
      coin.y += coin.vy * dt
      coin.z += coin.vz * dt
      if (coin.y <= 0.06) {
        coin.y = 0.06
        coin.vy = Math.abs(coin.vy) * 0.32
        coin.vx *= 0.55
        coin.vz *= 0.55
        if (coin.vy < 0.6) coin.vy = 0
      }
      coin.life -= dt
    }
    this.coins = this.coins.filter(c => c.life > 0)
  }

  snapshot(): Snapshot {
    const players: Record<PlayerId, PlayerEconomy> = {}
    for (const p of this.players.values()) {
      players[p.id] = {
        hp: Math.round(p.hp),
        alive: p.alive,
        coins: p.coins,
        mag: p.weapons.pistol.mag,
        reloading: p.weapons.pistol.reloadLeft > 0,
        reloadLeft: round2(p.weapons.pistol.reloadLeft),
        damageLevel: p.damageLevel,
        reloadLevel: p.reloadLevel,
        staminaLevel: p.staminaLevel,
        kills: p.kills,
        healing: p.healing,
        healProgress: round2(p.healProgress),
        weapons: {
          pistol: { owned: p.weapons.pistol.owned, mag: p.weapons.pistol.mag, reloading: p.weapons.pistol.reloadLeft > 0, reloadLeft: round2(p.weapons.pistol.reloadLeft) },
          smg: { owned: p.weapons.smg.owned, mag: p.weapons.smg.mag, reloading: p.weapons.smg.reloadLeft > 0, reloadLeft: round2(p.weapons.smg.reloadLeft) },
          shotgun: { owned: p.weapons.shotgun.owned, mag: p.weapons.shotgun.mag, reloading: p.weapons.shotgun.reloadLeft > 0, reloadLeft: round2(p.weapons.shotgun.reloadLeft) },
        },
      }
    }
    const coins: CoinState[] = this.coins.map(c => ({ id: c.id, x: round2(c.x), y: round2(c.y), z: round2(c.z) }))
    return {
      seq: ++this.seq,
      phase: this.ended ? 'ended' : 'playing',
      elapsed: this.elapsed,
      wave: this.wave,
      phaseLeft: Math.max(0, this.nextWaveAt),
      resting: this.resting,
      enemies: this.enemies.map(e => ({
        id: e.id,
        kind: e.kind,
        x: round2(e.x),
        z: round2(e.z),
        hp: Math.round(e.hp),
        dying: e.dead,
        swing: round2(e.swing),
      })),
      coins,
      players,
      result: this.result,
    }
  }

  sendSnapshot(): void {
    this.send({ t: 'snap', snap: this.snapshot() })
  }

  private damagePlayer(p: SimPlayer, amount: number): void {
    if (!p.alive) return
    p.hp = Math.max(0, p.hp - amount)
    if (p.hp <= 0) {
      p.alive = false
      p.healing = false
      p.healProgress = 0
      this.emit({ kind: 'death', id: p.id })
    }
    this.sendSnapshot()
  }

  private checkEnd(): void {
    if (this.ended) return
    const anyAlive = [...this.players.values()].some(p => p.alive)
    if (!anyAlive) this.finish()
  }

  private finish(): void {
    if (this.ended) return
    this.ended = true
    this.result = [...this.players.values()].some(p => p.alive) ? 'win' : 'lose'
    this.emit({ kind: 'end', result: this.result })
    this.sendSnapshot()
  }

  private emit(event: MatchEvent): void {
    this.send({ t: 'event', event })
  }

  /** Rayo contra enemigos y muebles; devuelve el enemigo más cercano golpeado. */
  private raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range = WEAPON.range): { id: number } | null {
    const len = Math.hypot(dx, dy, dz) || 1
    const nx = dx / len
    const ny = dy / len
    const nz = dz / len
    let bestT = range
    let hitEnemy: SimEnemy | null = null

    for (const enemy of this.enemies) {
      if (enemy.dead) continue
      const stats = enemyStats(enemy.kind)
      const t = rayCylinder(ox, oy, oz, nx, ny, nz, enemy.x, enemy.z, stats.radius, stats.height)
      if (t !== null && t < bestT) {
        bestT = t
        hitEnemy = enemy
      }
    }
    for (const box of COLLIDERS) {
      // Los muebles bloquean solo hasta su altura real; los muros, hasta el techo.
      const top = (box as { height?: number }).height ?? ARENA.height
      const t = rayBox(ox, oy, oz, nx, ny, nz, box.minX, box.maxX, 0, top, box.minZ, box.maxZ)
      if (t !== null && t < bestT) {
        bestT = t
        hitEnemy = null
      }
    }
    for (const prop of PROPS) {
      if (prop.kind === 'lamp') continue
      const t = rayBox(ox, oy, oz, nx, ny, nz, prop.minX, prop.maxX, 0, prop.height, prop.minZ, prop.maxZ)
      if (t !== null && t < bestT) {
        bestT = t
        hitEnemy = null
      }
    }
    return hitEnemy ? { id: hitEnemy.id } : null
  }
}

function rayCylinder(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cx: number, cz: number, r: number, h: number): number | null {
  const px = ox - cx
  const pz = oz - cz
  const a = dx * dx + dz * dz
  if (a < 1e-6) return null
  const b = 2 * (px * dx + pz * dz)
  const c = px * px + pz * pz - r * r
  const disc = b * b - 4 * a * c
  if (disc < 0) return null
  const sq = Math.sqrt(disc)
  for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
    if (t < 0) continue
    const y = oy + dy * t
    if (y >= 0 && y <= h) return t
  }
  return null
}

function rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): number | null {
  let tmin = 0
  let tmax = Infinity
  const axes: Array<[number, number, number, number]> = [
    [ox, dx, minX, maxX],
    [oy, dy, minY, maxY],
    [oz, dz, minZ, maxZ],
  ]
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null
      continue
    }
    let t1 = (lo - o) / d
    let t2 = (hi - o) / d
    if (t1 > t2) [t1, t2] = [t2, t1]
    tmin = Math.max(tmin, t1)
    tmax = Math.min(tmax, t2)
    if (tmin > tmax) return null
  }
  return tmin
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100
}
