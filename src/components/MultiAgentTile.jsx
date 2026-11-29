import React from 'react'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import AgentCrew from '../agentfloor/AgentCrew'
import { useMultiAgent } from './multiagent/useMultiAgent'
import { MultiAgentBody, MultiAgentControls } from './multiagent/MultiAgentBody'
import { MA_THEME_LEGACY, MA_KEYFRAMES } from './multiagent/maTheme'

// Bağımsız MultiAgent tile'ı (eski tip): yeni eklenmez — MultiAgent artık Agent Setups
// tile'ının bir sütunu. Odalarda zaten duran tile'lar çalışmaya devam eder.
// Durum/aksiyonlar useMultiAgent'ta, gövde MultiAgentBody'de (sütunla ortak).
// Oda ekibi (src/agentfloor) tile'ın önündeki zeminde 3D karakterler olarak çalışır.

const PX_PER_UNIT = 200

export default function MultiAgentTile({ id, width, height }) {
  const w = parseFloat(width)
  const h = parseFloat(height)
  const pxWidth = Math.round(w * PX_PER_UNIT)
  const pxHeight = Math.round(h * PX_PER_UNIT)
  const scaleFactor = w * 40 / pxWidth
  const ma = useMultiAgent(id)
  const th = MA_THEME_LEGACY
  const stopKeys = (e) => e.stopPropagation()

  return (
    <mesh position={[0, 0, 0.02]}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      {ma.showCrew && ma.crew.order.length > 0 && <AgentCrew crew={ma.crew} tileWidth={w} mediaId={id} />}
      <Html transform position={[0, 0, 0.01]} scale={scaleFactor} style={{ pointerEvents: 'none' }}>
        <style>{MA_KEYFRAMES}</style>
        <div
          style={{
            width: `${pxWidth}px`, height: `${pxHeight}px`,
            backgroundColor: '#0d0d12', borderRadius: '8px',
            border: `1px solid ${ma.running ? '#7c3aed' : '#2a2a3e'}`,
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
            fontFamily: th.font, pointerEvents: 'auto',
          }}
          onClick={stopKeys}
          onPointerDown={stopKeys}
        >
          <div style={{ padding: '8px 12px', background: 'linear-gradient(135deg,#241a3a,#141022)', borderBottom: '1px solid #3a2a5e', display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, pointerEvents: 'auto' }}>
            <span style={{ fontSize: '26px' }}>🤝</span>
            <span style={{ color: '#c084fc', fontWeight: 600, fontSize: '22px' }}>MultiAgent</span>
            <span style={{ color: '#4a3a6e', fontSize: '20px' }}>#{String(id).slice(-4)}</span>
            <span style={{ flex: 1 }} />
            <MultiAgentControls ma={ma} th={th} />
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px', pointerEvents: 'auto' }}>
            <MultiAgentBody ma={ma} th={th} />
          </div>
        </div>
      </Html>
    </mesh>
  )
}
