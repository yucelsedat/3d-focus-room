import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore'
import { STICKY_COLORS, STICKY_DEFAULT_COLOR, stickyInk } from './stickyNote'
import { useSpeechToText } from '../hooks/useSpeechToText'
import { loadRoom } from '../utils/loadRoom'
import { pasteRichTextAsMarkdown } from '../utils/richTextToMarkdown'
import { mdTileWidth, MD_PX_PER_UNIT, MD_COL_PX_W } from '../utils/markdownRender'
import { ROOMENV_COLS } from '../utils/roomEnv'
import { NotebookShelfMenu } from './canvas/NotebookShelf'
import { parseDefterTile } from './notebook/defterTile'
import { dropReleasedBooks, ensureLibrary, inLibrary, useLibrary } from './notebook/libraryShelf'
import { getNotebookReferences } from '../pages/library/api.js'
import { promoteLibraryBook } from './notebook/libraryForm'
import EffortPicker from './EffortPicker'
import ModelOptions from './ModelOptions'
import { DEFAULT_MODEL, normalizeModel } from '../utils/models'

const micPulseStyle = `@keyframes micPulse { 0%,100%{opacity:1} 50%{opacity:0.35} }`

function MicButton({ listening, onToggle, supported }) {
  if (!supported) return null
  return (
    <>
      <style>{micPulseStyle}</style>
      <button
        type="button"
        onClick={onToggle}
        title={listening ? 'Kaydı durdur' : 'Sesle yaz'}
        style={{
          background: listening ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.06)',
          border: `1px solid ${listening ? '#ef4444' : '#333'}`,
          borderRadius: '6px',
          padding: '2px 8px',
          cursor: 'pointer',
          fontSize: '13px',
          color: listening ? '#ef4444' : '#666',
          transition: 'all 0.2s',
          animation: listening ? 'micPulse 1.2s ease-in-out infinite' : 'none',
          lineHeight: 1,
        }}
      >
        🎤
      </button>
    </>
  )
}

export function EditModal() {
  const navigate = useNavigate()
  const { activeModal, selectedTile, worldMedia, closeModal, addMedia, removeMedia, modalEdit, modalKind, applyLoopSpecEdit } = useStore()
  // Düzenleme modu: başlatılmamış LoopFlow tile'ının ayarlarını PATCH ile güncelle (yeni media eklemez)
  const loopEditMode = modalEdit?.type === 'roomsession-loop'
  const [activeTab, setActiveTab] = useState('image')
  const [url, setUrl] = useState('')
  const [file, setFile] = useState(null)
  const [width, setWidth] = useState(1)
  const [height, setHeight] = useState(1)
  const [loading, setLoading] = useState(false)
  const [loadingStep, setLoadingStep] = useState('')
  const [naturalRatio, setNaturalRatio] = useState(null) // ratio = width / height
  const [markdownContent, setMarkdownContent] = useState('')
  const [canvasBg, setCanvasBg]       = useState('#1a1a2e')
  const [headerBg, setHeaderBg]       = useState('#1a1a2e')
  const [headerColor, setHeaderColor] = useState('#ffffff')
  const [stickyColor, setStickyColor] = useState(STICKY_DEFAULT_COLOR)
  const [editingId, setEditingId] = useState(null)
  const [editingContent, setEditingContent] = useState('')
  const [copiedId, setCopiedId] = useState(null)
  const [pastePreview, setPastePreview] = useState(null)
  // Tile panosu store'da: /canvas sayfasında kopyalanan canvas da burada yapıştırılır
  const clonedMedia    = useStore(s => s.tileClipboard)
  const setClonedMedia = useStore(s => s.setTileClipboard)
  const [syncGroupView, setSyncGroupView] = useState(null) // { id, members } — açık senkron grup listesi
  const [sessionModel, setSessionModel]   = useState(DEFAULT_MODEL)
  const [sessionEffort, setSessionEffort] = useState('normal')
  const [sessionPermMode, setSessionPermMode] = useState('bypassPermissions')
  // LoopFlow (yalnızca roomsession tile): Trigger + Verifiable Goal + Subagent
  const [loopOn, setLoopOn] = useState(false)
  const [loopGoal, setLoopGoal] = useState('')
  const [loopSubagents, setLoopSubagents] = useState('')
  const [loopMaxIter, setLoopMaxIter] = useState(8)
  const [bluprintSkill, setBluprintSkill] = useState('reconstruct')
  const [bluprintScopeOn, setBluprintScopeOn] = useState(false)
  const [bluprintScope, setBluprintScope] = useState('')
  const [bluprintSkills, setBluprintSkills] = useState([
    { id: 'reconstruct', label: 'reconstruct — kurulabilir PRD/kit', installed: true },
    { id: 'codebase-analysis', label: 'codebase-analysis — doğrulanmış teknik doküman', installed: true },
    { id: 'repo-insight', label: 'repo-insight — neden böyle tasarlanmış (best-effort)', installed: true },
  ])
  const [slideFilePath, setSlideFilePath] = useState('')
  const speech1 = useSpeechToText()
  const speech2 = useSpeechToText()

  // LoopFlow düzenleme modu: modal mevcut değerlerle önden dolu açılır
  useEffect(() => {
    if (!loopEditMode) return
    setActiveTab('roomsession')
    setLoopOn(!!modalEdit.loop)
    setLoopGoal(modalEdit.loop?.goal || '')
    setLoopSubagents(modalEdit.loop?.subagents || '')
    setLoopMaxIter(modalEdit.loop?.maxIterations || 8)
    if (modalEdit.model) setSessionModel(normalizeModel(modalEdit.model))
    if (modalEdit.effort) setSessionEffort(modalEdit.effort)
    if (modalEdit.permissionMode) setSessionPermMode(modalEdit.permissionMode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalEdit])

  // bluprint tab açılınca kurulu skill listesini getir
  useEffect(() => {
    if (activeTab !== 'bluprint') return
    fetch('/api/bluprint/skills')
      .then(r => r.json())
      .then(d => { if (Array.isArray(d.skills) && d.skills.length) setBluprintSkills(d.skills) })
      .catch(() => {})
  }, [activeTab])

  // Proje ortamı durumu (R modalı): Oda Projesi ortam onaylanmadan oluşturulamaz
  // (sunucu 409 ENV_REQUIRED) — burada önceden gösterilir. MultiAgent artık Proje
  // Ortamı tile'ının sütunu; kapısı orada.
  const [roomEnvStatus, setRoomEnvStatus] = useState(null)
  useEffect(() => {
    if (!activeModal || modalKind !== 'agents') return
    fetch('/api/roomenv-status')
      .then(r => r.json())
      .then(setRoomEnvStatus)
      .catch(() => setRoomEnvStatus(null))
  }, [activeModal, modalKind])
  const envBlocked = activeTab === 'roomsession' && !loopEditMode && roomEnvStatus && !roomEnvStatus.ready

  // Markdown: h=5 sabit, içerik tile ile aynı düzende ölçülüp kaç sütun gerektiği hesaplanır → w=nCols*4 (4 geniş × 5 yüksek sütun)
  const MD_H = 5                                  // sabit 3D yükseklik
  const MD_COL_W = MD_COL_PX_W / MD_PX_PER_UNIT   // = 640/160 = 4 birim/sütun
  // Defter tile: metin tile'ının bir sütunu kadar (4 geniş × 5 yüksek)
  const DEFTER_W = MD_COL_W
  const DEFTER_H = MD_H
  // Agent Setups tile: metin tile sütunlarıyla aynı ölçü, ROOMENV_COLS sütun yan yana
  const ROOMENV_W = MD_COL_W * ROOMENV_COLS
  const ROOMENV_H = MD_H

  // Sekmeler iki modala ayrılır: E → medya, R → ajanlar (kodlama / proje tile'ları).
  // size: sekmeye geçince önerilen tile boyutu (yoksa boyut korunur).
  const TABS = [
    { id: 'image',       kind: 'media',  label: '🖼 Resim' },
    { id: 'video',       kind: 'media',  label: '🎬 Video' },
    { id: 'youtube',     kind: 'media',  label: '▶️ YouTube' },
    { id: 'markdown',    kind: 'media',  label: '📝 Metin' },
    { id: 'embed',       kind: 'media',  label: '🌐 Site' },
    { id: 'canvas',      kind: 'media',  label: '🎨 Canvas',      size: [10, 5] },
    { id: 'header',      kind: 'media',  label: '🔤 Başlık',      size: [4, 1] },
    { id: 'sticky',      kind: 'media',  label: '🗒 Sticky Not',  size: [4, 4] },
    { id: 'defter',      kind: 'media',  label: '📒 Defter',      size: [DEFTER_W, DEFTER_H] },
    // Agent Setups: metin tile'ı gibi 4 birimlik sütunlar (fikir · talimat · kural · ajan · MCP ·
    // skill · hook · MultiAgent). MultiAgent ayrı tile olarak eklenmez (eskiler çalışır).
    { id: 'roomenv',     kind: 'agents', label: '🧰 Agent Setups', size: [ROOMENV_W, ROOMENV_H] },
    { id: 'editor',      kind: 'agents', label: '📝 Editör',       size: [8, 5] },
    { id: 'session',     kind: 'agents', label: '🤖 Session',     size: [6, 4] },
    { id: 'roomchat',    kind: 'agents', label: '🧠 RoomChat',    size: [6, 4] },
    { id: 'roomsession', kind: 'agents', label: '💬 RoomProject', size: [6, 4] },
    { id: 'projectview', kind: 'agents', label: '🖥 ProjectView', size: [3, 1] },
    { id: 'bluprint',    kind: 'agents', label: '📐 Blueprint',   size: [6, 4] },
    { id: 'slide',       kind: 'agents', label: '🎯 Slayt',       size: [8.89, 5] },
  ]
  // 'multiagent': sekmesi kalktı ama odalardaki eski tile'lar R listesinde görünmeye devam etsin.
  const AGENT_TYPES = new Set([...TABS.filter(t => t.kind === 'agents').map(t => t.id), 'multiagent'])
  const kind = loopEditMode ? 'agents' : modalKind
  const visibleTabs = TABS.filter(t => t.kind === kind)
  const selectTab = (t) => {
    setActiveTab(t.id)
    if (t.size) { setWidth(t.size[0]); setHeight(t.size[1]) }
  }

  // Modal açılınca sekme bu modalın türüne ait değilse türün ilk sekmesine geç
  // (ör. son kez R'de Session seçiliydi, şimdi E ile açıldı → Resim).
  useEffect(() => {
    if (!activeModal || loopEditMode) return
    if (!visibleTabs.some(t => t.id === activeTab)) selectTab(visibleTabs[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeModal, modalKind])

  useEffect(() => {
    if (activeTab !== 'markdown') return
    if (!markdownContent.trim()) {
      setHeight(MD_H)
      setWidth(MD_COL_W)
      return
    }
    setHeight(MD_H)
    setWidth(mdTileWidth(markdownContent, MD_H))
  }, [markdownContent, activeTab])

  // Yalnızca bu modalın türüne ait tile'lar listelenir (E: medya, R: ajanlar)
  const tileMedia = selectedTile ? worldMedia.filter(
    (m) => String(m.tileId) === String(selectedTile.id) && AGENT_TYPES.has(m.type) === (kind === 'agents')
  ) : []

  // Defter tile'ının defteri (kitaplık listesinden): adı ve odaya özgü olup olmadığı
  const libById = useLibrary(st => st.byId)
  const hasDefter = tileMedia.some(m => m.type === 'defter')
  useEffect(() => { if (hasDefter) ensureLibrary() }, [hasDefter])
  const defterBook = (m) => {
    if (m.type !== 'defter') return null
    const id = parseDefterTile(m.content)
    return id === null ? null : { id, book: libById[id] ?? null }
  }
  const [promotingId, setPromotingId] = useState(null)
  // Odaya özgü defteri kitaplığa al: kapak / ad / kategori formu açılır (oda defteri formsuz
  // oluşturuldu); kaydedilince defter rafa geçer, tile aynen kalır. Vazgeçilirse oda defteri kalır.
  const promoteDefter = async (bookId) => {
    if (promotingId) return
    setPromotingId(bookId)
    try {
      await promoteLibraryBook(bookId)
    } finally {
      setPromotingId(null)
    }
  }

  React.useEffect(() => {
    const probeAspectRatio = (sourceUrl, type) => {
      if (type === 'youtube' || type === 'embed') {
        setNaturalRatio(16/9)
        setHeight(5)
        setWidth(Number((5 * 16/9).toFixed(2)))
        return
      }
      if (!sourceUrl) return
      if (type === 'video') {
         const vid = document.createElement('video')
         vid.onloadedmetadata = () => {
           if (vid.videoWidth) {
             const ratio = vid.videoWidth / vid.videoHeight
             setNaturalRatio(ratio)
             setHeight(5)
             setWidth(Number((5 * ratio).toFixed(2)))
           }
         }
         vid.src = sourceUrl
      } else {
         const img = new Image()
         img.onload = () => {
           if (img.width) {
             const ratio = img.width / img.height
             setNaturalRatio(ratio)
             setHeight(5)
             setWidth(Number((5 * ratio).toFixed(2)))
           }
         }
         img.src = sourceUrl
      }
    }

    if (file) {
      const objectUrl = URL.createObjectURL(file)
      probeAspectRatio(objectUrl, activeTab)
      return () => URL.revokeObjectURL(objectUrl)
    } else if (activeTab === 'youtube' || activeTab === 'embed') {
      probeAspectRatio(url, activeTab)
    } else if (url && url.length > 5 && url.startsWith('http')) {
      probeAspectRatio(url, activeTab)
    } else {
      setNaturalRatio(null)
    }
  }, [file, url, activeTab])

  const handleFileChange = (e) => {
    const f = e.target.files[0] || null
    setFile(f)
    if (f) { setUrl(''); setPastePreview(null) }
  }

  const handlePasteZone = (e) => {
    const items = Array.from(e.clipboardData?.items || [])
    const imgItem = items.find(i => i.type.startsWith('image/'))
    if (!imgItem) return
    e.preventDefault()
    const blob = imgItem.getAsFile()
    const previewUrl = URL.createObjectURL(blob)
    setFile(blob)
    setUrl('')
    setPastePreview(previewUrl)
  }

  const handleWidthChange = (val) => {
    setWidth(val)
    const w = parseFloat(val)
    if (!isNaN(w) && w > 0 && naturalRatio) {
      setHeight(Number((w / naturalRatio).toFixed(2)))
    }
  }

  const handleHeightChange = (val) => {
    setHeight(val)
    const h = parseFloat(val)
    if (!isNaN(h) && h > 0 && naturalRatio) {
      setWidth(Number((h * naturalRatio).toFixed(2)))
    }
  }

  // Kopyala/Kes butonları için medya tip etiketleri
  const mediaTypeLabel = { image: 'Resim', video: 'Video', youtube: 'YouTube', embed: 'Embed', markdown: 'Metin', canvas: 'Canvas', header: 'Başlık', sticky: 'Sticky Not', session: 'AI Session', roomchat: 'Oda Sohbeti', roomsession: 'Oda Projesi', projectview: 'ProjectView', bluprint: 'Blueprint', defter: 'Defter', editor: 'Editör' }

  // Defter sekmesi: kitaplıktan seçilen (ya da yeni oluşturulan) defter duvara metin tile
  // boyutunda (4 × 5) basılır. Tile yalnızca referans tutar: { notebook: 'lib:<id>' }.
  const addDefterTile = async (meta) => {
    if (!meta?.key || !selectedTile || loading) return
    setLoading(true)
    setLoadingStep('saving')
    try {
      const r = await fetch('/api/defter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tileId: selectedTile.id,
          notebook: meta.key,
          width: DEFTER_W,
          height: DEFTER_H,
          position: JSON.stringify(selectedTile.position),
          rotation: JSON.stringify(selectedTile.rotation),
        })
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Defter eklenemedi')
      addMedia(d)
      closeModal()
    } catch (err) {
      alert(err.message)
    } finally {
      setLoading(false)
      setLoadingStep('')
    }
  }

  const handlePaste = async () => {
    if (!clonedMedia || !selectedTile) return
    setLoading(true)
    setLoadingStep('saving')
    try {
      const r = await fetch('/api/media/clone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: clonedMedia.id,
          tileId: selectedTile.id,
          position: JSON.stringify(selectedTile.position),
          rotation: JSON.stringify(selectedTile.rotation),
          // Kes → 'move': kaynak senkronsa bağ korunur, değilse sunucu normal kopya gibi davranır
          mode: clonedMedia.mode === 'cut' ? 'move' : clonedMedia.mode === 'sync' ? 'sync' : 'copy',
        }),
      })
      const { source, ...d } = await r.json()
      if (!r.ok) {
        if (r.status === 404) setClonedMedia(null)   // kaynak silinmiş: panoda bayat kayıt bırakma
        throw new Error(d.error || 'Yapıştırılamadı')
      }
      addMedia(d)
      // Sync-kopya: kaynak artık senkron (aynı odadaysa border/sayı hemen güncellensin)
      if (source) useStore.getState().updateMedia(source)
      // Kes modunda: klon başarılı olunca kaynağı sil (taşıma)
      if (clonedMedia.mode === 'cut') {
        const del = await fetch(`/api/media/${clonedMedia.id}`, { method: 'DELETE' }).then(r => r.json()).catch(() => ({}))
        removeMedia(clonedMedia.id)
        applySyncSiblings(del.siblings)
        dropReleasedBooks(del.releasedBooks)
      }
      if (clonedMedia.mode === 'sync') applySyncSiblings(await fetchSyncSiblings(d))
      setClonedMedia(null)
      closeModal()
    } catch (err) {
      alert(err.message)
    } finally {
      setLoading(false)
      setLoadingStep('')
    }
  }

  const handleApply = async () => {
    if (activeTab === 'sticky') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/sticky', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            color: stickyColor,
            text: '',
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
          })
        })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || 'Sticky not oluşturulamadı')
        addMedia(d)
        closeModal()
        setWidth(4)
        setHeight(4)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'header') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/header', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            bg: headerBg,
            color: headerColor,
            text: '',
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Başlık oluşturulamadı')
        addMedia(d)
        closeModal()
        setHeaderBg('#1a1a2e')
        setHeaderColor('#ffffff')
        setWidth(4)
        setHeight(1)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'session') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
            model: sessionModel,
            effort: sessionEffort,
            permissionMode: sessionPermMode,
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Session oluşturulamadı')
        addMedia(d)
        closeModal()
        setWidth(6)
        setHeight(4)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'defter') {
      // Defter, listeden seçilince (ya da oluşturulunca) hemen duvara eklenir (addDefterTile)
      alert('Listeden bir defter seç ya da aradığın adla yeni defter oluştur.')
      return
    }

    if (activeTab === 'roomchat') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/roomchat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
            model: sessionModel,
            effort: sessionEffort,
            permissionMode: sessionPermMode,
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Oda sohbeti oluşturulamadı')
        addMedia(d)
        closeModal()
        setWidth(6)
        setHeight(4)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'roomenv') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/roomenv', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Agent Setups tile oluşturulamadı')
        addMedia(d)
        closeModal()
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'editor') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const body = new FormData()
        body.append('tileId', selectedTile.id)
        body.append('type', 'editor')
        body.append('width', width)
        body.append('height', height)
        body.append('position', JSON.stringify(selectedTile.position))
        body.append('rotation', JSON.stringify(selectedTile.rotation))
        const response = await fetch('/api/upload', { method: 'POST', body })
        const media = await response.json()
        if (!response.ok) throw new Error(media.error || 'Editör tile oluşturulamadı')
        addMedia(media)
        closeModal()
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'roomsession' && loopEditMode) {
      // Düzenleme modu: yeni tile ekleme, mevcut tile'ın ayarlarını güncelle
      setLoading(true)
      setLoadingStep('saving')
      try {
        const loop = (loopOn && loopGoal.trim())
          ? { goal: loopGoal.trim(), trigger: 'manual', subagents: loopSubagents.trim(), maxIterations: Math.max(1, Math.min(50, parseInt(loopMaxIter, 10) || 8)) }
          : null
        const r = await fetch(`/api/roomsession/${modalEdit.mediaId}/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loop, model: sessionModel, effort: sessionEffort, permissionMode: sessionPermMode }),
        })
        if (!r.ok) {
          const d = await r.json().catch(() => ({}))
          throw new Error(d.error || 'Loop ayarları güncellenemedi')
        }
        applyLoopSpecEdit(modalEdit.mediaId, loop)
        closeModal()
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'roomsession') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/roomsession', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
            model: sessionModel,
            effort: sessionEffort,
            permissionMode: sessionPermMode,
            // LoopFlow yeni tile'da yok (sohbet rolü); eski tile'lar düzenleme kipinde korunur.
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Oda projesi oluşturulamadı')
        addMedia(d)
        closeModal()
        setWidth(6)
        setHeight(4)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'projectview') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/projectview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'ProjectView tile oluşturulamadı')
        addMedia(d)
        closeModal()
        setWidth(3)
        setHeight(1)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'bluprint') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/bluprint', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
            model: sessionModel,
            effort: sessionEffort,
            permissionMode: sessionPermMode,
            skill: bluprintSkill,
            scope: bluprintScopeOn ? bluprintScope.trim() : '',
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Blueprint oluşturulamadı')
        addMedia(d)
        closeModal()
        setWidth(6)
        setHeight(4)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'canvas') {
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/canvas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            width,
            height,
            bg: canvasBg,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Canvas oluşturulamadı')
        addMedia(d)
        closeModal()
        setCanvasBg('#1a1a2e')
        setWidth(10)
        setHeight(5)
      } catch (err) {
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'markdown') {
      if (!markdownContent.trim()) {
        alert('Lütfen metin girin.')
        return
      }
      setLoading(true)
      setLoadingStep('saving')
      try {
        const r = await fetch('/api/add-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            content: markdownContent,
            width,
            height,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation)
          })
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Kayıt hatası')
        addMedia(d)
        closeModal()
        setMarkdownContent('')
        setWidth(1)
        setHeight(1)
      } catch (err) {
        console.error(err)
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (activeTab === 'slide') {
      if (!slideFilePath.trim()) {
        alert('Lütfen bir HTML dosya yolu girin.')
        return
      }
      setLoading(true)
      setLoadingStep('saving')
      // YouTube tile oranı (16:9)
      const slideW = Number((5 * 16 / 9).toFixed(2)) // 8.89
      const slideH = 5
      try {
        // Yerel HTML dosyasını (html-slides skill çıktısı) public/uploads/slides/
        // altına kopyalayıp slayt tile olarak ekle.
        const r = await fetch('/api/slide-from-path', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tileId: selectedTile.id,
            filePath: slideFilePath.trim(),
            width: slideW,
            height: slideH,
            position: JSON.stringify(selectedTile.position),
            rotation: JSON.stringify(selectedTile.rotation),
          }),
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Slayt dosyası alınamadı')
        addMedia(d)
        closeModal()
        setSlideFilePath('')
        setWidth(slideW)
        setHeight(slideH)
      } catch (err) {
        console.error(err)
        alert(err.message)
      } finally {
        setLoading(false)
        setLoadingStep('')
      }
      return
    }

    if (!file && !url.trim()) {
      alert('Lütfen bir dosya seçin veya URL girin.')
      return
    }

    setLoading(true)
    setLoadingStep(file ? 'saving' : 'downloading')

    try {
      let resolvedUrl = url.trim()
      let resolvedType = activeTab

      if (resolvedType === 'youtube') {
        let src = resolvedUrl;
        const iframeMatch = resolvedUrl.match(/<iframe.*?src=["'](.*?)["']/i);
        if (iframeMatch) src = iframeMatch[1];
        
        try {
          const u = new URL(src);
          if (u.hostname.includes('youtube.com') && u.searchParams.has('v')) {
            src = `https://www.youtube.com/embed/${u.searchParams.get('v')}`;
          } else if (u.hostname.includes('youtu.be')) {
            src = `https://www.youtube.com/embed/${u.pathname.slice(1)}`;
          }
        } catch (e) {}
        resolvedUrl = src;
      }

      // Download external URL server-side to avoid CORS
      if (!file && resolvedUrl && resolvedType !== 'youtube' && resolvedType !== 'embed') {
        const r = await fetch('/api/fetch-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: resolvedUrl }),
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'URL indirilemedi')
        resolvedUrl = d.localUrl
        resolvedType = d.type
        setLoadingStep('saving')
      }

      const body = new FormData()
      body.append('tileId', selectedTile.id)
      body.append('type', resolvedType)
      body.append('width', width)
      body.append('height', height)
      body.append('position', JSON.stringify(selectedTile.position))
      body.append('rotation', JSON.stringify(selectedTile.rotation))
      if (file) {
        body.append('file', file)
      } else {
        body.append('url', resolvedUrl)
      }

      const r = await fetch('/api/upload', { method: 'POST', body })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Yükleme hatası')

      addMedia(d)
      closeModal()
      setUrl('')
      setFile(null)
      setWidth(1)
      setHeight(1)
    } catch (err) {
      console.error(err)
      alert(err.message)
    } finally {
      setLoading(false)
      setLoadingStep('')
    }
  }

  // Aynı odadaki senkron kardeşlerin syncCount/syncGroupId'sini store'a yansıt (store'da olmayanlar no-op)
  const applySyncSiblings = (list) => list?.forEach(m => useStore.getState().updateMedia(m))

  // Yapıştırma sonrası: aynı odadaki grup üyelerinin sayısını tazele
  const fetchSyncSiblings = async (media) => {
    if (!media?.syncGroupId) return []
    const all = await fetch('/api/media').then(r => r.json()).catch(() => [])
    return all.filter(m => m.syncGroupId === media.syncGroupId)
  }

  const handleUnsync = async (id) => {
    try {
      const r = await fetch(`/api/media/${id}/unsync`, { method: 'POST' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Sunucu hatası')
      useStore.getState().updateMedia(d.media)
      applySyncSiblings(d.siblings)
      setSyncGroupView(null)
    } catch (err) {
      alert('Senkron kaldırılamadı: ' + err.message)
    }
  }

  const handleUnsyncAll = async (m) => {
    if (!confirm(`Bu senkron grubun ${m.syncCount || ''} kopyasının tümü bağımsız hale gelecek. Emin misin?`)) return
    try {
      const r = await fetch(`/api/media/${m.id}/unsync-all`, { method: 'POST' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Sunucu hatası')
      applySyncSiblings(d.members)
      setSyncGroupView(null)
    } catch (err) {
      alert('Grup dağıtılamadı: ' + err.message)
    }
  }

  const toggleSyncGroup = async (id) => {
    if (syncGroupView?.id === id) return setSyncGroupView(null)
    try {
      const d = await fetch(`/api/media/${id}/sync-group`).then(r => r.json())
      setSyncGroupView({ id, members: d.members || [] })
    } catch {
      setSyncGroupView(null)
    }
  }

  const goToRoom = (roomId, roomName) => {
    closeModal()
    document.querySelector('canvas')?.requestPointerLock()
    loadRoom(roomId, roomName).catch(err => console.error('[EditModal] loadRoom error:', err))
  }

  // Odaya özgü defterin son tile'ı silinecekse ve defterde yazı varsa önce sorulur (defter de
  // içindekilerle silinir). Referans sayılamazsa da sorulur — emin olmadan sessizce silinmesin.
  const confirmRoomDefterDelete = async (m) => {
    const ref = defterBook(m)
    if (!ref?.book || inLibrary(ref.book)) return true
    const info = await getNotebookReferences(ref.id).catch(() => null)
    if (info && (info.references > 1 || !info.written)) return true
    return confirm(
      `“${ref.book.title}” bu odaya özgü bir defter.\n\n` +
      `Tile'ı kaldırınca defter de içindekilerle birlikte kalıcı olarak silinir. ` +
      `Saklamak istersen önce “Kitaplığa ekle”yi kullan.\n\nSilinsin mi?`
    )
  }

  const handleDelete = async (id) => {
    try {
      const m = worldMedia.find(x => x.id === id)
      if (m && !(await confirmRoomDefterDelete(m))) return
      const r = await fetch(`/api/media/${id}`, { method: 'DELETE' })
      if (!r.ok) throw new Error('Sunucu hatası')
      const d = await r.json().catch(() => ({}))
      removeMedia(id)
      applySyncSiblings(d.siblings)
      dropReleasedBooks(d.releasedBooks)
    } catch (err) {
      console.error(err)
      alert('Silme hatası!')
    }
  }

  const handleSaveContent = async (id) => {
    try {
      // Metin uzadıysa tile da kolon kolon genişler (yalnız büyür; elle verilen genişlik küçültülmez)
      const m = worldMedia.find(x => x.id === id)
      const neededW = m?.type === 'markdown' ? mdTileWidth(editingContent, m.height) : 0
      const r = await fetch(`/api/media/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(neededW > m?.width ? { content: editingContent, width: neededW } : { content: editingContent })
      })
      if (!r.ok) throw new Error('Güncelleme başarısız')
      const updated = await r.json()
      useStore.getState().updateMedia(updated)
      setEditingId(null)
    } catch (err) {
      console.error(err)
      alert(err.message)
    }
  }

  const handleUpdateSize = async (id, newWidth, newHeight) => {
    try {
      const r = await fetch(`/api/media/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ width: newWidth, height: newHeight })
      })
      if (!r.ok) throw new Error('Güncelleme başarısız')
      const updatedItem = await r.json()
      useStore.getState().updateMedia(updatedItem)
    } catch (err) {
      console.error(err)
      alert(err.message)
    }
  }

  const handleCopyImage = async (m) => {
    try {
      const res = await fetch(m.url)
      const blob = await res.blob()
      if (['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) {
        await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
      } else {
        const img = new Image()
        const objUrl = URL.createObjectURL(blob)
        await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = objUrl })
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth; canvas.height = img.naturalHeight
        canvas.getContext('2d').drawImage(img, 0, 0)
        URL.revokeObjectURL(objUrl)
        const pngBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
      }
    } catch {
      navigator.clipboard.writeText(window.location.origin + m.url)
    }
    setCopiedId(m.id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const handleDownload = (m) => {
    if (m.type === 'markdown') {
      const blob = new Blob([m.content || ''], { type: 'text/markdown' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `metin-${m.id}.md`
      a.click()
      URL.revokeObjectURL(a.href)
    } else if (m.url) {
      const a = document.createElement('a')
      a.href = m.url
      a.download = m.url.split('/').pop()
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    }
  }

  const loadingLabel =
    loadingStep === 'downloading' ? '⬇ İndiriliyor...' : '💾 Kaydediliyor...'

  if (!activeModal || !selectedTile) return null

  return (
    <div style={s.overlay}>
      <div style={s.modal}>

        {/* Header */}
        <div style={s.header}>
          <div>
            <h2 style={s.title}>{loopEditMode ? '🔁 Loop Ayarlarını Düzenle' : kind === 'agents' ? '🤖 Ajanlar' : 'Grid Düzenle'}</h2>
            <span style={s.subtitle}>ID: {String(selectedTile.id)}{!loopEditMode && (kind === 'agents' ? ' · medya için E' : ' · ajanlar için R')}</span>
          </div>
          <button style={s.closeBtn} onClick={closeModal}>✕</button>
        </div>

        {/* Paste banner — her zaman görünür, tileMedia bağımsız */}
        {!loopEditMode && clonedMedia && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', margin: '0 0 8px 0', background: 'rgba(96,165,250,0.08)', border: '1px solid rgba(96,165,250,0.3)', borderRadius: 8 }}>
            <span style={{ fontSize: 13, color: '#93c5fd', flex: 1 }}>
              <b>{clonedMedia.label}</b> {clonedMedia.mode === 'cut' ? 'kesildi — bu duvara taşı' : clonedMedia.mode === 'sync' ? 'senkron kopyalandı — bu duvara senkron yapıştır' : 'kopyalandı — bu duvara yapıştır'}
            </span>
            <button
              style={{ padding: '5px 12px', background: '#2563eb', border: 'none', borderRadius: 6, color: '#fff', fontSize: 13, cursor: 'pointer', fontWeight: 600 }}
              onClick={handlePaste}
              disabled={loading}
            >
              {clonedMedia.mode === 'cut' ? 'Taşı' : clonedMedia.mode === 'sync' ? 'Senkron Yapıştır' : 'Yapıştır'}
            </button>
            <button
              style={{ background: 'none', border: 'none', color: '#60a5fa', fontSize: 16, cursor: 'pointer', padding: '0 4px' }}
              onClick={() => setClonedMedia(null)}
            >
              ✕
            </button>
          </div>
        )}

        {/* Existing media on this tile */}
        {!loopEditMode && tileMedia.length > 0 && (
          <div style={s.existingSection}>
            <p style={s.sectionLabel}>Bu tile'daki medyalar</p>
            {tileMedia.map((m) => (
              <div key={m.id} style={{ borderBottom: '1px solid #1e1e1e' }}>
                <div style={s.mediaItem}>
                  <div style={{ flex: 1, marginRight: '10px' }}>
                    <span style={s.mediaItemLabel}>
                      {m.type === 'video' ? '🎬' : m.type === 'youtube' ? '▶️' : m.type === 'markdown' ? '📝' : m.type === 'editor' ? '📝' : m.type === 'canvas' ? '🎨' : m.type === 'session' ? '🤖' : m.type === 'roomchat' ? '🧠' : m.type === 'roomsession' ? '🏗' : m.type === 'projectview' ? '🖥' : m.type === 'bluprint' ? '📐' : m.type === 'multiagent' ? '🤝' : m.type === 'roomenv' ? '🧰' : m.type === 'defter' ? '📒' : m.type === 'sticky' ? '🗒' : m.type === 'header' ? '🔤' : '🖼'}{' '}
                      {m.type === 'editor' ? 'Editör' : m.type === 'youtube' ? 'YouTube Video' : m.type === 'markdown' ? 'Metin' : m.type === 'canvas' ? 'Canvas' : m.type === 'session' ? 'AI Session' : m.type === 'roomchat' ? 'Oda Sohbeti' : m.type === 'roomsession' ? 'Oda Projesi' : m.type === 'projectview' ? 'ProjectView' : m.type === 'bluprint' ? 'Blueprint' : m.type === 'multiagent' ? 'MultiAgent' : m.type === 'roomenv' ? 'Agent Setups' : m.type === 'defter' ? (defterBook(m)?.book ? `Defter · ${defterBook(m).book.title}` : 'Defter') : m.type === 'sticky' ? 'Sticky Not' : m.type === 'header' ? 'Başlık' : (m.url || '').split('/').pop()}
                    </span>
                    {(() => {
                      const ref = defterBook(m)
                      if (!ref?.book) return null
                      const room = !inLibrary(ref.book)
                      return (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.16em', textTransform: 'uppercase', padding: '2px 7px', borderRadius: 999,
                            color: room ? '#e0b050' : '#8fb39a', border: `1px solid ${room ? 'rgba(224,176,80,0.45)' : 'rgba(143,179,154,0.4)'}` }}
                            title={room ? 'Kitaplıkta görünmez; tile duvardan kaldırılınca defter de silinir' : 'Kitaplığın rafında duruyor; tile silinse de kalır'}>
                            {room ? 'Oda defteri' : 'Kitaplıkta'}
                          </span>
                          {room && (
                            <button type="button" disabled={promotingId === ref.id} onClick={() => promoteDefter(ref.id)}
                              title="Kapağını, adını ve kategorisini seçip kitaplığa ekle: rafta da durur, tile silinince silinmez"
                              style={{ background: 'none', border: 0, padding: 0, cursor: promotingId === ref.id ? 'progress' : 'pointer',
                                color: '#e0b050', fontSize: 11, fontWeight: 200, textDecoration: 'underline', textUnderlineOffset: 3 }}>
                              {promotingId === ref.id ? 'kapak ayarlanıyor…' : '📚 Kitaplığa ekle'}
                            </button>
                          )}
                        </div>
                      )
                    })()}
                    <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
                      <label style={{ fontSize: '11px', color: '#888', display: 'flex', alignItems: 'center' }}>
                        G:
                        <input
                          type="number"
                          defaultValue={m.width}
                          step="0.1"
                          style={{ width: '45px', marginLeft: '4px', background: '#222', border: '1px solid #444', color: '#fff', borderRadius: '4px', fontSize: '11px', padding: '3px' }}
                          onBlur={e => handleUpdateSize(m.id, e.target.value, m.height)}
                        />
                      </label>
                      <label style={{ fontSize: '11px', color: '#888', display: 'flex', alignItems: 'center' }}>
                        Y:
                        <input
                          type="number"
                          defaultValue={m.height}
                          step="0.1"
                          style={{ width: '45px', marginLeft: '4px', background: '#222', border: '1px solid #444', color: '#fff', borderRadius: '4px', fontSize: '11px', padding: '3px' }}
                          onBlur={e => handleUpdateSize(m.id, m.width, e.target.value)}
                        />
                      </label>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexShrink: 0, alignItems: 'center' }}>
                    {m.type === 'image' && (
                      <>
                        <button
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px', color: copiedId === m.id ? '#4ade80' : '#888', fontSize: '14px', flexShrink: 0 }}
                          title="Resmi panoya kopyala"
                          onClick={() => handleCopyImage(m)}
                        >
                          {copiedId === m.id ? '✓' : '⧉'}
                        </button>
                        <button
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px', color: '#888', fontSize: '14px', flexShrink: 0 }}
                          title="Resmi indir"
                          onClick={() => handleDownload(m)}
                        >
                          ↓
                        </button>
                      </>
                    )}
                    {m.type === 'video' && (
                      <button
                        style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px', color: '#888', fontSize: '14px', flexShrink: 0 }}
                        title="Videoyu indir"
                        onClick={() => handleDownload(m)}
                      >
                        ↓
                      </button>
                    )}
                    {(m.type === 'youtube' || m.type === 'embed') && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#0d0d0d', border: '1px solid #2a2a2a', borderRadius: '6px', padding: '3px 8px', maxWidth: '200px' }}>
                        <span style={{ fontSize: '11px', color: '#666', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                          {m.url}
                        </span>
                        <button
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0', color: copiedId === m.id ? '#4ade80' : '#888', fontSize: '14px', flexShrink: 0 }}
                          title="Linki kopyala"
                          onClick={() => {
                            navigator.clipboard.writeText(m.url)
                            setCopiedId(m.id)
                            setTimeout(() => setCopiedId(null), 2000)
                          }}
                        >
                          {copiedId === m.id ? '✓' : '⧉'}
                        </button>
                      </div>
                    )}
                    {m.type === 'markdown' && (
                      <>
                        <button
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px', color: copiedId === m.id ? '#4ade80' : '#888', fontSize: '14px', flexShrink: 0 }}
                          title="Metni panoya kopyala"
                          onClick={() => {
                            navigator.clipboard.writeText(m.content || '')
                            setCopiedId(m.id)
                            setTimeout(() => setCopiedId(null), 2000)
                          }}
                        >
                          {copiedId === m.id ? '✓' : '⧉'}
                        </button>
                        <button
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px', color: '#888', fontSize: '14px', flexShrink: 0 }}
                          title="Metni indir"
                          onClick={() => handleDownload(m)}
                        >
                          ↓
                        </button>
                        <button
                          style={s.editBtn}
                          onClick={() => {
                            if (editingId === m.id) {
                              setEditingId(null)
                            } else {
                              setEditingId(m.id)
                              setEditingContent(m.content || '')
                            }
                          }}
                        >
                          {editingId === m.id ? 'Kapat' : 'Düzenle'}
                        </button>
                      </>
                    )}
                    {(() => {
                      const isActiveCopy = clonedMedia?.id === m.id && (clonedMedia?.mode ?? 'copy') === 'copy'
                      const isActiveCut = clonedMedia?.id === m.id && clonedMedia?.mode === 'cut'
                      return (
                        <>
                          <button
                            style={{ ...s.deleteBtn, background: isActiveCopy ? 'rgba(96,165,250,0.15)' : 'none', border: `1px solid ${isActiveCopy ? '#60a5fa' : '#333'}`, color: isActiveCopy ? '#60a5fa' : '#888' }}
                            title="Bu medyayı başka bir duvara kopyala"
                            onClick={() => {
                              setClonedMedia(isActiveCopy ? null : { id: m.id, type: m.type, label: mediaTypeLabel[m.type] || m.type, mode: 'copy' })
                            }}
                          >
                            {isActiveCopy ? '✓ Kopyalandı' : '⧉ Kopyala'}
                          </button>
                          <button
                            style={{ ...s.deleteBtn, background: isActiveCut ? 'rgba(245,158,11,0.15)' : 'none', border: `1px solid ${isActiveCut ? '#f59e0b' : '#333'}`, color: isActiveCut ? '#f59e0b' : '#888' }}
                            title="Bu medyayı başka bir duvara taşı"
                            onClick={() => {
                              setClonedMedia(isActiveCut ? null : { id: m.id, type: m.type, label: mediaTypeLabel[m.type] || m.type, mode: 'cut' })
                            }}
                          >
                            {isActiveCut ? '✓ Kesildi' : '✂ Kes'}
                          </button>
                          {m.type === 'canvas' && (() => {
                            const isActiveSync = clonedMedia?.id === m.id && clonedMedia?.mode === 'sync'
                            return (
                              <button
                                style={{ ...s.deleteBtn, background: isActiveSync ? 'rgba(239,68,68,0.15)' : 'none', border: `1px solid ${isActiveSync ? '#ef4444' : '#333'}`, color: isActiveSync ? '#ef4444' : '#888' }}
                                title="Senkron kopya: yapıştırılan canvas bununla ortak içerik kullanır"
                                onClick={() => {
                                  setClonedMedia(isActiveSync ? null : { id: m.id, type: m.type, label: mediaTypeLabel[m.type] || m.type, mode: 'sync' })
                                }}
                              >
                                {isActiveSync ? '✓ Sync-Kopyalandı' : '⇄ Sync-Kopyala'}
                              </button>
                            )
                          })()}
                        </>
                      )
                    })()}
                    <button style={s.deleteBtn} onClick={() => handleDelete(m.id)}>
                      Sil
                    </button>
                  </div>
                </div>

                {/* Senkron canvas: grup bilgisi, listesi ve bağı çözme */}
                {m.type === 'canvas' && m.syncGroupId && (
                  <div style={{ margin: '6px 0 2px', padding: '8px 10px', border: '1px solid rgba(239,68,68,0.35)', background: 'rgba(239,68,68,0.06)', borderRadius: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12, color: '#fca5a5', fontWeight: 800, letterSpacing: 1, flex: 1 }}>
                        SENKRON · {m.syncCount || '?'} kopya
                      </span>
                      <button style={{ ...s.deleteBtn, border: '1px solid #333', color: '#bbb' }} onClick={() => toggleSyncGroup(m.id)}>
                        {syncGroupView?.id === m.id ? 'Listeyi Gizle' : 'Kopyaları Göster'}
                      </button>
                      <button style={{ ...s.deleteBtn, border: '1px solid #7f1d1d', color: '#fca5a5' }} title="Yalnızca bu kopyayı gruptan ayır" onClick={() => handleUnsync(m.id)}>
                        Senkronu Kaldır
                      </button>
                      <button style={{ ...s.deleteBtn, border: '1px solid #7f1d1d', color: '#fca5a5' }} title="Gruptaki tüm kopyaları bağımsız yap" onClick={() => handleUnsyncAll(m)}>
                        Grubu Dağıt
                      </button>
                    </div>
                    {syncGroupView?.id === m.id && (
                      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {syncGroupView.members.map(mem => (
                          <li key={mem.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#ccc' }}>
                            <span style={{ flex: 1 }}>
                              {mem.roomName}
                              {mem.isSelf ? ' — bu kopya' : mem.isCurrentRoom ? ' — bu oda' : ''}
                            </span>
                            {mem.isCanvasPage ? (
                              <button style={{ ...s.deleteBtn, border: '1px solid #333', color: '#93c5fd' }} onClick={() => { closeModal(); navigate('/canvas') }}>
                                Canvas'a Git →
                              </button>
                            ) : !mem.isCurrentRoom && (
                              <button style={{ ...s.deleteBtn, border: '1px solid #333', color: '#93c5fd' }} onClick={() => goToRoom(mem.roomId, mem.roomName)}>
                                Odaya Git →
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Inline markdown editör */}
                {editingId === m.id && (
                  <div style={s.inlineEditor}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <span style={{ fontSize: '12px', color: '#555' }}>Markdown düzenle</span>
                      <MicButton
                        listening={speech2.listening}
                        supported={speech2.supported}
                        onToggle={() =>
                          speech2.listening
                            ? speech2.stop()
                            : speech2.start(editingContent, setEditingContent)
                        }
                      />
                    </div>
                    <textarea
                      style={{ ...s.inlineTextarea, borderColor: speech2.listening ? '#ef4444' : undefined }}
                      value={editingContent}
                      onChange={e => setEditingContent(e.target.value)}
                      onPaste={pasteRichTextAsMarkdown}
                      autoFocus
                    />
                    <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                      <button style={s.cancelBtn} onClick={() => setEditingId(null)}>İptal</button>
                      <button style={s.applyBtn} onClick={() => handleSaveContent(m.id)}>Kaydet</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Tabs — loop düzenleme modunda gizli (yalnızca roomsession ayarları gösterilir) */}
        <div style={loopEditMode ? { display: 'none' } : s.tabs}>
          {visibleTabs.map(t => (
            <button
              key={t.id}
              style={activeTab === t.id ? s.activeTab : s.tab}
              onClick={() => selectTab(t)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Form */}
        <div style={s.form}>

          {/* Header */}
          {activeTab === 'header' && (
            <div style={s.inputGroup}>
              <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ ...s.label, marginBottom: 0, fontSize: 11 }}>Arka plan</label>
                  <input type="color" value={headerBg} onChange={e => setHeaderBg(e.target.value)}
                    style={{ width: 36, height: 28, border: 'none', background: 'none', cursor: 'pointer', padding: 0, borderRadius: 4 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ ...s.label, marginBottom: 0, fontSize: 11 }}>Yazı rengi</label>
                  <input type="color" value={headerColor} onChange={e => setHeaderColor(e.target.value)}
                    style={{ width: 36, height: 28, border: 'none', background: 'none', cursor: 'pointer', padding: 0, borderRadius: 4 }} />
                </div>
              </div>
            </div>
          )}

          {/* Sticky Not */}
          {activeTab === 'sticky' && (
            <div style={s.inputGroup}>
              <label style={s.label}>Not rengi</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                {STICKY_COLORS.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    aria-label={c.label}
                    aria-pressed={stickyColor === c.hex}
                    onClick={() => setStickyColor(c.hex)}
                    style={{
                      width: 28, height: 28, borderRadius: '50%', padding: 0, cursor: 'pointer', background: c.hex,
                      border: stickyColor === c.hex ? '2px solid #fff' : '2px solid rgba(255,255,255,0.12)',
                      boxShadow: stickyColor === c.hex ? `0 0 0 2px ${c.hex}` : 'none',
                    }}
                  />
                ))}
              </div>
              <div style={{
                width: 96, height: 96, background: stickyColor, borderRadius: 3, display: 'flex', alignItems: 'center',
                justifyContent: 'center', boxShadow: '0 8px 14px -8px rgba(0,0,0,0.6)',
                fontFamily: "'Caveat', cursive", fontWeight: 600, fontSize: 22, color: stickyInk(stickyColor),
              }}>
                Not yaz…
              </div>
              <p style={s.note}>
                Duvara tıklayıp yaz — yazı uzadıkça satır sayısı ve punto otomatik ayarlanır. ESC veya Ctrl+Enter ile bitir.
              </p>
            </div>
          )}

          {/* Defter */}
          {activeTab === 'defter' && (
            <div style={s.inputGroup}>
              <p style={{ color: '#e0b050', fontSize: '13px', margin: '0 0 6px', fontWeight: 600 }}>📒 Defter</p>
              <p style={{ color: '#777', fontSize: '11px', margin: '0 0 10px', lineHeight: 1.5 }}>
                Kitaplıktaki bir defteri ara ve seç; yoksa aradığın adla oluştur. Defter duvara metin tile
                boyutunda basılır. Kitaplıktan seçilen defterin kendisidir, yazdıkların kitaplıkta da görünür.
                Yeni defter varsayılan olarak bu odaya özgüdür ve ayar sormadan hemen duvara eklenir; kapağını
                sonra “Kitaplığa ekle”de seçersin. Baştan rafta da dursun istersen “Kitaplığa ekle”yi aç.
                Sayfaları tile'ın yanındaki ◀ ▶ düğmeleriyle çevirirsin.
              </p>
              <NotebookShelfMenu
                libraryToggle
                pickTitle="Duvara defter olarak ekle"
                onPick={addDefterTile}
                style={{ width: '100%', boxSizing: 'border-box', opacity: loading ? 0.6 : 1, pointerEvents: loading ? 'none' : 'auto' }}
              />
            </div>
          )}

          {/* Session */}
          {activeTab === 'session' && (
            <div style={s.inputGroup}>
              <p style={{ color: '#60a5fa', fontSize: '13px', margin: '0 0 12px', fontWeight: 600 }}>🤖 AI Session</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Model</label>
                  <select
                    value={sessionModel}
                    onChange={e => setSessionModel(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <ModelOptions />
                  </select>
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Efor (düşünce derinliği)</label>
                  <EffortPicker variant="form" value={sessionEffort} onChange={setSessionEffort} tileType="ai-session" model={sessionModel} accent="#60a5fa" />
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>İzin modu</label>
                  <select
                    value={sessionPermMode}
                    onChange={e => setSessionPermMode(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <option value="bypassPermissions">Bypass — tüm izinleri atla</option>
                    <option value="acceptEdits">Accept edits — düzenlemeleri otomatik kabul</option>
                    <option value="ask">Ask — her tool için onay iste</option>
                    <option value="plan">Plan — değişiklik yapmaz, yalnızca planlar</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* RoomChat */}
          {activeTab === 'roomchat' && (
            <div style={s.inputGroup}>
              <p style={{ color: '#a78bfa', fontSize: '13px', margin: '0 0 6px', fontWeight: 600 }}>🧠 Oda Sohbeti (RoomChat)</p>
              <p style={{ color: '#777', fontSize: '11px', margin: '0 0 12px', lineHeight: 1.5 }}>
                Bu tile, bu odadaki metin ve canvas yazılarından graphify ile <b>ayrı bir bilgi grafı</b> kurar ve
                yalnızca o bağlamla sohbet eder. Tile'daki <b>⟳ Güncelle</b> butonuyla grafı yeniden oluşturursun.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Model</label>
                  <select
                    value={sessionModel}
                    onChange={e => setSessionModel(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <ModelOptions />
                  </select>
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Efor (düşünce derinliği)</label>
                  <EffortPicker variant="form" value={sessionEffort} onChange={setSessionEffort} tileType="roomchat" model={sessionModel} accent="#a78bfa" />
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>İzin modu</label>
                  <select
                    value={sessionPermMode}
                    onChange={e => setSessionPermMode(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <option value="bypassPermissions">Bypass — tüm izinleri atla</option>
                    <option value="acceptEdits">Accept edits — düzenlemeleri otomatik kabul</option>
                    <option value="ask">Ask — her tool için onay iste</option>
                    <option value="plan">Plan — değişiklik yapmaz, yalnızca planlar</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* RoomProject (roomsession) */}
          {activeTab === 'roomsession' && (
            <div style={s.inputGroup}>
              <p style={{ color: '#34d399', fontSize: '13px', margin: '0 0 6px', fontWeight: 600 }}>{loopEditMode ? '🔁 Oda Projesi — LoopFlow' : '💬 Oda Projesi sohbeti (RoomProject)'}</p>
              <p style={{ color: '#777', fontSize: '11px', margin: '0 0 12px', lineHeight: 1.5 }}>
                Bu odanın proje klasöründe (room-projects/&lt;oda&gt;/) çalışan <b>sohbet</b>: projeye soru sor, dosya/klasör yükle,
                plan modunda tartış ya da küçük bir şeyi elle düzelt. Planlı geliştirme ve değişiklik turları
                (ekip, bağımsız doğrulama, <b>Geri al</b>) için <b>🧰 Agent Setups</b>'ı kullan — ölçümde aynı işi daha ucuza yapıyor.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Model</label>
                  <select
                    value={sessionModel}
                    onChange={e => setSessionModel(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <ModelOptions />
                  </select>
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Efor (düşünce derinliği)</label>
                  <EffortPicker variant="form" value={sessionEffort} onChange={setSessionEffort} tileType="roomsession" model={sessionModel} accent="#34d399" />
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>İzin modu</label>
                  <select
                    value={sessionPermMode}
                    onChange={e => setSessionPermMode(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <option value="bypassPermissions">Bypass — tüm izinleri atla</option>
                    <option value="acceptEdits">Accept edits — düzenlemeleri otomatik kabul</option>
                    <option value="ask">Ask — her tool için onay iste</option>
                    <option value="plan">Plan — değişiklik yapmaz, yalnızca planlar</option>
                  </select>
                </div>

                {/* LoopFlow — yalnız döngüsü olan eski tile'ları düzenlerken. Yeni tile'da yok:
                    otonom geliştirme Agent Setups değişiklik turlarında (bench/ASAMA11.md). */}
                {loopEditMode && <div style={{ borderTop: '1px solid #2a2a3e', paddingTop: '10px', marginTop: '2px' }}>
                  <button
                    onClick={() => setLoopOn(v => !v)}
                    style={{
                      width: '100%', padding: '8px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 600,
                      border: loopOn ? '1px solid #f59e0b' : '1px solid #333',
                      background: loopOn ? 'rgba(245,158,11,0.15)' : '#1a1a2e',
                      color: loopOn ? '#f59e0b' : '#888',
                    }}
                  >{loopOn ? '🔁 LoopFlow açık — hedefe kadar otonom' : '🔁 LoopFlow (otonom loop) — kapalı'}</button>
                  {loopOn && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px' }}>
                      <p style={{ color: '#777', fontSize: '11px', margin: 0, lineHeight: 1.5 }}>
                        Loop, <b>doğrulanabilir hedef</b> geçene (veya max iterasyona) kadar Claude'u otonom çağırır;
                        her iterasyon diske checkpoint'lenir (<b>Recall</b>) — kesilse bile kaldığı yerden devam eder.
                      </p>
                      <div>
                        <label style={{ ...s.label, marginBottom: '4px' }}>Doğrulanabilir hedef (Goal)</label>
                        <textarea
                          value={loopGoal}
                          onChange={e => setLoopGoal(e.target.value)}
                          placeholder="ör. index.html: butona tıklayınca sayaç artar, konsol hatasız, mobilde bozulmuyor"
                          rows={3}
                          style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px', boxSizing: 'border-box', resize: 'vertical' }}
                        />
                      </div>
                      <div>
                        <label style={{ ...s.label, marginBottom: '4px' }}>Çalışma yönergesi / alt-roller (Subagent) — opsiyonel</label>
                        <textarea
                          value={loopSubagents}
                          onChange={e => setLoopSubagents(e.target.value)}
                          placeholder="ör. önce HTML/CSS iskeleti, sonra JS davranışı, her turda küçük ve test edilebilir adım"
                          rows={2}
                          style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px', boxSizing: 'border-box', resize: 'vertical' }}
                        />
                      </div>
                      <div>
                        <label style={{ ...s.label, marginBottom: '4px' }}>Max iterasyon</label>
                        <input
                          type="number" min={1} max={50}
                          value={loopMaxIter}
                          onChange={e => setLoopMaxIter(e.target.value)}
                          style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px', boxSizing: 'border-box' }}
                        />
                      </div>
                    </div>
                  )}
                </div>}
              </div>
            </div>
          )}

          {/* ProjectView */}
          {activeTab === 'projectview' && (
            <div style={s.inputGroup}>
              <p style={{ color: '#60a5fa', fontSize: '13px', margin: '0 0 6px', fontWeight: 600 }}>🖥 ProjectView (canlı önizleme)</p>
              <p style={{ color: '#777', fontSize: '11px', margin: 0, lineHeight: 1.5 }}>
                Bu odanın proje klasörünü (room-projects/&lt;oda&gt;/) otomatik <b>algılar</b> (Vite / Next.js / statik index.html),
                gerekiyorsa bağımlılıkları kurar ve bir <b>dev server</b> başlatır. Duvara kompakt bir <b>link kartı</b> gelir:
                durum + localhost linki + <b>yeni sekmede aç</b> butonu. Önce <b>🧰 Agent Setups</b> (ya da RoomProject) ile bu odada bir web
                projesi geliştirmiş olman gerekir. Ekstra girdi yok — tile'ı oluştur, arka planda başlar.
              </p>
            </div>
          )}

          {/* Agent Setups */}
          {activeTab === 'roomenv' && (
            <div style={s.inputGroup}>
              <p style={{ color: '#5eead4', fontSize: '13px', margin: '0 0 6px', fontWeight: 600 }}>🧰 Agent Setups (odaya özel Claude ayarları)</p>
              <p style={{ color: '#777', fontSize: '11px', margin: 0, lineHeight: 1.5 }}>
                Bu odanın ajanlarının (RoomProject, MultiAgent) kullanacağı <b>CLAUDE.md</b>, <b>kurallar</b>, <b>rol profilleri</b>,
                <b> MCP sunucuları</b>, <b>skill'ler</b> ve <b>hook'lar</b>; en sağda <b>MultiAgent</b> sütunu. Fikir sütununa projeni
                yazarsın; önerici ajan(lar)ı ve görev planını belirler, onaylayınca <b>Başla</b> ekibi doğrudan çalıştırır. Ayarlar metin tile'ı gibi yan yana sütunlar halinde duvara eklenir ve
                odanın proje klasörüne (room-projects/&lt;oda&gt;/) Claude Code'un kendi düzeninde yazılır — klasörü
                terminalde açtığında da aynısı yüklenir. Oda ajanları global ayarlarını değil <b>yalnız bunları</b> görür.
                Ortam onaylanmadan bu odada RoomProject ve MultiAgent başlatılamaz. Oda başına bir tane.
              </p>
              {roomEnvStatus?.hasTile && (
                <p style={{ color: '#f59e0b', fontSize: '11px', margin: '8px 0 0' }}>⚠ Bu odada zaten bir Agent Setups tile'ı var.</p>
              )}
            </div>
          )}

          {envBlocked && (
            <div style={{ ...s.inputGroup, border: '1px solid #7f1d1d', background: 'rgba(248,113,113,0.08)', borderRadius: '8px', padding: '10px 12px' }}>
              <p style={{ color: '#f87171', fontSize: '12px', margin: 0, lineHeight: 1.5 }}>
                ⛔ Bu odanın proje ortamı hazır değil: {roomEnvStatus.missing.join('; ')}.
                Önce <b>🧰 Agent Setups</b> tile'ını {roomEnvStatus.hasTile ? '' : 'ekleyip '}ayarları <b>Kaydet ve onayla</b>.
              </p>
            </div>
          )}

          {/* Blueprint (bluprint) */}
          {activeTab === 'bluprint' && (
            <div style={s.inputGroup}>
              <p style={{ color: '#a78bfa', fontSize: '13px', margin: '0 0 6px', fontWeight: 600 }}>📐 Blueprint (reconstruct)</p>
              <p style={{ color: '#777', fontSize: '11px', margin: '0 0 12px', lineHeight: 1.5 }}>
                Bu tile, odanın <b>proje klasörünü</b> (room-projects/&lt;oda&gt;/) seçtiğin <b>analiz skill'iyle</b> tarar ve
                projeyi (veya tek bir özelliği) başka bir Claude projesinde sıfırdan kurmaya yetecek <b>tek-dosya kurulum kiti</b> üretir.
                Çıktıyı başka projeye verip tarif etmeden yeniden kurabilirsin. Önce Agent Setups (ya da RoomProject) ile bir proje geliştir.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Analiz skill'i</label>
                  <select
                    value={bluprintSkill}
                    onChange={e => setBluprintSkill(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    {bluprintSkills.map(sk => (
                      <option key={sk.id} value={sk.id} disabled={!sk.installed}>
                        {sk.label}{sk.installed ? '' : ' (kurulu değil)'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Kapsam</label>
                  <div style={{ display: 'flex', gap: '6px', marginBottom: bluprintScopeOn ? '8px' : 0 }}>
                    {[[false, 'Tüm proje'], [true, 'Belirli özellik']].map(([val, label]) => (
                      <button
                        key={String(val)}
                        onClick={() => setBluprintScopeOn(val)}
                        style={{
                          flex: 1, padding: '6px', borderRadius: '6px', fontSize: '11px', cursor: 'pointer',
                          border: bluprintScopeOn === val ? '1px solid #a78bfa' : '1px solid #333',
                          background: bluprintScopeOn === val ? 'rgba(167,139,250,0.15)' : '#1a1a2e',
                          color: bluprintScopeOn === val ? '#a78bfa' : '#888',
                        }}
                      >{label}</button>
                    ))}
                  </div>
                  {bluprintScopeOn && (
                    <input
                      value={bluprintScope}
                      onChange={e => setBluprintScope(e.target.value)}
                      placeholder="ör. login / kimlik doğrulama akışı"
                      style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px', boxSizing: 'border-box' }}
                    />
                  )}
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Model</label>
                  <select
                    value={sessionModel}
                    onChange={e => setSessionModel(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <ModelOptions />
                  </select>
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>Efor (düşünce derinliği)</label>
                  <EffortPicker variant="form" value={sessionEffort} onChange={setSessionEffort} tileType="bluprint" model={sessionModel} accent="#a78bfa" />
                </div>
                <div>
                  <label style={{ ...s.label, marginBottom: '4px' }}>İzin modu</label>
                  <select
                    value={sessionPermMode}
                    onChange={e => setSessionPermMode(e.target.value)}
                    style={{ width: '100%', background: '#1a1a2e', border: '1px solid #333', color: '#e0e0e0', borderRadius: '6px', padding: '6px 10px', fontSize: '12px' }}
                  >
                    <option value="bypassPermissions">Bypass — tüm izinleri atla</option>
                    <option value="acceptEdits">Accept edits — düzenlemeleri otomatik kabul</option>
                    <option value="ask">Ask — her tool için onay iste</option>
                    <option value="plan">Plan — değişiklik yapmaz, yalnızca planlar</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Canvas */}
          {activeTab === 'canvas' && (
            <div style={s.inputGroup}>
              <label style={s.label}>Arka Plan Rengi</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="color"
                  value={canvasBg}
                  onChange={e => setCanvasBg(e.target.value)}
                  style={{ width: 40, height: 36, border: 'none', background: 'none', cursor: 'pointer', padding: 0, borderRadius: 4 }}
                />
                <span style={{ color: '#888', fontSize: 12 }}>{canvasBg}</span>
              </div>
              <p style={{ color: '#666', fontSize: 11, marginTop: 10 }}>
                Canvas oluşturulduktan sonra üzerine çift tıklayarak resim ve metin ekleyebilirsiniz.
              </p>
            </div>
          )}

          {/* Markdown textarea */}
          {activeTab === 'markdown' && (
            <div style={s.inputGroup}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ ...s.label, marginBottom: 0 }}>Markdown İçerik</label>
                <MicButton
                  listening={speech1.listening}
                  supported={speech1.supported}
                  onToggle={() =>
                    speech1.listening
                      ? speech1.stop()
                      : speech1.start(markdownContent, setMarkdownContent)
                  }
                />
              </div>
              <textarea
                style={{ ...s.input, height: '260px', resize: 'vertical', fontFamily: 'monospace', fontSize: '13px', lineHeight: '1.6', borderColor: speech1.listening ? '#ef4444' : undefined }}
                value={markdownContent}
                onChange={e => setMarkdownContent(e.target.value)}
                onPaste={pasteRichTextAsMarkdown}
                placeholder={'# Başlık\n\nMetin buraya...\n\n**kalın**, _italik_'}
              />
            </div>
          )}

          {/* Slide tab — yalnızca HTML dosya yolu */}
          {activeTab === 'slide' && (
            <div style={s.inputGroup}>
              <label style={{ ...s.label, marginBottom: '6px' }}>Dosya yolu (HTML)</label>
              <input
                type="text"
                value={slideFilePath}
                onChange={e => setSlideFilePath(e.target.value)}
                placeholder="/ev/.../sunus.html — html-slides skill'inin paylaştığı yolu yapıştırın"
                style={{ ...s.input, fontFamily: 'monospace', fontSize: '13px' }}
              />
              <p style={s.note}>
                html-slides skill'inin ürettiği .html dosyasının mutlak yolunu yapıştırın.
                Dosya <code>public/uploads/slides/</code> altına kopyalanır ve 16:9 (8.89×5) olarak duvara eklenir.
              </p>
            </div>
          )}

          {/* URL input */}
          {activeTab === 'editor' && (
            <div style={s.inputGroup}>
              <p style={s.note}>Bu oda için room-projects klasöründeki metin dosyalarını iki panelli editörde açıp düzenler.</p>
            </div>
          )}
          {activeTab !== 'editor' && activeTab !== 'markdown' && activeTab !== 'canvas' && activeTab !== 'header' && activeTab !== 'sticky' && activeTab !== 'session' && activeTab !== 'roomchat' && activeTab !== 'roomsession' && activeTab !== 'projectview' && activeTab !== 'bluprint' && activeTab !== 'slide' && activeTab !== 'defter' && activeTab !== 'multiagent' && activeTab !== 'roomenv' && (
          <div style={s.inputGroup}>
            <label style={s.label}>
              {activeTab === 'image' ? 'Resim Linki' : activeTab === 'video' ? 'Video Linki' : activeTab === 'embed' ? 'Site URL' : 'YouTube Linki (veya iframe)'}
            </label>
            <input
              style={{ ...s.input, opacity: file ? 0.4 : 1 }}
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={
                activeTab === 'image'
                  ? 'https://example.com/image.jpg'
                  : activeTab === 'video'
                  ? 'https://example.com/video.mp4'
                  : activeTab === 'embed'
                  ? 'https://example.com'
                  : 'https://youtube.com/watch?v=... veya <iframe...>'
              }
              disabled={!!file}
            />
            {activeTab === 'embed' && (
              <p style={s.note}>⚠ Bazı siteler iframe'e izin vermez (Google, Twitter vb.)</p>
            )}
            {file && <p style={s.note}>URL devre dışı — dosya seçildi</p>}
          </div>
          )}

          {/* File input */}
          {activeTab !== 'editor' && activeTab !== 'youtube' && activeTab !== 'markdown' && activeTab !== 'embed' && activeTab !== 'canvas' && activeTab !== 'header' && activeTab !== 'sticky' && activeTab !== 'session' && activeTab !== 'roomchat' && activeTab !== 'roomsession' && activeTab !== 'projectview' && activeTab !== 'bluprint' && activeTab !== 'slide' && activeTab !== 'defter' && activeTab !== 'multiagent' && activeTab !== 'roomenv' && (
            <div style={s.inputGroup}>
              <label style={s.label}>
                {activeTab === 'image' ? 'veya Dosya Seç' : 'veya Video Dosyası Seç'}
              </label>
              <input
                style={s.fileInput}
                type="file"
                accept={activeTab === 'image' ? 'image/*' : 'video/*'}
                onChange={handleFileChange}
              />
            </div>
          )}

          {/* Paste zone — sadece resim tabında */}
          {activeTab === 'image' && (
            <div style={s.inputGroup}>
              <label style={s.label}>veya Panodan Yapıştır</label>
              <div
                style={{
                  ...s.pasteZone,
                  ...(pastePreview ? s.pasteZoneActive : {}),
                }}
                tabIndex={0}
                onPaste={handlePasteZone}
                onClick={e => e.currentTarget.focus()}
              >
                {pastePreview ? (
                  <div style={{ position: 'relative', display: 'inline-block' }}>
                    <img src={pastePreview} alt="yapıştırılan resim" style={{ maxWidth: '100%', maxHeight: '160px', borderRadius: '6px', display: 'block' }} />
                    <button
                      style={{ position: 'absolute', top: '4px', right: '4px', background: 'rgba(0,0,0,0.7)', border: 'none', color: '#fff', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', padding: '2px 6px' }}
                      onClick={e => { e.stopPropagation(); setFile(null); setPastePreview(null) }}
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <span style={{ fontSize: '13px', color: '#555' }}>
                    Tıkla ve <kbd style={{ background: '#222', border: '1px solid #444', borderRadius: '3px', padding: '1px 5px', fontSize: '11px', color: '#aaa' }}>Ctrl+V</kbd> ile yapıştır
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Size inputs — loop düzenleme modunda gizli (tile boyutu değişmez); defter sabit 4 × 5 */}
          <div style={(loopEditMode || activeTab === 'defter') ? { display: 'none' } : s.row}>
            <div style={{ flex: 1 }}>
              <label style={s.label}>
                Genişlik (tile) {activeTab === 'markdown' ? '⚡ otomatik' : activeTab === 'session' ? '⚡ 3' : activeTab === 'slide' ? '⚡ 8.89 (16:9)' : ''}
              </label>
              <input
                style={{ ...s.input, opacity: (activeTab === 'markdown' || activeTab === 'session' || activeTab === 'slide') ? 0.5 : 1 }}
                type="number"
                min="0.1"
                step="0.1"
                value={width}
                onChange={(e) => handleWidthChange(e.target.value)}
                readOnly={activeTab === 'markdown' || activeTab === 'session' || activeTab === 'slide'}
              />
            </div>
            <div style={{ width: 12 }} />
            <div style={{ flex: 1 }}>
              <label style={s.label}>
                Yükseklik (tile) {activeTab === 'markdown' ? '⚡ otomatik' : activeTab === 'session' ? '⚡ 5' : activeTab === 'slide' ? '⚡ 5' : naturalRatio ? '🔗' : ''}
              </label>
              <input
                style={{ ...s.input, opacity: (activeTab === 'markdown' || activeTab === 'session' || activeTab === 'slide') ? 0.5 : 1 }}
                type="number"
                min="0.1"
                step="0.1"
                value={height}
                onChange={(e) => handleHeightChange(e.target.value)}
                readOnly={activeTab === 'markdown' || activeTab === 'session' || activeTab === 'slide'}
              />
            </div>
          </div>
        </div>

        {/* Actions */}
        <div style={s.actions}>
          <button style={s.cancelBtn} onClick={closeModal}>İptal</button>
          {/* Defter listeden seçilince eklenir; Uygula yalnızca eklenirken durumu gösterir */}
          {(activeTab !== 'defter' || loading) && (
            <button style={{ ...s.applyBtn, opacity: envBlocked ? 0.45 : 1 }} onClick={handleApply} disabled={loading || envBlocked}>
              {loading ? loadingLabel : loopEditMode ? 'Kaydet' : 'Uygula'}
            </button>
          )}
        </div>

      </div>
    </div>
  )
}

const s = {
  overlay: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0,0,0,0.85)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 2147483647,
    backdropFilter: 'blur(6px)',
  },
  modal: {
    backgroundColor: '#181818',
    color: '#fff',
    padding: '28px',
    borderRadius: '16px',
    width: '720px',
    maxHeight: '92vh',
    overflowY: 'auto',
    boxShadow: '0 24px 60px rgba(0,0,0,0.6)',
    border: '1px solid #2a2a2a',
    fontFamily: 'Inter, system-ui, sans-serif',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: '20px',
  },
  title: { margin: 0, fontSize: '20px', fontWeight: 600, color: '#fff' },
  subtitle: { fontSize: '11px', color: '#555', marginTop: '2px', display: 'block' },
  closeBtn: {
    background: 'transparent',
    border: 'none',
    color: '#555',
    fontSize: '18px',
    cursor: 'pointer',
    lineHeight: 1,
    padding: '2px 4px',
  },
  existingSection: {
    marginBottom: '18px',
    padding: '12px',
    backgroundColor: '#0d0d0d',
    borderRadius: '10px',
    border: '1px solid #222',
  },
  sectionLabel: {
    margin: '0 0 8px',
    fontSize: '11px',
    color: '#555',
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
  },
  mediaItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '7px 0',
    borderBottom: '1px solid #1e1e1e',
  },
  mediaItemLabel: {
    fontSize: '13px',
    color: '#bbb',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    maxWidth: '300px',
  },
  deleteBtn: {
    padding: '3px 10px',
    backgroundColor: 'transparent',
    border: '1px solid #7f1d1d',
    color: '#f87171',
    borderRadius: '6px',
    cursor: 'pointer',
    fontSize: '12px',
    flexShrink: 0,
  },
  editBtn: {
    padding: '3px 10px',
    backgroundColor: 'transparent',
    border: '1px solid #2a4a6b',
    color: '#60a5fa',
    borderRadius: '6px',
    cursor: 'pointer',
    fontSize: '12px',
    flexShrink: 0,
  },
  inlineEditor: {
    padding: '10px 0 12px',
  },
  pasteZone: {
    width: '100%',
    minHeight: '80px',
    border: '2px dashed #2a2a2a',
    borderRadius: '8px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: '16px',
    boxSizing: 'border-box',
    outline: 'none',
    transition: 'border-color 0.15s',
  },
  pasteZoneActive: {
    border: '2px dashed #3a5a3a',
    backgroundColor: '#0a120a',
  },
  inlineTextarea: {
    width: '100%',
    height: '300px',
    padding: '10px 12px',
    backgroundColor: '#0a0a0a',
    border: '1px solid #2a2a2a',
    borderRadius: '8px',
    color: '#fff',
    fontSize: '13px',
    fontFamily: 'monospace',
    lineHeight: '1.6',
    resize: 'vertical',
    outline: 'none',
    boxSizing: 'border-box',
  },
  tabs: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    marginBottom: '18px',
    backgroundColor: '#0d0d0d',
    padding: '3px',
    borderRadius: '10px',
    gap: '3px',
  },
  tab: {
    flex: '0 0 auto',
    whiteSpace: 'nowrap',
    padding: '9px',
    background: 'transparent',
    border: 'none',
    color: '#666',
    cursor: 'pointer',
    borderRadius: '8px',
    fontSize: '13px',
  },
  activeTab: {
    flex: '0 0 auto',
    whiteSpace: 'nowrap',
    padding: '9px',
    background: '#2a2a2a',
    border: 'none',
    color: '#fff',
    cursor: 'pointer',
    borderRadius: '8px',
    fontSize: '13px',
    fontWeight: 600,
  },
  form: { marginBottom: '22px' },
  inputGroup: { marginBottom: '14px' },
  label: {
    display: 'block',
    marginBottom: '6px',
    fontSize: '12px',
    color: '#888',
  },
  input: {
    width: '100%',
    padding: '10px 12px',
    backgroundColor: '#0a0a0a',
    border: '1px solid #2a2a2a',
    borderRadius: '8px',
    color: '#fff',
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box',
    transition: 'border-color 0.2s',
  },
  fileInput: {
    width: '100%',
    color: '#888',
    fontSize: '13px',
    cursor: 'pointer',
    padding: '8px 0',
  },
  note: {
    margin: '4px 0 0',
    fontSize: '11px',
    color: '#444',
    fontStyle: 'italic',
  },
  row: { display: 'flex', alignItems: 'flex-start' },
  actions: { display: 'flex', gap: '10px' },
  cancelBtn: {
    flex: 1,
    padding: '11px',
    background: 'transparent',
    border: '1px solid #2a2a2a',
    color: '#aaa',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '14px',
  },
  applyBtn: {
    flex: 2,
    padding: '11px',
    background: 'linear-gradient(135deg, #00c6ff, #0072ff)',
    border: 'none',
    color: '#fff',
    fontWeight: 700,
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '14px',
    letterSpacing: '0.02em',
  },
}
