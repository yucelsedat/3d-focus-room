// Geometri pişirme + hareket yardımcıları.
// Uyarlama: develop212/agent-floor (MIT, © 2026 Agent Floor contributors) —
// src/world/kit.ts, materials.ts, motion.ts. Ayrıntı: src/agentfloor/NOTICE.md
//
// Bu projeye özgü fark: sahnede gölge yok ve ışık neredeyse tamamen ambient
// (App.jsx). Kil görünümü sahne ışığına bağlı kalmasın diye gölgelendirme
// vertex rengine pişirilir ve tek bir MeshBasicMaterial paylaşılır → karakter
// başına ~9 draw call, odanın ışık ayarına dokunulmaz.
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

export const bakedMat = new THREE.MeshBasicMaterial({ vertexColors: true })

const KEY = new THREE.Vector3(0.45, 0.8, 0.4).normalize()
const tmpQ = new THREE.Quaternion()
const tmpE = new THREE.Euler()
const tmpS = new THREE.Vector3()
const tmpP = new THREE.Vector3()
const tmpC = new THREE.Color()
const tmpN = new THREE.Vector3()

// Basit yarım-küre + anahtar ışık: yukarı bakan yüz açık, aşağı bakan koyu.
function shade(n) {
  const hemi = 0.68 + 0.22 * n.y
  const key = Math.max(0, n.dot(KEY)) * 0.28
  return Math.min(1.12, hemi + key)
}

export class Kit {
  constructor() { this.pieces = []; this.stack = [new THREE.Matrix4()] }
  get top() { return this.stack[this.stack.length - 1] }

  push(x = 0, y = 0, z = 0, ry = 0) {
    const m = new THREE.Matrix4().compose(tmpP.set(x, y, z), tmpQ.setFromEuler(tmpE.set(0, ry, 0)), tmpS.set(1, 1, 1))
    this.stack.push(this.top.clone().multiply(m))
    return this
  }

  pop() { if (this.stack.length > 1) this.stack.pop(); return this }

  // color: '#rrggbb'. o: { rx, ry, rz, sx, sy, sz }
  add(geometry, color, x = 0, y = 0, z = 0, o = {}) {
    const local = new THREE.Matrix4().compose(
      tmpP.set(x, y, z),
      tmpQ.setFromEuler(tmpE.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0)),
      tmpS.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1),
    )
    this.pieces.push({ geometry, color, matrix: this.top.clone().multiply(local) })
    return this
  }

  build() {
    const geos = []
    for (const p of this.pieces) {
      const g = (p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone()).applyMatrix4(p.matrix)
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal'].includes(name)) g.deleteAttribute(name)
      if (!g.attributes.normal) g.computeVertexNormals()
      tmpC.set(p.color)
      const nrm = g.attributes.normal
      const n = g.attributes.position.count
      const colors = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) {
        const k = shade(tmpN.fromBufferAttribute(nrm, i))
        colors[i * 3] = tmpC.r * k
        colors[i * 3 + 1] = tmpC.g * k
        colors[i * 3 + 2] = tmpC.b * k
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      geos.push(g)
    }
    const group = new THREE.Group()
    const merged = geos.length ? mergeGeometries(geos, false) : null
    for (const g of geos) g.dispose()
    if (merged) {
      merged.computeBoundingSphere()
      const mesh = new THREE.Mesh(merged, bakedMat)
      mesh.userData.kit = true
      group.add(mesh)
    }
    this.pieces = []
    return group
  }
}

export function disposeKit(group) {
  group.traverse((o) => { if (o.isMesh && o.userData.kit) o.geometry.dispose() })
  group.removeFromParent()
}

const geoCache = new Map()
function cached(key, make) {
  let g = geoCache.get(key)
  if (!g) { g = make(); geoCache.set(key, g) }
  return g
}

export const G = {
  box: (w, h, d) => cached(`box${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d)),
  rbox: (w, h, d, r = 0.04) => cached(`rbox${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 2, r)),
  sphere: (r, w = 14, h = 10) => cached(`sph${r},${w},${h}`, () => new THREE.SphereGeometry(r, w, h)),
  hemi: (r) => cached(`hemi${r}`, () => new THREE.SphereGeometry(r, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2)),
  capsule: (r, l) => cached(`cap${r},${l}`, () => new THREE.CapsuleGeometry(r, l, 3, 10)),
  cyl: (rt, rb, h, s = 12) => cached(`cyl${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s)),
  torus: (r, t, rs, ts, arc = Math.PI * 2) => cached(`tor${r},${t},${rs},${ts},${arc}`, () => new THREE.TorusGeometry(r, t, rs, ts, arc)),
}

// ── Hareket ilkelleri ─────────────────────────────────────────────────────────
// Yay: response ≈ hedefe varış süresi (s), damping 1 = taşmasız, <1 = yaylı.
// Her animasyon mevcut değer+hızdan devam eder → yarıda yön değiştirebilir.
export class Spring {
  constructor(value, { response = 0.4, damping = 1 } = {}) {
    this.value = value
    this.target = value
    this.velocity = 0
    this.stiffness = Math.pow((2 * Math.PI) / response, 2)
    this.dampingCoef = (4 * Math.PI * damping) / response
  }

  update(dt) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)))
    const h = Math.min(dt, 0.1) / steps
    for (let i = 0; i < steps; i++) {
      const force = -this.stiffness * (this.value - this.target) - this.dampingCoef * this.velocity
      this.velocity += force * h
      this.value += this.velocity * h
    }
    return this.value
  }
}

export function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt))
}

export function dampAngle(current, target, lambda, dt) {
  let delta = (target - current) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return current + delta * (1 - Math.exp(-lambda * dt))
}

export const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
