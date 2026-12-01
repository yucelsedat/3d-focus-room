import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore'

function WindowIcon({ expanded }) {
  return expanded ? (
    <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true"><path d="M7 3H3v4M3 3l6 6m4-6h4v4m0-4-6 6M3 13v4h4m-4 0 6-6m7 2v4h-4m4 0-6-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ) : (
    <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true"><path d="M3 3h6v2H5v4H3V3Zm14 0v6h-2V5h-4V3h6ZM3 17v-6h2v4h4v2H3Zm14 0h-6v-2h4v-4h2v6Z" fill="currentColor" /></svg>
  )
}

export function AgentChatModal() {
  const open = useStore(s => s.agentChatOpen)
  const minimized = useStore(s => s.agentChatMinimized)
  const name = useStore(s => s.agentChatName)
  const submitAgentIdea = useStore(s => s.submitAgentIdea)
  const close = useStore(s => s.closeAgentChat)
  const minimize = useStore(s => s.minimizeAgentChat)
  const restore = useStore(s => s.restoreAgentChat)
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState([])
  const [dockPosition, setDockPosition] = useState(null)
  const [dragging, setDragging] = useState(false)
  const scrollRef = useRef(null)
  const dragRef = useRef(null)

  useEffect(() => {
    if (open) {
      setDraft('')
      setMessages([])
    }
  }, [open])

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages, minimized])

  useEffect(() => {
    if (!dragging) return undefined
    const onMove = (event) => {
      const drag = dragRef.current
      if (!drag) return
      const x = drag.x + event.clientX - drag.pointerX
      const y = drag.y + event.clientY - drag.pointerY
      setDockPosition({
        x: Math.max(130, Math.min(window.innerWidth - 130, x)),
        y: Math.max(0, Math.min(window.innerHeight - 36, y)),
      })
    }
    const onUp = () => { dragRef.current = null; setDragging(false) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [dragging])

  if (!open) return null

  const send = (event) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    submitAgentIdea(text)
    setMessages(items => [...items, { id: Date.now(), text }])
    setDraft('')
  }

  const restoreModal = () => {
    if (minimized) {
      restore()
    }
  }

  const startDragging = (event) => {
    if (event.target.closest('button')) return
    const origin = dockPosition || { x: window.innerWidth / 2, y: window.innerHeight - 50 }
    dragRef.current = { x: origin.x, y: origin.y, pointerX: event.clientX, pointerY: event.clientY }
    setDockPosition(origin)
    setDragging(true)
    event.preventDefault()
  }

  const buttonStyle = {
    width: 34, height: 32, display: 'grid', placeItems: 'center', padding: 0,
    border: '1px solid transparent', borderRadius: 7, background: 'transparent',
    color: '#cbd5e1', cursor: 'pointer',
  }
  const header = (
    <div style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px 0 16px', background: '#111827', borderBottom: '1px solid #283244' }}>
      <span style={{ width: 8, height: 8, borderRadius: 99, background: '#5eead4', boxShadow: '0 0 10px #5eead488' }} />
      <strong style={{ flex: 1, color: '#f1f5f9', font: '700 14px system-ui, sans-serif' }}>{name}</strong>
      <button type="button" title="Küçült" aria-label="Küçült" style={buttonStyle} onClick={minimize} onMouseEnter={e => { e.currentTarget.style.background = '#273244' }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>
        <span style={{ fontSize: 23, lineHeight: '15px', transform: 'translateY(-4px)' }}>−</span>
      </button>
      <button type="button" title="Sohbeti kapat" aria-label="Sohbeti kapat" style={{ ...buttonStyle, fontSize: 19 }} onClick={close} onMouseEnter={e => { e.currentTarget.style.background = '#7f1d1d'; e.currentTarget.style.color = '#fff' }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#cbd5e1' }}>×</button>
    </div>
  )

  const shell = {
    position: 'fixed', zIndex: 2147483646, display: 'flex', flexDirection: 'column', overflow: 'hidden',
    color: '#e5e7eb', background: '#0b1220', border: '1px solid #334155', borderRadius: 12,
    boxShadow: '0 20px 70px #0009', fontFamily: 'system-ui, sans-serif',
    width: 'min(560px, calc(100vw - 28px))', height: 'min(460px, calc(100dvh - 28px))', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
  }

  return (
    <>
      {!minimized && <div data-agent-chat-ui onMouseDown={event => event.stopPropagation()} style={{ position: 'fixed', inset: 0, zIndex: 2147483645, background: '#02061777' }} />}
      {minimized ? (
        <div data-agent-chat-ui style={{ ...shell, width: 'min(260px, calc(100vw - 24px))', height: 36, ...(dockPosition
          ? { left: dockPosition.x, top: dockPosition.y, bottom: 'auto', transform: 'translateX(-50%)' }
          : { left: '50%', top: 'auto', bottom: 14, transform: 'translateX(-50%)' }), borderRadius: 7 }}>
          <div onPointerDown={startDragging} style={{ height: 36, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px 0 10px', background: '#111827', cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none' }}>
            <strong style={{ flex: 1, color: '#f1f5f9', font: '700 12px system-ui, sans-serif' }}>{name}</strong>
            <button type="button" title="Sohbeti aç" aria-label="Sohbeti aç" style={{ ...buttonStyle, width: 25, height: 24 }} onClick={restoreModal}><WindowIcon expanded={false} /></button>
            <button type="button" title="Sohbeti kapat" aria-label="Sohbeti kapat" style={{ ...buttonStyle, width: 25, height: 24, fontSize: 16 }} onClick={close}>×</button>
          </div>
        </div>
      ) : (
        <section data-agent-chat-ui role="dialog" aria-modal="true" aria-label={`${name} ile sohbet`} style={shell} onMouseDown={event => event.stopPropagation()}>
          {header}
          <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ alignSelf: 'flex-start', maxWidth: '82%', padding: '12px 14px', borderRadius: '4px 14px 14px 14px', background: '#172235', border: '1px solid #26364c', color: '#dbeafe', fontSize: 14, lineHeight: 1.5 }}>
              Bana proje fikrinden bahset.
            </div>
            {messages.map(message => <div key={message.id} style={{ alignSelf: 'flex-end', maxWidth: '82%', padding: '10px 14px', borderRadius: '14px 4px 14px 14px', background: '#0f766e', color: '#f0fdfa', fontSize: 14, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{message.text}</div>)}
          </div>
          <form onSubmit={send} style={{ display: 'flex', gap: 10, padding: 12, borderTop: '1px solid #283244', background: '#0f172a' }}>
            <input value={draft} onChange={event => setDraft(event.target.value)} placeholder="Mesaj yaz…" aria-label="Mesaj yaz" style={{ flex: 1, minWidth: 0, height: 42, padding: '0 13px', color: '#f1f5f9', background: '#111827', border: '1px solid #334155', borderRadius: 8, outline: 'none', font: '14px system-ui, sans-serif' }} />
            <button type="submit" disabled={!draft.trim()} style={{ padding: '0 16px', color: '#052e2b', background: draft.trim() ? '#5eead4' : '#475569', border: 0, borderRadius: 8, font: '700 13px system-ui, sans-serif', cursor: draft.trim() ? 'pointer' : 'default' }}>Gönder</button>
          </form>
        </section>
      )}
    </>
  )
}
