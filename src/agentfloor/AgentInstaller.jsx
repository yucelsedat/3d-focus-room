import { useEffect, useRef } from 'react'
import { useFrame, useThree, createPortal } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { Character } from './Character'
import { dampAngle } from './kit'
import { useStore } from '../store/useStore'

// Agent Setups'ın ilk (Fikir) sütununun önünde bekleyen kalıcı kurulumcu.
// Karakter tile'ın ömrüne bağlıdır; portal sayesinde tile hareket edince onu izler.
const SCALE = 1.45
const tmpP = new THREE.Vector3()
const tmpN = new THREE.Vector3()
const tmpQ = new THREE.Quaternion()
const tmpPlayer = new THREE.Vector3()

export default function AgentInstaller({ id, tileWidth }) {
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

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const character = new Character({ id: `installer-${id}`, role: 'kurulumcu', name: 'Kurulumcu', kind: 'worker' })
    const seat = {
      // ROOMENV ilk sütunu 4 duvar birimi genişliğinde; sütunun merkezine hizala.
      x: (-parseFloat(tileWidth) / 2 + 2) / SCALE,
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
    }
  }, [id, tileWidth])

  // RoomEnvTile's transformed Html can sit above the WebGL canvas in the DOM.
  // Raycast the installer from document capture so hover/click still works there.
  useEffect(() => {
    if (!canvas) return undefined

    const hitInstaller = (event) => {
      const st = useStore.getState()
      if (!hitTargetRef.current || (st.agentChatOpen && !st.agentChatMinimized)) return false
      if (event.target instanceof Element && event.target.closest('[data-agent-chat-ui]')) return false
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
      useStore.getState().openAgentChat('Kurulumcu', id)
    }
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerdown', onDown, true)
      document.body.style.cursor = ''
    }
  }, [camera, canvas, id, scene])

  useFrame((state, delta) => {
    const probe = probeRef.current
    const root = rootRef.current
    const character = characterRef.current
    if (!probe || !root || !character) return
    probe.getWorldPosition(tmpP)
    probe.getWorldQuaternion(tmpQ)
    tmpN.set(0, 0, 1).applyQuaternion(tmpQ)
    if (Math.abs(tmpN.y) > 0.5) { root.visible = false; return }
    root.visible = true
    tmpN.y = 0
    tmpN.normalize()
    root.position.set(tmpP.x + tmpN.x * 0.05, 0, tmpP.z + tmpN.z * 0.05)
    root.rotation.set(0, Math.atan2(tmpN.x, tmpN.z), 0)
    root.scale.setScalar(SCALE)
    character.update(Math.min(delta, 0.1), state.clock.elapsedTime, false)

    // Kurulumcu her mesafede oyuncunun konumuna dönük kalır.
    root.updateMatrixWorld(true)
    tmpPlayer.copy(state.camera.position)
    root.worldToLocal(tmpPlayer)
    const desiredYaw = Math.atan2(
      -(tmpPlayer.x - character.root.position.x),
      -(tmpPlayer.z - character.root.position.z),
    )
    character.root.rotation.y = dampAngle(character.root.rotation.y, desiredYaw, 8, Math.min(delta, 0.1))
    if (tagRef.current) {
      tagRef.current.position.set(character.root.position.x, 2.45, character.root.position.z)
      tagRef.current.visible = character.root.visible
    }
  })

  return (
    <>
      <group ref={probeRef} />
      {createPortal(
        <group ref={rootRef}>
          <mesh
            ref={hitTargetRef}
            position={[(-parseFloat(tileWidth) / 2 + 2) / SCALE, 0.78, 2.6]}
            onClick={(event) => { event.stopPropagation(); useStore.getState().openAgentChat('Kurulumcu', id) }}
            onPointerOver={() => { document.body.style.cursor = 'pointer' }}
            onPointerOut={() => { document.body.style.cursor = '' }}
          >
            <capsuleGeometry args={[0.42, 0.65, 4, 8]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
          <group ref={tagRef}>
            <Html center distanceFactor={9} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
              <div style={{
                color: '#f1f5f9', background: 'rgba(10,12,18,0.84)',
                border: '1px solid #5eead466', borderRadius: 999,
                boxShadow: '0 4px 14px rgba(0,0,0,0.35)', padding: '5px 12px',
                font: '800 15px "DM Sans", system-ui, sans-serif', whiteSpace: 'nowrap',
                userSelect: 'none',
              }}>Kurulumcu</div>
            </Html>
          </group>
        </group>,
        scene,
      )}
    </>
  )
}
