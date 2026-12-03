import React, { useCallback, useEffect, useState } from 'react'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { MD_PX_PER_UNIT } from '../utils/markdownRender'
import { useStore } from '../store/useStore'
import AgentProfileArrival from '../agentfloor/AgentProfileArrival'

const C = { bg: '#0c0f0f', panel: '#111716', border: '#26312e', text: '#e7efe9', muted: '#91a39d', faint: '#60716b', accent: '#5eead4', warn: '#fbbf24' }
const FONT = "'DM Sans', system-ui, sans-serif"
const GROUPS = [
  ['dependencies', 'Üretim'], ['devDependencies', 'Geliştirme'],
  ['optionalDependencies', 'İsteğe bağlı'], ['peerDependencies', 'Peer'],
]
const AREA = { claudeMd: 'claudeMd', rules: 'rules', hooks: 'hooks', agents: 'agents' }
const field = { width: '100%', boxSizing: 'border-box', background: '#0a0d0d', color: C.text, border: `1px solid ${C.border}`, borderRadius: 7, padding: '9px 10px', font: `14px ${FONT}`, outline: 'none' }
const button = (primary = false) => ({ border: `1px solid ${primary ? C.accent : C.border}`, borderRadius: 7, padding: '8px 12px', background: primary ? C.accent : 'transparent', color: primary ? '#06201c' : C.muted, cursor: 'pointer', font: `600 13px ${FONT}` })
const textArea = { ...field, flex: 1, minHeight: 100, resize: 'none', fontFamily: 'ui-monospace, SFMono-Regular, monospace', lineHeight: 1.5 }

function Column({ title, file, children }) {
  return <section style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12, padding: 16, borderRight: `1px solid ${C.border}` }}>
    <header style={{ flexShrink: 0 }}>
      <h2 style={{ margin: 0, color: C.text, font: `700 22px ${FONT}` }}>{title}</h2>
      <code style={{ color: C.faint, fontSize: 11, overflowWrap: 'anywhere' }}>{file}</code>
    </header>
    {children}
  </section>
}

function FileCollection({ kind, files, onChange, onSummon }) {
  const [selected, setSelected] = useState(0)
  const currentIndex = Math.min(selected, files.length - 1)
  const current = files[currentIndex]
  const update = (patch) => onChange(files.map((file, i) => i === currentIndex ? { ...file, ...patch } : file))
  const add = () => {
    let n = files.length + 1
    while (files.some(file => file.name === `${kind}-${n}`)) n++
    onChange([...files, { name: `${kind}-${n}`, content: '' }])
    setSelected(files.length)
  }
  const remove = () => {
    onChange(files.filter((_, i) => i !== currentIndex))
    setSelected(Math.max(0, currentIndex - 1))
  }
  return <>
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {files.map((file, i) => <button key={`${file.name}-${i}`} onClick={() => setSelected(i)} style={{ ...button(i === currentIndex), padding: '6px 8px' }}>{file.name || 'adsız'}</button>)}
      <button onClick={add} style={{ ...button(), padding: '6px 8px' }}>+ Dosya</button>
    </div>
    {current ? <>
      {onSummon && <button type="button" onClick={() => onSummon(current.name)} style={{ ...button(true), alignSelf: 'flex-start' }}>Bu ajanı çağır</button>}
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={current.name} onChange={e => update({ name: e.target.value })} aria-label="Dosya adı" style={{ ...field, minWidth: 0 }} />
        <button onClick={remove} title="Dosyayı sil" style={{ ...button(), color: C.warn }}>Sil</button>
      </div>
      <textarea value={current.content} onChange={e => update({ content: e.target.value })} spellCheck={false} style={textArea} />
    </> : <p style={{ color: C.faint, fontSize: 14 }}>Henüz dosya yok. Eklemek için “+ Dosya”ya bas.</p>}
  </>
}

function DependencyEditor({ value, onChange }) {
  const [group, setGroup] = useState(GROUPS[0][0])
  const [newName, setNewName] = useState('')
  const [newVersion, setNewVersion] = useState('')
  const update = (group, next) => onChange({ ...value, [group]: next })
  const add = () => {
    const name = newName.trim(), version = newVersion.trim()
    if (!name || !version) return
    update(group, { ...(value[group] || {}), [name]: version })
    setNewName(''); setNewVersion('')
  }
  return <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 8, borderBottom: `1px solid ${C.border}` }}>
      <select value={group} onChange={e => setGroup(e.target.value)} style={field}>{GROUPS.map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select>
      <input aria-label="Paket adı" placeholder="paket adı" value={newName} onChange={e => setNewName(e.target.value)} style={field} />
      <div style={{ display: 'flex', gap: 5 }}><input aria-label="Paket sürümü" placeholder="^1.0.0" value={newVersion} onChange={e => setNewVersion(e.target.value)} style={field} /><button onClick={add} style={button()}>Ekle</button></div>
    </div>
    {GROUPS.map(([key, title]) => {
      const items = value[key] || {}
      return <section key={key} style={{ border: `1px solid ${C.border}`, borderRadius: 8, overflow: 'hidden' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', color: C.muted, fontSize: 13, borderBottom: `1px solid ${C.border}` }}><b>{title}</b><span>{Object.keys(items).length}</span></header>
        {Object.entries(items).sort(([a], [b]) => a.localeCompare(b)).map(([name, version]) => <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '5px 8px' }}>
          <span title={name} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', color: C.text, fontSize: 12 }}>{name}</span>
          <input aria-label={`${name} sürümü`} value={version} onChange={e => update(key, { ...items, [name]: e.target.value })} style={{ ...field, width: '42%', padding: '5px 6px', fontSize: 12, fontFamily: 'monospace' }} />
          <button title="Paketi kaldır" onClick={() => { const next = { ...items }; delete next[name]; update(key, next) }} style={{ border: 0, background: 'transparent', color: C.warn, cursor: 'pointer' }}>×</button>
        </div>)}
        {!Object.keys(items).length && <div style={{ padding: 8, color: C.faint, fontSize: 12 }}>Bağımlılık yok</div>}
      </section>
    })}
  </div>
}

export default function RoomEnvTile({ id, width, height }) {
  const worldMedia = useStore(state => state.worldMedia)
  const w = parseFloat(width), h = parseFloat(height)
  const pxWidth = Math.round(w * MD_PX_PER_UNIT), pxHeight = Math.round(h * MD_PX_PER_UNIT)
  const [data, setData] = useState(null)
  const [draft, setDraft] = useState(null)
  const [companions, setCompanions] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const hasCompanions = companions.length > 0

  useEffect(() => {
    if (busy || !hasCompanions) return
    const controller = new AbortController()
    let timer
    const refresh = async () => {
      try {
        const response = await fetch(`/api/roomenv/${id}/companions`, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) return
        const result = await response.json()
        if (!controller.signal.aborted && Array.isArray(result.companions)) {
          setCompanions(current => JSON.stringify(current) === JSON.stringify(result.companions) ? current : result.companions)
        }
      } catch {
        // A temporary connection failure should leave existing characters visible.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 2000)
      }
    }
    timer = setTimeout(refresh, 2000)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [id, busy, hasCompanions])

  const summonProfile = async (profile) => {
    // /api/media yalnızca aktif odanın kayıtlarını döndürür; serializeMedia
    // roomId alanını özellikle atlar. Dolayısıyla listedeki Kodcu aynı odadadır.
    const kodcu = worldMedia.find(media => media.type === 'roomsession')
    if (!kodcu) {
      setError('Bu odada Kodcu agent tile’ı bulunamadı.')
      return
    }
    if (companions.some(agent => agent.profile === profile && String(agent.roomEnvId) === String(id))) {
      setNotice(`${profile} ajanı zaten Kodcu’ya eşlik ediyor`)
      return
    }
    const presence = useStore.getState().agentPresence[`kodcu:${kodcu.id}`]
    const side = presence ? [Math.cos(presence.yaw), -Math.sin(presence.yaw)] : [1, 0]
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`/api/roomenv/${id}/companions`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companions: [...companions, { roomEnvId: String(id), kodcuId: String(kodcu.id), profile, side }] }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Ajan çağrılamadı')
      setCompanions(result.companions || [])
      if (!result.companions?.some(agent => agent.profile === profile && agent.roomEnvId === String(id))) {
        throw new Error(`${profile} ajanının profil dosyası bulunamadı`)
      }
      setNotice(`${profile} ajanı çağrıldı`)
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  const load = useCallback(async () => {
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`/api/roomenv/${id}`)
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Proje dosyaları yüklenemedi')
      setData(result)
      setCompanions(Array.isArray(result.companions) ? result.companions : [])
      setDraft({ packageJson: result.packageJson || {}, claudeMd: result.claudeMd || '', rules: result.rules || [], hooks: result.hooksJson || '{}', agents: result.agents || [] })
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }, [id])
  useEffect(() => { load() }, [load])

  const save = async (section, value) => {
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(`/api/roomenv/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section, value }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Dosya kaydedilemedi')
      setData(result)
      setCompanions(result.companions || [])
      const draftKey = { dependencies: 'packageJson', claudeMd: 'claudeMd', rules: 'rules', hooks: 'hooks', agents: 'agents' }[section]
      const responseKey = { dependencies: 'packageJson', claudeMd: 'claudeMd', rules: 'rules', hooks: 'hooksJson', agents: 'agents' }[section]
      setDraft(current => ({ ...current, [draftKey]: section === 'hooks' ? result[responseKey] || '{}' : result[responseKey] ?? value }))
      setNotice(`${result.savedFile} kaydedildi`)
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  const set = (key, value) => setDraft(current => ({ ...current, [key]: value }))
  const saveButton = (section, value) => <button disabled={busy} onClick={() => save(section, value)} style={{ ...button(true), alignSelf: 'flex-start', opacity: busy ? .6 : 1 }}>Kaydet</button>
  const stop = e => e.stopPropagation()
  const hooksInvalid = (() => { try { const obj = JSON.parse(draft?.hooks || '{}'); return !obj || typeof obj !== 'object' || Array.isArray(obj) } catch { return true } })()

  return <mesh position={[0, 0, 0.02]}>
    <planeGeometry args={[w, h]} />
    <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
    <Html transform position={[0, 0, 0.01]} scale={w * 40 / pxWidth} style={{ pointerEvents: 'none' }}>
      <div onClick={stop} onPointerDown={stop} onKeyDown={stop} onWheel={stop} style={{ width: pxWidth, height: pxHeight, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box', background: C.bg, color: C.text, border: `1px solid ${C.border}`, borderRadius: 12, fontFamily: FONT, pointerEvents: 'auto' }}>
        <header style={{ minHeight: 58, display: 'flex', alignItems: 'center', gap: 12, padding: '0 18px', borderBottom: `1px solid ${C.border}`, background: 'linear-gradient(90deg, rgba(94,234,212,.08), transparent)' }}>
          <strong style={{ color: C.accent, fontSize: 21 }}>Agent Setups</strong>
          <code style={{ color: C.faint, fontSize: 12 }}>{data ? `room-projects/${data.roomId}/` : 'Proje ayarları'}</code>
          <span style={{ flex: 1 }} />
          {error && <span style={{ color: C.warn, fontSize: 13 }}>{error}</span>}
          {notice && !error && <span style={{ color: C.accent, fontSize: 13 }}>{notice}</span>}
          <button disabled={busy} onClick={load} style={button()}>{busy ? 'Kaydediliyor…' : '↻ Yenile'}</button>
        </header>
        {draft && <main style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'auto' }}>
          <Column title="CLAUDE.md" file="CLAUDE.md"><textarea value={draft.claudeMd} onChange={e => set('claudeMd', e.target.value)} spellCheck={false} placeholder="# Proje talimatları" style={textArea} />{saveButton(AREA.claudeMd, draft.claudeMd)}</Column>
          <Column title="Kurallar" file=".claude/rules/*.md"><FileCollection kind="kural" files={draft.rules} onChange={value => set('rules', value)} />{saveButton(AREA.rules, draft.rules)}</Column>
          <Column title="Hooks" file=".claude/settings.json → hooks"><textarea value={draft.hooks} onChange={e => set('hooks', e.target.value)} spellCheck={false} style={{ ...textArea, borderColor: hooksInvalid ? C.warn : C.border }} />{hooksInvalid && <span style={{ color: C.warn, fontSize: 12 }}>Hooks alanı geçerli bir JSON nesnesi olmalı.</span>}{saveButton(AREA.hooks, draft.hooks)}</Column>
          <Column title="Bağımlılıklar" file="package.json"><DependencyEditor value={draft.packageJson} onChange={value => set('packageJson', value)} />{saveButton('dependencies', draft.packageJson)}</Column>
          <Column title="Ajan profilleri" file=".claude/agents/*.md"><FileCollection kind="ajan" files={draft.agents} onChange={value => set('agents', value)} onSummon={summonProfile} />{saveButton(AREA.agents, draft.agents)}</Column>
        </main>}
      </div>
    </Html>
    <AgentProfileArrival tileWidth={width} roomEnvId={id} roomId={data?.roomId} companions={companions} />
  </mesh>
}
