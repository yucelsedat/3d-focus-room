import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Text } from '@astryxdesign/core/Text'
import { Theme } from '@astryxdesign/core/theme'
import { matchaTheme } from '@astryxdesign/theme-matcha/built'
import { useStore } from '../store/useStore'
import { KodcuChat } from './KodcuChat'
import { TerminalPanel } from './TerminalPanel'
import { AgentReports } from './AgentReports'

// Ajan sohbet pencereleri. Her ajan (tür + tile) kendi penceresini ve durumunu taşır;
// aynı anda en çok biri açıktır, diğerleri ekranın altında küçültülmüş durur. Küçültülen
// pencerenin gövdesi bağlı kalır (gizlenir) → Kodcu'nun akışı ve taslaklar kaybolmaz.

const DOCK_W = 260
const DOCK_GAP = 10
const DOCK_EDGE = 14

function WindowIcon({ expanded }) {
  return expanded ? (
    <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true"><path d="M7 3H3v4M3 3l6 6m4-6h4v4m0-4-6 6M3 13v4h4m-4 0 6-6m7 2v4h-4m4 0-6-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ) : (
    <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true"><path d="M3 3h6v2H5v4H3V3Zm14 0v6h-2V5h-4V3h6ZM3 17v-6h2v4h4v2H3Zm14 0h-6v-2h4v-4h2v6Z" fill="currentColor" /></svg>
  )
}

export function AgentChatModal() {
  const chats = useStore(s => s.agentChats)
  if (!chats.length) return null
  const anyExpanded = chats.some(c => !c.minimized)
  const docked = chats.filter(c => c.minimized)
  // Sürüklenmemiş çubuklar sağ üstte alt alta dizilir; oraya sürüklenmiş bir çubuğun yeri atlanır.
  const step = 36 + DOCK_GAP
  const cornerX = window.innerWidth - DOCK_EDGE - DOCK_W / 2
  const blocked = docked.filter(c => c.dockPosition && Math.abs(c.dockPosition.x - cornerX) < DOCK_W).map(c => c.dockPosition.y)
  const slotTops = {}
  let top = DOCK_EDGE
  for (const c of docked.filter(c => !c.dockPosition)) {
    while (blocked.some(y => Math.abs(y - top) < step)) top += step
    slotTops[c.key] = top
    top += step
  }
  return (
    <>
      {anyExpanded && <div data-agent-chat-ui onMouseDown={event => event.stopPropagation()} style={{ position: 'fixed', inset: 0, zIndex: 2147483645, background: '#02061777' }} />}
      {chats.map(chat => (
        <AgentChatWindow
          key={chat.key}
          chat={chat}
          slotTop={slotTops[chat.key] ?? DOCK_EDGE}
          // Aynı adlı iki ajan (ör. iki Kodcu) küçültülünce karışmasın.
          label={chats.some(c => c !== chat && c.name === chat.name && (
            (chat.kind !== 'kodcu' && chat.kind !== 'roommemory') || c.room?.name === chat.room?.name
          )) ? `${chat.name} #${String(chat.targetId).slice(-4)}` : chat.name}
        />
      ))}
    </>
  )
}

function AgentChatWindow({ chat, slotTop, label }) {
  const { key, kind, targetId, minimized, dockPosition, room, hasUnreadReply } = chat
  const floorAgent = kind === 'kodcu' || kind === 'roommemory'
  const roomName = useStore(s => {
    if (!floorAgent || !room) return null
    return s.rooms.find(item => item.id === room.id)?.name || room.name
  })
  const inGame = useLocation().pathname === '/game' // Çağır yalnız 3D odada anlamlı
  const agentIcon = kind === 'roommemory' ? '🧠' : '👤'
  const report = kind === 'report'
  const reportUnread = useStore(s => {
    if (!report) return 0
    const slash = String(targetId).indexOf('/')
    return s.agentReportUnread[String(targetId).slice(0, slash)]?.[String(targetId).slice(slash + 1)] || 0
  })
  const submitAgentIdea = useStore(s => s.submitAgentIdea)
  const close = useStore(s => s.closeAgentChat)
  const minimize = useStore(s => s.minimizeAgentChat)
  const restore = useStore(s => s.restoreAgentChat)
  const summonAgent = useStore(s => s.summonAgent)
  const openAgentChat = useStore(s => s.openAgentChat)
  const [busy, setBusy] = useState(false)
  const liveStatus = useStore(s => s.agentBubbleStatus[key]) // KodcuChat'in 3D etikete yazdığı durum (Kodluyor/Düşünüyor…)
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState([])
  const setAgentChatDock = useStore(s => s.setAgentChatDock)
  const [dragging, setDragging] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const scrollRef = useRef(null)
  const dragRef = useRef(null)
  const markReply = () => useStore.getState().markAgentChatReply(key, room)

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
      setAgentChatDock(key, {
        x: Math.max(DOCK_W / 2, Math.min(window.innerWidth - DOCK_W / 2, x)),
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
  }, [dragging, key, setAgentChatDock])

  const send = (event) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    submitAgentIdea(targetId, text)
    setMessages(items => [...items, { id: Date.now(), text }])
    setDraft('')
  }


  const startDragging = (event) => {
    if (event.target.closest('button')) return
    const origin = dockPosition || { x: window.innerWidth - DOCK_EDGE - DOCK_W / 2, y: slotTop }
    dragRef.current = { x: origin.x, y: origin.y, pointerX: event.clientX, pointerY: event.clientY }
    setAgentChatDock(key, origin)
    setDragging(true)
    event.preventDefault()
  }

  const buttonStyle = {
    width: 34, height: 32, display: 'grid', placeItems: 'center', padding: 0,
    border: '1px solid transparent', borderRadius: 7, background: 'transparent',
    color: '#cbd5e1', cursor: 'pointer',
  }
  const closeChat = () => close(key)
  const busyTag = busy && <span style={{ color: '#fbbf24', fontWeight: 400 }}> · {liveStatus ? `${liveStatus.toLocaleLowerCase('tr')}…` : 'çalışıyor…'}</span>

  const shell = {
    position: 'fixed', zIndex: 2147483646, display: 'flex', flexDirection: 'column', overflow: 'hidden',
    color: '#e5e7eb', background: '#0b1220', border: '1px solid #334155', borderRadius: 12,
    boxShadow: '0 20px 70px #0009', fontFamily: 'system-ui, sans-serif',
    width: kind === 'terminal' ? 'min(1080px, calc(100vw - 24px))' : floorAgent || report ? 'min(760px, calc(100vw - 24px))' : 'min(560px, calc(100vw - 28px))',
    height: kind === 'terminal' ? 'min(720px, calc(100dvh - 24px))' : floorAgent ? 'calc(100dvh - 16px)' : report ? 'min(720px, calc(100dvh - 24px))' : 'min(460px, calc(100dvh - 28px))',
    left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
  }

  return (
    <>
      {minimized && (
        <div data-agent-chat-ui style={{ ...shell, width: `min(${DOCK_W}px, calc(100vw - 24px))`, height: 36, ...((hasUnreadReply && floorAgent) || reportUnread ? { animation: 'kodcu-chat-finished 900ms ease-in-out infinite' } : {}), ...(dockPosition
          ? { left: dockPosition.x, top: dockPosition.y, bottom: 'auto', transform: 'translateX(-50%)' }
          : { left: 'auto', right: DOCK_EDGE, top: slotTop, transform: 'none' }), borderRadius: 7 }}>
          <div onPointerDown={startDragging} onDoubleClick={() => restore(key)} style={{ height: 36, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px 0 10px', background: '#111827', cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none' }}>
            <span style={{ width: 7, height: 7, borderRadius: 99, flexShrink: 0, background: busy ? '#fbbf24' : '#5eead4' }} />
            {floorAgent && <span aria-hidden="true" style={{ fontSize: 14 }}>{agentIcon}</span>}
            <section style={{ flex: 1, minWidth: 0 }} aria-label={roomName ? `${label} · ${roomName}` : label}>
              <Theme theme={matchaTheme} mode="dark">
                <Text type="label" size="xsm" weight="bold" display="block" maxLines={1}>{label}{busyTag}</Text>
                {roomName && <Text type="supporting" size="2xs" color="secondary" display="block" maxLines={1}>{roomName}</Text>}
              </Theme>
            </section>
            {floorAgent && inGame && (
              <button
                type="button" title={`${label} ajanını yanıma çağır`} aria-label={`${label} ajanını yanıma çağır`}
                onClick={() => summonAgent(key)}
                style={{ height: 24, padding: '0 8px', border: '1px solid #2dd4bf66', borderRadius: 5, color: '#99f6e4', background: '#0f766e33', font: '700 11px system-ui, sans-serif', cursor: 'pointer', whiteSpace: 'nowrap' }}
              >Çağır</button>
            )}
            <button type="button" title="Sohbeti aç" aria-label={`${label} sohbetini aç`} style={{ ...buttonStyle, width: 25, height: 24 }} onClick={() => restore(key)}><WindowIcon expanded={false} /></button>
            <button type="button" title="Sohbeti kapat" aria-label={`${label} sohbetini kapat`} style={{ ...buttonStyle, width: 25, height: 24, fontSize: 16 }} onClick={closeChat}>×</button>
          </div>
        </div>
      )}
      <style>{'@keyframes kodcu-chat-finished { 0%,100% { box-shadow: 0 0 0 0 #5eead400; border-color: #334155; } 50% { box-shadow: 0 0 18px 5px #5eead4cc; border-color: #5eead4; } }'}</style>
      <section data-agent-chat-ui role="dialog" aria-modal={!minimized} aria-hidden={minimized} aria-label={`${label} ile sohbet`} style={{ ...shell, display: minimized ? 'none' : 'flex' }} onMouseDown={event => event.stopPropagation()}>
        <div style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px 0 16px', background: '#111827', borderBottom: '1px solid #283244' }}>
          <span style={{ width: 8, height: 8, borderRadius: 99, background: busy ? '#fbbf24' : '#5eead4', boxShadow: `0 0 10px ${busy ? '#fbbf2488' : '#5eead488'}` }} />
          {floorAgent && <span aria-hidden="true" style={{ fontSize: 17 }}>{agentIcon}</span>}
          {kind === 'terminal' && <span aria-hidden="true" style={{ color: '#5eead4', font: '700 14px ui-monospace, monospace' }}>{'>_'}</span>}
          <strong style={{ flex: 1, color: '#f1f5f9', font: '700 14px system-ui, sans-serif' }}>{kind === 'terminal' ? 'Terminal' : report ? `${label} · raporlar` : label}</strong>
          {floorAgent && (
            <>
              {kind === 'kodcu' && <button type="button" title="Terminali aç" aria-label="Terminali aç" onClick={() => openAgentChat('Terminal', targetId, 'terminal')} style={{ ...buttonStyle, width: 'auto', padding: '0 9px', border: '1px solid #334155', font: '700 12px ui-monospace, monospace' }}>{'>_'} Terminal</button>}
              <button
                type="button" title={`${label} ayarları`} aria-label={`${label} ayarları`}
                aria-expanded={settingsOpen} aria-controls={`kodcu-settings-${key}`}
                style={{ ...buttonStyle, color: settingsOpen ? '#5eead4' : '#cbd5e1', fontSize: 18 }}
                onClick={() => setSettingsOpen(open => !open)}
              >⚙</button>
            </>
          )}
          <button type="button" title="Küçült" aria-label="Küçült" style={buttonStyle} onClick={() => minimize(key)} onMouseEnter={e => { e.currentTarget.style.background = '#273244' }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>
            <span style={{ fontSize: 23, lineHeight: '15px', transform: 'translateY(-4px)' }}>−</span>
          </button>
          <button type="button" title="Sohbeti kapat" aria-label="Sohbeti kapat" style={{ ...buttonStyle, fontSize: 19 }} onClick={closeChat} onMouseEnter={e => { e.currentTarget.style.background = '#7f1d1d'; e.currentTarget.style.color = '#fff' }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#cbd5e1' }}>×</button>
        </div>
        {floorAgent ? (
          <KodcuChat mediaId={targetId} kind={kind} active={!minimized} onBusyChange={setBusy} onReply={markReply} settingsOpen={settingsOpen} settingsId={`kodcu-settings-${key}`} />
        ) : kind === 'terminal' ? (
          <TerminalPanel mediaId={targetId} />
        ) : report ? (
          <AgentReports target={String(targetId)} active={!minimized} room={room} />
        ) : (
          <>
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
          </>
        )}
      </section>
    </>
  )
}
