import { useEffect, useRef, useState } from 'react'
import { marked } from 'marked'
import { useStore } from '../store/useStore'
import EffortPicker from './EffortPicker'
import SkillsToggle from './SkillsToggle'
import ModelOptions from './ModelOptions'
import { DEFAULT_MODEL, normalizeModel } from '../utils/models'
import { pasteRichTextAsMarkdown } from '../utils/richTextToMarkdown'

// Kodcu — RoomProject tile'ının önündeki ajanın sohbet gövdesi (AgentChatModal içinde).
// Ayrı bir ajan DEĞİL: tile'ın kendi /api/roomsession oturumuna yazar, aynı geçmişi okur.
// Bir tur bitince roomSessionSync ile tile'a haber verir (tile da bize verir) → iki görünüm
// aynı konuşmayı gösterir. Oda ortamı onaylı değilse sunucu kapısı hatası sohbete düşer.

// Aynı sohbet gövdesi iki zemin ajanına hizmet eder. Room Memory, RoomChat tile'ının
// /api/roomchat oturumudur: dosya/klasör eki yok, onun yerine oda grafı (⟳ Güncelle) ve
// mesajı grafın raw/ klasörüne kaydetme (💾) var.
const FLOOR_AGENT_CHATS = {
  kodcu: {
    api: '/api/roomsession', name: 'Kodcu', tileType: 'roomsession', files: true,
    greeting: 'Bu odanın proje klasöründe kod yazarım — ne geliştirelim?',
  },
  roommemory: {
    api: '/api/roomchat', name: 'Room Memory', tileType: 'roomchat', graph: true,
    greeting: 'Bu odadaki metin ve canvas yazılarından kurulan bilgi grafıyla konuşurum. Önce ⟳ Güncelle ile grafı kur, sonra odaya dair sor.',
  },
}
const FONT = '"DM Sans", system-ui, sans-serif'
const MONO = '"JetBrains Mono", ui-monospace, monospace'

const toView = (m) => ({ id: m.id, role: m.role === 'assistant' ? 'ai' : m.role, content: m.text, toolName: m.toolName })

const postDecision = (body) => fetch('/api/permission/decision', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).catch(() => {})

export function KodcuChat({ mediaId, kind = 'kodcu', active, onBusyChange, settingsOpen = false, settingsId }) {
  const agent = FLOOR_AGENT_CHATS[kind]
  const API = agent.api
  const roomSessionSync = useStore(s => s.roomSessionSync)
  const [messages, setMessages] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [draft, setDraft] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [model, setModel] = useState(DEFAULT_MODEL)
  const [effort, setEffort] = useState('normal')
  const [permissionMode, setPermissionMode] = useState('bypassPermissions')
  const [skills, setSkills] = useState(true)
  const [pendingFiles, setPendingFiles] = useState([])
  const [folders, setFolders] = useState([])
  const [mention, setMention] = useState(null)
  const [uploadError, setUploadError] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [perms, setPerms] = useState([])
  const [questions, setQuestions] = useState([])
  const [plans, setPlans] = useState([])
  const [graph, setGraph] = useState(null)
  const [rebuildLog, setRebuildLog] = useState('')
  const [rebuilding, setRebuilding] = useState(false)
  const scrollRef = useRef(null)
  const inputRef = useRef(null)
  const fileInputRef = useRef(null)
  const directoryInputRef = useRef(null)
  const activeAiRef = useRef(null)
  const streamingRef = useRef(false)
  const activeSubagentsRef = useRef(new Map())
  const statusKey = `${kind}:${mediaId}`
  const setStatus = (key, label) => useStore.getState().setAgentBubbleStatus(key, label)
  const clearActivity = () => {
    const store = useStore.getState()
    store.clearAgentBubbleStatus(statusKey)
    for (const profile of activeSubagentsRef.current.values()) store.clearAgentBubbleStatus(`profile:${mediaId}:${profile}`)
    activeSubagentsRef.current.clear()
  }
  useEffect(() => () => clearActivity(), [mediaId]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadHistory = () => fetch(`${API}/${mediaId}/history`)
    .then(r => r.json())
    .then(data => {
      if (data.error) setMessages([{ id: 'load-err', role: 'error', content: data.error }])
      else {
        setMessages((data.messages || []).map(toView))
        setModel(normalizeModel(data.model))
        setEffort(data.effort || 'normal')
        setPermissionMode(data.permissionMode || 'bypassPermissions')
        if (typeof data.skills === 'boolean') setSkills(data.skills)
        if (data.graph) setGraph(data.graph)
      }
    })
    .catch(() => setMessages([{ id: 'load-err', role: 'error', content: 'Geçmiş yüklenemedi' }]))
    .finally(() => setLoaded(true))

  useEffect(() => { loadHistory() }, [mediaId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!agent.files) return undefined
    let cancelled = false
    fetch(`${API}/${mediaId}/folders`).then(r => r.json()).then(data => {
      if (!cancelled) setFolders(Array.isArray(data.folders) ? data.folders : [])
    }).catch(() => {})
    return () => { cancelled = true }
  }, [mediaId, API, agent.files])

  // Tile aynı oturumda bir tur bitirdi → geçmişi tazele (kendi turumuz sürerken değil).
  useEffect(() => {
    if (!roomSessionSync || roomSessionSync.source !== 'tile' || roomSessionSync.id !== String(mediaId) || streamingRef.current) return
    loadHistory()
  }, [roomSessionSync]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { onBusyChange?.(streaming) }, [streaming, onBusyChange])

  // Rapor penceresinden "Kodcu'ya sor": alıntıyı taslağa ekle, gönderme kullanıcıda.
  const draftRequest = useStore(s => s.kodcuDraftRequest)
  useEffect(() => {
    if (kind !== 'kodcu' || draftRequest?.mediaId !== String(mediaId)) return
    setDraft(current => current ? `${current}\n\n${draftRequest.text}` : draftRequest.text)
    useStore.setState({ kodcuDraftRequest: null })
    setTimeout(() => inputRef.current?.focus(), 30)
  }, [draftRequest]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, thinking, perms, questions, plans, active])

  useEffect(() => { if (active && !streaming) setTimeout(() => inputRef.current?.focus(), 30) }, [active, streaming])

  const applyEvent = (ev, seen) => {
    if (ev.type === 'subagent_activity') setStatus(`profile:${mediaId}:${ev.profile}`, ev.label)
    if (ev.type === 'subagent_done') {
      useStore.getState().clearAgentBubbleStatus(`profile:${mediaId}:${ev.profile}`)
      if (kind === 'kodcu' && ev.completed !== false) {
        useStore.getState().bumpAgentWork(String(mediaId), ev.profile)
        useStore.getState().bumpAgentReportUnread(String(mediaId), ev.profile)
      }
      activeSubagentsRef.current.delete(ev.toolUseId)
    }
    if (ev.type === 'status') {
      if (ev.status === 'input_needed') {
        setStatus(statusKey, 'Bekliyor')
        for (const profile of activeSubagentsRef.current.values()) setStatus(`profile:${mediaId}:${profile}`, 'Bekliyor')
      } else if (ev.status === 'running') {
        setStatus(statusKey, 'Düşünüyor')
        for (const profile of activeSubagentsRef.current.values()) setStatus(`profile:${mediaId}:${profile}`, 'Düşünüyor')
      }
    }
    if (ev.type === 'permission_request') {
      setStatus(statusKey, 'Bekliyor')
      setPerms(p => p.some(x => x.toolUseId === ev.toolUseId) ? p : [...p, { toolUseId: ev.toolUseId, toolName: ev.toolName, toolInput: ev.toolInput }])
    }
    if (ev.type === 'ask_question') {
      setStatus(statusKey, 'Bekliyor')
      setQuestions(q => q.some(x => x.toolUseId === ev.toolUseId) ? q : [...q, { toolUseId: ev.toolUseId, questions: ev.questions || [] }])
    }
    if (ev.type === 'plan_review') {
      setStatus(statusKey, 'Bekliyor')
      setPlans(p => p.some(x => x.toolUseId === ev.toolUseId) ? p : [...p, { toolUseId: ev.toolUseId, plan: ev.plan || '' }])
      const pid = `plan-${ev.toolUseId}`
      setMessages(m => m.some(x => x.id === pid) ? m : [...m, { id: pid, role: 'ai', content: `📋 **Plan**\n\n${ev.plan || ''}` }])
    }
    if (ev.type === 'system' && ev.subtype === 'thinking_tokens') {
      setThinking(true)
      if (!ev.parent_tool_use_id) setStatus(statusKey, 'Düşünüyor')
    }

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
      const blocks = ev.message?.content ?? []
      const tools = blocks.filter(block => block.type === 'tool_use')
      const tool = tools.at(-1)
      const activity = ['Edit', 'Write', 'MultiEdit', 'Bash'].includes(tool?.name) ? 'Kodluyor' : 'Düşünüyor'
      if (ev.parent_tool_use_id && activeSubagentsRef.current.has(ev.parent_tool_use_id)) {
        const profile = activeSubagentsRef.current.get(ev.parent_tool_use_id)
        setStatus(`profile:${mediaId}:${profile}`, activity)
      } else if (!ev.parent_tool_use_id && !ev.isSidechain) {
        setStatus(statusKey, activity)
      }
      const msgId = ev.message?.id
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
      for (const b of tools) {
        if (!ev.parent_tool_use_id && !ev.isSidechain && ['Task', 'Agent'].includes(b.name) && typeof b.input?.subagent_type === 'string') {
          activeSubagentsRef.current.set(b.id, b.input.subagent_type)
          setStatus(`profile:${mediaId}:${b.input.subagent_type}`, 'Düşünüyor')
        }
        const tid = `stream-tc-${b.id}`
        const cmd = b.input?.command || b.input?.description || b.input?.file_path || b.name
        setMessages(m => m.some(x => x.id === tid) ? m : [...m, { id: tid, role: 'tool_call', content: cmd, toolName: b.name }])
      }
    }
  }

  const saveSetting = (key, value) => fetch(`${API}/${mediaId}/settings`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: value }),
  }).catch(() => {})

  const clearChat = async () => {
    if (!confirmClear) {
      setConfirmClear(true)
      setTimeout(() => setConfirmClear(false), 3000)
      return
    }
    setConfirmClear(false)
    try {
      const response = await fetch(`${API}/${mediaId}/clear`, { method: 'POST' })
      if (!response.ok) throw new Error('Sohbet temizlenemedi')
      setMessages([])
      setPerms([]); setQuestions([]); setPlans([])
    } catch (error) {
      setMessages(messages => [...messages, { id: `clear-${Date.now()}`, role: 'error', content: error.message }])
    }
  }

  const addFiles = (list, directory = false) => {
    const incoming = Array.from(list || []).map((file, index) => ({
      file,
      path: directory ? (file.webkitRelativePath || file.name) : (file.name || `image-${Date.now()}-${index + 1}.png`),
    }))
    if (incoming.length) {
      setPendingFiles(current => [...current, ...incoming])
      setUploadError('')
    }
  }

  const onPaste = (event) => {
    const images = Array.from(event.clipboardData?.items || [])
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile()).filter(Boolean)
    if (images.length) {
      event.preventDefault()
      addFiles(images)
      return
    }
    pasteRichTextAsMarkdown(event)
  }

  const chooseFolder = (folder) => {
    if (!mention) return
    const next = `${draft.slice(0, mention.start)}@${folder} ${draft.slice(mention.end)}`
    setDraft(next)
    setMention(null)
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      const caret = mention.start + folder.length + 2
      el.focus()
      el.setSelectionRange(caret, caret)
    })
  }

  const onDraftChange = (event) => {
    const value = event.target.value
    const caret = event.target.selectionStart
    setDraft(value)
    const at = value.lastIndexOf('@', caret - 1)
    const query = at >= 0 ? value.slice(at + 1, caret) : ''
    const startsToken = at === 0 || (at > 0 && /\s/.test(value[at - 1]))
    if (startsToken && !/[\s@]/.test(query)) setMention({ start: at, end: caret, query })
    else setMention(null)
  }

  const matchingFolders = mention
    ? folders.filter(folder => folder.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 8)
    : []

  const send = async (event) => {
    event?.preventDefault()
    const text = draft.trim()
    if ((!text && !pendingFiles.length) || streaming || rebuilding) return
    setStreaming(true)
    clearActivity()
    setStatus(statusKey, 'Düşünüyor')
    streamingRef.current = true
    setThinking(false)
    activeAiRef.current = null
    try {
      let message = text
      if (pendingFiles.length) {
        const form = new FormData()
        const paths = pendingFiles.map(item => item.path)
        pendingFiles.forEach(item => form.append('files', item.file))
        form.append('paths', JSON.stringify(paths))
        const upload = await fetch(`${API}/${mediaId}/upload`, { method: 'POST', body: form })
        const uploaded = await upload.json().catch(() => ({}))
        if (!upload.ok) throw new Error(uploaded.error || 'Dosyalar proje klasörüne eklenemedi')
        const pathsText = (uploaded.files || paths).map(path => `- ${path}`).join('\n')
        message = `${message}${message ? '\n\n' : ''}Proje klasörüne eklediğim dosyalar:\n${pathsText}`
        setPendingFiles([])
        setUploadError('')
      }
      setDraft('')
      setMessages(m => [...m, { id: `u-${Date.now()}`, role: 'user', content: message }])
      setThinking(true)
      const seen = new Set()
      const resp = await fetch(`${API}/message`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId, message }),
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
      setUploadError(err.message)
    } finally {
      clearActivity()
      setStreaming(false)
      streamingRef.current = false
      setThinking(false)
      activeAiRef.current = null
      setPerms([]); setQuestions([]); setPlans([])
      useStore.getState().bumpRoomSessionSync(mediaId, 'modal')
    }
  }

  const interrupt = () => { fetch(`${API}/${mediaId}/interrupt`, { method: 'POST' }).catch(() => {}) }

  // Room Memory: odanın metinlerinden grafı (yeniden) kur — RoomChat tile'ındaki Güncelle ile aynı uç.
  const rebuild = async () => {
    if (rebuilding || streaming) return
    setRebuilding(true)
    setStatus(statusKey, 'Düşünüyor')
    setRebuildLog('Oda metinleri toplanıyor…')
    try {
      const resp = await fetch(`${API}/${mediaId}/rebuild`, { method: 'POST' })
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}))
        throw new Error(err.error || `HTTP ${resp.status}`)
      }
      const reader = resp.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          let ev
          try { ev = JSON.parse(line.slice(6)) } catch { continue }
          if (ev.type === 'error') setRebuildLog(`Hata: ${ev.message}`)
          if (ev.type === 'assistant') {
            const blocks = ev.message?.content ?? []
            const tool = blocks.find(b => b.type === 'tool_use')
            const text = blocks.find(b => b.type === 'text' && b.text)?.text
            if (tool) setRebuildLog(`⚙ ${String(tool.input?.command || tool.input?.description || tool.name).slice(0, 140)}`)
            else if (text) setRebuildLog(text.slice(0, 160))
          }
        }
      }
    } catch (err) {
      setRebuildLog(`Hata: ${err.message}`)
    } finally {
      clearActivity()
      setRebuilding(false)
      loadHistory()
    }
  }

  const exportMessage = (content) => fetch(`${API}/export`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaId, content, role: 'ai', slug: content.slice(0, 30).toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 25) || 'message' }),
  }).then(r => r.ok)

  const onKeyDown = (event) => {
    event.stopPropagation()
    if (event.key === 'Escape' && mention) { setMention(null); return }
    if (event.key === 'Enter' && !event.shiftKey && mention && matchingFolders.length) {
      event.preventDefault()
      chooseFolder(matchingFolders[0])
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() }
  }

  const visible = messages.filter(m => m.role !== 'tool_result')
  const lastIsAi = visible[visible.length - 1]?.role === 'ai'
  const canSend = !!draft.trim() || pendingFiles.length > 0

  return (
    <div style={{ position: 'relative', display: 'flex', flex: 1, minHeight: 0, flexDirection: 'column' }}>
      {settingsOpen && (
        <div
          id={settingsId}
          role="region"
          aria-label={`${agent.name} ayarları`}
          data-agent-chat-ui
          onMouseDown={event => event.stopPropagation()}
          style={{ position: 'absolute', top: 8, right: 10, zIndex: 5, width: 'min(320px, calc(100% - 20px))', maxHeight: 'calc(100% - 16px)', overflowY: 'auto', boxSizing: 'border-box', padding: 13, border: '1px solid #334155', borderRadius: 10, background: '#0b1220', boxShadow: '0 14px 34px #000b', display: 'flex', flexDirection: 'column', gap: 11 }}
        >
          <label style={settingLabelStyle}>Model
            <select value={model} onChange={event => { setModel(event.target.value); saveSetting('model', event.target.value) }} aria-label={`${agent.name} modeli`} style={settingSelectStyle}>
              <ModelOptions />
            </select>
          </label>
          <div>
            <label style={settingLabelStyle}>Efor</label>
            <EffortPicker
              variant="form" value={effort} model={model} tileType={agent.tileType} accent="#5eead4"
              onChange={value => { setEffort(value); saveSetting('effort', value) }}
              style={{ padding: '4px 7px', gap: 6, width: '100%', boxSizing: 'border-box' }}
            />
          </div>
          <label style={settingLabelStyle}>İzin modu
            <select value={permissionMode} onChange={event => { setPermissionMode(event.target.value); saveSetting('permissionMode', event.target.value) }} aria-label={`${agent.name} izin modu`} style={settingSelectStyle}>
              <option value="bypassPermissions">Bypass</option>
              <option value="acceptEdits">Accept edits</option>
              <option value="ask">Ask</option>
              <option value="plan">Plan</option>
            </select>
          </label>
          {agent.files && <SkillsToggle value={skills} onChange={value => { setSkills(value); saveSetting('skills', value) }} accent="#5eead4" style={{ alignSelf: 'flex-start', padding: '4px 9px', fontSize: 12 }} />}
          <button type="button" onClick={clearChat} disabled={streaming} title="Sohbeti temizle" style={{ border: '1px solid #334155', borderRadius: 6, padding: '7px 9px', color: confirmClear ? '#fecaca' : '#94a3b8', background: confirmClear ? '#7f1d1d' : '#111827', font: `12px ${FONT}`, cursor: streaming ? 'not-allowed' : 'pointer', textAlign: 'left' }}>
            {confirmClear ? 'Sohbeti temizlemeyi onayla' : 'Sohbeti temizle'}
          </button>
        </div>
      )}
      {agent.graph && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', borderBottom: '1px solid #1e293b', background: '#0f172a' }}>
          <span title={rebuildLog} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: rebuildLog.startsWith('Hata') ? '#fca5a5' : '#94a3b8', font: `200 12px ${MONO}` }}>
            {rebuilding || rebuildLog ? rebuildLog : graph?.exists ? `graf: ${graph.nodeCount} düğüm${graph.builtAt ? ` · ${new Date(graph.builtAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}` : 'graf yok — Güncelle ile kur'}
          </span>
          <button type="button" onClick={rebuild} disabled={rebuilding || streaming} title="Odanın metinlerinden bilgi grafını yeniden oluştur" style={{ height: 28, padding: '0 11px', border: '1px solid #2dd4bf66', borderRadius: 6, color: '#99f6e4', background: '#0f766e33', font: `800 12px ${FONT}`, cursor: rebuilding || streaming ? 'default' : 'pointer', opacity: rebuilding || streaming ? 0.55 : 1, whiteSpace: 'nowrap' }}>
            {rebuilding ? 'Kuruluyor…' : '⟳ Güncelle'}
          </button>
        </div>
      )}
      <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: '18px 18px 10px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {loaded && !visible.length && (
          <Bubble side="left">
            Merhaba, ben <b style={{ fontWeight: 800, color: '#a7f3d0' }}>{agent.name}</b>. {agent.greeting}
          </Bubble>
        )}
        {!loaded && <span style={{ color: '#64748b', font: `200 13px ${FONT}` }}>Geçmiş yükleniyor…</span>}
        {visible.map(m => <ChatLine key={m.id} m={m} onExport={agent.graph ? exportMessage : null} />)}
        {streaming && (thinking || !lastIsAi) && !perms.length && !questions.length && !plans.length && (
          <span style={{ color: '#5eead4', font: `200 13px ${FONT}`, letterSpacing: '0.02em' }}>{agent.name} çalışıyor…</span>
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
          <QuestionCard key={q.toolUseId} req={q} agentName={agent.name} onAnswer={(reason) => {
            setQuestions(x => x.filter(y => y.toolUseId !== q.toolUseId))
            postDecision({ toolUseId: q.toolUseId, decision: 'deny', reason })
          }} />
        ))}
      </div>
      {pendingFiles.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, padding: '6px 10px 0', background: '#0f172a' }}>
          {pendingFiles.map((item, index) => (
            <span key={`${item.path}-${index}`} title={item.path} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: '100%', padding: '3px 7px', borderRadius: 6, background: '#172235', color: '#cbd5e1', font: `11px ${FONT}` }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.path}</span>
              <button type="button" onClick={() => setPendingFiles(files => files.filter((_, i) => i !== index))} aria-label={`${item.path} ekini kaldır`} style={{ border: 0, padding: 0, background: 'none', color: '#94a3b8', cursor: 'pointer' }}>×</button>
            </span>
          ))}
        </div>
      )}
      {uploadError && <div role="alert" style={{ padding: '5px 12px', color: '#fca5a5', background: '#0f172a', font: `12px ${FONT}` }}>{uploadError}</div>}
      <input ref={fileInputRef} type="file" multiple onChange={event => { addFiles(event.target.files); event.target.value = '' }} style={{ display: 'none' }} />
      <input ref={directoryInputRef} type="file" webkitdirectory="" directory="" multiple onChange={event => { addFiles(event.target.files, true); event.target.value = '' }} style={{ display: 'none' }} />
      <form onSubmit={send} style={{ position: 'relative', display: 'flex', alignItems: 'flex-end', gap: 7, padding: 10, borderTop: '1px solid #283244', background: '#0f172a' }}>
        {mention && matchingFolders.length > 0 && (
          <div role="listbox" aria-label="Proje klasörleri" style={{ position: 'absolute', left: 10, bottom: '100%', zIndex: 2, width: 'min(330px, calc(100% - 20px))', maxHeight: 180, overflowY: 'auto', padding: 5, border: '1px solid #334155', borderRadius: 8, background: '#0b1220', boxShadow: '0 12px 30px #0009' }}>
            {matchingFolders.map(folder => (
              <button key={folder} type="button" role="option" onMouseDown={event => event.preventDefault()} onClick={() => chooseFolder(folder)} style={{ display: 'block', width: '100%', padding: '7px 9px', border: 0, borderRadius: 5, color: '#cbd5e1', background: 'transparent', textAlign: 'left', font: `12px ${MONO}`, cursor: 'pointer' }}>📁 {folder}</button>
            ))}
          </div>
        )}
        {agent.files && <>
        <button type="button" onClick={() => fileInputRef.current?.click()} title="Dosya ekle" aria-label="Dosya ekle" disabled={streaming} style={attachButtonStyle}>📎</button>
        <button type="button" onClick={() => directoryInputRef.current?.click()} title="Klasör ekle" aria-label="Klasör ekle" disabled={streaming} style={attachButtonStyle}>📁</button>
        </>}
        <textarea
          ref={inputRef} rows={1} value={draft} disabled={streaming || rebuilding}
          onChange={onDraftChange} onKeyDown={onKeyDown} onPaste={onPaste}
          placeholder={streaming ? `${agent.name} çalışıyor…` : agent.files ? 'Mesaj yaz…  @ klasör seç' : 'Oda hakkında soru sor…'} aria-label={`${agent.name} ajanına mesaj yaz`}
          style={{ flex: 1, minWidth: 0, minHeight: 42, maxHeight: 110, padding: '11px 13px', resize: 'vertical', color: '#f1f5f9', background: '#111827', border: '1px solid #334155', borderRadius: 8, outline: 'none', font: `200 14px ${FONT}`, lineHeight: 1.4 }}
        />
        {streaming ? (
          <button type="button" onClick={interrupt} style={{ padding: '0 13px', height: 42, color: '#fecaca', background: '#7f1d1d', border: 0, borderRadius: 8, font: `800 13px ${FONT}`, cursor: 'pointer' }}>Durdur</button>
        ) : (
          <button type="submit" disabled={!canSend} style={{ padding: '0 14px', height: 42, color: '#052e2b', background: canSend ? '#5eead4' : '#475569', border: 0, borderRadius: 8, font: `800 13px ${FONT}`, cursor: canSend ? 'pointer' : 'default' }}>Gönder</button>
        )}
      </form>
    </div>
  )
}

const attachButtonStyle = {
  width: 36, height: 42, flexShrink: 0, border: '1px solid #334155', borderRadius: 8,
  color: '#cbd5e1', background: '#111827', cursor: 'pointer', fontSize: 16,
}

const settingLabelStyle = {
  display: 'flex', flexDirection: 'column', gap: 5, color: '#94a3b8', font: `12px ${FONT}`,
}

const settingSelectStyle = {
  width: '100%', boxSizing: 'border-box', background: '#111827', color: '#dbeafe',
  border: '1px solid #334155', borderRadius: 6, padding: '7px 8px', font: `12px ${FONT}`,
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

function ChatLine({ m, onExport }) {
  if (m.role === 'user') return <Bubble side="right">{m.content}</Bubble>
  if (m.role === 'ai') return <AiChatLine content={m.content || ''} onExport={onExport} />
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

function AiChatLine({ content, onExport }) {
  const [copied, setCopied] = useState(false)
  const [exported, setExported] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div style={{ alignSelf: 'flex-start', maxWidth: '100%', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
      <Bubble side="left" html={marked(content)} />
      <div style={{ display: 'flex', gap: 5 }}>
      <button type="button" onClick={copy} title={copied ? 'Kopyalandı' : 'Metni kopyala'} aria-label={copied ? 'Metin kopyalandı' : 'Mesaj metnini kopyala'} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 26, padding: 0, border: '1px solid #26364c', borderRadius: 6, color: copied ? '#5eead4' : '#94a3b8', background: '#111827', cursor: 'pointer' }}>
        {copied ? <span aria-hidden="true" style={{ font: `12px ${FONT}` }}>✓</span> : (
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5" y="5" width="9" height="10" rx="1.5" />
            <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v7A1.5 1.5 0 0 0 3.5 12H5" />
          </svg>
        )}
      </button>
      {onExport && (
        <button type="button" disabled={exported} onClick={() => onExport(content).then(ok => setExported(ok)).catch(() => {})} title={exported ? 'Grafa kaydedildi' : 'Oda grafına kaydet (sonraki Güncelle\'de grafa girer)'} aria-label={exported ? 'Mesaj grafa kaydedildi' : 'Mesajı oda grafına kaydet'} style={{ height: 26, padding: '0 8px', border: '1px solid #26364c', borderRadius: 6, color: exported ? '#5eead4' : '#94a3b8', background: '#111827', font: `12px ${FONT}`, cursor: exported ? 'default' : 'pointer' }}>
          {exported ? '✓ kaydedildi' : '💾'}
        </button>
      )}
      </div>
    </div>
  )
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
function QuestionCard({ req, agentName, onAnswer }) {
  const qs = Array.isArray(req.questions) ? req.questions : []
  const [sel, setSel] = useState(() => qs.map(() => []))
  const toggle = (qi, label, multi) => setSel(prev => prev.map((l, i) => i !== qi ? l : multi ? (l.includes(label) ? l.filter(x => x !== label) : [...l, label]) : [label]))
  const ready = qs.length > 0 && sel.every(s => s.length > 0)
  return (
    <Card title={`${agentName} soruyor`} tone="#60a5fa">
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
