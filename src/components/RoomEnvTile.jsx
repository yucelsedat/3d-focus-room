import React, { useEffect, useMemo, useState } from 'react'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { MD_PX_PER_UNIT, MD_COL_PX_W } from '../utils/markdownRender'
import { ROOMENV_SECTIONS, HOOK_PRESETS, applyHookPreset, applyPresetSelection, AGENT_MODELS, agentModelOf, agentEffortOf, setAgentField } from '../utils/roomEnv'
import { EFFORT_LEVELS, EFFORT_META } from '../utils/effort'
import AgentCrew from '../agentfloor/AgentCrew'
import AgentInstaller from '../agentfloor/AgentInstaller'
import { useMultiAgent } from './multiagent/useMultiAgent'
import { MultiAgentBody, MultiAgentControls } from './multiagent/MultiAgentBody'
import { MA_THEME_ROOMENV, MA_KEYFRAMES } from './multiagent/maTheme'
import { useStore } from '../store/useStore'

// Agent Setups tile'ı (tip: roomenv): odanın Claude ayarları metin tile'ı gibi yan yana sütunlarda.
// Fikir · Talimatlar (CLAUDE.md) · Kurallar · Ajanlar · MCP · Skill'ler · Hook'lar · MultiAgent.
// Fikir sütunu: önerici ajan (POST /api/roomenv/:id/propose) şablon seçip CLAUDE.md yazar,
// kural/MCP/skill/hook seçer; öneri alanlara KAYDEDİLMEDEN dolar, kullanıcı onaylar.
// Sunucu: /api/roomenv/:mediaId (GET/PUT) — yazılan yer room-projects/<oda>/ (server/roomEnv.js).
// "Kaydet ve onayla" = kapının açılması: Oda Projesi / MultiAgent ancak bundan sonra başlar.
// Önerici = planlayıcı (2026-12-01, Anthropic "harness design" yazısı): fikri ürün tanımına ve
// değerlendirme ölçütlerine genişletir; üretici + değerlendirici rollerini sistem kurar. Plan ortamla
// kaydedilir; MultiAgent sütunu "Başla" ile üretim ↔ değerlendirme turlarını çalıştırır.
// MultiAgent sütunu: durumu bu tile'ın id'sine bağlı (/api/multiagent/:id/*, sunucuda
// içerikte `ma` altında); oda ekibi 3D'de bu tile'ın önünde çalışır.

const C = {
  bg: '#0c0f0f', col: '#111716', line: '#1f2b29', ink: '#e7efe9', mute: '#7d918c',
  faint: '#4a5b57', accent: '#5eead4', accentInk: '#06201c', warn: '#fbbf24', bad: '#f87171', ok: '#4ade80',
}
const F = {
  display: "'Fraunces', Georgia, serif",
  ui: "'DM Sans', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
}
// Tür ölçeği (160 px/birim duvarda okunur): başlık 46 · alt başlık 26 · gövde 21 · not 16
const T = { h: 46, sub: 26, body: 21, note: 16 }
const COL_PAD = 24
const HEADER_H = 84
const RULE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

const stop = (e) => e.stopPropagation()

// Yanıtı güvenle oku: arka uç yeniden başlarken (node --watch) vite proxy'si boş gövdeli
// 5xx döner — r.json() "Unexpected end of JSON input" fırlatırdı. Boş/bozuk gövdede
// anlaşılır hata; `retryable` → açılış yüklemesi tekrar dener.
async function readJson(r, fallback) {
  const text = await r.text()
  let d = null
  try { d = text ? JSON.parse(text) : null } catch { /* JSON değil */ }
  if (r.ok && d) return d
  const err = new Error(d?.error || (r.status >= 500 && !d
    ? `Sunucuya ulaşılamadı (HTTP ${r.status}) — yeniden başlıyor olabilir, birazdan tekrar dene.`
    : fallback))
  err.retryable = r.status >= 500 && !d
  throw err
}

// Sütunlar tile genişliğini eşit paylaşır (önceden eklenmiş dar tile'lar da tüm sütunları taşır);
// varsayılan boyutta her sütun metin tile sütunu kadardır (MD_COL_PX_W).
function Column({ section, children, badge, why, accent, last }) {
  const span = section.span || 1
  return (
    <section style={{
      flex: `${span} 1 ${MD_COL_PX_W * span}px`, minWidth: 0, boxSizing: 'border-box', padding: `${COL_PAD}px`,
      borderRight: last ? 'none' : `1px solid ${C.line}`, display: 'flex', flexDirection: 'column', gap: 14, minHeight: 0,
      background: accent ? 'linear-gradient(180deg, rgba(94,234,212,0.06), transparent 40%)' : undefined,
    }}>
      <header style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
        <h2 style={{ margin: 0, fontFamily: F.display, fontWeight: 800, fontSize: T.h, color: C.ink, letterSpacing: '-0.01em' }}>
          {section.title}
        </h2>
        {badge != null && (
          <span style={{ fontFamily: F.mono, fontWeight: 800, fontSize: T.note, color: C.accent }}>{badge}</span>
        )}
      </header>
      <div style={{ fontFamily: F.mono, fontWeight: 200, fontSize: T.note, color: C.faint, marginTop: -8 }}>{section.file}</div>
      {why && (
        <div style={{ fontFamily: F.display, fontStyle: 'italic', fontWeight: 200, fontSize: T.note + 2, color: C.accent, lineHeight: 1.35,
          borderLeft: `2px solid ${C.accent}`, paddingLeft: 10 }}>
          {why}
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
    </section>
  )
}

const textArea = (invalid) => ({
  flex: 1, minHeight: 0, width: '100%', boxSizing: 'border-box', resize: 'none',
  background: '#0a0d0d', color: C.ink, border: `1px solid ${invalid ? C.bad : C.line}`, borderRadius: 10,
  padding: '14px 16px', fontFamily: F.mono, fontWeight: 200, fontSize: 19, lineHeight: 1.5, outline: 'none',
})
const chip = (on) => ({
  fontFamily: F.ui, fontWeight: on ? 800 : 200, fontSize: T.note + 1, padding: '6px 14px', borderRadius: 999,
  border: `1px solid ${on ? C.accent : C.line}`, background: on ? 'rgba(94,234,212,0.12)' : 'transparent',
  color: on ? C.accent : C.mute, cursor: 'pointer',
})
const ghostBtn = {
  fontFamily: F.ui, fontWeight: 800, fontSize: T.note + 1, padding: '8px 14px', borderRadius: 8,
  border: `1px solid ${C.line}`, background: 'transparent', color: C.mute, cursor: 'pointer',
}

// Ad doğrulaması (sunucuyla aynı kurallar): kural adı serbest, ajan adı küçük harf.
const AGENT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/
const mdErrors = (items, re, hint) => items.map((r, i) =>
  !re.test(r.name) ? hint : items.findIndex(x => x.name === r.name) !== i ? 'aynı ad' : null)

// Kurallar ve Ajanlar sütunlarının ortak düzenleyicisi: ad çipleri + seçili dosyanın adı/içeriği.
function MdFilesEditor({ items, setItems, errors, addLabel, makeNew, placeholder, emptyText, renderExtra = null }) {
  const [idx, setIdx] = useState(0)
  const cur = items[Math.min(idx, items.length - 1)]
  const at = Math.min(idx, items.length - 1)
  const update = (patch) => setItems(items.map((r, i) => i === at ? { ...r, ...patch } : r))
  const add = () => {
    let n = items.length + 1
    while (items.some(r => r.name === makeNew(n).name)) n++
    setItems([...items, makeNew(n)])
    setIdx(items.length)
  }
  const remove = () => { setItems(items.filter((_, i) => i !== at)); setIdx(Math.max(0, at - 1)) }
  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {items.map((r, i) => (
          <button key={i} style={{ ...chip(i === at), borderColor: errors[i] ? C.bad : undefined }} onClick={() => setIdx(i)}>{r.name || '—'}</button>
        ))}
        <button style={ghostBtn} onClick={add}>{addLabel}</button>
      </div>
      {cur ? (
        <>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <input
              value={cur.name} onChange={e => update({ name: e.target.value.trim() })} spellCheck={false}
              style={{ flex: 1, minWidth: 0, background: '#0a0d0d', color: C.ink, border: `1px solid ${errors[at] ? C.bad : C.line}`,
                borderRadius: 8, padding: '8px 12px', fontFamily: F.mono, fontWeight: 200, fontSize: T.note + 2, outline: 'none' }}
            />
            <span style={{ fontFamily: F.mono, fontSize: T.note, color: C.faint }}>.md</span>
            <button style={{ ...ghostBtn, color: C.bad }} onClick={remove}>Sil</button>
          </div>
          {errors[at] && <span style={{ color: C.bad, fontSize: T.note }}>{errors[at]}</span>}
          {renderExtra && renderExtra(cur, update)}
          <textarea value={cur.content} onChange={e => update({ content: e.target.value })} spellCheck={false}
            placeholder={placeholder} style={textArea(false)} />
        </>
      ) : (
        <p style={{ margin: 0, fontWeight: 200, fontSize: T.body, color: C.mute, lineHeight: 1.5 }}>{emptyText}</p>
      )}
    </>
  )
}

// Rolün modeli ve eforu — frontmatter'daki `model:` / `effort:` satırlarını yazar.
// Varsayılan Opus 5.5 + high (kullanıcı kararı 2026-11-30); ucuz rol için elle düşürülür.
const MODEL_LABEL = { opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5', fable: 'Fable 5.2' }
function AgentModelPicker({ content, onChange }) {
  const model = agentModelOf(content), effort = agentEffortOf(content)
  const row = { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }
  const lab = { fontFamily: F.mono, fontWeight: 200, fontSize: T.note, color: C.faint, width: 58 }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={row}>
        <span style={lab}>model</span>
        {AGENT_MODELS.map(m => (
          <button key={m} style={chip(model === m)} onClick={() => onChange(setAgentField(content, 'model', m))}>{MODEL_LABEL[m] || m}</button>
        ))}
        {!AGENT_MODELS.includes(model) && <span style={chip(true)}>{model}</span>}
      </div>
      <div style={row}>
        <span style={lab}>efor</span>
        {EFFORT_LEVELS.map(e => (
          <button key={e} style={chip(effort === e)} title={EFFORT_META[e].hint} onClick={() => onChange(setAgentField(content, 'effort', e))}>{e}</button>
        ))}
      </div>
    </div>
  )
}

function CheckRow({ checked, onChange, title, meta, desc }) {
  return (
    <label style={{
      display: 'flex', gap: 14, alignItems: 'flex-start', padding: '12px 14px', borderRadius: 10, cursor: 'pointer',
      border: `1px solid ${checked ? 'rgba(94,234,212,0.45)' : C.line}`, background: checked ? 'rgba(94,234,212,0.06)' : 'transparent',
    }}>
      <input type="checkbox" checked={checked} onChange={onChange} style={{ width: 22, height: 22, marginTop: 4, accentColor: C.accent }} />
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <span style={{ fontFamily: F.ui, fontWeight: 800, fontSize: T.body, color: checked ? C.ink : C.mute }}>
          {title} <span style={{ fontFamily: F.mono, fontWeight: 200, fontSize: T.note, color: C.faint }}>{meta}</span>
        </span>
        {desc && (
          <span style={{ fontFamily: F.ui, fontWeight: 200, fontSize: T.note, color: C.mute, lineHeight: 1.4,
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{desc}</span>
        )}
      </span>
    </label>
  )
}

export default function RoomEnvTile({ id, width, height }) {
  const w = parseFloat(width)
  const h = parseFloat(height)
  const pxWidth = Math.round(w * MD_PX_PER_UNIT)
  const pxHeight = Math.round(h * MD_PX_PER_UNIT)
  const scaleFactor = w * 40 / pxWidth

  const [loaded, setLoaded] = useState(null)      // sunucudaki son hâl (kirli karşılaştırması)
  const [catalog, setCatalog] = useState({ skills: [], mcp: [] })
  const [templates, setTemplates] = useState([])
  const [idea, setIdea] = useState('')
  const [proposing, setProposing] = useState(false)
  const [proposal, setProposal] = useState(null)   // { template, dropped, model, quotaPoints }
  const [why, setWhy] = useState({})                // sütun başına ajanın gerekçesi
  const [pinned, setPinned] = useState(new Set())   // listede üstte tutulan skill'ler
  const [claudeMd, setClaudeMd] = useState('')
  const [rules, setRules] = useState([])
  const [agents, setAgents] = useState([])
  const [plan, setPlan] = useState(null)            // { stack, goal, tasks[{id, agent, text, dependsOn, owns}] }
  const [mcp, setMcp] = useState([])
  const [skills, setSkills] = useState([])
  const [settingsText, setSettingsText] = useState('')
  const [skillFilter, setSkillFilter] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)            // { kind: 'ok'|'bad', text }
  const [loadErr, setLoadErr] = useState(null)
  const [roomId, setRoomId] = useState(null)
  const agentIdeaSubmission = useStore(s => s.agentIdeaSubmission)
  const ma = useMultiAgent(id)

  useEffect(() => {
    if (!agentIdeaSubmission || String(agentIdeaSubmission.id) !== String(id)) return
    setIdea(agentIdeaSubmission.text)
    useStore.getState().clearAgentIdeaSubmission(agentIdeaSubmission.token)
  }, [agentIdeaSubmission, id])

  const applyEnv = (env) => {
    setLoaded(env)
    setIdea(env.idea || '')
    setPinned(new Set(env.skills || []))
    setClaudeMd(env.claudeMd || '')
    setRules(env.rules || [])
    setAgents(env.agents || [])
    setPlan(env.plan || null)
    setMcp(env.mcp || [])
    setSkills(env.skills || [])
    setSettingsText(env.settings || '')
  }

  useEffect(() => {
    let alive = true
    let timer = null
    // Sunucu yeniden başlarken (ör. branch geçişi) açılan tile birkaç kez tekrar dener.
    const load = (attempt) => fetch(`/api/roomenv/${id}`)
      .then(r => readJson(r, 'yüklenemedi'))
      .then(d => { if (!alive) return; setLoadErr(null); setRoomId(d.roomId); setCatalog(d.catalog); setTemplates(Array.isArray(d.templates) ? d.templates : []); applyEnv(d.env) })
      .catch(e => {
        if (!alive) return
        if ((e.retryable || e instanceof TypeError) && attempt < 6) { timer = setTimeout(() => load(attempt + 1), 1500); return }
        setLoadErr(e.message)
      })
    load(0)
    return () => { alive = false; clearTimeout(timer) }
  }, [id])

  const settingsError = useMemo(() => {
    if (!settingsText.trim()) return null
    try {
      const v = JSON.parse(settingsText)
      if (!v || typeof v !== 'object' || Array.isArray(v)) return 'nesne olmalı'
      if ('claudeMdExcludes' in v) return 'claudeMdExcludes sistemindir'
      return null
    } catch (e) { return e.message }
  }, [settingsText])

  const ruleErrors = mdErrors(rules, RULE_NAME_RE, 'ad: harf/rakam . _ -')
  const agentErrors = mdErrors(agents, AGENT_NAME_RE, 'ad: küçük harf/rakam _ -')

  const dirty = loaded && (
    idea !== (loaded.idea || '') ||
    claudeMd !== loaded.claudeMd || settingsText !== (loaded.settings || '') ||
    JSON.stringify(rules) !== JSON.stringify(loaded.rules || []) ||
    JSON.stringify(agents) !== JSON.stringify(loaded.agents || []) ||
    JSON.stringify(plan) !== JSON.stringify(loaded.plan || null) ||
    JSON.stringify([...mcp].sort()) !== JSON.stringify([...(loaded.mcp || [])].sort()) ||
    JSON.stringify([...skills].sort()) !== JSON.stringify([...(loaded.skills || [])].sort())
  )
  const status = loaded?.status
  const canReassess = !!loaded?.confirmedAt
  const canSave = !!loaded && !saving && !proposing && claudeMd.trim() && !settingsError && !ruleErrors.some(Boolean) && !agentErrors.some(Boolean)

  const toggle = (list, setList, v) => setList(list.includes(v) ? list.filter(x => x !== v) : [...list, v])

  const save = async () => {
    setSaving(true); setMsg(null)
    try {
      const r = await fetch(`/api/roomenv/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idea, claudeMd, rules, agents, mcp, skills, settings: settingsText, plan }),
      })
      const d = await readJson(r, 'kaydedilemedi')
      applyEnv(d.env)
      ma.refresh()   // MultiAgent sütunu yeni planı göstersin
      const s = d.sessions || {}
      const notes = []
      if (s.evicted) notes.push(`${s.evicted} oturum yeni ayarlarla yeniden başlayacak`)
      if (s.busy) notes.push(`${s.busy} çalışan oturum turunu bitirince güncellenecek`)
      setMsg({ kind: 'ok', text: `Kaydedildi ve onaylandı${notes.length ? ' — ' + notes.join(', ') : ''}.` })
    } catch (e) {
      setMsg({ kind: 'bad', text: e.message })
    } finally {
      setSaving(false)
    }
  }

  const addTemplate = (tid) => {
    const t = templates.find(x => x.id === tid)
    if (!t) return
    setClaudeMd(cur => cur.trim() ? `${cur.trimEnd()}\n\n${t.content}` : t.content)
  }

  // Ajan önerisi → alanlar (kaydedilmez). Hook kalıpları mevcut settings.json'un üstüne eklenir.
  const applyProposal = (p) => {
    setClaudeMd(p.claudeMd)
    setRules(p.rules || [])
    setAgents(p.agents || [])
    setPlan(p.plan || null)
    setMcp(p.mcp || [])
    setSkills(p.skills || [])
    setPinned(new Set(p.skills || []))
    // Bilinen kalıplar (eski sürümleri dahil) önerinin seçimine göre eklenir/çıkarılır;
    // elle yazılmış hook/izinler korunur. Bozuk JSON'a dokunulmaz (kullanıcı düzeltir).
    let base = null
    try { base = settingsText.trim() ? JSON.parse(settingsText) : {} } catch { base = null }
    if (base) {
      const next = applyPresetSelection(base, p.hookPresets || [])
      setSettingsText(Object.keys(next).length ? JSON.stringify(next, null, 2) : '')
    }
    setWhy(p.why || {})
  }

  const propose = async (mode = 'new') => {
    setProposing(mode); setMsg(null)
    try {
      const r = await fetch(`/api/roomenv/${id}/propose`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idea, mode }),
      })
      const d = await readJson(r, 'öneri alınamadı')
      applyProposal(d.proposal)
      setProposal({ template: d.proposal.template, dropped: d.proposal.dropped || [], model: d.model, effort: d.effort, mode: d.mode, quotaPoints: d.quotaPoints })
      setMsg(!d.proposal.plan
        ? { kind: 'bad', text: 'Öneri ürün tanımı içermiyor — fikri biraz netleştirip tekrar öner.' }
        : { kind: 'ok', text: `${d.mode === 'reassess' ? 'Yeniden değerlendirme' : 'Öneri'} alanlara doldu — ürün tanımı (${Math.round((d.proposal.plan.spec || '').length / 100) / 10}k karakter) ve ${d.proposal.plan.criteria?.length || 0} değerlendirme ölçütü. İncele, sonra "Kaydet ve onayla".` })
    } catch (e) {
      setMsg({ kind: 'bad', text: e.message })
    } finally {
      setProposing(false)
    }
  }

  const revert = () => { if (loaded) { applyEnv(loaded); setWhy({}); setProposal(null); setMsg(null) } }


  const addPreset = (p) => {
    let base = {}
    if (settingsText.trim()) {
      try { base = JSON.parse(settingsText) } catch { setMsg({ kind: 'bad', text: 'Önce settings.json\'daki JSON hatasını düzelt.' }); return }
    }
    setSettingsText(JSON.stringify(applyHookPreset(base, p), null, 2))
  }

  // Kayıtlı/önerilen seçim üstte (işaretleyince satır zıplamasın diye o anki seçime göre değil).
  const filteredSkills = catalog.skills.filter(s => {
    const q = skillFilter.trim().toLowerCase()
    return !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.source.toLowerCase().includes(q)
  }).sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)))

  const S = Object.fromEntries(ROOMENV_SECTIONS.map(s => [s.id, s]))
  // Kaydedilmemiş planın önizlemesi (sunucudaki envManifest'in istemci eşi; yalnız gösterim).
  const previewManifest = useMemo(() => {
    if (plan?.mode === 'harness' && plan.spec) {
      // Planlayıcı → üretici → değerlendirici (sunucudaki harnessManifest'in istemci eşi).
      const prof = (n) => agents.find(a => a.name === n)?.content || ''
      const m = (n) => prof(n) ? `${agentModelOf(prof(n))} · ${agentEffortOf(prof(n))}` : 'opus · high'
      return {
        harness: true, stack: plan.stack || [], spec: plan.spec, criteria: plan.criteria || [], goal: plan.goal || '',
        maxIterations: 3, team: [{ role: 'uretici', agentProfile: 'uretici', model: m('uretici'), tasks: [] }],
        evaluator: { agentProfile: 'degerlendirici', model: m('degerlendirici') },
      }
    }
    if (!plan?.tasks?.length) return null
    const team = agents.map(a => ({
      role: a.name, agentProfile: a.name,
      model: `${agentModelOf(a.content)} · ${agentEffortOf(a.content)}`,
      tasks: plan.tasks.filter(t => t.agent === a.name).map(t => ({
        id: t.id, text: t.text,
        skills: (t.skills || []).map(x => catalog.skills.find(s => s.id === x)?.dir || x), mcp: t.mcp || [],
        ...(t.model && t.model !== agentModelOf(a.content) ? { model: t.model } : {}),
      })),
    })).filter(t => t.tasks.length)
    if (!team.length) return null
    return { stack: plan.stack || [], goal: plan.goal, team, maxIterations: plan.tasks.length + 3 }
  }, [plan, agents, catalog.skills])
  // Sunucu kapısı kayıtlı ortama bakar; kaydedilmemiş değişiklik varken başlatmak,
  // ekibin ekranda görünenden farklı bir ortamla çalışması demek → istemcide de kilit.
  const maLocked = !status?.ready ? 'Ortam onaylanmadı — önce soldaki sütunları doldurup "Kaydet ve onayla".'
    : dirty ? 'Kaydedilmemiş ortam değişikliği var — ekibi kurmadan önce kaydet.' : null

  return (
    <mesh position={[0, 0, 0.02]}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      <AgentInstaller id={id} tileWidth={w} />
      {ma.showCrew && ma.crew.order.length > 0 && <AgentCrew crew={ma.crew} tileWidth={w} mediaId={id} anchor="room-center" />}
      <Html transform position={[0, 0, 0.01]} scale={scaleFactor} style={{ pointerEvents: 'none' }}>
        <style>{MA_KEYFRAMES}</style>
        <div
          onClick={stop} onPointerDown={stop} onKeyDown={stop} onKeyUp={stop} onWheel={stop}
          style={{
            width: pxWidth, height: pxHeight, boxSizing: 'border-box', background: C.bg, color: C.ink,
            border: `1px solid ${status?.ready && !dirty ? 'rgba(94,234,212,0.5)' : C.line}`, borderRadius: 14,
            display: 'flex', flexDirection: 'column', overflow: 'hidden', pointerEvents: 'auto', fontFamily: F.ui,
          }}
        >
          {/* Üst şerit: kimlik · durum · kaydet */}
          <div style={{
            height: HEADER_H, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 22, padding: `0 ${COL_PAD}px`,
            borderBottom: `1px solid ${C.line}`, background: 'linear-gradient(90deg, rgba(94,234,212,0.07), transparent 55%)',
          }}>
            <span style={{ fontFamily: F.display, fontWeight: 200, fontSize: 40, fontStyle: 'italic', color: C.accent }}>Agent Setups</span>
            <span style={{ fontFamily: F.mono, fontWeight: 200, fontSize: T.note, color: C.faint }}>
              room-projects/{roomId ?? '…'}/ · yalnız bu odanın ajanları
            </span>
            <span style={{ flex: 1 }} />
            {loadErr && <span style={{ color: C.bad, fontSize: T.body }}>⚠ {loadErr}</span>}
            {msg && <span style={{ color: msg.kind === 'ok' ? C.ok : C.bad, fontSize: T.body, fontWeight: 200, maxWidth: 1100 }}>{msg.text}</span>}
            {status && !msg && (
              status.ready
                ? <span style={{ color: dirty ? C.warn : C.ok, fontSize: T.body, fontWeight: 800 }}>
                    {dirty ? '● kaydedilmemiş değişiklik' : `✓ hazır · ${new Date(status.confirmedAt).toLocaleString('tr-TR')}`}
                  </span>
                : <span style={{ color: C.warn, fontSize: T.body, fontWeight: 800 }}>⛔ {status.missing.join(' · ')}</span>
            )}
            {dirty && (
              <button onClick={revert} disabled={saving || proposing} style={ghostBtn} title="Kaydedilmemiş değişiklikleri (öneri dahil) at">↺ Kayıtlıya dön</button>
            )}
            <button
              onClick={save} disabled={!canSave}
              title={!claudeMd.trim() ? 'CLAUDE.md boş olamaz' : settingsError ? 'settings.json hatalı' : ''}
              style={{
                fontFamily: F.ui, fontWeight: 800, fontSize: T.body, padding: '12px 26px', borderRadius: 10, cursor: canSave ? 'pointer' : 'not-allowed',
                border: 'none', background: canSave ? C.accent : '#1d2725', color: canSave ? C.accentInk : C.faint,
              }}
            >
              {saving ? 'Kaydediliyor…' : 'Kaydet ve onayla'}
            </button>
          </div>

          {/* Sütunlar */}
          <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
            {/* 0 — Fikir: önerici ajan */}
            <Column section={S.idea} accent>
              <textarea
                value={idea} onChange={e => setIdea(e.target.value)} spellCheck={false} disabled={!!proposing}
                placeholder={'Proje fikrini yaz — ne yapacak, kim için, hangi teknolojiler (biliyorsan).\n\nör. Kitap okuma alışkanlığımı takip eden web uygulaması: kitap ekle, günlük sayfa gir, haftalık grafik.'}
                style={{ ...textArea(false), fontFamily: F.ui, fontSize: T.body, opacity: proposing ? 0.6 : 1 }}
              />
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ ...chip(true), cursor: 'default' }} title="Planlayıcı: fikri ürün tanımına ve değerlendirme ölçütlerine genişletir — Opus 5.5, high efor">Opus 5.5 · high</span>
                <span style={{ flex: 1 }} />
                {canReassess && (
                  <button
                    onClick={() => propose('reassess')} disabled={!!proposing}
                    title="Projenin şimdiki dosyalarına ve package.json'una bakıp ortamı günceller (kaydetmez)"
                    style={{ ...ghostBtn, fontSize: T.body - 2, cursor: proposing ? 'not-allowed' : 'pointer' }}
                  >
                    {proposing === 'reassess' ? 'Değerlendiriliyor…' : '↻ Yeniden değerlendir'}
                  </button>
                )}
                <button
                  onClick={() => propose('new')} disabled={!!proposing || idea.trim().length < 10}
                  style={{
                    fontFamily: F.ui, fontWeight: 800, fontSize: T.body, padding: '10px 18px', borderRadius: 10, border: `1px solid ${C.accent}`,
                    background: 'transparent', color: idea.trim().length < 10 ? C.faint : C.accent,
                    cursor: proposing || idea.trim().length < 10 ? 'not-allowed' : 'pointer',
                  }}
                >
                  {proposing === 'new' ? 'Hazırlanıyor…' : 'Ortamı öner →'}
                </button>
              </div>
              {proposing && (
                <span style={{ fontFamily: F.ui, fontWeight: 200, fontSize: T.note, color: C.mute }}>
                  {proposing === 'reassess'
                    ? 'Ajan projenin şimdiki hâline bakıp ortamı güncelliyor…'
                    : 'Fikri ürün tanımına genişletiyor; tasarım dili, değerlendirme ölçütleri, CLAUDE.md ve skill/MCP seçiyor…'} (Opus 5.5 · high, tek çağrı, ~2-4 dk)
                </span>
              )}
              {proposal && !proposing && (
                <div style={{ fontFamily: F.ui, fontWeight: 200, fontSize: T.note, color: C.mute, lineHeight: 1.5 }}>
                  {proposal.mode === 'reassess' ? 'Yeniden değerlendirme · ' : ''}
                  Şablon: <b style={{ fontWeight: 800, color: C.ink }}>{templates.find(t => t.id === proposal.template)?.title || 'özel'}</b>
                  {' · '}{proposal.model}{proposal.effort ? ` · ${proposal.effort}` : ''}{proposal.quotaPoints != null ? ` · kota ≈ %${proposal.quotaPoints.toFixed(4)}` : ''}
                  {proposal.dropped.length > 0 && (
                    <div style={{ color: C.warn }}>Atlanan: {proposal.dropped.join(', ')}</div>
                  )}
                </div>
              )}
            </Column>

            {/* 1 — Talimatlar */}
            <Column section={S.claudeMd} badge={claudeMd.trim() ? null : 'zorunlu'} why={why.claudeMd}>
              <select
                value="" onChange={e => { addTemplate(e.target.value); e.target.value = '' }}
                style={{ background: '#0a0d0d', color: C.mute, border: `1px solid ${C.line}`, borderRadius: 8, padding: '8px 12px',
                  fontFamily: F.ui, fontWeight: 800, fontSize: T.note + 1, outline: 'none', cursor: 'pointer' }}
              >
                <option value="">+ Şablon ekle…</option>
                {templates.map(t => <option key={t.id} value={t.id}>{t.title} — {t.summary}</option>)}
              </select>
              <textarea
                value={claudeMd} onChange={e => setClaudeMd(e.target.value)} spellCheck={false}
                placeholder="# Proje talimatları — bu odanın ajanları her oturumda bunu okur."
                style={textArea(!claudeMd.trim())}
              />
            </Column>

            {/* 2 — Kurallar */}
            <Column section={S.rules} badge={rules.length || null} why={why.rules}>
              <MdFilesEditor
                items={rules} setItems={setRules} errors={ruleErrors} addLabel="+ Kural"
                makeNew={(n) => ({ name: `kural-${n}`, content: '' })}
                placeholder={'---\npaths: ["src/**/*.js"]   # isteğe bağlı: yalnız bu dosyalarda\n---\n- Kural metni'}
                emptyText="Konuya göre ayrılmış talimatlar (ör. test, api-tasarımı). İsteğe bağlı — CLAUDE.md'yi kısa tutmak için."
              />
            </Column>

            {/* 3 — Ajanlar (rol profilleri) */}
            <Column section={S.agents} badge={agents.length || null} why={why.agents}>
              <MdFilesEditor
                items={agents} setItems={setAgents} errors={agentErrors} addLabel="+ Rol"
                makeNew={(n) => ({ name: `rol-${n}`, content: `---\nname: rol-${n}\ndescription: "Ne zaman kullanılır — tek cümle"\nmodel: opus\neffort: high\n---\n\nSen bu projenin … uzmanısın.\n\n## Sorumluluklar\n- …\n` })}
                placeholder={'---\nname: rol-adi\ndescription: "…"\nmodel: opus\neffort: high\n---\n\nRolün talimatları'}
                renderExtra={(cur, update) => <AgentModelPicker content={cur.content} onChange={(content) => update({ content })} />}
                emptyText="Üretici (ürünün tamamını tek oturumda yazar) ve değerlendirici (çalışan uygulamayı tarayıcıda test edip puanlar). Öneri ikisini de kurar; gövdeyi, modeli ve eforu buradan değiştirebilirsin."
              />
            </Column>

            {/* 4 — MCP */}
            <Column section={S.mcp} badge={mcp.length ? `${mcp.length} seçili` : 'hiçbiri'} why={why.mcp}>
              <p style={{ margin: 0, fontWeight: 200, fontSize: T.note, color: C.mute, lineHeight: 1.45 }}>
                ~/.claude.json'daki sunucular. Anahtarlar odaya yazılmaz; oturum açılırken geçici olarak verilir.
                Her sunucu araç tanımı ekler — yalnız projeye gerekenleri seç.
              </p>
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
                {catalog.mcp.length === 0 && <span style={{ color: C.faint, fontSize: T.body }}>Kayıtlı MCP sunucusu yok.</span>}
                {catalog.mcp.map(m => (
                  <CheckRow key={m.name} checked={mcp.includes(m.name)} onChange={() => toggle(mcp, setMcp, m.name)} title={m.name} meta={m.type} />
                ))}
              </div>
            </Column>

            {/* 5 — Skill'ler */}
            <Column section={S.skills} badge={skills.length ? `${skills.length} seçili` : 'hiçbiri'} why={why.skills}>
              <input
                value={skillFilter} onChange={e => setSkillFilter(e.target.value)} placeholder="ara…" spellCheck={false}
                style={{ background: '#0a0d0d', color: C.ink, border: `1px solid ${C.line}`, borderRadius: 8, padding: '8px 12px',
                  fontFamily: F.ui, fontWeight: 200, fontSize: T.note + 2, outline: 'none' }}
              />
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredSkills.map(s => (
                  <CheckRow key={s.id} checked={skills.includes(s.id)} onChange={() => toggle(skills, setSkills, s.id)}
                    title={s.dir} meta={s.source} desc={s.description} />
                ))}
              </div>
            </Column>

            {/* 6 — Hook'lar */}
            <Column section={S.hooks} why={why.hooks}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {HOOK_PRESETS.map(p => (
                  <button key={p.id} style={ghostBtn} title={p.note} onClick={() => addPreset(p)}>+ {p.title}</button>
                ))}
              </div>
              <textarea
                value={settingsText} onChange={e => setSettingsText(e.target.value)} spellCheck={false}
                placeholder={'{\n  "hooks": { … },\n  "permissions": { "deny": [ … ] },\n  "env": { … }\n}'}
                style={textArea(!!settingsError)}
              />
              <span style={{ fontFamily: F.mono, fontWeight: 200, fontSize: T.note, color: settingsError ? C.bad : C.faint }}>
                {settingsError ? `JSON: ${settingsError}` : 'Boş bırakılabilir. Bash koruma kilidi sistem tarafından her zaman eklenir.'}
              </span>
            </Column>

            {/* 7 — MultiAgent: mimar + ajan ekibi (ortam onaylıyken) */}
            <Column section={S.multiagent} last accent={ma.running} why={why.plan}
              badge={ma.uiState === 'running' ? 'çalışıyor' : ma.uiState === 'done' ? 'tamamlandı' : ma.uiState === 'planned' ? 'planlı' : null}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <MultiAgentControls ma={ma} th={MA_THEME_ROOMENV} />
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <MultiAgentBody ma={ma} th={MA_THEME_ROOMENV} locked={ma.running ? null : maLocked} envMode preview={dirty ? previewManifest : null} />
              </div>
            </Column>
          </div>
        </div>
      </Html>
    </mesh>
  )
}
