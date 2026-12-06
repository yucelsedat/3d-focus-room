import { create } from 'zustand'

// Tile panosu (Kopyala / Kes / Sync-Kopyala): oyundaki EditModal ile /canvas sayfası
// ortak kullanır. Sayfalar arası geçişte ve yenilemede kaybolmasın diye localStorage'da.
const TILE_CLIP_KEY = 'tileClipboard'
function readTileClipboard() {
  try { return JSON.parse(localStorage.getItem(TILE_CLIP_KEY)) || null } catch { return null }
}

// Elimdeki defter: canvas'taki kitaplık defteri kartından "elime al" denince B tuşu bunu açar;
// oda değişse de, /canvas ↔ /game geçişinde de elde kalır. Yalnız 'lib:<id>' — kaldırılan eski
// sistemin 'room:' / 'book:' anahtarı tarayıcıda kalmışsa yok sayılır ve silinir.
const HELD_BOOK_KEY = 'nb:held'
function readHeldNotebook() {
  try {
    const key = localStorage.getItem(HELD_BOOK_KEY)
    if (key && /^lib:\d+$/.test(key)) return key
    if (key) localStorage.removeItem(HELD_BOOK_KEY)
  } catch { /* depolama kapalı */ }
  return null
}

const AGENT_POSITIONS_KEY = 'agentWorldPositions'
function readAgentWorldPositions() {
  try {
    const saved = JSON.parse(localStorage.getItem(AGENT_POSITIONS_KEY) || '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, position]) => (
      Array.isArray(position) && position.length === 3 && position.every(Number.isFinite)
    )))
  } catch { return {} }
}

function chatState(agentChats) {
  return { agentChats, agentChatOpen: agentChats.length > 0, agentChatMinimized: !agentChats.some(c => !c.minimized) }
}

export const useStore = create((set) => ({
  activeModal: false,
  // Ajan sohbetleri: her ajan (tür + tile) kendi penceresi; aynı anda en çok biri açık,
  // diğerleri küçültülmüş olarak ekranda kalır. kind: 'installer' (Kurulumcu) | 'kodcu' (Kodcu).
  agentChats: [], // [{ key, name, kind, targetId, minimized }]
  // Türetilmiş (eski tüketiciler için): open = en az bir sohbet var, minimized = açık pencere yok.
  agentChatOpen: false,
  agentChatMinimized: false,
  agentSummonRequest: null, // { key, token } — küçültülmüş Kodcu penceresinden agent çağırma
  agentPresence: {}, // sahnedeki Kodcu konumu (yalnızca diğer ajanların yanına yürümek için)
  agentBubbleStatus: {}, // 3D ajan etiketlerinin altındaki kısa çalışma durumu
  agentWorkCounts: {}, // Kodcu mediaId → { '': Kodcu turları, profil: subagent görevleri } (SQLite'tan)
  agentReportUnread: {}, // Kodcu mediaId → { profil: okunmamış subagent raporu sayısı }
  kodcuDraftRequest: null, // { mediaId, text, token } — rapor penceresinden "Kodcu'ya sor" alıntısı
  agentWorldPositions: readAgentWorldPositions(), // Kodcu'nun son çağrıldığı konum; yenilemede de korunur
  aimedAgent: null, // fare kilitliyken nişangâhın üstünde olduğu ajan ('tür:tile') → Crosshair el simgesi
  roomSessionSync: null,      // { id, source: 'tile'|'modal', token } — modal/tile aynı oturumun geçmişini tazelesin
  agentIdeaSubmission: null,
  canvasEditorOpen: false,
  canvasEditorMediaId: null,
  selectedTile: null, // { id, position, rotation }
  modalEdit: null,    // { type: 'roomsession-loop', mediaId, loop, model, effort, permissionMode } — EditModal düzenleme modu
  modalKind: 'media', // 'media' (E: resim, video, metin…) | 'agents' (R: session, proje, ekip…) — EditModal hangi sekmeleri gösterir
  loopSpecEdits: {},  // mediaId → güncellenen loop spec (LoopFlow paneli kaydettikten sonra kendini tazeler)
  hoveredTile: null,  // { id, position, rotation }
  worldMedia: [],
  roomModal: false,
  menuModal: true,    // uygulama açılışında menü göster
  notebookOpen: false, // B / defter kartı — elde tutulan kitaplık defteri ya da kitaplık formu açık
  notebookRelock: false,
  notebookForm: null,  // { mode: 'create' | 'edit', id? } — notebookOpen ile birlikte: kitaplık defter formu (libraryForm.js)
  hudNotice: null,     // { text, sub, id } — oyunda kısa süre görünen uyarı (HudNotice)
  heldNotebook: readHeldNotebook(), // 'lib:<ShelfBook.id>' | null — B bunu açar
  hiddenWalls: [],        // iç duvar gizli tile ID'leri
  hiddenOuterWalls: [],   // 1. bahçe duvarı (±30) gizli tile ID'leri
  hiddenOuterWalls2: [],  // 2. bahçe duvarı (±40) gizli tile ID'leri
  floorTexture: 'zemin.jpg',
  currentRoomId: 'default',
  currentRoomName: 'Varsayılan Oda',
  currentRoomType: 'room',
  rooms: [],
  specialDoors: [],
  outerSpecialDoors: [],   // 1. bahçe duvarı özel kapıları
  outerSpecialDoors2: [],  // 2. bahçe duvarı özel kapıları
  roomLinks: [],           // bağlantı kapıları (iç duvar) — parent/child kurmaz
  outerRoomLinks: [],      // 1. bahçe duvarı bağlantı kapıları
  outerRoomLinks2: [],     // 2. bahçe duvarı bağlantı kapıları
  roomHistory: [],
  tileClipboard: readTileClipboard(), // { id, type, label, mode: 'copy' | 'cut' | 'sync' }

  setTileClipboard: (clip) => {
    try { clip ? localStorage.setItem(TILE_CLIP_KEY, JSON.stringify(clip)) : localStorage.removeItem(TILE_CLIP_KEY) } catch {}
    set({ tileClipboard: clip })
  },

  setCanvasEditorOpen: (open) => set({ canvasEditorOpen: open }),
  openCanvasEditor: (id) => set({ canvasEditorOpen: true, canvasEditorMediaId: id }),
  closeCanvasEditor: () => set({ canvasEditorOpen: false, canvasEditorMediaId: null }),

  openModal: (tile, edit = null, kind = 'media') => set({ activeModal: true, selectedTile: tile, modalEdit: edit, modalKind: kind }),
  closeModal: () => set({ activeModal: false, selectedTile: null, modalEdit: null }),
  openAgentChat: (name = 'Kurulumcu', targetId = null, kind = 'installer', room = null) => set((state) => {
    const key = `${kind}:${targetId}`
    const exists = state.agentChats.some(c => c.key === key)
    const chats = state.agentChats.map(c => c.key === key
      ? { ...c, minimized: false, hasUnreadReply: false }
      : { ...c, minimized: true })
    return chatState(exists ? chats : [...chats, {
      key, name, kind, targetId, minimized: false,
      room: room ? { ...room } : { id: state.currentRoomId, name: state.currentRoomName },
    }])
  }),
  markAgentChatReply: (key, room) => set((state) => {
    const chat = state.agentChats.find(c => c.key === key)
    if (!chat?.minimized || chat.room !== room || chat.hasUnreadReply) return state
    return { agentChats: state.agentChats.map(c => c === chat ? { ...c, hasUnreadReply: true } : c) }
  }),
  summonAgent: (key) => set({ agentSummonRequest: { key, token: Date.now() + Math.random() } }),
  setAgentPresence: (key, position, yaw) => set((state) => {
    const previous = state.agentPresence[key]
    if (previous && previous.position.every((value, i) => Math.abs(value - position[i]) < 0.12) && Math.abs(previous.yaw - yaw) < 0.08) return state
    return { agentPresence: { ...state.agentPresence, [key]: { position, yaw } } }
  }),
  setAgentBubbleStatus: (key, label) => set((state) => (
    state.agentBubbleStatus[key] === label ? state : { agentBubbleStatus: { ...state.agentBubbleStatus, [key]: label } }
  )),
  setAgentWorkCounts: (mediaId, counts) => set((state) => ({ agentWorkCounts: { ...state.agentWorkCounts, [mediaId]: counts } })),
  setAgentReportUnread: (mediaId, unread) => set((state) => ({ agentReportUnread: { ...state.agentReportUnread, [mediaId]: unread } })),
  bumpAgentReportUnread: (mediaId, agent) => set((state) => {
    const unread = state.agentReportUnread[mediaId] || {}
    return { agentReportUnread: { ...state.agentReportUnread, [mediaId]: { ...unread, [agent]: (unread[agent] || 0) + 1 } } }
  }),
  clearAgentReportUnread: (mediaId, agent) => set((state) => {
    if (!state.agentReportUnread[mediaId]?.[agent]) return state
    return { agentReportUnread: { ...state.agentReportUnread, [mediaId]: { ...state.agentReportUnread[mediaId], [agent]: 0 } } }
  }),
  requestKodcuDraft: (mediaId, text) => set({ kodcuDraftRequest: { mediaId: String(mediaId), text, token: Date.now() + Math.random() } }),
  bumpAgentWork: (mediaId, agent) => set((state) => {
    const counts = state.agentWorkCounts[mediaId] || {}
    return { agentWorkCounts: { ...state.agentWorkCounts, [mediaId]: { ...counts, [agent]: (counts[agent] || 0) + 1 } } }
  }),
  clearAgentBubbleStatus: (key) => set((state) => {
    if (!(key in state.agentBubbleStatus)) return state
    const agentBubbleStatus = { ...state.agentBubbleStatus }
    delete agentBubbleStatus[key]
    return { agentBubbleStatus }
  }),
  clearAgentPresence: (key) => set((state) => {
    if (!state.agentPresence[key]) return state
    const agentPresence = { ...state.agentPresence }
    delete agentPresence[key]
    return { agentPresence }
  }),
  setAgentWorldPosition: (key, position) => set((state) => {
    const agentWorldPositions = { ...state.agentWorldPositions, [key]: position }
    try { localStorage.setItem(AGENT_POSITIONS_KEY, JSON.stringify(agentWorldPositions)) } catch {}
    return { agentWorldPositions }
  }),
  consumeAgentSummon: (key, token) => set((state) => (
    state.agentSummonRequest?.key === key && state.agentSummonRequest?.token === token
      ? { agentSummonRequest: null }
      : {}
  )),
  setAimedAgent: (key) => set((state) => state.aimedAgent === key ? {} : { aimedAgent: key }),
  // Yalnız hâlâ bu ajana nişan alınıyorsa temizle (başka ajanın işaretini silme).
  clearAimedAgent: (key) => set((state) => state.aimedAgent === key ? { aimedAgent: null } : {}),
  bumpRoomSessionSync: (id, source) => set({ roomSessionSync: { id: String(id), source, token: Date.now() + Math.random() } }),
  submitAgentIdea: (targetId, text) => set({ agentIdeaSubmission: { id: targetId, text, token: Date.now() + Math.random() } }),
  clearAgentIdeaSubmission: (token) => set((state) => state.agentIdeaSubmission?.token === token ? { agentIdeaSubmission: null } : {}),
  minimizeAgentChat: (key) => set((state) => chatState(state.agentChats.map(c => c.key === key ? { ...c, minimized: true } : c))),
  // Bir pencereyi açınca açık olan diğeri küçülür (sıralama korunur → dock yerleri zıplamaz).
  restoreAgentChat: (key) => set((state) => chatState(state.agentChats.map(c => c.key === key
    ? { ...c, minimized: false, hasUnreadReply: false }
    : { ...c, minimized: true }))),
  setAgentChatDock: (key, dockPosition) => set((state) => ({ agentChats: state.agentChats.map(c => c.key === key ? { ...c, dockPosition } : c) })),
  closeAgentChat: (key) => set((state) => chatState(state.agentChats.filter(c => c.key !== key))),
  applyLoopSpecEdit: (mediaId, loop) => set((state) => ({ loopSpecEdits: { ...state.loopSpecEdits, [String(mediaId)]: loop } })),

  openRoomModal: () => set({ roomModal: true }),
  closeRoomModal: () => set({ roomModal: false }),

  openMenuModal:  () => set({ menuModal: true }),
  closeMenuModal: () => set({ menuModal: false }),

  // Kapanınca imleç yalnızca defter oyundan (kilitliyken, B ile) açıldıysa yeniden kilitlenir;
  // karttan açıldıysa kilit canvas düzenleme modunu kapatırdı
  openNotebook:  () => set({ notebookOpen: true, notebookRelock: typeof document !== 'undefined' && !!document.pointerLockElement }),
  closeNotebook: () => set({ notebookOpen: false, notebookForm: null }),
  showHudNotice: (text, sub = '') => set({ hudNotice: { text, sub, id: Date.now() + Math.random() } }),
  clearHudNotice: (id) => set((st) => (st.hudNotice?.id === id ? { hudNotice: null } : {})),
  setHeldNotebook: (key) => {
    try { key ? localStorage.setItem(HELD_BOOK_KEY, key) : localStorage.removeItem(HELD_BOOK_KEY) } catch {}
    set({ heldNotebook: key || null })
  },

  setHoveredTile: (tile) => set({ hoveredTile: tile }),
  setWorldMedia: (media) => set({ worldMedia: media }),
  addMedia: (item) => set((state) => ({ worldMedia: [...state.worldMedia, item] })),
  removeMedia: (id) => set((state) => ({ worldMedia: state.worldMedia.filter((m) => m.id !== id) })),
  updateMedia: (updatedItem) => set((state) => ({ worldMedia: state.worldMedia.map(m => m.id === updatedItem.id ? updatedItem : m) })),

  setFloorTexture: (texture) => set({ floorTexture: texture }),
  setHiddenWalls: (ids) => set({ hiddenWalls: ids }),
  addDoor: (ids) => set((state) => ({ hiddenWalls: [...new Set([...state.hiddenWalls, ...ids])] })),
  removeDoor: (ids) => set((state) => ({ hiddenWalls: state.hiddenWalls.filter(id => !ids.includes(id)) })),

  setHiddenOuterWalls: (ids) => set({ hiddenOuterWalls: ids }),
  addOuterDoor: (ids) => set((state) => ({ hiddenOuterWalls: [...new Set([...state.hiddenOuterWalls, ...ids])] })),
  removeOuterDoor: (ids) => set((state) => ({ hiddenOuterWalls: state.hiddenOuterWalls.filter(id => !ids.includes(id)) })),

  setHiddenOuterWalls2: (ids) => set({ hiddenOuterWalls2: ids }),
  addOuterDoor2: (ids) => set((state) => ({ hiddenOuterWalls2: [...new Set([...state.hiddenOuterWalls2, ...ids])] })),
  removeOuterDoor2: (ids) => set((state) => ({ hiddenOuterWalls2: state.hiddenOuterWalls2.filter(id => !ids.includes(id)) })),

  setCurrentRoom: (id, name, type = 'room') => set({ currentRoomId: id, currentRoomName: name, currentRoomType: type }),
  // Senkron canvas'taki oda linki: { roomId, syncGroupId, fromId } — hedef oda yüklenince
  // Player aynı grubun canvas'ının önüne ışınlar ve temizler (bkz. utils/syncSpawn)
  syncSpawn: null,
  setSyncSpawn: (syncSpawn) => set({ syncSpawn }),
  addToHistory: (id, name) => set(state => {
    const filtered = state.roomHistory.filter(r => r.id !== id)
    return { roomHistory: [...filtered, { id, name }].slice(-30) }
  }),
  setRooms: (rooms) => set({ rooms }),
  setSpecialDoors: (specialDoors) => set({ specialDoors }),
  setOuterSpecialDoors: (outerSpecialDoors) => set({ outerSpecialDoors }),
  setOuterSpecialDoors2: (outerSpecialDoors2) => set({ outerSpecialDoors2 }),
  setRoomLinks: (roomLinks) => set({ roomLinks }),
  setOuterRoomLinks: (outerRoomLinks) => set({ outerRoomLinks }),
  setOuterRoomLinks2: (outerRoomLinks2) => set({ outerRoomLinks2 }),
}))
