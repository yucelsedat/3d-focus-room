import { useState, useEffect, useRef, useReducer } from 'react'
import { crewReducer, initialCrew } from '../../agentfloor/crew'
import { playDemo, DEMO_MANIFEST } from '../../agentfloor/demoScript'

// MultiAgent durumu + aksiyonları: fikir → mimar (manifest) → orkestratör + worker ekibi.
// İki yerde kullanılır: eski bağımsız MultiAgent tile'ı ve Agent Setups tile'ının
// MultiAgent sütunu. Sunucu: /api/multiagent/:mediaId/* (mediaId hangi tile'sa o).
// Durum tek çağrıyla /loop/status'tan kurulur; loop çalışıyorsa SSE akışına yeniden bağlanır.
// Oda ekibi (src/agentfloor): aynı SSE olayları crewReducer'a da akar.

// SSE gövdesini satır satır tüket; her data: olayını onEvent'e ver, done'da çık.
async function readSSE(resp, onEvent) {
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
      const raw = line.slice(6).trim()
      if (!raw) continue
      let ev
      try { ev = JSON.parse(raw) } catch { continue }
      if (ev.type === 'done') return
      onEvent(ev)
    }
  }
}

export function useMultiAgent(id) {
  const [idea, setIdea] = useState('')
  const [manifest, setManifest] = useState(null)
  const [missingProfiles, setMissingProfiles] = useState([])
  const [recall, setRecall] = useState(null)
  const [running, setRunning] = useState(false)
  const [phase, setPhase] = useState(null)          // 'architecting'|'orchestrating'|'working'|'verifying'
  // Çalışan görevler — paralel dalgada (worktree izolasyonu) birden fazla olabilir.
  const [activeTasks, setActiveTasks] = useState([]) // [{ role, task, taskId, conflict }]
  const [liveText, setLiveText] = useState('')       // son assistant metninin kuyruğu
  const [error, setError] = useState(null)
  const [replan, setReplan] = useState(false)        // planned/done'dan draft'a dönüş
  // Agent Setups değişiklik turları (DEGISIKLIK-TURU-PLAN.md): eski tile'da hep boş.
  const [rounds, setRounds] = useState([])            // rounds.json: [{ n, request, status, usage, … }]
  const [round, setRound] = useState(null)            // etkin tur { n, request, scale, status, why, owner }
  const [changing, setChanging] = useState(null)      // null | 'request' | 'cancel' | 'undo'
  const runningRef = useRef(false)                   // çift startLoop koruması (mount + tık)
  const [crew, dispatchCrew] = useReducer(crewReducer, undefined, initialCrew)
  const [showCrew, setShowCrew] = useState(() => {
    try { return localStorage.getItem(`ma-crew-hidden:${id}`) !== '1' } catch { return true }
  })
  const [demo, setDemo] = useState(false)
  const demoStopRef = useRef(null)
  const lastSyncRef = useRef(null)                   // demo bitince gerçek duruma dönüş
  const syncCrew = (d) => {
    lastSyncRef.current = d
    if (!demoStopRef.current) dispatchCrew({ type: 'crew_sync', manifest: d.manifest, recall: d.recall, running: d.running })
  }
  const toCrew = (ev) => { if (!demoStopRef.current) dispatchCrew(ev) }

  // İnteraktif tool köprüsü otonom modda kullanıcıya ulaşamaz — 5 dk timeout'a
  // takılmasın diye otomatik yanıtla: soru → makul varsayımla devam, plan → onay.
  const autoAnswer = (ev) => {
    if (ev.type === 'ask_question' || ev.type === 'plan_review' || ev.type === 'permission_request') {
      const allow = ev.type === 'plan_review'
      fetch('/api/permission/decision', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toolUseId: ev.toolUseId,
          decision: allow ? 'allow' : 'deny',
          reason: allow ? 'Otonom multiagent modu: plan otomatik onaylandı.' : 'Otonom multiagent modu: en makul varsayımla devam et, soru sorma.',
        }),
      }).catch(() => {})
      return true
    }
    return false
  }

  const grabAssistantText = (ev) => {
    if (ev.type !== 'assistant') return
    const t = (ev.message?.content || []).filter(b => b.type === 'text').map(b => b.text).join(' ').trim()
    if (!t) return
    const tail = t.length > 220 ? '…' + t.slice(-220) : t
    setLiveText(ev.maRole ? `[${ev.maRole}] ${tail}` : tail)
  }

  const refreshStatus = () => fetch(`/api/multiagent/${id}/loop/status`)
    .then(r => r.json())
    .then(d => {
      if (d.error) return
      // Sunucu ne diyorsa o (Agent Setups'ta plan değişince manifest/recall değişir ya da boşalır).
      setRecall(d.recall || null)
      setManifest(d.manifest || null)
      setMissingProfiles(d.missingProfiles || [])
      setRunning(!!d.running)
      setRounds(d.rounds || [])
      setRound(d.round || null)
      syncCrew(d)
      return d
    })
    .catch(() => {})

  const setCrewVisible = (v) => {
    setShowCrew(v)
    try { localStorage.setItem(`ma-crew-hidden:${id}`, v ? '0' : '1') } catch {}
  }

  // Token harcamayan ekip demosu: zamanlanmış sahte olaylar, yalnız 3D sahneye akar.
  const toggleDemo = () => {
    if (demoStopRef.current) {
      demoStopRef.current(); demoStopRef.current = null; setDemo(false)
      dispatchCrew({ type: 'crew_reset' })
      const d = lastSyncRef.current
      if (d) dispatchCrew({ type: 'crew_sync', manifest: d.manifest, recall: d.recall, running: d.running })
      return
    }
    if (!showCrew) setCrewVisible(true)
    setDemo(true)
    let stop = null
    stop = playDemo(dispatchCrew, manifest || DEMO_MANIFEST, {
      onEnd: () => { if (demoStopRef.current === stop) { demoStopRef.current = null; setDemo(false) } },
    })
    demoStopRef.current = stop
  }

  // ── Architect fazı ──────────────────────────────────────────────────────────
  const buildTeam = async () => {
    if (!idea.trim() || phase) return
    setError(null)
    setPhase('architecting')
    setLiveText('')
    toCrew({ type: 'architect_start' })
    try {
      const resp = await fetch(`/api/multiagent/${id}/architect`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idea: idea.trim() }),
      })
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}))
        throw new Error(e.error || `HTTP ${resp.status}`)
      }
      await readSSE(resp, (ev) => {
        if (autoAnswer(ev)) return
        grabAssistantText(ev)
        toCrew(ev)
        if (ev.type === 'architect_done') {
          setManifest(ev.manifest)
          setMissingProfiles(ev.missingProfiles || [])
          setReplan(false)
        } else if (ev.type === 'architect_error' || ev.type === 'error') {
          setError(ev.message)
        }
      })
    } catch (e) {
      setError(e.message)
      toCrew({ type: 'error', message: e.message })
    } finally {
      setPhase(null)
      setLiveText('')
    }
  }

  // ── Loop (orkestratör + worker'lar) ─────────────────────────────────────────
  const startLoop = async () => {
    if (runningRef.current) return
    runningRef.current = true
    setRunning(true)
    setError(null)
    try {
      const resp = await fetch(`/api/multiagent/${id}/loop/start`, { method: 'POST' })
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}))
        throw new Error(e.error || `HTTP ${resp.status}`)
      }
      await readSSE(resp, (ev) => {
        if (autoAnswer(ev)) return
        grabAssistantText(ev)
        toCrew(ev)
        if (ev.recall) setRecall(ev.recall)
        if (ev.type === 'ma_orchestrating') { setPhase('orchestrating'); setActiveTasks([]) }
        else if (ev.type === 'ma_task') {
          setPhase('working')
          const t = { role: ev.role, task: ev.task, taskId: ev.taskId || null, conflict: !!ev.conflict }
          setActiveTasks(a => [...a.filter(x => x.role !== ev.role), t])
        }
        else if (ev.type === 'ma_task_done' || ev.type === 'ma_task_conflict') {
          setActiveTasks(a => a.filter(x => x.role !== ev.role))
          setLiveText('')
        }
        else if (ev.type === 'loop_verifying') setPhase('verifying')
        else if (ev.type === 'loop_iteration') { setPhase(null); setActiveTasks([]) }
        else if (ev.type === 'error') setError(ev.message)
      })
    } catch (e) {
      setError(e.message)
      toCrew({ type: 'error', message: e.message })
    } finally {
      runningRef.current = false
      setRunning(false)
      setPhase(null)
      setActiveTasks([])
      setLiveText('')
      refreshStatus()   // nihai recall/running durumunu diskten kur
    }
  }

  // ── Değişiklik turları ──────────────────────────────────────────────────────
  // POST hata gövdesini Error'a çevir (422 needsReassess mesajı dahil).
  const postJson = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`)
    return d
  }
  // İstek → tur planı. Küçük (direct) tur tek tıkla doğrudan koşar; ekip turu planı
  // gösterilir, Başla onaydır. Döner: true (tur açıldı) | false.
  const requestChange = async (text) => {
    if (changing || running || !String(text || '').trim()) return false
    setChanging('request')
    setError(null)
    try {
      const d = await postJson(`/api/roomenv/${id}/change`, { request: text })
      await refreshStatus()
      if (d.round?.scale === 'direct') startLoop()
      return true
    } catch (e) { setError(e.message); return false }
    finally { setChanging(null) }
  }
  const roundAction = async (n, action) => {
    if (changing || running) return
    setChanging(action)
    setError(null)
    try { await postJson(`/api/roomenv/${id}/rounds/${n}/${action}`); await refreshStatus() }
    catch (e) { setError(e.message) }
    finally { setChanging(null) }
  }
  const cancelRound = (n) => roundAction(n, 'cancel')
  const undoRound = (n) => roundAction(n, 'undo')

  const stopLoop = async () => {
    try { await fetch(`/api/multiagent/${id}/loop/stop`, { method: 'POST' }) } catch {}
  }

  // Mount: durumu yükle; sunucuda loop çalışıyorsa akışa geri bağlan.
  useEffect(() => {
    let cancelled = false
    fetch(`/api/multiagent/${id}/loop/status`)
      .then(r => r.json())
      .then(d => {
        if (cancelled || d.error) return
        setIdea(d.idea || '')
        setManifest(d.manifest || null)
        setMissingProfiles(d.missingProfiles || [])
        setRecall(d.recall || null)
        setRounds(d.rounds || [])
        setRound(d.round || null)
        syncCrew(d)
        if (d.running) startLoop()   // reconnect → kaldığı yerden devam
      })
      .catch(() => {})
    return () => { cancelled = true; demoStopRef.current?.() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const uiState = running ? 'running'
    : (recall?.status === 'met' && !replan) ? 'done'
    : (manifest && !replan) ? 'planned'
    : 'draft'

  return {
    id, idea, setIdea, manifest, missingProfiles, recall, running, phase, activeTasks, liveText, error,
    setReplan, uiState, refresh: refreshStatus, crew, showCrew, setCrewVisible, demo, toggleDemo, buildTeam, startLoop, stopLoop,
    rounds, round, changing, requestChange, cancelRound, undoRound,
  }
}
