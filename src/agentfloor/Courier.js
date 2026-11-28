// Ajanlar arası kâğıt uçaklar: görev devri (mimar → rol) ve rapor (rol → mimar).
// Uyarlama: develop212/agent-floor (MIT) src/world/Courier.ts — bkz. NOTICE.md.
import * as THREE from 'three'

// Katlanmış kâğıt uçak, burun +Z.
const planeGeo = (() => {
  const g = new THREE.BufferGeometry()
  const v = [
    0, 0, 0.22, -0.16, 0.02, -0.14, 0, 0, -0.08,
    0, 0, 0.22, 0, 0, -0.08, 0.16, 0.02, -0.14,
    0, 0, 0.22, 0, -0.06, -0.1, 0, 0, -0.08,
  ]
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
  g.computeVertexNormals()
  return g
})()
const planeMat = new THREE.MeshBasicMaterial({ color: '#f8fafc', side: THREE.DoubleSide })
const rippleGeo = new THREE.RingGeometry(0.5, 0.56, 48)
const SEGMENTS = 48

export class Courier {
  constructor() {
    this.root = new THREE.Group()
    this.flights = []
    this.ripples = []
    this._tan = new THREE.Vector3()
    this._look = new THREE.Vector3()
  }

  send(from, to, color, reduced, onLand) {
    const dist = from.distanceTo(to)
    const mid = from.clone().lerp(to, 0.5)
    mid.y += 0.8 + dist * 0.28
    const curve = new THREE.QuadraticBezierCurve3(from.clone(), mid, to.clone())
    const trailGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(SEGMENTS))
    trailGeo.setDrawRange(0, 0)
    const trailMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85, toneMapped: false })
    const trail = new THREE.Line(trailGeo, trailMat)
    const plane = new THREE.Mesh(planeGeo, planeMat)
    plane.scale.setScalar(1.6)
    plane.position.copy(from)
    this.root.add(trail, plane)
    this.flights.push({
      curve, plane, trail, trailMat, t: 0,
      duration: reduced ? 0.01 : Math.min(2.2, 0.9 + dist * 0.06),
      landed: false, fade: 1, onLand,
    })
  }

  ripple(at, color) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false })
    const mesh = new THREE.Mesh(rippleGeo, mat)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(at.x, 0.05, at.z)
    this.root.add(mesh)
    this.ripples.push({ mesh, mat, t: 0 })
  }

  update(dt) {
    for (const f of this.flights) {
      if (!f.landed) {
        f.t = Math.min(1, f.t + dt / f.duration)
        const e = f.t < 0.5 ? 2 * f.t * f.t : 1 - Math.pow(-2 * f.t + 2, 2) / 2
        f.curve.getPoint(e, f.plane.position)
        f.curve.getTangent(Math.min(0.999, e), this._tan)
        f.plane.lookAt(this._look.copy(f.plane.position).add(this._tan))
        f.plane.rotateZ(Math.sin(f.t * Math.PI * 3) * 0.3)
        f.trail.geometry.setDrawRange(0, Math.ceil(e * SEGMENTS) + 1)
        if (f.t >= 1) { f.landed = true; f.plane.visible = false; f.onLand?.() }
      } else {
        f.fade -= dt * 1.6
        f.trailMat.opacity = Math.max(0, f.fade) * 0.85
      }
    }
    this.flights = this.flights.filter((f) => {
      if (f.landed && f.fade <= 0) {
        f.trail.geometry.dispose(); f.trailMat.dispose()
        f.trail.removeFromParent(); f.plane.removeFromParent()
        return false
      }
      return true
    })
    for (const r of this.ripples) {
      r.t += dt
      r.mesh.scale.setScalar(1 + r.t * 2.2)
      r.mat.opacity = Math.max(0, 0.9 - r.t * 1.4)
    }
    this.ripples = this.ripples.filter((r) => {
      if (r.mat.opacity <= 0) { r.mat.dispose(); r.mesh.removeFromParent(); return false }
      return true
    })
  }

  busy() { return this.flights.length > 0 || this.ripples.length > 0 }

  dispose() {
    for (const f of this.flights) { f.trail.geometry.dispose(); f.trailMat.dispose() }
    for (const r of this.ripples) r.mat.dispose()
    this.flights = []; this.ripples = []
    this.root.clear()
    this.root.removeFromParent()
  }
}
