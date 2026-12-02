import { useEffect, useRef, useState } from 'react'
import { marked } from 'marked'
import { useStore } from '../store/useStore'

// Kodcu — RoomProject tile'ının önündeki ajanın sohbet gövdesi (AgentChatModal içinde).
// Ayrı bir ajan DEĞİL: tile'ın kendi /api/roomsession oturumuna yazar, aynı geçmişi okur.
// Bir tur bitince roomSessionSync ile tile'a haber verir (tile da bize verir) → iki görünüm
// aynı konuşmayı gösterir. Oda ortamı onaylı değilse sunucu kapısı hatası sohbete düşer.

const API = '/api/roomsession'
const FONT = '"DM Sans", system-ui, sans-serif'
const MONO = '"JetBrains Mono", ui-monospace, monospace'

const toView = (m) => ({ id: m.id, role: m.role === 'assistant' ? 'ai' : m.role, content: m.text, toolName: m.toolName })

const postDecision = (body) => fetch('/api/permission/decision', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).catch(() => {})

export function KodcuChat({ mediaId, active, onBusyChange }) {
  const roomSessionSync = useStore(s => s.roomSessionSync)
  const [messages, setMessages] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [draft, setDraft] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [perms, setPerms] = useState([])
  const [questions, setQuestions] = useState([])
  const [plans, setPlans] = useState([])
  const scrollRef = useRef(null)
  const inputRef = useRef(null)
  const activeAiRef = useRef(null)
  const streamingRef = useRef(false)

  const loadHistory = () => fetch(`${API}/${mediaId}/history`)
    .then(r => r.json())
    .then(data => {
      if (data.error) setMessages([{ id: 'load-err', role: 'error', content: data.error }])
      else setMessages((data.messages || []).map(toView))
    })
    .catch(() => setMessages([{ id: 'load-err', role: 'error', content: 'Geçmiş yüklenemedi' }]))
    .finally(() => setLoaded(true))

  useEffect(() => { loadHistory() }, [mediaId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Tile aynı oturumda bir tur bitirdi → geçmişi tazele (kendi turumuz sürerken değil).
  useEffect(() => {
    if (!roomSessionSync || roomSessionSync.source !== 'tile' || roomSessionSync.id !== String(mediaId) || streamingRef.current) return
    loadHistory()
  }, [roomSessionSync]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { onBusyChange?.(streaming) }, [streaming, onBusyChange])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, thinking, perms, questions, plans, active])

  useEffect(() => { if (active && !streaming) setTimeout(() => inputRef.current?.focus(), 30) }, [active, streaming])

  const applyEvent = (ev, seen) => {
    if (ev.type === 'permission_request') {
      setPerms(p => p.some(x => x.toolUseId === ev.toolUseId) ? p : [...p, { toolUseId: ev.toolUseId, toolName: ev.toolName, toolInput: ev.toolInput }])
    }
    if (ev.type === 'ask_question') {
      setQuestions(q => q.some(x => x.toolUseId === ev.toolUseId) ? q : [...q, { toolUseId: ev.toolUseId, questions: ev.questions || [] }])
    }
    if (ev.type === 'plan_review') {
      setPlans(p => p.some(x => x.toolUseId === ev.toolUseId) ? p : [...p, { toolUseId: ev.toolUseId, plan: ev.plan || '' }])
      const pid = `plan-${ev.toolUseId}`
      setMessages(m => m.some(x => x.id === pid) ? m : [...m, { id: pid, role: 'ai', content: `📋 **Plan**\n\n${ev.plan || ''}` }])
    }
    if (ev.type === 'system' && ev.subtype === 'thinking_tokens') setThinking(true)

    if (ev.type === 'delta' && ev.text) {
      setThinking(false)
      const msgId = ev.id || 'partial'
      const vid = `stream-${msgId}`
      if (!seen.has(msgId)) {
        seen.add(msgId)
        activeAiRef.current = { id: vid, msgId }
        setMessages(m => m.some(x => x.id === vid) ? m : [...m, { id: vid, role: 'ai', content: ev.text }])
      } else if (activeAiRef.current?.msgId === msgId) {
        const eid = activeAiRef.current.id
        setMessages(m => m.map(x => x.id === eid ? { ...x, content: x.content + ev.text } : x))
      }
    }

    if (ev.type === 'assistant') {
      const msgId = ev.message?.id
      const blocks = ev.message?.content ?? []
      const textBlock = blocks.find(b => b.type === 'text' && b.text)
      if (blocks.some(b => b.type === 'thinking') && !textBlock) setThinking(true)
      if (textBlock) {
        setThinking(false)
        const vid = `stream-${msgId}`
        if (!seen.has(msgId)) {
          seen.add(msgId)
          activeAiRef.current = { id: vid, msgId }
          setMessages(m => m.some(x => x.id === vid) ? m : [...m, { id: vid, role: 'ai', content: textBlock.text }])
        } else if (activeAiRef.current?.msgId === msgId) {
          const eid = activeAiRef.current.id
          setMessages(m => m.map(x => x.id === eid ? { ...x, content: textBlock.text } : x))
        }
      }
      for (const b of blocks.filter(b => b.type === 'tool_use')) {
        const tid = `stream-tc-${b.id}`
        const cmd = b.input?.command || b.input?.description || b.input?.file_path || b.name
        setMessages(m => m.some(x => x.id === tid) ? m : [...m, { id: tid, role: 'tool_call', content: cmd, toolName: b.name }])
      }
    }
  }

  const send = async (event) => {
    event?.preventDefault()
    const text = draft.trim()
    if (!text || streaming) return
    setDraft('')
    setMessages(m => [...m, { id: `u-${Date.now()}`, role: 'user', content: text }])
    setStreaming(true)
    streamingRef.current = true
    setThinking(true)
    activeAiRef.current = null
    const seen = new Set()
    try {
      const resp = await fetch(`${API}/message`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId, message: text }),
      })
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}))
        setMessages(m => [...m, { id: `e-${Date.now()}`, role: 'error', content: err.error || `HTTP ${resp.status}` }])
        return
      }
      const reader = resp.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      let finished = false
      while (!finished) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const raw = line.slice(6).trim()
          if (!raw) continue
          let ev
          try { ev = JSON.parse(raw) } catch { continue }
          if (ev.type === 'done') { finished = true; break }
          if (ev.type === 'error' && (ev.message || ev.error)) setMessages(m => [...m, { id: `e-${Date.now()}`, role: 'error', content: ev.message || ev.error }])
          applyEvent(ev, seen)
        }
      }
    } catch (err) {
      setMessages(m => [...m, { id: `e-${Date.now()}`, role: 'error', content: err.message }])
    } finally {
      setStreaming(false)
      streamingRef.current = false
      setThinking(false)
      activeAiRef.current = null
      setPerms([]); setQuestions([]); setPlans([])
      useStore.getState().bumpRoomSessionSync(mediaId, 'modal')
    }
  }

  const interrupt = () => { fetch(`${API}/${mediaId}/interrupt`, { method: 'POST' }).catch(() => {}) }

  const onKeyDown = (event) => {
    event.stopPropagation()
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() }
  }

  const visible = messages.filter(m => m.role !== 'tool_result')
  const lastIsAi = visible[visible.length - 1]?.role === 'ai'

  return (
    <>
      <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: '18px 18px 10px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {loaded && !visible.length && (
          <Bubble side="left">
            Merhaba, ben <b style={{ fontWeight: 800, color: '#a7f3d0' }}>Kodcu</b>. Bu odanın proje klasöründe kod yazarım —
            ne geliştirelim? Yazdıkların duvardaki proje tile'ıyla aynı konuşmaya gider.
          </Bubble>
        )}
        {!loaded && <span style={{ color: '#64748b', font: `200 13px ${FONT}` }}>Geçmiş yükleniyor…</span>}
        {visible.map(m => <ChatLine key={m.id} m={m} />)}
        {streaming && (thinking || !lastIsAi) && !perms.length && !questions.length && !plans.length && (
          <span style={{ color: '#5eead4', font: `200 13px ${FONT}`, letterSpacing: '0.02em' }}>Kodcu çalışıyor…</span>
        )}
        {perms.map(p => (
          <Card key={p.toolUseId} title={`İzin isteği · ${p.toolName || 'araç'}`} tone="#fbbf24">
            <pre style={preStyle}>{p.toolInput?.command ? `$ ${p.toolInput.command}` : p.toolInput?.file_path || JSON.stringify(p.toolInput || {}, null, 2).slice(0, 600)}</pre>
            <Row>
              <Btn tone="#22c55e" onClick={() => { setPerms(x => x.filter(y => y.toolUseId !== p.toolUseId)); postDecision({ toolUseId: p.toolUseId, decision: 'allow' }) }}>İzin ver</Btn>
              <Btn tone="#f87171" ghost onClick={() => { setPerms(x => x.filter(y => y.toolUseId !== p.toolUseId)); postDecision({ toolUseId: p.toolUseId, decision: 'deny' }) }}>Reddet</Btn>
            </Row>
          </Card>
        ))}
        {plans.map(p => (
          <Card key={p.toolUseId} title="Plan onayı" tone="#86efac">
            <Row>
              <Btn tone="#22c55e" onClick={() => { setPlans(x => x.filter(y => y.toolUseId !== p.toolUseId)); postDecision({ toolUseId: p.toolUseId, decision: 'allow' }) }}>Onayla ve uygula</Btn>
              <Btn tone="#fbbf24" ghost onClick={() => { setPlans(x => x.filter(y => y.toolUseId !== p.toolUseId)); postDecision({ toolUseId: p.toolUseId, decision: 'deny', reason: 'Kullanıcı planı reddetti; gözden geçir.' }) }}>Reddet</Btn>
            </Row>
          </Card>
        ))}
        {questions.map(q => (
          <QuestionCard key={q.toolUseId} req={q} onAnswer={(reason) => {
            setQuestions(x => x.filter(y => y.toolUseId !== q.toolUseId))
            postDecision({ toolUseId: q.toolUseId, decision: 'deny', reason })
          }} />
        ))}
      </div>
      <form onSubmit={send} style={{ display: 'flex', gap: 10, padding: 12, borderTop: '1px solid #283244', background: '#0f172a' }}>
        <textarea
          ref={inputRef} rows={1} value={draft} disabled={streaming}
          onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown}
          placeholder={streaming ? 'Kodcu çalışıyor…' : 'Kodcu\'ya yaz… (Shift+Enter yeni satır)'} aria-label="Kodcu'ya mesaj yaz"
          style={{ flex: 1, minWidth: 0, height: 42, padding: '11px 13px', resize: 'none', overflow: 'hidden', color: '#f1f5f9', background: '#111827', border: '1px solid #334155', borderRadius: 8, outline: 'none', font: `200 14px ${FONT}`, lineHeight: 1.4 }}
        />
        {streaming ? (
          <button type="button" onClick={interrupt} style={{ padding: '0 16px', color: '#fecaca', background: '#7f1d1d', border: 0, borderRadius: 8, font: `800 13px ${FONT}`, cursor: 'pointer' }}>Durdur</button>
        ) : (
          <button type="submit" disabled={!draft.trim()} style={{ padding: '0 16px', color: '#052e2b', background: draft.trim() ? '#5eead4' : '#475569', border: 0, borderRadius: 8, font: `800 13px ${FONT}`, cursor: draft.trim() ? 'pointer' : 'default' }}>Gönder</button>
        )}
      </form>
    </>
  )
}

const preStyle = { margin: '0 0 10px', maxHeight: 140, overflow: 'auto', whiteSpace: 'pre-wrap', color: '#cbd5e1', font: `200 12px ${MONO}` }

function Bubble({ side, children, html }) {
  const left = side === 'left'
  const style = {
    alignSelf: left ? 'flex-start' : 'flex-end', maxWidth: '86%', padding: left ? '11px 14px' : '10px 14px',
    borderRadius: left ? '4px 14px 14px 14px' : '14px 4px 14px 14px',
    background: left ? '#172235' : '#0f766e', border: left ? '1px solid #26364c' : 0,
    color: left ? '#dbeafe' : '#f0fdfa', font: `200 14px ${FONT}`, lineHeight: 1.55, overflowWrap: 'anywhere',
  }
  if (html != null) return <div className="kodcu-md" style={style} dangerouslySetInnerHTML={{ __html: html }} />
  return <div style={style}>{children}</div>
}

function ChatLine({ m }) {
  if (m.role === 'user') return <Bubble side="right">{m.content}</Bubble>
  if (m.role === 'ai') return <Bubble side="left" html={marked(m.content || '')} />
  if (m.role === 'tool_call') {
    return (
      <div title={m.content} style={{ alignSelf: 'flex-start', maxWidth: '86%', display: 'flex', gap: 8, alignItems: 'baseline', color: '#64748b', font: `200 12px ${MONO}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        <span style={{ color: '#5eead4', fontWeight: 800 }}>{m.toolName || 'araç'}</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{String(m.content || '').split('\n')[0].slice(0, 160)}</span>
      </div>
    )
  }
  if (m.role === 'error') {
    return <div style={{ alignSelf: 'stretch', padding: '9px 12px', borderRadius: 8, background: '#2a0f12', border: '1px solid #7f1d1d', color: '#fca5a5', font: `200 13px ${FONT}` }}>{m.content}</div>
  }
  return null
}

function Card({ title, tone, children }) {
  return (
    <div style={{ alignSelf: 'stretch', padding: '11px 13px', borderRadius: 10, background: '#0f1726', border: `1px solid ${tone}55` }}>
      <div style={{ color: tone, font: `800 12px ${FONT}`, letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  )
}

function Row({ children }) { return <div style={{ display: 'flex', gap: 8 }}>{children}</div> }

function Btn({ tone, ghost, onClick, disabled, children }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={{
      flex: 1, height: 34, borderRadius: 7, cursor: disabled ? 'default' : 'pointer', font: `800 13px ${FONT}`,
      background: ghost ? 'transparent' : tone, color: ghost ? tone : '#04130c', border: `1px solid ${tone}`, opacity: disabled ? 0.45 : 1,
    }}>{children}</button>
  )
}

// AskUserQuestion — tile'daki QuestionPrompt ile aynı yanıt biçimi (deny + reason).
function QuestionCard({ req, onAnswer }) {
  const qs = Array.isArray(req.questions) ? req.questions : []
  const [sel, setSel] = useState(() => qs.map(() => []))
  const toggle = (qi, label, multi) => setSel(prev => prev.map((l, i) => i !== qi ? l : multi ? (l.includes(label) ? l.filter(x => x !== label) : [...l, label]) : [label]))
  const ready = qs.length > 0 && sel.every(s => s.length > 0)
  return (
    <Card title="Kodcu soruyor" tone="#60a5fa">
      {qs.map((q, qi) => (
        <div key={qi} style={{ marginBottom: 10 }}>
          <div style={{ color: '#dbeafe', font: `200 14px ${FONT}`, marginBottom: 6 }}>{q.question}{q.multiSelect ? ' (birden çok)' : ''}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {(q.options || []).map((o, oi) => {
              const on = sel[qi]?.includes(o.label)
              return (
                <button key={oi} type="button" onClick={() => toggle(qi, o.label, q.multiSelect)} style={{
                  textAlign: 'left', padding: '7px 10px', borderRadius: 7, cursor: 'pointer',
                  background: on ? '#1d4ed8' : '#111827', border: `1px solid ${on ? '#60a5fa' : '#334155'}`, color: on ? '#fff' : '#cbd5e1',
                }}>
                  <div style={{ font: `800 13px ${FONT}` }}>{o.label}</div>
                  {o.description && <div style={{ font: `200 12px ${FONT}`, color: on ? '#dbeafe' : '#7a93ad', marginTop: 2 }}>{o.description}</div>}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <Btn tone="#60a5fa" disabled={!ready} onClick={() => {
        if (!ready) return
        onAnswer(`Kullanıcı soruları yanıtladı:\n${qs.map((q, i) => `- ${q.header || q.question || `Soru ${i + 1}`}: ${sel[i].join(', ')}`).join('\n')}`)
      }}>Yanıtı gönder</Btn>
    </Card>
  )
}
