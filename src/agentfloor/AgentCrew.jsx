import { useRef, useEffect, useMemo } from 'react'
import { useFrame, useThree, createPortal } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { useStore } from '../store/useStore'
import { ROOM_CONFIGS, decodeWallId } from '../utils/roomConfig'
import { Character } from './Character'
import { Courier } from './Courier'
import { buildDesks, Screen, SCREEN_LOCAL } from './desks'
import { disposeKit, prefersReducedMotion } from './kit'
import { layoutSeats, pathToSeat, seatOrder, FIRST_ROW_Z, DESK_SPACING, LEAD_ID } from './crew'
import { STATUS_COLORS, STATUS_LABEL, shirtFor, hash } from './palette'

// Oda ekibi sahnesi: MultiAgent tile'ının önündeki zeminde bir "proje masası".
// Tile duvardaki ekip panosu gibidir; ekip masalarda ona dönük oturur, Mimar
// baş masadan ekibe bakar, Denetçi doğrulama sırasında panonun yanında durur.
//
// Tile'ın İÇİNDE render edilir (yaşam döngüsü tile'a bağlı) ama sahneye portal
// açar: tile'ın dünya konumu/normali her karede okunur, ekip tile taşınınca izler.
// Karakter birimi metre; SCALE oda ölçeğine uyarlar (oyuncu göz yüksekliği 2.5).

const SCALE = 1.45
const TAG_Y = 2.45
const TAG_FAR = 26            // bu uzaklıktan (dünya birimi) ötede etiketler gizlenir

const tmpP = new THREE.Vector3()
const tmpN = new THREE.Vector3()
const tmpV = new THREE.Vector3()
const tmpQ = new THREE.Quaternion()
const UP = new THREE.Vector3(0, 1, 0)

// Odadaki kapı açıklıkları (gizli duvar tile'larının zemin sırası) → dünya noktası,
// odanın 1 birim içinde.
function doorPoints(hiddenWalls, config) {
  const { gx, gz } = config
  const pts = []
  for (const id of hiddenWalls || []) {
    const { h, face, j } = decodeWallId(id, config)
    if (h !== 0) continue
    const along = j - (face < 2 ? gx : gz) / 2 + 0.5
    if (face === 0) pts.push([along, -gz / 2 + 1])
    else if (face === 1) pts.push([along, gz / 2 - 1])
    else if (face === 2) pts.push([-gx / 2 + 1, along])
    else pts.push([gx / 2 - 1, along])
  }
  return pts
}

function Tag({ agent, tagRef }) {
  const color = STATUS_COLORS[agent.status] || STATUS_COLORS.idle
  const showActivity = agent.activity && agent.status !== 'idle'
  return (
    <group ref={tagRef}>
      <Html center distanceFactor={9} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <div style={{
          fontFamily: '"DM Sans", system-ui, sans-serif', whiteSpace: 'nowrap',
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px',
          transform: 'translateY(-50%)', userSelect: 'none',
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: '7px', padding: '4px 10px 4px 8px',
            background: 'rgba(10,12,18,0.82)', borderRadius: '999px',
            border: `1px solid ${color}66`, boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
          }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: color, boxShadow: `0 0 8px ${color}` }} />
            <span style={{ color: '#f1f5f9', fontWeight: 800, fontSize: '15px', letterSpacing: '0.01em' }}>{agent.name}</span>
            <span style={{ color, fontWeight: 200, fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              {STATUS_LABEL[agent.status] || agent.status}
            </span>
          </div>
          {showActivity && (
            <div style={{
              maxWidth: '260px', whiteSpace: 'normal', textAlign: 'center',
              fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontWeight: 200, fontSize: '11px',
              lineHeight: 1.35, color: '#cbd5e1', background: 'rgba(10,12,18,0.7)',
              padding: '3px 8px', borderRadius: '6px',
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
            }}>
              {agent.activity}
            </div>
          )}
        </div>
      </Html>
    </group>
  )
}

// anchor: 'tile' (varsayılan) → ekip tile'ın önündeki zeminde, uçları tile genişliğine göre;
// 'room-center' → ekip odanın ortasında, birbirine yakın toplu durur, yüzü yine tile'a dönük
// (Agent Setups tile'ı 34 birim genişlikte — önüne yayılınca dağınık görünüyordu).
export default function AgentCrew({ crew, tileWidth, mediaId, anchor = 'tile' }) {
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const hiddenWalls = useStore((s) => s.hiddenWalls)
  const roomType = useStore((s) => s.currentRoomType)
  const probeRef = useRef()
  const rootRef = useRef()
  const tagRefs = useRef({})
  const world = useRef(null)
  const doorsRef = useRef([])
  const configRef = useRef(ROOM_CONFIGS.room)

  const config = ROOM_CONFIGS[roomType] ?? ROOM_CONFIGS.room
  useEffect(() => {
    configRef.current = config
    doorsRef.current = doorPoints(hiddenWalls, config)
  }, [hiddenWalls, config])

  const seatIdsKey = seatOrder(crew).join('|')
  const centered = anchor === 'room-center'
  const halfW = centered ? 0 : (parseFloat(tileWidth) || 6) / 2 / SCALE
  const layout = useMemo(
    () => layoutSeats(seatIdsKey ? seatIdsKey.split('|') : [], halfW),
    [seatIdsKey, halfW],
  )

  // İmperatif dünya: karakterler, kurye, masalar, ekranlar.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const courier = new Courier()
    root.add(courier.root)
    world.current = { root, courier, chars: new Map(), screens: new Map(), desks: null, lastPlane: 0, reduced: prefersReducedMotion() }
    return () => {
      const w = world.current
      for (const { char } of w.chars.values()) char.dispose()
      for (const sc of w.screens.values()) sc.dispose()
      if (w.desks) disposeKit(w.desks)
      courier.dispose()
      world.current = null
    }
  }, [])

  // Kapıdan giriş noktası (ekip çerçevesinde, metre). Kapı yoksa odanın karşı tarafı.
  const entryLocal = () => {
    const w = world.current
    const root = w.root
    root.updateMatrixWorld(true)
    const { gx, gz } = configRef.current
    const clampW = (v) => {
      v.x = Math.max(-gx / 2 + 1, Math.min(gx / 2 - 1, v.x))
      v.z = Math.max(-gz / 2 + 1, Math.min(gz / 2 - 1, v.z))
      return v
    }
    root.getWorldPosition(tmpP)
    // Tile iç odanın dışındaysa (bahçe duvarı) iç kapılar anlamsız: normal yönünden gel.
    const inside = Math.abs(tmpP.x) <= gx / 2 + 0.5 && Math.abs(tmpP.z) <= gz / 2 + 0.5
    let best = null, bestD = Infinity
    for (const [x, z] of inside ? doorsRef.current : []) {
      const d = Math.hypot(x - tmpP.x, z - tmpP.z)
      if (d < bestD) { bestD = d; best = [x, z] }
    }
    const v = best
      ? new THREE.Vector3(best[0], 0, best[1])
      : inside
        ? clampW(root.localToWorld(new THREE.Vector3(0, 0, layout.backZ + 6)))
        : root.localToWorld(new THREE.Vector3(0, 0, layout.backZ + 6))
    root.worldToLocal(v)
    return [v.x, v.z]
  }

  // Masalar + halı + ekranlar: koltuk düzeni değişince yeniden kur.
  useEffect(() => {
    const w = world.current
    if (!w) return
    if (w.desks) disposeKit(w.desks)
    const ids = seatIdsKey ? seatIdsKey.split('|') : []
    const deskSeats = { [LEAD_ID]: layout.seats[LEAD_ID] }
    for (const id of ids) deskSeats[id] = layout.seats[id]
    let rug = null
    if (ids.length) {
      const span = (layout.cols - 1) * DESK_SPACING
      const hue = (hash(mediaId) % 360) / 360
      rug = {
        x: 0, z: (FIRST_ROW_Z - 1.4 + layout.backZ + 0.9) / 2,
        w: span + 2.4, d: layout.backZ + 0.9 - (FIRST_ROW_Z - 1.4),
        color: '#' + new THREE.Color().setHSL(hue, 0.28, 0.3).getHexString(),
      }
    }
    w.desks = buildDesks(deskSeats, rug)
    w.root.add(w.desks)

    // Ekranlar: koltuk başına bir tane; artık koltuğu olmayanı kaldır.
    for (const [id, sc] of w.screens) if (!deskSeats[id]) { sc.dispose(); w.screens.delete(id) }
    for (const [id, seat] of Object.entries(deskSeats)) {
      let sc = w.screens.get(id)
      if (!sc) { sc = new Screen(id); w.screens.set(id, sc); w.root.add(sc.mesh) }
      tmpV.copy(SCREEN_LOCAL).applyAxisAngle(UP, seat.yaw)
      sc.mesh.position.set(seat.x + tmpV.x, tmpV.y, seat.z + tmpV.z)
      sc.mesh.rotation.set(0, seat.yaw, 0)
      sc.key = ''   // yeniden çiz
    }
  }, [layout, seatIdsKey, mediaId])

  // Durum → karakterler ve kâğıt uçaklar.
  useEffect(() => {
    const w = world.current
    if (!w) return
    const reduced = prefersReducedMotion()

    for (const [id, entry] of w.chars) {
      if (!crew.agents[id]) { entry.char.dispose(); w.chars.delete(id) }
    }
    for (const id of crew.order) {
      const a = crew.agents[id]
      if (!a) continue
      const entry = w.chars.get(id)
      if (a.leaving) {
        if (entry && entry.char.mode !== 'leaving' && !entry.char.isGone()) {
          const seat = entry.char.seat
          const exit = seat ? pathToSeat(entryLocal(), seat, id, layout.backZ).reverse().slice(1) : [entryLocal()]
          entry.char.setStatus('idle')
          entry.char.leave(exit, () => {})
        }
        continue
      }
      const seat = layout.seats[id]
      if (!seat) continue
      if (!entry || entry.visit !== a.visit || entry.char.isGone()) {
        if (entry) entry.char.dispose()
        const char = new Character(a)
        w.root.add(char.root)
        if (a.instant) char.setSeat(seat, true)
        else char.arrive(pathToSeat(entryLocal(), seat, id, layout.backZ), seat)
        w.chars.set(id, { char, visit: a.visit })
        char.setStatus(a.status)
      } else {
        if (entry.char.seat !== seat) entry.char.seat = seat
        entry.char.setStatus(a.status)
      }
    }

    for (const p of crew.planes) {
      if (p.id <= w.lastPlane) continue
      w.lastPlane = p.id
      const from = w.chars.get(p.from)?.char
      const to = w.chars.get(p.to)?.char
      if (!from || !to) continue
      const a = from.headLocal(new THREE.Vector3())
      const b = to.headLocal(new THREE.Vector3())
      from.lookAtLocal(to.root.position, 1.8, true)
      const color = shirtFor(crew.agents[p.from]?.kind === 'lead' ? 'lead' : crew.agents[p.from]?.role)
      w.courier.send(a, b, color, reduced, () => {
        w.courier.ripple(to.root.position, color)
        if (!to.isGone()) to.lookAtLocal(from.root.position, 1.6, false)
      })
    }
    // layout'u bilerek bağımlılığa koymuyoruz: koltuk değişimi bir sonraki olayda
    // yansır; masalar efekti zaten ayrı.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crew, layout])

  useFrame((state, delta) => {
    const w = world.current
    const probe = probeRef.current
    if (!w || !probe) return
    const dt = Math.min(delta, 0.1)
    const t = state.clock.elapsedTime

    // Tile'ın dünya konumu + yüz normali → ekip çerçevesi.
    probe.getWorldPosition(tmpP)
    probe.getWorldQuaternion(tmpQ)
    tmpN.set(0, 0, 1).applyQuaternion(tmpQ)
    const root = w.root
    if (Math.abs(tmpN.y) > 0.5) { root.visible = false; return }   // zemin/tavan tile'ı
    root.visible = true
    tmpN.y = 0
    tmpN.normalize()
    if (centered) {
      // Grubun (lider/denetçi z≈1.2–1.5 … son masa sırası) ortası oda merkezine (dünya 0,0) gelsin.
      const midZ = ((1.2 + layout.backZ) / 2) * SCALE
      root.position.set(-tmpN.x * midZ, 0, -tmpN.z * midZ)
    } else {
      root.position.set(tmpP.x + tmpN.x * 0.05, 0, tmpP.z + tmpN.z * 0.05)
    }
    root.rotation.set(0, Math.atan2(tmpN.x, tmpN.z), 0)
    root.scale.setScalar(SCALE)

    for (const [id, { char }] of w.chars) {
      char.update(dt, t, w.reduced)
      const tag = tagRefs.current[id]
      if (tag) {
        tag.position.set(char.root.position.x, TAG_Y - (char.sitAmount > 0.5 ? 0.3 : 0), char.root.position.z)
        char.root.getWorldPosition(tmpV)
        tag.visible = char.root.visible && char.mode !== 'leaving' && tmpV.distanceTo(camera.position) < TAG_FAR
      }
    }
    for (const [id, { char }] of w.chars) if (char.isGone()) { char.dispose(); w.chars.delete(id) }
    w.courier.update(dt)

    for (const [id, sc] of w.screens) {
      const a = crew.agents[id]
      const occupied = a && !a.leaving && w.chars.has(id)
      sc.update(occupied ? a : { status: 'idle', name: a?.name || '', tool: '', activity: '' }, t)
    }
  })

  const tagAgents = crew.order.map((id) => crew.agents[id]).filter((a) => a && !a.leaving)

  return (
    <>
      <group ref={probeRef} />
      {createPortal(
        <group ref={rootRef}>
          {tagAgents.map((a) => (
            <Tag key={`${a.id}:${a.visit}`} agent={a} tagRef={(el) => { if (el) tagRefs.current[a.id] = el; else delete tagRefs.current[a.id] }} />
          ))}
        </group>,
        scene,
      )}
    </>
  )
}
