import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { MD_PX_PER_UNIT } from '../utils/markdownRender'
import { insertCodeBlock, toggleInline, toggleLines } from '../pages/library/notebook/richText/markdownEdit.js'

function ToolButton({ title, children, onClick }) {
  return <button type="button" title={title} aria-label={title} onMouseDown={e => e.preventDefault()} onClick={onClick} style={{
    minWidth: 32, height: 30, padding: '0 8px', border: '1px solid #344255', borderRadius: 5,
    color: '#d6deeb', background: '#182231', cursor: 'pointer', font: '600 18px system-ui, sans-serif',
  }}>{children}</button>
}

export default function EditorTile({ id, width, height }) {
  const w = parseFloat(width)
  const h = parseFloat(height)
  const pxWidth = Math.round(w * MD_PX_PER_UNIT)
  const pxHeight = Math.round(h * MD_PX_PER_UNIT)
  const scaleFactor = w * 40 / pxWidth
  const [files, setFiles] = useState([])
  const [expanded, setExpanded] = useState(() => new Set(['']))
  const [selected, setSelected] = useState(null)
  const [text, setText] = useState('')
  const [savedText, setSavedText] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const textareaRef = useRef(null)
  const dirty = text !== savedText
  const hasDocumentTools = /\.(md|mdx|markdown|txt)$/i.test(selected?.path || '')

  const refreshFiles = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`/api/editor/${id}/files`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Dosya listesi alınamadı')
      setFiles(data.files || [])
      setNotice(data.root || 'oda proje klasörü')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { refreshFiles() }, [refreshFiles])

  const saveFile = useCallback(async (file = selected, content = text) => {
    if (!file || !file.editable) return false
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/editor/${id}/file?path=${encodeURIComponent(file.path)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: content,
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Dosya kaydedilemedi')
      setSavedText(content)
      setNotice('Kaydedildi')
      return true
    } catch (err) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }, [id, selected, text])

  const openFile = async (file) => {
    if (selected?.path === file.path) return
    if (dirty && !(await saveFile())) return
    if (!file.editable) {
      setSelected(file)
      setText('')
      setSavedText('')
      setError('Bu dosya metin olarak düzenlenemiyor.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`/api/editor/${id}/file?path=${encodeURIComponent(file.path)}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Dosya açılamadı')
      setSelected(file)
      setText(data.content)
      setSavedText(data.content)
      setNotice(file.path)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const applyFormat = (format) => {
    const input = textareaRef.current
    if (!input || !selected?.editable) return
    const start = input.selectionStart
    const end = input.selectionEnd
    const result = format === 'bold' || format === 'italic'
      ? toggleInline(text, start, end, format)
      : format === 'code'
        ? insertCodeBlock(text, start, end)
        : toggleLines(text, start, end, format)
    setText(result.text)
    requestAnimationFrame(() => {
      input.focus()
      input.setSelectionRange(result.start, result.end)
    })
  }

  const applyPaste = async () => {
    const input = textareaRef.current
    if (!input) return
    try {
      const pasted = await navigator.clipboard.readText()
      const start = input.selectionStart
      const end = input.selectionEnd
      const next = text.slice(0, start) + pasted + text.slice(end)
      setText(next)
      requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + pasted.length, start + pasted.length) })
    } catch { setError('Panoya erişim izni verilemedi.') }
  }

  const childrenOf = useMemo(() => {
    const map = new Map()
    for (const file of files) {
      const parent = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''
      if (!map.has(parent)) map.set(parent, [])
      map.get(parent).push(file)
    }
    for (const entries of map.values()) entries.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1)
    return map
  }, [files])

  const renderTree = (parent = '', depth = 0) => (childrenOf.get(parent) || []).map(file => (
    <div key={file.path}>
      <button type="button" onClick={() => {
        if (file.type === 'directory') setExpanded(current => {
          const next = new Set(current)
          next.has(file.path) ? next.delete(file.path) : next.add(file.path)
          return next
        })
        else openFile(file)
      }} style={{
        width: '100%', minHeight: 32, display: 'flex', alignItems: 'center', gap: 7,
        padding: `4px 8px 4px ${12 + depth * 18}px`, border: 0, textAlign: 'left',
        color: selected?.path === file.path ? '#eaf2ff' : file.type === 'directory' ? '#b7c4d6' : '#9eacbf',
        background: selected?.path === file.path ? '#26364b' : 'transparent', cursor: 'pointer',
        font: '400 17px ui-monospace, SFMono-Regular, monospace',
      }}>
        <span style={{ width: 16, color: file.type === 'directory' ? '#e9bd70' : '#7da5d6' }}>
          {file.type === 'directory' ? (expanded.has(file.path) ? '▾' : '▸') : file.editable ? '·' : '◦'}
        </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</span>
      </button>
      {file.type === 'directory' && expanded.has(file.path) && renderTree(file.path, depth + 1)}
    </div>
  ))

  return (
    <mesh position={[0, 0, 0.02]}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      <Html transform position={[0, 0, 0.01]} scale={scaleFactor} style={{ pointerEvents: 'none' }}>
        <div onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} style={{
          width: pxWidth, height: pxHeight, boxSizing: 'border-box', display: 'flex', overflow: 'hidden',
          background: '#0b111a', color: '#d8e0eb', border: '1px solid #2c394a', borderRadius: 10,
          fontFamily: 'system-ui, sans-serif', pointerEvents: 'auto',
        }}>
          <aside style={{ width: '38%', minWidth: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid #273344', background: '#0e151f' }}>
            <header style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', padding: '0 14px', borderBottom: '1px solid #273344', color: '#bdc9d9', font: '700 18px system-ui, sans-serif', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              Explorer
              <button type="button" title="Dosyaları yenile" onClick={refreshFiles} style={{ marginLeft: 'auto', border: 0, background: 'transparent', color: '#91a2b8', cursor: 'pointer', fontSize: 21 }}>↻</button>
            </header>
            <div style={{ padding: '11px 14px 7px', overflow: 'hidden', color: '#73839a', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: '600 15px ui-monospace, monospace' }}>ROOM-PROJECTS / ODA</div>
            <div style={{ flex: 1, overflow: 'auto', padding: '2px 0 10px' }}>
              {loading && files.length === 0 ? <div style={{ padding: 14, color: '#8090a5', fontSize: 17 }}>Dosyalar yükleniyor…</div>
                : files.length ? renderTree()
                  : <div style={{ padding: 14, color: '#8090a5', fontSize: 17 }}>Bu oda proje klasöründe henüz dosya yok.</div>}
            </div>
            <div style={{ padding: '8px 14px', borderTop: '1px solid #273344', color: '#64748b', font: '14px ui-monospace, monospace' }}>{files.filter(f => f.type === 'file').length} dosya</div>
          </aside>
          <section style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <header style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 14, padding: '0 14px', borderBottom: '1px solid #273344', background: '#111a26' }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: selected ? '#dce6f4' : '#8796a9', font: '16px ui-monospace, monospace' }}>{selected?.path || 'Bir dosya seç'}</span>
              {dirty && <span style={{ color: '#e6b566', font: '14px system-ui, sans-serif' }}>Kaydedilmedi</span>}
              <button type="button" onClick={() => saveFile()} disabled={!selected?.editable || !dirty || saving} style={{
                border: '1px solid #317b72', borderRadius: 5, padding: '5px 12px', color: '#081b19',
                background: !selected?.editable || !dirty || saving ? '#52616b' : '#5eead4',
                cursor: !selected?.editable || !dirty || saving ? 'default' : 'pointer', font: '700 15px system-ui, sans-serif',
              }}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </header>
            <div style={{ height: 42, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '0 12px', borderBottom: '1px solid #273344', background: '#0e151f' }}>
              <ToolButton title="Biçimli yapıştır" onClick={applyPaste}>▣</ToolButton>
              {hasDocumentTools && <>
                <span style={{ width: 1, height: 22, background: '#344255', margin: '0 3px' }} />
                <ToolButton title="Başlık" onClick={() => applyFormat('heading')}>H</ToolButton>
                <ToolButton title="Kalın" onClick={() => applyFormat('bold')}><b>B</b></ToolButton>
                <ToolButton title="İtalik" onClick={() => applyFormat('italic')}><i>I</i></ToolButton>
                <ToolButton title="Madde listesi" onClick={() => applyFormat('bullet')}>☷</ToolButton>
                <ToolButton title="Görev kutusu" onClick={() => applyFormat('task')}>☑</ToolButton>
                <ToolButton title="Kod bloğu" onClick={() => applyFormat('code')}>{'{ }'}</ToolButton>
              </>}
              <span style={{ marginLeft: 'auto', color: '#74849a', font: '14px ui-monospace, monospace' }}>{notice}</span>
            </div>
            {selected?.editable ? (
              <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden', background: '#0b111a' }}>
                <div aria-hidden="true" style={{ width: 46, flexShrink: 0, overflow: 'hidden', padding: '15px 9px 15px 0', textAlign: 'right', color: '#526176', background: '#0e151f', font: '16px/1.55 ui-monospace, monospace', userSelect: 'none' }}>
                  {Array.from({ length: Math.max(1, text.split('\n').length) }, (_, i) => <div key={i}>{i + 1}</div>)}
                </div>
                <textarea
                  ref={textareaRef} value={text} onChange={e => setText(e.target.value)} spellCheck={false}
                  onKeyDown={e => { e.stopPropagation(); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile() } }}
                  style={{ flex: 1, minWidth: 0, height: '100%', resize: 'none', outline: 'none', border: 0, padding: '15px 18px', color: '#d6deeb', background: 'transparent', font: '16px/1.55 ui-monospace, SFMono-Regular, monospace', tabSize: 2 }}
                />
              </div>
            ) : (
              <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: 24, color: error ? '#fca5a5' : '#7f8ea3', textAlign: 'center', font: '17px/1.5 system-ui, sans-serif' }}>
                {error || 'Düzenlemek için soldan bir dosya seç.'}
              </div>
            )}
            {error && <div style={{ flexShrink: 0, padding: '6px 14px', borderTop: '1px solid #5f3037', color: '#fda4af', background: '#25141a', font: '14px system-ui, sans-serif' }}>{error}</div>}
          </section>
        </div>
      </Html>
    </mesh>
  )
}
