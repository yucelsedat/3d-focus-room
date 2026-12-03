import { useCallback, useEffect, useRef, useState } from 'react'

const API = '/api/roomsession'
const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

function cleanTerminalOutput(value) {
  return value
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '')
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1B[@-_]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1A\x1C-\x1F]/g, '')
    .replace(/\r\n?/g, '\n')
}

export function TerminalPanel({ mediaId }) {
  const [terminals, setTerminals] = useState([])
  const [historyByTerminal, setHistoryByTerminal] = useState({})
  const [selectedId, setSelectedId] = useState(null)
  const [output, setOutput] = useState('')
  const [command, setCommand] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const outputRef = useRef(null)
  const autoCreatedRef = useRef(false)
  const historyNavigationRef = useRef({ terminalId: null, index: -1, scratch: '' })

  const loadTerminals = useCallback(async () => {
    const response = await fetch(`${API}/${mediaId}/terminals`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Terminaller yüklenemedi')
    const items = data.terminals || []
    setTerminals(items)
    setHistoryByTerminal(Object.fromEntries(items.map(item => [item.id, item.history || []])))
    setSelectedId(current => current && items.some(item => item.id === current) ? current : items[0]?.id || null)
    return items
  }, [mediaId])

  const refresh = useCallback(() => loadTerminals()
    .catch(err => setError(err.message))
    .finally(() => setLoading(false)), [loadTerminals])

  const createTerminal = useCallback(async () => {
    setError('')
    try {
      const response = await fetch(`${API}/${mediaId}/terminals`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Terminal açılamadı')
      setTerminals(items => [...items, data])
      setHistoryByTerminal(items => ({ ...items, [data.id]: data.history || [] }))
      setSelectedId(data.id)
      return data
    } catch (err) {
      setError(err.message)
      return null
    }
  }, [mediaId])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    loadTerminals()
      .then(items => {
        if (!cancelled && items.length === 0 && !autoCreatedRef.current) {
          autoCreatedRef.current = true
          return createTerminal()
        }
        return null
      })
      .catch(err => { if (!cancelled) setError(err.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [loadTerminals, createTerminal])

  useEffect(() => {
    if (!selectedId) { setOutput(''); return undefined }
    setOutput('')
    const stream = new EventSource(`${API}/${mediaId}/terminals/${selectedId}/output`)
    stream.onmessage = event => {
      try {
        const payload = JSON.parse(event.data)
        if (payload.type === 'snapshot') setOutput(cleanTerminalOutput(payload.text || '').slice(-200_000))
        if (payload.type === 'output') setOutput(current => cleanTerminalOutput(current + payload.text).slice(-200_000))
        if (payload.type === 'exit') refresh()
      } catch {}
    }
    stream.onerror = () => { /* EventSource reconnects while this terminal is alive. */ }
    return () => stream.close()
  }, [mediaId, selectedId, refresh])

  useEffect(() => {
    if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight
  }, [output])

  const closeTerminal = async (event, terminal) => {
    event.stopPropagation()
    await fetch(`${API}/${mediaId}/terminals/${terminal.id}`, { method: 'DELETE' }).catch(() => {})
    setTerminals(items => items.filter(item => item.id !== terminal.id))
    if (selectedId === terminal.id) {
      const remaining = terminals.filter(item => item.id !== terminal.id)
      setSelectedId(remaining[0]?.id || null)
    }
  }

  const sendCommand = async event => {
    event.preventDefault()
    if (!command.trim() || !selectedId) return
    const value = command.trim()
    setCommand('')
    setHistoryByTerminal(items => {
      const history = items[selectedId] || []
      return { ...items, [selectedId]: [...(history.at(-1) === value ? history.slice(0, -1) : history), value].slice(-10) }
    })
    historyNavigationRef.current = { terminalId: selectedId, index: -1, scratch: '' }
    const response = await fetch(`${API}/${mediaId}/terminals/${selectedId}/input`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: `${value}\n` }),
    })
    if (!response.ok) {
      const data = await response.json().catch(() => ({}))
      setError(data.error || 'Komut gönderilemedi')
    }
  }

  const interruptTerminal = () => {
    if (!selectedId || !selected?.running) return
    fetch(`${API}/${mediaId}/terminals/${selectedId}/input`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: '\x03' }),
    }).catch(() => {})
  }

  const handleTerminalKeyDown = event => {
    if (event.ctrlKey && event.key.toLowerCase() === 'c') {
      event.preventDefault()
      event.stopPropagation()
      interruptTerminal()
    }
  }

  const handleCommandKeyDown = event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      sendCommand(event)
      return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const history = historyByTerminal[selectedId] || []
    if (!history.length) return
    let navigation = historyNavigationRef.current
    if (navigation.terminalId !== selectedId) navigation = { terminalId: selectedId, index: -1, scratch: command }
    if (event.key === 'ArrowUp') {
      if (navigation.index === -1) navigation.scratch = command
      navigation.index = Math.min(navigation.index + 1, history.length - 1)
      setCommand(history[history.length - 1 - navigation.index])
    } else {
      if (navigation.index < 0) return
      if (navigation.index === 0) {
        navigation.index = -1
        setCommand(navigation.scratch)
      } else {
        navigation.index -= 1
        setCommand(history[history.length - 1 - navigation.index])
      }
    }
    historyNavigationRef.current = navigation
    event.preventDefault()
  }

  const selected = terminals.find(item => item.id === selectedId)
  const button = { border: '1px solid #334155', borderRadius: 7, background: '#111827', color: '#dbeafe', padding: '9px 11px', cursor: 'pointer', font: '600 12px system-ui, sans-serif' }

  return (
    <div onKeyDownCapture={handleTerminalKeyDown} style={{ display: 'grid', gridTemplateColumns: '230px minmax(0, 1fr)', flex: 1, minHeight: 0, background: '#0b1220' }}>
      <aside style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid #283244', background: '#0f172a' }}>
        <div style={{ padding: 12, borderBottom: '1px solid #283244' }}>
          <button type="button" onClick={createTerminal} style={{ ...button, width: '100%', borderColor: '#0f766e', color: '#99f6e4' }}>＋ Yeni terminal</button>
        </div>
        <div style={{ padding: '12px 12px 7px', color: '#94a3b8', font: '700 10px system-ui, sans-serif', letterSpacing: '.08em', textTransform: 'uppercase' }}>Terminaller</div>
        <div style={{ overflowY: 'auto', flex: 1, padding: '0 8px 8px' }}>
          {loading && <div style={{ padding: 10, color: '#64748b', font: '12px system-ui, sans-serif' }}>Yükleniyor…</div>}
          {!loading && terminals.length === 0 && <div style={{ padding: 10, color: '#64748b', font: '12px/1.5 system-ui, sans-serif' }}>Henüz terminal açılmadı.</div>}
          {terminals.map(terminal => (
            <div key={terminal.id} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '0 5px', marginBottom: 4, border: `1px solid ${selectedId === terminal.id ? '#0f766e' : 'transparent'}`, borderRadius: 7, background: selectedId === terminal.id ? '#0f766e22' : 'transparent' }}>
              <span style={{ width: 7, height: 7, borderRadius: 99, flexShrink: 0, background: terminal.running ? '#34d399' : '#64748b' }} />
              <button type="button" onClick={() => setSelectedId(terminal.id)} style={{ flex: 1, minWidth: 0, padding: '9px 0', border: 0, background: 'transparent', color: '#e2e8f0', textAlign: 'left', cursor: 'pointer', font: '12px system-ui, sans-serif' }}>{terminal.name}</button>
              <button type="button" title="Terminali kapat" aria-label={`${terminal.name} terminalini kapat`} onClick={event => closeTerminal(event, terminal)} style={{ border: 0, background: 'transparent', color: '#64748b', fontSize: 16, cursor: 'pointer' }}>×</button>
            </div>
          ))}
        </div>
      </aside>
      <section style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', borderBottom: '1px solid #283244', color: '#cbd5e1', font: '12px system-ui, sans-serif' }}>
          <strong style={{ color: '#f1f5f9' }}>{selected?.name || 'Terminal'}</strong>
          <code style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#64748b', font: `11px ${mono}` }}>{selected?.cwd || 'Proje klasörü'}</code>
        </div>
        <pre ref={outputRef} aria-live="polite" style={{ flex: 1, minHeight: 0, overflow: 'auto', margin: 0, padding: 16, color: '#d1fae5', background: '#070b12', font: `13px/1.55 ${mono}`, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected ? output || 'Komutlarını proje klasöründe çalıştır.\n' : 'Başlamak için soldan yeni terminal aç.'}</pre>
        {error && <div role="alert" style={{ padding: '7px 14px', color: '#fca5a5', background: '#450a0a55', font: '12px system-ui, sans-serif' }}>{error}</div>}
        <form onSubmit={sendCommand} style={{ display: 'flex', alignItems: 'flex-end', gap: 10, padding: 12, borderTop: '1px solid #283244', background: '#0f172a' }}>
          <textarea value={command} onChange={event => { setCommand(event.target.value); historyNavigationRef.current = { terminalId: selectedId, index: -1, scratch: event.target.value } }} onKeyDown={handleCommandKeyDown} disabled={!selected?.running} rows={2} placeholder={selected?.running ? 'Komut yaz… (Enter: çalıştır · ↑↓: son 10 komut)' : 'Önce bir terminal aç'} aria-label="Terminal komutu" style={{ flex: 1, minWidth: 0, resize: 'vertical', padding: '10px 12px', color: '#f1f5f9', background: '#070b12', border: '1px solid #334155', borderRadius: 7, outline: 'none', font: `13px/1.45 ${mono}` }} />
          <button type="button" onClick={interruptTerminal} disabled={!selected?.running} style={{ ...button, minHeight: 39, color: selected?.running ? '#fecaca' : '#94a3b8', background: '#7f1d1d55', borderColor: '#7f1d1d88', cursor: selected?.running ? 'pointer' : 'default' }}>Ctrl+C</button>
          <button type="submit" disabled={!selected?.running || !command.trim()} style={{ ...button, minHeight: 39, color: '#052e2b', background: selected?.running && command.trim() ? '#5eead4' : '#475569', borderColor: 'transparent', cursor: selected?.running && command.trim() ? 'pointer' : 'default' }}>Çalıştır</button>
        </form>
      </section>
    </div>
  )
}
