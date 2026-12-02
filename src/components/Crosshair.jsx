import React from 'react'
import { useStore } from '../store/useStore'

export function Crosshair() {
  const agentChatOpen = useStore(state => state.agentChatOpen)
  const agentChatMinimized = useStore(state => state.agentChatMinimized)
  const aimedAgent = useStore(state => state.aimedAgent)
  if (agentChatOpen && !agentChatMinimized) return null
  // Fare kilitliyken nişangâh bir ajanın üstünde → el (pointer) simgesi; parmak ucu ekran merkezinde.
  if (aimedAgent) return <HandPointer />
  return (
    <div style={styles.wrapper}>
      <div style={styles.crosshair}>+</div>
    </div>
  )
}

// Lucide "pointer" ikonu (ISC) — 24'lük kutuda parmak ucu (8, 2).
function HandPointer() {
  const size = 30
  const k = size / 24
  return (
    <div style={{ ...styles.handWrap, transform: `translate(${-8 * k}px, ${-2 * k}px)` }}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="#f8fafc" stroke="#0f172a" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
        <path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10" />
        <path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1" />
        <path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
        <path d="M7 15V7h14v7a7 7 0 0 1-7 7h-2c-2.5 0-4-.8-5.3-2.1L4 16.2" stroke="none" />
      </svg>
    </div>
  )
}

const styles = {
  handWrap: {
    position: 'fixed',
    top: '50%',
    left: '50%',
    lineHeight: 0,
    pointerEvents: 'none',
    userSelect: 'none',
    zIndex: 2147483647,
    filter: 'drop-shadow(0 0 5px rgba(94,234,212,0.55))',
  },
  wrapper: {
    position: 'fixed',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '10px',
    pointerEvents: 'none',
    userSelect: 'none',
    zIndex: 2147483647,
  },
  crosshair: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: '22px',
    fontWeight: '300',
    fontFamily: 'monospace',
    lineHeight: 1,
    textShadow: '0 0 6px rgba(0,242,255,0.5)',
  },
  hint: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    backgroundColor: 'rgba(0,0,0,0.55)',
    backdropFilter: 'blur(4px)',
    border: '1px solid rgba(255,255,255,0.1)',
    padding: '4px 10px',
    borderRadius: '6px',
    marginTop: '4px',
  },
  key: {
    backgroundColor: 'rgba(255,255,255,0.15)',
    border: '1px solid rgba(255,255,255,0.3)',
    borderRadius: '4px',
    padding: '1px 6px',
    fontSize: '11px',
    fontFamily: 'monospace',
    color: '#00f2ff',
    fontWeight: '700',
  },
  hintText: {
    fontSize: '12px',
    color: 'rgba(255,255,255,0.7)',
    fontFamily: 'system-ui, sans-serif',
  },
}
