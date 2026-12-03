// Tek bir ajan: kapıdan yürüyerek gelen, masasına oturan, yazan, düşünen, el
// sallayan, bitince zıplayan ve yürüyerek çıkan küçük kil figür.
// Uyarlama: develop212/agent-floor (MIT) src/world/Character.ts — bkz. NOTICE.md.
// Fark: seçim/hover yok; masasız "ayakta" koltuk (denetçi) var; gölge yok.
// Birim metredir; sahne ölçeği AgentCrew'de uygulanır. İleri yön -Z.
import * as THREE from 'three'
import { Kit, G, Spring, damp, dampAngle } from './kit'
import { looksFor, shirtFor, STATUS_COLORS } from './palette'

const SEAT_H = 0.5
const STAND_H = 0.78
const WALK_SPEED = 1.7
const CODING_STATUS = new Map([['Kodluyor', 'working'], ['Düşünüyor', 'thinking']])

// ── Rozetler: paylaşılan canvas dokuları ─────────────────────────────────────
const badgeCache = new Map()
function badge(kind) {
  let m = badgeCache.get(kind)
  if (m) return m
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')
  const color = STATUS_COLORS[kind]
  ctx.shadowColor = 'rgba(0,0,0,0.3)'
  ctx.shadowBlur = 10
  ctx.shadowOffsetY = 3
  ctx.fillStyle = kind === 'thinking' ? '#ffffff' : color
  ctx.beginPath(); ctx.arc(64, 60, 46, 0, Math.PI * 2); ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = '#ffffff'
  ctx.fillStyle = '#ffffff'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (kind === 'done') {
    ctx.lineWidth = 12
    ctx.beginPath(); ctx.moveTo(42, 62); ctx.lineTo(58, 78); ctx.lineTo(88, 46); ctx.stroke()
  } else if (kind === 'thinking') {
    ctx.fillStyle = color
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(40 + i * 24, 60, 8, 0, Math.PI * 2); ctx.fill() }
  } else {
    ctx.fillRect(58, 30, 12, 38)
    ctx.beginPath(); ctx.arc(64, 84, 7.5, 0, Math.PI * 2); ctx.fill()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  m = new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true, fog: false })
  badgeCache.set(kind, m)
  return m
}

const ringGeo = new THREE.RingGeometry(0.42, 0.56, 32)

function buildLaptop() {
  const kit = new Kit()
  kit.add(G.rbox(0.38, 0.032, 0.3, 0.009), '#505d73')
  for (let row = 0; row < 4; row++) {
    for (let key = 0; key < 9; key++) {
      kit.add(G.box(0.028, 0.007, 0.023), '#151d2b', (key - 4) * 0.037, 0.019, -0.095 + row * 0.034)
    }
  }
  kit.add(G.box(0.1, 0.004, 0.064), '#303b4e', 0, 0.017, 0.099)

  const lid = new Kit()
  lid.add(G.rbox(0.38, 0.24, 0.022, 0.009), '#505d73', 0, 0.12, 0)
  lid.add(G.box(0.347, 0.202, 0.003), '#142239', 0, 0.124, 0.012)
  for (let line = 0; line < 5; line++) {
    lid.add(G.box(0.12 + (line % 3) * 0.039, 0.009, 0.003), line % 2 ? '#81bcff' : '#65e6ba', -0.05, 0.192 - line * 0.028, 0.014)
  }
  lid.add(G.box(0.048, 0.028, 0.003), '#a0afc5', 0, 0.12, -0.012)
  const screen = lid.build()
  screen.position.set(0, 0.01, -0.137)
  screen.rotation.x = -0.32
  const laptop = kit.build()
  laptop.add(screen)
  laptop.visible = false
  return laptop
}

export class Character {
  constructor(agent) {
    this.id = agent.id
    this.root = new THREE.Group()
    this.body = new THREE.Group()
    this.torso = new THREE.Group()
    this.head = new THREE.Group()
    this.armL = new THREE.Group()
    this.armR = new THREE.Group()
    this.legL = new THREE.Group()
    this.legR = new THREE.Group()
    this.shinL = new THREE.Group()
    this.shinR = new THREE.Group()
    this.eyes = new THREE.Group()

    this.badge = new THREE.Sprite(badge('thinking'))
    this.badgeKind = null
    this.badgeScale = new Spring(0, { response: 0.35, damping: 0.62 })
    this.fade = new Spring(1, { response: 0.4, damping: 1 })
    this.hop = new Spring(0, { response: 0.28, damping: 0.45 })
    this.shake = 0

    this.mode = 'seated'        // walking | seated | leaving | gone
    this.path = []
    this.speed = WALK_SPEED
    this.seat = null
    this.status = 'idle'
    this.sitAmount = 1
    this.walkPhase = 0
    this.blinkAt = 0
    this.lookTarget = null
    this.lookUntil = 0
    this.gestureUntil = 0
    this.onGone = null

    const look = looksFor(agent.id)
    this.phase = (look.hairStyle + 1) * 1.7
    const shirt = shirtFor(agent.kind === 'lead' ? 'lead' : agent.kind === 'verifier' ? 'verifier' : agent.role)
    const skin = look.skin, hair = look.hair, pants = look.pants, dark = '#1d1f24'

    const bake = (target, describe) => { const k = new Kit(); describe(k); target.add(k.build()) }

    this.torso.position.y = 0.3
    bake(this.torso, (k) => {
      k.add(G.capsule(0.2, 0.2), shirt, 0, 0, 0)
      k.add(G.cyl(0.07, 0.08, 0.06, 12), skin, 0, 0.22, 0)
    })
    this.body.add(this.torso)

    this.head.position.y = 0.52
    bake(this.head, (k) => {
      k.add(G.sphere(0.25), skin)
      for (const side of [-1, 1]) k.add(G.sphere(0.035, 8, 6), '#f19a8a', side * 0.14, -0.06, -0.2, { sx: 1, sy: 0.6, sz: 0.4 })
      this.addHair(k, look.hairStyle, hair, shirt)
      if (look.glasses) this.addGlasses(k, dark)
      if (agent.kind === 'lead') this.addHeadset(k, dark)
    })
    this.eyes.position.set(0, 0.02, -0.228)
    bake(this.eyes, (k) => { for (const side of [-1, 1]) k.add(G.sphere(0.034, 8, 6), dark, side * 0.085, 0, 0) })
    this.head.add(this.eyes)
    this.torso.add(this.head)

    for (const [arm, side] of [[this.armL, -1], [this.armR, 1]]) {
      arm.position.set(side * 0.255, 0.14, 0)
      bake(arm, (k) => {
        k.add(G.capsule(0.062, 0.24), shirt, 0, -0.16, 0)
        k.add(G.sphere(0.07, 10, 8), skin, 0, -0.33, 0)
      })
      this.torso.add(arm)
    }
    if (agent.portableCoding) {
      this.laptop = buildLaptop()
      this.torso.add(this.laptop)
    }
    // Denetçinin elinde pano (clipboard): sağ kola bağlı.
    if (agent.kind === 'verifier') {
      bake(this.armR, (k) => {
        k.add(G.box(0.22, 0.3, 0.02), '#c9a77f', 0.02, -0.36, -0.1, { rx: -0.5 })
        k.add(G.box(0.18, 0.22, 0.005), '#f8fafc', 0.02, -0.35, -0.112, { rx: -0.5 })
      })
    }
    for (const [leg, shin, side] of [[this.legL, this.shinL, -1], [this.legR, this.shinR, 1]]) {
      leg.position.set(side * 0.1, 0.08, 0)
      bake(leg, (k) => k.add(G.capsule(0.078, 0.2), pants, 0, -0.14, 0))
      shin.position.y = -0.3
      bake(shin, (k) => {
        k.add(G.capsule(0.07, 0.18), pants, 0, -0.12, 0)
        k.add(G.rbox(0.13, 0.08, 0.2, 0.035), dark, 0, -0.26, -0.04)
      })
      leg.add(shin)
      this.body.add(leg)
    }
    this.root.add(this.body)

    this.statusMat = new THREE.MeshBasicMaterial({ color: STATUS_COLORS.idle, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false })
    this.statusRing = new THREE.Mesh(ringGeo, this.statusMat)
    this.statusRing.rotation.x = -Math.PI / 2
    this.statusRing.position.y = 0.03
    this.root.add(this.statusRing)

    this.badge.position.y = 1.85
    this.badge.scale.setScalar(0.001)
    this.badge.visible = false
    this.badge.renderOrder = 10
    this.root.add(this.badge)
  }

  addHair(k, style, hair, shirt) {
    k.add(G.hemi(0.268), style === 4 ? shirt : hair, 0, 0.02, 0.02, { rx: -0.32 })
    if (style === 1) k.add(G.sphere(0.1), hair, 0, 0.22, 0.14)
    if (style === 2) k.add(G.rbox(0.46, 0.36, 0.16, 0.07), hair, 0, -0.1, 0.13)
    if (style === 3) {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2
        k.add(G.sphere(0.075, 8, 6), hair, Math.cos(a) * 0.12, 0.24, Math.sin(a) * 0.12 + 0.03)
      }
    }
    if (style === 4) {
      k.add(G.cyl(0.272, 0.272, 0.06, 18), hair, 0, 0.06, 0.02, { rx: -0.32 })
      k.add(G.sphere(0.06, 8, 6), hair, 0, 0.29, 0.08)
    }
  }

  addGlasses(k, dark) {
    for (const side of [-1, 1]) k.add(G.torus(0.055, 0.012, 5, 14), dark, side * 0.085, 0.02, -0.235)
    k.add(G.box(0.06, 0.012, 0.012), dark, 0, 0.03, -0.24)
  }

  addHeadset(k, dark) {
    k.add(G.torus(0.27, 0.018, 6, 20, Math.PI), dark, 0, 0.02, 0)
    for (const side of [-1, 1]) k.add(G.cyl(0.07, 0.07, 0.06, 12), dark, side * 0.26, 0, 0, { rz: Math.PI / 2 })
    k.add(G.capsule(0.012, 0.16), dark, -0.2, -0.12, -0.12, { rx: 0.6, rz: 0.9 })
    k.add(G.sphere(0.025, 8, 6), '#ff5f2e', -0.13, -0.17, -0.2)
  }

  // ── Komutlar ──────────────────────────────────────────────────────────────
  setSeat(seat, instant = false) {
    this.seat = seat
    if (instant) {
      this.mode = 'seated'
      this.sitAmount = seat.standing ? 0 : 1
      this.root.position.set(seat.x, 0, seat.z)
      this.root.rotation.y = seat.yaw
      this.fade.value = this.fade.target = 1
    }
  }

  // path: [[x,z], ...] kapıdan koltuğa (son nokta koltuk).
  arrive(path, seat) {
    this.seat = seat
    this.walkedPath = path
    const [start, ...rest] = path
    this.root.position.set(start[0], 0, start[1])
    this.mode = 'walking'
    this.sitAmount = 0
    this.fade.value = 0
    this.fade.target = 1
    this.path = rest.map(([x, z]) => new THREE.Vector3(x, 0, z))
    this.speed = this.paceFor(this.path)
  }

  // Uzun yollar hızlı yürünür: varış ~9 sn'yi aşmaz.
  paceFor(path) {
    let len = 0
    let prev = this.root.position
    for (const p of path) { len += prev.distanceTo(p); prev = p }
    return Math.min(4.2, Math.max(WALK_SPEED, len / 9))
  }

  // Geldiği yolu tersten yürüyerek çık (yoksa verilen çıkış yolu).
  leave(exitPath, onGone) {
    if (this.mode === 'leaving' || this.mode === 'gone') return
    this.mode = 'leaving'
    this.onGone = onGone
    const back = this.walkedPath ? [...this.walkedPath].reverse().slice(1) : exitPath
    this.path = back.map(([x, z]) => new THREE.Vector3(x, 0, z))
    this.speed = this.paceFor(this.path)
  }

  // Bir süre yerel bir noktaya dön (konuşma/dinleme); gesture → el hareketi.
  lookAtLocal(point, seconds = 2.4, gesture = false) {
    this.lookTarget = point.clone()
    this.lookUntil = performance.now() / 1000 + seconds
    if (gesture) this.gestureUntil = this.lookUntil
  }

  setCodingActivity(label) {
    this.setStatus(CODING_STATUS.get(label) ?? 'idle')
  }

  setStatus(status) {
    if (status === this.status) return
    const prev = this.status
    this.status = status
    this.statusMat.color.set(STATUS_COLORS[status] || STATUS_COLORS.idle)
    if (status === 'done' && prev !== 'done') this.hop.velocity = 5.5
    if (status === 'error' && prev !== 'error') this.shake = 1
    const showBadge = status === 'thinking' ? !this.laptop : ['waiting', 'error', 'done'].includes(status)
    const kind = showBadge ? status : null
    if (kind !== this.badgeKind) {
      this.badgeKind = kind
      if (kind) {
        this.badge.material = badge(kind)
        this.badgeScale.value = 0
        this.badgeScale.target = kind === 'thinking' ? 0.34 : 0.44
      } else this.badgeScale.target = 0
    }
  }

  headLocal(out = new THREE.Vector3()) {
    out.copy(this.root.position)
    out.y = this.body.position.y + 0.3 + 0.52
    return out
  }

  isGone() { return this.mode === 'gone' }

  // ── Kare ──────────────────────────────────────────────────────────────────
  update(dt, t, reduced, faceTarget) {
    if (this.mode === 'gone') return
    const now = performance.now() / 1000
    const standingSeat = !!this.seat?.standing

    let moving = false
    if ((this.mode === 'walking' || this.mode === 'leaving') && this.sitAmount < 0.05) {
      const target = this.path[0]
      if (target) {
        const pos = this.root.position
        const dx = target.x - pos.x
        const dz = target.z - pos.z
        const dist = Math.hypot(dx, dz)
        const step = this.speed * dt
        if (dist <= step || dist < 0.01) {
          pos.x = target.x; pos.z = target.z
          this.path.shift()
        } else {
          pos.x += (dx / dist) * step
          pos.z += (dz / dist) * step
          moving = true
          this.root.rotation.y = dampAngle(this.root.rotation.y, Math.atan2(-dx, -dz), 12, dt)
        }
      }
      if (!this.path.length) {
        if (this.mode === 'walking') this.mode = 'seated'
        else {
          this.fade.target = 0
          if (this.fade.value < 0.03) {
            this.mode = 'gone'
            this.root.visible = false
            this.onGone?.()
            return
          }
        }
      }
    }

    const wantSit = this.mode === 'seated' && !standingSeat ? 1 : 0
    if (this.mode === 'seated' && this.seat) {
      const pos = this.root.position
      pos.x = damp(pos.x, this.seat.x, 10, dt)
      pos.z = damp(pos.z, this.seat.z, 10, dt)
    }
    this.sitAmount = damp(this.sitAmount, wantSit, 7, dt)

    let yawTarget = null
    if (this.mode === 'seated' && this.seat) yawTarget = this.seat.yaw
    const target = faceTarget || (now < this.lookUntil ? this.lookTarget : null)
    if (target && this.mode === 'seated') {
      const dx = target.x - this.root.position.x
      const dz = target.z - this.root.position.z
      yawTarget = Math.hypot(dx, dz) > 0.001 ? Math.atan2(-dx, -dz) : this.root.rotation.y
    }
    if (yawTarget !== null) this.root.rotation.y = dampAngle(this.root.rotation.y, yawTarget, 6, dt)

    const s = this.sitAmount
    const baseY = STAND_H + (SEAT_H - STAND_H) * s
    this.hop.update(dt)
    const hop = Math.max(0, this.hop.value) * 0.25
    this.body.position.y = baseY + hop

    const st = this.status
    const atPost = this.mode === 'seated'
    const working = st === 'working' && atPost
    const thinking = st === 'thinking' && atPost
    const holdingLaptop = !!this.laptop && (working || thinking)
    const waiting = st === 'waiting'
    const idle = (st === 'idle' || st === 'done') && atPost
    const talking = now < this.gestureUntil
    const k = reduced ? 0.25 : 1

    this.walkPhase += moving ? dt * (6 + this.speed * 2.2) : 0
    const swing = moving ? Math.sin(this.walkPhase) * 0.65 : 0
    this.legL.rotation.x = damp(this.legL.rotation.x, s * (Math.PI / 2) + swing, 14, dt)
    this.legR.rotation.x = damp(this.legR.rotation.x, s * (Math.PI / 2) - swing, 14, dt)
    this.shinL.rotation.x = damp(this.shinL.rotation.x, -s * (Math.PI / 2) - (moving ? Math.max(0, -Math.sin(this.walkPhase)) * 0.7 : 0), 14, dt)
    this.shinR.rotation.x = damp(this.shinR.rotation.x, -s * (Math.PI / 2) - (moving ? Math.max(0, Math.sin(this.walkPhase)) * 0.7 : 0), 14, dt)
    if (moving) this.body.position.y += Math.abs(Math.sin(this.walkPhase)) * 0.04

    let lx = 0, rx = 0, lz = 0, rz = 0
    if (moving) { lx = -swing * 0.8; rx = swing * 0.8 }
    else if (holdingLaptop) {
      lx = 1.1; lz = 0.2
      rx = working ? 1.49 + Math.sin(t * 26 + this.phase) * 0.16 * k : 0.94
      rz = working ? -0.65 + Math.sin(t * 4 + this.phase) * 0.13 * k : -0.26
    } else if (working && standingSeat) {
      // Ayakta çalışan (denetçi): panoya not alır.
      rx = 1.1; rz = -0.2; lx = 0.9 + Math.sin(t * 14 + this.phase) * 0.1 * k; lz = 0.3
    } else if (working) {
      lx = 1.25 + Math.sin(t * 22 + this.phase) * 0.12 * k
      rx = 1.25 + Math.sin(t * 22 + this.phase + 2.1) * 0.12 * k
      lz = 0.25; rz = -0.25
    } else if (thinking && standingSeat) { rx = 1.0; rz = -0.2; lx = 2.35; lz = 0.62 }
    else if (thinking) { lx = 0.9; lz = 0.25; rx = 2.35; rz = -0.62 }
    else if (waiting) { rz = 2.7 + Math.sin(t * 9) * 0.28 * k; rx = 0.1; lx = 0.4 }
    else if (talking) { rx = 1.1 + Math.sin(t * 6) * 0.35 * k; rz = -0.2; lx = 0.5 }
    else if (idle && !standingSeat) { lx = 0.45; rx = 0.45; lz = 0.12; rz = -0.12 }
    else if (standingSeat) { rx = 1.0; rz = -0.15 }
    this.armL.rotation.x = damp(this.armL.rotation.x, lx, 12, dt)
    this.armR.rotation.x = damp(this.armR.rotation.x, rx, 12, dt)
    this.armL.rotation.z = damp(this.armL.rotation.z, lz, 12, dt)
    this.armR.rotation.z = damp(this.armR.rotation.z, rz, 12, dt)
    if (this.laptop) {
      this.laptop.visible = holdingLaptop
      if (holdingLaptop) {
        this.laptop.position.set(0, -0.33, 0).applyQuaternion(this.armL.quaternion)
        this.laptop.position.add(this.armL.position)
        this.laptop.position.x += 0.115
        this.laptop.position.y += 0.054
        this.laptop.position.z -= 0.052
      }
    }

    const breathe = Math.sin(t * 1.6 + this.phase) * 0.012 * k
    const lean = working && !standingSeat ? 0.16 : idle && !standingSeat ? -0.14 : thinking ? 0.04 : 0
    this.torso.rotation.x = damp(this.torso.rotation.x, -lean, 6, dt)
    this.torso.scale.y = 1 + breathe

    let hx = 0, hz = 0, hy = 0
    if (working) hx = -0.1 + Math.sin(t * 3.1 + this.phase) * 0.03 * k
    if (holdingLaptop) hx -= 0.16
    else if (thinking) { hz = 0.22; hx = 0.18; hy = Math.sin(t * 0.8 + this.phase) * 0.25 * k }
    if (idle && !faceTarget) hy = Math.sin(t * 0.35 + this.phase) * 0.35 * k
    if (this.shake > 0) {
      hy += Math.sin(this.shake * 30) * 0.35 * this.shake
      this.shake = Math.max(0, this.shake - dt * 1.4)
    }
    this.head.rotation.x = damp(this.head.rotation.x, hx, 8, dt)
    this.head.rotation.z = damp(this.head.rotation.z, hz, 8, dt)
    this.head.rotation.y = damp(this.head.rotation.y, hy, 8, dt)

    if (t > this.blinkAt) this.blinkAt = t + 2 + ((this.phase * 997) % 3) + Math.random() * 2
    this.eyes.scale.y = this.blinkAt - t < 0.12 ? 0.15 : 1

    this.badgeScale.update(dt)
    const bs = Math.max(0.001, this.badgeScale.value)
    this.badge.scale.setScalar(bs)
    this.badge.visible = bs > 0.01
    this.badge.position.y = 2.02 + (1 - s) * 0.14 + hop + Math.sin(t * 3 + this.phase) * 0.04 * k

    this.statusRing.visible = this.mode !== 'leaving'
    this.statusMat.opacity = (0.35 + (st === 'working' || st === 'waiting' ? Math.sin(t * 4) * 0.15 * k + 0.15 : 0)) * this.fade.value

    this.fade.update(dt)
    const f = Math.min(1, Math.max(0, this.fade.value))
    this.root.scale.setScalar(0.6 + 0.4 * f)
    this.root.visible = f > 0.02
  }

  dispose() {
    this.statusMat.dispose()
    this.root.traverse((o) => { if (o.isMesh && o.userData.kit) o.geometry.dispose() })
    this.root.removeFromParent()
  }
}
