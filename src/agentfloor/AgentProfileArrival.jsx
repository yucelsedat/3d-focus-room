import { useEffect, useRef, useState } from 'react'
import { useFrame, useThree, createPortal } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { Character } from './Character'
import { useStore } from '../store/useStore'

const SCALE = 1.45
const point = new THREE.Vector3()
const normal = new THREE.Vector3()
const quaternion = new THREE.Quaternion()
const target = new THREE.Vector3()
const kodcuPoint = new THREE.Vector3()
const right = new THREE.Vector3()
const localPlayer = new THREE.Vector3()

// Kaydedilmiş profil ajanlarını Agent Setups sütununun önünden Kodcu'nun sağına
// yürütür ve Kodcu hareket ettikçe aradaki konumu korur.
export default function AgentProfileArrival({ tileWidth, roomEnvId, companions = [] }) {
  const scene = useThree(state => state.scene)
  const camera = useThree(state => state.camera)
  const probeRef = useRef()
  const rootRef = useRef()
  const arrivalsRef = useRef(new Map())
  const tagsRef = useRef({})
  const [arrivals, setArrivals] = useState([])
  const bubbleStatuses = useStore(s => s.agentBubbleStatus)
  const sideMigrationRef = useRef(false)
  const desired = companions.filter(agent => String(agent.roomEnvId) === String(roomEnvId))

  useEffect(() => () => {
    for (const { character } of arrivalsRef.current.values()) character.dispose()
    arrivalsRef.current.clear()
  }, [])

  useFrame((state, delta) => {
    const probe = probeRef.current
    const root = rootRef.current
    if (!probe || !root) return

    const removed = new Set()
    for (const [id, { character }] of arrivalsRef.current) {
      if (desired.some(agent => agent.profile === id)) continue
      character.dispose()
      arrivalsRef.current.delete(id)
      removed.add(id)
    }
    if (removed.size) setArrivals(items => items.filter(item => !removed.has(item.name)))

    probe.getWorldPosition(point)
    probe.getWorldQuaternion(quaternion)
    normal.set(0, 0, 1).applyQuaternion(quaternion)
    if (Math.abs(normal.y) > 0.5) { root.visible = false; return }
    root.visible = true
    normal.y = 0
    normal.normalize()
    root.position.set(point.x + normal.x * 0.05, 0, point.z + normal.z * 0.05)
    root.rotation.set(0, Math.atan2(normal.x, normal.z), 0)
    root.scale.setScalar(SCALE)
    root.updateMatrixWorld(true)
    camera.getWorldPosition(localPlayer)
    root.worldToLocal(localPlayer)

    const missingSide = companions.filter(agent => !Array.isArray(agent.side) || agent.side.length !== 2 || !agent.side.every(Number.isFinite))
    if (missingSide.length && !sideMigrationRef.current) {
      const presence = missingSide.map(agent => useStore.getState().agentPresence[`kodcu:${agent.kodcuId}`])
      if (presence.every(Boolean)) {
        sideMigrationRef.current = true
        let cursor = 0
        const migrated = companions.map(agent => {
          if (Array.isArray(agent.side) && agent.side.length === 2 && agent.side.every(Number.isFinite)) return agent
          const p = presence[cursor++]
          return { ...agent, side: [Math.cos(p.yaw), -Math.sin(p.yaw)] }
        })
        fetch(`/api/roomenv/${roomEnvId}/companions`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companions: migrated }),
        }).catch(() => {})
      }
    }

    for (let index = 0; index < desired.length; index++) {
      const agent = desired[index]
      const id = String(agent.profile)
      let entry = arrivalsRef.current.get(id)
      const presence = useStore.getState().agentPresence[`kodcu:${agent.kodcuId}`]
      if (!presence) continue

      kodcuPoint.set(...presence.position)
      const side = entry?.side || (Array.isArray(agent.side) && agent.side.length === 2
        ? agent.side
        : [Math.cos(presence.yaw), -Math.sin(presence.yaw)])
      right.set(side[0], 0, side[1]).normalize()
      target.copy(kodcuPoint).addScaledVector(right, 1.15 + index * 0.9)
      target.y = 0
      root.worldToLocal(target)
      const seat = {
        x: target.x,
        z: target.z,
        yaw: 0,
        standing: true,
      }

      if (!entry) {
        const character = new Character({ id: `profile-${roomEnvId}-${id}`, role: id, name: id, kind: 'worker', portableCoding: true })
        root.add(character.root)
        const start = [(parseFloat(tileWidth) * 0.4) / SCALE, 2.6]
        character.arrive([start, [seat.x, seat.z]], seat)
        character.speed = 3.4
        entry = { character, side: [right.x, right.z], statusKey: `profile:${agent.kodcuId}:${id}` }
        arrivalsRef.current.set(id, entry)
        setArrivals(items => items.some(item => item.name === id) ? items : [...items, { name: id, kodcuId: String(agent.kodcuId) }])
      } else {
        const character = entry.character
        character.seat = seat
        if (character.mode === 'walking' && character.path.length) {
          character.path[character.path.length - 1].set(seat.x, 0, seat.z)
        } else if (character.mode === 'seated' && Math.hypot(character.root.position.x - seat.x, character.root.position.z - seat.z) > 1.2) {
          const start = [character.root.position.x, character.root.position.z]
          character.arrive([start, [seat.x, seat.z]], seat)
          character.speed = 3.4
        }
      }
    }

    const statuses = useStore.getState().agentBubbleStatus
    for (const [id, { character, statusKey }] of arrivalsRef.current) {
      character.setCodingActivity(statuses[statusKey])
      character.update(Math.min(delta, 0.1), state.clock.elapsedTime, false, localPlayer)
      const tag = tagsRef.current[id]
      if (tag) tag.position.set(character.root.position.x, 2.45, character.root.position.z)
    }
  })

  return <>
    <group ref={probeRef} />
    {createPortal(<group ref={rootRef}>{arrivals.map(item => (
      <group key={item.name} ref={element => { if (element) tagsRef.current[item.name] = element; else delete tagsRef.current[item.name] }}>
        <Html center distanceFactor={9} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <div style={{ color: '#f1f5f9', background: 'rgba(10,12,18,0.84)', border: '1px solid #5eead466', borderRadius: 999, boxShadow: '0 4px 14px rgba(0,0,0,0.35)', padding: '5px 12px', font: '800 14px "DM Sans", system-ui, sans-serif', whiteSpace: 'nowrap', userSelect: 'none' }}>{item.name}</div>
            {bubbleStatuses[`profile:${item.kodcuId}:${item.name}`] && <div style={{ color: '#e2e8f0', background: 'rgba(10,12,18,0.9)', border: '1px solid #94a3b866', borderRadius: 999, padding: '3px 9px', font: '600 11px "DM Sans", system-ui, sans-serif', whiteSpace: 'nowrap' }}>{bubbleStatuses[`profile:${item.kodcuId}:${item.name}`]}</div>}
          </div>
        </Html>
      </group>
    ))}</group>, scene)}
  </>
}
