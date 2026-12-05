import { useEffect, useRef } from 'react'
import { useFrame, useThree, createPortal } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { Character } from './Character'
import { dampAngle } from './kit'
import { useStore } from '../store/useStore'

// Bir tile'ın önünde bekleyen kalıcı ajan karakteri; tıklanınca sohbet modalını açar.
// Varsayılan: Agent Setups'ın ilk (Fikir) sütununun önündeki Kurulumcu. RoomProject
// tile'ı aynı bileşeni "Kodcu" olarak kullanır (chatKind='kodcu', standX=tile içi x).
// Karakter tile'ın ömrüne bağlıdır; portal sayesinde tile hareket edince onu izler.
const SCALE = 1.45
const tmpP = new THREE.Vector3()
const tmpN = new THREE.Vector3()
const tmpQ = new THREE.Quaternion()
const tmpPlayer = new THREE.Vector3()
const tmpSummonTarget = new THREE.Vector3()
const tmpSummonDirection = new THREE.Vector3()
const tmpPresence = new THREE.Vector3()
// Zemine konan, çağrılabilen ve konumu saklanan ajanlar (Kodcu, Room Memory).
const FLOOR_AGENTS = new Set(['kodcu', 'roommemory'])

// İsim etiketinin sağ üstündeki mavi iş sayacı (Kodcu turları / subagent görevleri).
export function WorkCountBadge({ count }) {
  if (!count) return null
  return <div aria-label={`${count} iş tamamlandı`} style={{
    position: 'absolute', top: -9, right: -11, minWidth: 20, height: 20, padding: '0 6px', boxSizing: 'border-box',
    display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 999,
    background: '#2563eb', color: '#fff', border: '2px solid rgba(10,12,18,0.9)',
    font: '800 11px "DM Sans", system-ui, sans-serif', boxShadow: '0 2px 8px rgba(37,99,235,0.45)',
  }}>{count}</div>
}

export default function AgentInstaller({ id, tileWidth, name = 'Kurulumcu', role = 'kurulumcu', chatKind = 'installer', standX = null, floorAnchor = false }) {
  // ROOMENV ilk sütunu 4 duvar birimi genişliğinde → varsayılan duruş sütunun merkezi.
  const tileX = standX ?? (-parseFloat(tileWidth) / 2 + 2)
  const seatX = tileX / SCALE
  const scene = useThree(s => s.scene)
  const camera = useThree(s => s.camera)
  const canvas = useThree(s => s.gl.domElement)
  const probeRef = useRef()
  const rootRef = useRef()
  const characterRef = useRef(null)
  const hitTargetRef = useRef(null)
  const raycasterRef = useRef(new THREE.Raycaster())
  const pointerRef = useRef(new THREE.Vector2())
  const tagRef = useRef()
  const aimedRef = useRef(false)
  const lastSummonTokenRef = useRef(null)
  const restoredPositionRef = useRef(false)
  const positionWriteVersionRef = useRef(0)
  const centerNdc = useRef(new THREE.Vector2(0, 0))
  const aimKey = `${chatKind}:${id}`
  const bubbleStatus = useStore(s => s.agentBubbleStatus[aimKey])
  const floorAgent = FLOOR_AGENTS.has(chatKind)
  const workCount = useStore(s => chatKind === 'kodcu' ? s.agentWorkCounts[String(id)]?.[''] : undefined)
  const sync = useStore(s => chatKind === 'kodcu' && s.roomSessionSync?.id === String(id) ? s.roomSessionSync.token : null)

  // Sayılar SQLite'ta; açılışta ve her tur sonunda (modal ya da tile) yeniden okunur.
  useEffect(() => {
    if (chatKind !== 'kodcu') return undefined
    let cancelled = false
    fetch(`/api/roomsession/${id}/work-counts`)
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (cancelled || !data?.counts) return
        useStore.getState().setAgentWorkCounts(String(id), data.counts)
        useStore.getState().setAgentReportUnread(String(id), data.unread || {})
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [chatKind, id, sync])

  useEffect(() => {
    if (!floorAgent) return undefined
    const version = positionWriteVersionRef.current
    fetch(`/api/roomsession/${id}/agent-position`)
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (version !== positionWriteVersionRef.current || !Array.isArray(data?.position)) return
        useStore.getState().setAgentWorldPosition(aimKey, data.position)
        restoredPositionRef.current = false
      })
      .catch(() => {})
    return undefined
  }, [floorAgent, id, aimKey])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const character = new Character({ id: `${chatKind}-${id}`, role, name, kind: 'worker', portableCoding: chatKind === 'kodcu' })
    const seat = {
      x: seatX,
      z: 2.6,
      yaw: 0,
      standing: true,
    }
    character.setSeat(seat, true)
    root.add(character.root)
    characterRef.current = character
    return () => {
      character.dispose()
      characterRef.current = null
      if (chatKind === 'kodcu') useStore.getState().clearAgentPresence(`kodcu:${id}`)
    }
  }, [id, seatX, role, name, chatKind])

  // RoomEnvTile's transformed Html can sit above the WebGL canvas in the DOM.
  // Raycast the installer from document capture so hover/click still works there.
  useEffect(() => {
    if (!canvas) return undefined

    const hitInstaller = (event) => {
      const st = useStore.getState()
      if (!hitTargetRef.current || (st.agentChatOpen && !st.agentChatMinimized)) return false
      if (event.target instanceof Element && event.target.closest('[data-agent-chat-ui]')) return false
      // Fare kilitliyken (oyun modu) imleç yok, clientX/Y kilit anında donar → nişangâh = ekran merkezi.
      if (document.pointerLockElement) {
        scene.updateMatrixWorld(true)
        raycasterRef.current.setFromCamera(centerNdc.current, camera)
        return raycasterRef.current.intersectObject(hitTargetRef.current, false).length > 0
      }
      const rect = canvas.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return false
      pointerRef.current.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      )
      scene.updateMatrixWorld(true)
      const raycaster = raycasterRef.current
      raycaster.setFromCamera(pointerRef.current, camera)
      return raycaster.intersectObject(hitTargetRef.current, false).length > 0
    }

    const onMove = (event) => {
      if (event.target instanceof Element && event.target.closest('[data-agent-chat-ui]')) return
      if (hitInstaller(event)) event.agentInstallerHit = true
      if (!event.agentInstallerCursorQueued) {
        event.agentInstallerCursorQueued = true
        queueMicrotask(() => { document.body.style.cursor = event.agentInstallerHit ? 'pointer' : '' })
      }
    }
    const onDown = (event) => {
      if (event.button !== 0 || !hitInstaller(event)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      document.body.style.cursor = ''
      useStore.getState().clearAimedAgent(aimKey)
      useStore.getState().openAgentChat(name, id, chatKind)
    }
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerdown', onDown, true)
      document.body.style.cursor = ''
      useStore.getState().clearAimedAgent(aimKey)
    }
  }, [camera, canvas, id, scene, name, chatKind, aimKey])

  useFrame((state, delta) => {
    const probe = probeRef.current
    const root = rootRef.current
    const character = characterRef.current
    if (!probe || !root || !character) return
    probe.getWorldPosition(tmpP)
    probe.getWorldQuaternion(tmpQ)
    tmpN.set(0, 0, 1).applyQuaternion(tmpQ)
    const onFloor = floorAnchor && Math.abs(tmpN.y) > 0.5
    if (Math.abs(tmpN.y) > 0.5 && !floorAnchor) { root.visible = false; return }
    root.visible = true
    if (onFloor) {
      root.position.set(tmpP.x, 0, tmpP.z)
      root.rotation.set(0, 0, 0)
    } else {
      tmpN.y = 0
      tmpN.normalize()
      root.position.set(tmpP.x + tmpN.x * 0.05, 0, tmpP.z + tmpN.z * 0.05)
      root.rotation.set(0, Math.atan2(tmpN.x, tmpN.z), 0)
    }
    root.scale.setScalar(SCALE)
    if (floorAgent && !restoredPositionRef.current) {
      restoredPositionRef.current = true
      const savedPosition = useStore.getState().agentWorldPositions[aimKey]
      if (savedPosition) {
        root.updateMatrixWorld(true)
        tmpSummonTarget.set(savedPosition[0], savedPosition[1], savedPosition[2])
        root.worldToLocal(tmpSummonTarget)
        character.setSeat({ x: tmpSummonTarget.x, z: tmpSummonTarget.z, yaw: character.root.rotation.y, standing: true }, true)
      }
    }
    const st = useStore.getState()
    const summon = st.agentSummonRequest
    if (floorAgent && summon?.key === aimKey && summon.token !== lastSummonTokenRef.current) {
      lastSummonTokenRef.current = summon.token
      root.updateMatrixWorld(true)
      state.camera.getWorldPosition(tmpSummonTarget)
      state.camera.getWorldDirection(tmpSummonDirection)
      tmpSummonDirection.y = 0
      if (tmpSummonDirection.lengthSq() < 1e-6) tmpSummonDirection.set(0, 0, -1)
      tmpSummonDirection.normalize()
      tmpSummonTarget.addScaledVector(tmpSummonDirection, 1.35)
      tmpSummonTarget.y = 0
      const worldPosition = tmpSummonTarget.toArray()
      positionWriteVersionRef.current += 1
      st.setAgentWorldPosition(aimKey, worldPosition)
      fetch(`/api/roomsession/${id}/agent-position`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ position: worldPosition }),
      }).catch(() => {})
      root.worldToLocal(tmpSummonTarget)
      const start = [character.root.position.x, character.root.position.z]
      const destination = [tmpSummonTarget.x, tmpSummonTarget.z]
      character.arrive([start, destination], { x: destination[0], z: destination[1], yaw: 0, standing: true })
      character.speed = 3.4
      st.consumeAgentSummon(aimKey, summon.token)
    }

    state.camera.getWorldPosition(tmpPlayer)
    root.worldToLocal(tmpPlayer)
    const dt = Math.min(delta, 0.1)
    if (floorAgent) {
      character.setCodingActivity(st.agentBubbleStatus[aimKey])
      character.update(dt, state.clock.elapsedTime, false, tmpPlayer)
    } else {
      character.update(dt, state.clock.elapsedTime, false)
      const desiredYaw = Math.atan2(
        -(tmpPlayer.x - character.root.position.x),
        -(tmpPlayer.z - character.root.position.z),
      )
      character.root.rotation.y = dampAngle(character.root.rotation.y, desiredYaw, 8, dt)
    }
    if (chatKind === 'kodcu') {
      root.updateMatrixWorld(true)
      character.root.getWorldPosition(tmpPresence)
      useStore.getState().setAgentPresence(`kodcu:${id}`, [tmpPresence.x, 0, tmpPresence.z], root.rotation.y + character.root.rotation.y)
    }
    // Fare kilitliyken nişangâh ajanın üstündeyse Crosshair el simgesine döner (yalnız değişince yaz).
    let aimed = false
    if (document.pointerLockElement && hitTargetRef.current && !(st.agentChatOpen && !st.agentChatMinimized)) {
      hitTargetRef.current.updateWorldMatrix(true, false)
      raycasterRef.current.setFromCamera(centerNdc.current, state.camera)
      aimed = raycasterRef.current.intersectObject(hitTargetRef.current, false).length > 0
    }
    if (aimed !== aimedRef.current) {
      aimedRef.current = aimed
      if (aimed) st.setAimedAgent(aimKey)
      else st.clearAimedAgent(aimKey)
    }
    if (tagRef.current) {
      tagRef.current.position.set(character.root.position.x, 2.45, character.root.position.z)
      tagRef.current.visible = character.root.visible
    }
    if (hitTargetRef.current) hitTargetRef.current.position.set(character.root.position.x, 0.78, character.root.position.z)
  })

  return (
    <>
      <group ref={probeRef} />
      {createPortal(
        <group ref={rootRef}>
          <mesh
            ref={hitTargetRef}
            position={[seatX, 0.78, 2.6]}
            // Tıklama/hover yukarıdaki belge yakalayıcısında (serbest imleç + kilitli nişangâh).
            // R3F olayları kilitliyken donmuş clientX'i kullanır → burada dinlenmez.
          >
            <capsuleGeometry args={[0.42, 0.65, 4, 8]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
          <group ref={tagRef}>
            <Html center distanceFactor={9} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              <div style={{
                color: '#f1f5f9', background: 'rgba(10,12,18,0.84)',
                border: '1px solid #5eead466', borderRadius: 999,
                boxShadow: '0 4px 14px rgba(0,0,0,0.35)', padding: '5px 12px',
                font: '800 15px "DM Sans", system-ui, sans-serif', whiteSpace: 'nowrap',
                userSelect: 'none', position: 'relative',
              }}>{name}<WorkCountBadge count={workCount} /></div>
              {floorAgent && bubbleStatus && <div style={{ color: '#e2e8f0', background: 'rgba(10,12,18,0.9)', border: '1px solid #94a3b866', borderRadius: 999, padding: '3px 9px', font: '600 11px "DM Sans", system-ui, sans-serif', whiteSpace: 'nowrap', boxShadow: '0 3px 10px rgba(0,0,0,0.3)' }}>{bubbleStatus}</div>}
              </div>
            </Html>
          </group>
        </group>,
        scene,
      )}
    </>
  )
}
