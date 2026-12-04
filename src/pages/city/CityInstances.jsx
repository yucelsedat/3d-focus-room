import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { Color, Object3D } from 'three'

export const CityInstances = memo(function CityInstances({ parts, glass = false }) {
  const byKind = useMemo(() => {
    const boxes = []
    const crowns = []
    for (const part of parts) {
      (part.kind === 'crown' ? crowns : boxes).push(part)
    }
    return { boxes, crowns }
  }, [parts])

  return (
    <>
      <Instances parts={byKind.boxes} kind="box" glass={glass} />
      <Instances parts={byKind.crowns} kind="crown" glass={glass} />
    </>
  )
})

export function Instances({ parts, kind, glass = false, events }) {
  const mesh = useRef(null)
  const invalidate = useThree(state => state.invalidate)

  useLayoutEffect(() => {
    const instances = mesh.current
    if (!instances) return
    const transform = new Object3D()
    const color = new Color()
    parts.forEach((part, index) => {
      transform.position.fromArray(part.at)
      transform.scale.fromArray(part.size)
      transform.rotation.z = part.rotation ?? 0
      transform.updateMatrix()
      instances.setMatrixAt(index, transform.matrix)
      if (part.color && !glass) instances.setColorAt(index, color.set(part.color))
    })
    instances.instanceMatrix.needsUpdate = true
    if (instances.instanceColor) instances.instanceColor.needsUpdate = true
    instances.computeBoundingSphere()
    invalidate()
  }, [parts, glass, invalidate])

  if (!parts.length) return null
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, parts.length]} {...events}>
      {kind === 'crown' ? <icosahedronGeometry args={[0.24, 0]} /> : <boxGeometry />}
      {events ? <meshBasicMaterial visible={false} /> : glass
        ? <meshPhysicalMaterial color="#a6e7f9" emissive="#326c83" emissiveIntensity={0.35}
          transparent opacity={0.42} depthWrite={false} roughness={0.18} clearcoat={1} flatShading={kind === 'crown'} />
        : <meshStandardMaterial roughness={0.9} flatShading={kind === 'crown'} />}
    </instancedMesh>
  )
}
