// Ekip masaları (tek mesh'e pişirilir) + her masadaki canlı monitör ekranı.
// Masa ölçüleri ve ekran fikri: develop212/agent-floor (MIT) Workstation.ts /
// Screen.ts — burada sadeleştirilmiş JS uyarlaması. Birim metre, ileri yön -Z.
import * as THREE from 'three'
import { Kit, G } from './kit'
import { STATUS_COLORS, STATUS_LABEL, hash } from './palette'

const WOOD = '#c9a77f'
const METAL = '#9aa3ae'
const CHAIR = '#2d3340'
const MONITOR = '#1b1f27'

const SCREEN_W = 0.58
const SCREEN_H = 0.34
export const SCREEN_LOCAL = new THREE.Vector3(0, 1.06, -0.755)  // koltuk çerçevesinde

function deskPieces(k) {
  // Sandalye (karakterin altında)
  k.add(G.rbox(0.5, 0.07, 0.48, 0.03), CHAIR, 0, 0.44, 0.04)
  k.add(G.rbox(0.48, 0.5, 0.06, 0.03), CHAIR, 0, 0.74, 0.3, { rx: -0.08 })
  k.add(G.cyl(0.035, 0.035, 0.38, 8), METAL, 0, 0.22, 0.04)
  k.add(G.cyl(0.24, 0.24, 0.03, 12), METAL, 0, 0.03, 0.04)
  // Masa
  k.add(G.rbox(1.32, 0.05, 0.7, 0.02), WOOD, 0, 0.74, -0.56)
  for (const sx of [-0.6, 0.6]) for (const sz of [-0.86, -0.26]) k.add(G.box(0.04, 0.72, 0.04), METAL, sx, 0.36, sz)
  // Monitör + ayak
  k.add(G.box(0.05, 0.22, 0.05), METAL, 0, 0.86, -0.8)
  k.add(G.box(0.22, 0.015, 0.14), METAL, 0, 0.77, -0.8)
  k.add(G.rbox(SCREEN_W + 0.06, SCREEN_H + 0.06, 0.04, 0.012), MONITOR, 0, SCREEN_LOCAL.y, -0.78)
  // Klavye + kupa
  k.add(G.rbox(0.42, 0.02, 0.14, 0.01), '#e5e7eb', -0.02, 0.775, -0.38)
  k.add(G.cyl(0.04, 0.035, 0.09, 10), '#f2cc8f', 0.48, 0.81, -0.46)
}

// seats: { id: {x,z,yaw,desk} }; rug: halı alanı. Dönen grup tek draw call'lık mesh.
export function buildDesks(seats, rug) {
  const k = new Kit()
  if (rug) k.add(G.box(rug.w, 0.012, rug.d), rug.color, rug.x, 0.006, rug.z)
  for (const s of Object.values(seats)) {
    if (!s.desk) continue
    k.push(s.x, 0, s.z, s.yaw)
    deskPieces(k)
    k.pop()
  }
  return k.build()
}

// ── Monitör ekranı ────────────────────────────────────────────────────────────
const W = 384
const H = 224
const CODE = ['#7aa2f7', '#9ece6a', '#e0af68', '#bb9af7', '#7dcfff', '#c0caf5', '#565f89']
const screenGeo = new THREE.PlaneGeometry(SCREEN_W, SCREEN_H)
const UI = '"DM Sans", system-ui, sans-serif'
const MONO = '"JetBrains Mono", ui-monospace, monospace'

function wrap(ctx, text, maxW, maxLines) {
  const words = String(text || '').split(' ')
  const lines = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (ctx.measureText(next).width > maxW && cur) {
      lines.push(cur); cur = w
      if (lines.length === maxLines) break
    } else cur = next
  }
  if (lines.length < maxLines && cur) lines.push(cur)
  return lines.slice(0, maxLines)
}

export class Screen {
  constructor(seed) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = W
    this.canvas.height = H
    this.ctx = this.canvas.getContext('2d')
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false })
    this.mesh = new THREE.Mesh(screenGeo, this.material)
    this.key = ''
    this.scroll = 0
    this.seed = hash(seed)
    this.lastTick = 0
  }

  update(agent, time) {
    const animated = agent.status === 'working' || agent.status === 'thinking'
    const key = `${agent.status}|${agent.tool}|${agent.activity}|${agent.name}`
    if (key === this.key && !(animated && time - this.lastTick > 0.2)) return
    this.key = key
    this.lastTick = time
    if (agent.status === 'working') this.scroll += 1
    this.draw(agent, time)
  }

  draw(agent, time) {
    const c = this.ctx
    const st = agent.status
    const color = STATUS_COLORS[st] || STATUS_COLORS.idle
    c.fillStyle = st === 'error' ? '#2a0f12' : st === 'waiting' ? '#2a1f0b' : '#0d1117'
    c.fillRect(0, 0, W, H)

    if (st === 'idle' || st === 'done') {
      // Ekran koruyucu: ad + durum, bitti ise büyük tik.
      c.fillStyle = '#1f2937'
      for (let i = 0; i < 3; i++) {
        const x = (Math.sin(time * 0.2 + i * 2 + this.seed) * 0.5 + 0.5) * W
        c.beginPath(); c.arc(x, 60 + i * 50, 28, 0, Math.PI * 2); c.fill()
      }
      c.fillStyle = color
      c.font = `800 34px ${UI}`
      c.textAlign = 'center'
      c.fillText(st === 'done' ? '✓' : '·  ·  ·', W / 2, H / 2 - 4)
      c.font = `200 20px ${UI}`
      c.fillStyle = '#cbd5e1'
      c.fillText(agent.name || '', W / 2, H / 2 + 34)
      c.textAlign = 'left'
      this.texture.needsUpdate = true
      return
    }

    // Başlık çubuğu: araç + durum
    c.fillStyle = '#161b22'
    c.fillRect(0, 0, W, 34)
    c.fillStyle = color
    c.beginPath(); c.arc(18, 17, 6, 0, Math.PI * 2); c.fill()
    c.font = `800 17px ${UI}`
    c.fillStyle = '#e6edf3'
    c.fillText(agent.tool || STATUS_LABEL[st] || st, 32, 23)

    // Sahte kod akışı (yalnız çalışırken kayar)
    c.font = `200 13px ${MONO}`
    for (let i = 0; i < 6; i++) {
      const n = (this.seed + this.scroll + i) * 2654435761 >>> 0
      const indent = (n % 4) * 14
      let x = 14 + indent
      const parts = 1 + (n >>> 3) % 3
      for (let p = 0; p < parts; p++) {
        const len = 24 + ((n >>> (5 + p * 3)) % 80)
        c.fillStyle = CODE[(n >>> (p * 4)) % CODE.length]
        c.globalAlpha = 0.55
        c.fillRect(x, 46 + i * 15, len, 6)
        x += len + 8
      }
    }
    c.globalAlpha = 1

    // Etkinlik metni (asıl bilgi)
    c.fillStyle = 'rgba(13,17,23,0.92)'
    c.fillRect(0, 138, W, H - 138)
    c.fillStyle = '#e6edf3'
    c.font = `200 17px ${MONO}`
    const lines = wrap(c, agent.activity || '', W - 28, 3)
    lines.forEach((ln, i) => c.fillText(ln, 14, 162 + i * 22))
    if (st === 'thinking') {
      c.fillStyle = color
      for (let i = 0; i < 3; i++) {
        c.globalAlpha = 0.35 + 0.65 * Math.max(0, Math.sin(time * 5 - i * 0.7))
        c.beginPath(); c.arc(W - 60 + i * 16, 17, 4, 0, Math.PI * 2); c.fill()
      }
      c.globalAlpha = 1
    }
    this.texture.needsUpdate = true
  }

  dispose() {
    this.texture.dispose()
    this.material.dispose()
    this.mesh.removeFromParent()
  }
}
