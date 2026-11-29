// Oda ekibi durumu — MultiAgent tile'ının SSE akışını "kim nerede, ne yapıyor"
// durumuna çeviren SAF reducer (three.js'e bağımlı değil; node'da test edilir:
// scripts/verify-crew.mjs). 3D sahne (AgentCrew.jsx) yalnız bu durumu çizer.
//
// Sunucu protokolü DEĞİŞMEDİ: girdi, tile'ın zaten aldığı olaylardır —
//   architect_done · ma_orchestrating · ma_task · assistant(tool_use/text) ·
//   ma_task_done · loop_verifying · loop_iteration · loop_done · error
// Paralel dalga (worktree izolasyonu): aynı anda birden çok rol çalışabilir —
//   assistant olayları `maRole` taşır (hangi worker'dan geldiği), ma_task_conflict
//   birleştirme çakışmasını bildirir, recall.activeRoles eşzamanlı rolleri listeler.
// Ek olarak tile iki yerel olay üretir: crew_sync (mount/status) ve architect_start.
//
// Fikir: develop212/agent-floor (MIT) — durum kümesi ve "kâğıt uçak" mesajlaşması
// oradan; reducer bu projenin olay akışına göre baştan yazıldı.

export const STATUSES = ['idle', 'thinking', 'working', 'waiting', 'done', 'error']

export const LEAD_ID = 'lead'
export const VERIFIER_ID = 'verifier'
export const REVIEWER_ROLE = 'code-reviewer'

const MAX_PLANES = 8
const ACTIVITY_MAX = 140

export const roleId = (role) => `role:${role}`

export function initialCrew() {
  return { agents: {}, order: [], planes: [], activeId: null, phase: null, board: '', seq: 0 }
}

function clip(s, n = ACTIVITY_MAX) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

function tail(s, n = ACTIVITY_MAX) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? '…' + t.slice(-(n - 1)) : t
}

const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || ''

// Tool çağrısını monitörde/isim etiketinde okunur tek satıra çevir.
export function describeTool(name, input = {}) {
  const i = input || {}
  switch (name) {
    case 'Write': return `Yazıyor: ${base(i.file_path)}`
    case 'Edit':
    case 'MultiEdit': return `Düzenliyor: ${base(i.file_path)}`
    case 'Read': return `Okuyor: ${base(i.file_path)}`
    case 'Bash': return `$ ${clip(i.command, 90)}`
    case 'Glob': return `Arıyor: ${clip(i.pattern, 60)}`
    case 'Grep': return `Arıyor: "${clip(i.pattern, 50)}"`
    case 'TodoWrite': return 'Yapılacakları güncelliyor'
    default: return String(name || 'araç')
  }
}

// Rol adı → okunur görünen ad ("web-frontend" → "Web Frontend").
export function prettyRole(role) {
  return String(role || '').split(/[-_\s]+/).filter(Boolean)
    .map(w => w.charAt(0).toLocaleUpperCase('tr') + w.slice(1)).join(' ')
}

function upsert(state, id, patch, { join = false, instant = false } = {}) {
  const prev = state.agents[id]
  const agents = { ...state.agents }
  let order = state.order
  if (!prev) {
    order = [...order, id]
    agents[id] = {
      id, role: '', name: '', kind: 'worker', status: 'idle', activity: '', tool: '',
      leaving: false, visit: 1, instant, ...patch,
    }
  } else {
    // Ayrılmış bir ajan yeniden katılıyorsa yeni "ziyaret": sahne yeniden yürütür.
    const rejoin = join && prev.leaving
    agents[id] = { ...prev, ...patch, ...(rejoin ? { leaving: false, visit: prev.visit + 1, instant } : {}) }
  }
  return { ...state, agents, order }
}

function setAll(state, patchFn) {
  const agents = {}
  for (const [id, a] of Object.entries(state.agents)) agents[id] = a.leaving ? a : { ...a, ...patchFn(a) }
  return { ...state, agents }
}

function plane(state, from, to, text) {
  if (!state.agents[from] || !state.agents[to] || from === to) return state
  const seq = state.seq + 1
  const planes = [...state.planes, { id: seq, from, to, text: clip(text, 90) }].slice(-MAX_PLANES)
  return { ...state, planes, seq }
}

function leave(state, id) {
  if (!state.agents[id] || state.agents[id].leaving) return state
  return upsert(state, id, { leaving: true, status: 'idle', activity: '' })
}

function ensureLead(state, instant) {
  if (state.agents[LEAD_ID]) return state
  return upsert(state, LEAD_ID, { role: 'lead', name: 'Mimar', kind: 'lead' }, { join: true, instant })
}

function ensureRole(state, role, instant) {
  const id = roleId(role)
  if (state.agents[id] && !state.agents[id].leaving) return state
  const kind = role === REVIEWER_ROLE ? 'guest' : 'worker'
  return upsert(state, id, { role, name: role === REVIEWER_ROLE ? 'Gözden Geçirici' : prettyRole(role), kind }, { join: true, instant })
}

function seatTeam(state, manifest, instant) {
  let s = ensureLead(state, instant)
  for (const m of manifest?.team || []) if (m?.role) s = ensureRole(s, m.role, instant)
  return s
}

// Ana reducer. Bilinmeyen olaylar durumu değiştirmez (aynı referans döner).
export function crewReducer(state, ev) {
  if (!ev || typeof ev !== 'object') return state
  switch (ev.type) {
    // Mount / durum yenileme: ekip masalarında, yürüme animasyonu yok.
    case 'crew_sync': {
      if (!ev.manifest) return state
      let s = seatTeam(state, ev.manifest, true)
      const rec = ev.recall
      const tasks = rec?.tasks || []
      for (const m of ev.manifest.team || []) {
        const mine = tasks.filter(t => t.role === m.role)
        const allDone = mine.length > 0 && mine.every(t => t.status === 'done')
        s = upsert(s, roleId(m.role), { status: allDone ? 'done' : 'idle', activity: '', tool: '' })
      }
      if (rec?.status === 'met') s = setAll(s, () => ({ status: 'done' }))
      else if (rec?.status === 'error') s = upsert(s, LEAD_ID, { status: 'error', activity: clip(rec.lastError || 'Koşu hatayla durdu') })
      else if (rec?.status === 'maxed') s = upsert(s, LEAD_ID, { status: 'waiting', activity: 'İterasyon tavanı doldu — senin kararın bekleniyor' })
      const active = rec?.activeRoles?.length ? rec.activeRoles : (rec?.activeRole ? [rec.activeRole] : [])
      if (ev.running && active.length) {
        for (const role of active) {
          s = ensureRole(s, role, true)
          const t = tasks.find(x => x.role === role && x.status === 'pending')
          s = upsert(s, roleId(role), { status: 'working', activity: clip(active.length > 1 ? t?.task : rec.currentStep || '') })
        }
        s = { ...s, activeId: roleId(active[active.length - 1]) }
      }
      return { ...s, board: clip(ev.manifest.goal, 200) }
    }

    case 'architect_start': {
      const s = ensureLead(state, false)
      return { ...upsert(s, LEAD_ID, { status: 'thinking', activity: 'Fikri analiz ediyor, ekibi planlıyor' }), phase: 'architecting', activeId: LEAD_ID }
    }

    case 'architect_done': {
      let s = ensureLead(state, false)
      s = upsert(s, LEAD_ID, { status: 'done', activity: `Ekip kuruldu: ${(ev.manifest?.team || []).length} rol`, tool: '' })
      // Yeniden planlama: yeni manifestte olmayan roller odadan çıkar.
      const keep = new Set((ev.manifest?.team || []).map(m => roleId(m.role)))
      for (const id of s.order) if (s.agents[id]?.kind === 'worker' && !keep.has(id)) s = leave(s, id)
      s = seatTeam(s, ev.manifest, false)
      // Mimar her yeni ekip üyesine brifing uçağı yollar.
      for (const m of ev.manifest?.team || []) s = plane(s, LEAD_ID, roleId(m.role), m.tasks?.[0]?.text || m.tasks?.[0] || 'brifing')
      return { ...s, phase: null, activeId: null, board: clip(ev.manifest?.goal, 200) }
    }

    case 'architect_error':
      return upsert(ensureLead(state, true), LEAD_ID, { status: 'error', activity: clip(ev.message) })

    case 'loop_started':
    case 'loop_state': {
      if (!state.agents[LEAD_ID]) return state
      return upsert(state, LEAD_ID, { status: 'idle', activity: 'Ekibi yönetiyor', tool: '' })
    }

    case 'ma_orchestrating':
      return { ...upsert(ensureLead(state, true), LEAD_ID, { status: 'thinking', activity: 'Sıradaki görevi seçiyor', tool: '' }), phase: 'orchestrating', activeId: null }

    case 'ma_task': {
      if (!ev.role) return state
      let s = ensureLead(state, true)
      s = ensureRole(s, ev.role, false)
      const id = roleId(ev.role)
      s = upsert(s, LEAD_ID, { status: 'idle', activity: `Görev verdi → ${prettyRole(ev.role)}` })
      s = upsert(s, id, { status: 'thinking', activity: clip(ev.task), tool: '' })
      s = plane(s, LEAD_ID, id, ev.task)
      return { ...s, phase: 'working', activeId: id }
    }

    case 'assistant': {
      // Paralel worker olayı kendi rolünü taşır; yoksa tek aktif worker / denetçi.
      const id = (ev.maRole && state.agents[roleId(ev.maRole)] ? roleId(ev.maRole) : null)
        || state.activeId || (state.phase === 'verifying' ? VERIFIER_ID : null)
      if (!id || !state.agents[id]) return state
      const blocks = ev.message?.content || []
      const tools = blocks.filter(b => b?.type === 'tool_use')
      if (tools.length) {
        const t = tools[tools.length - 1]
        return upsert(state, id, { status: 'working', tool: String(t.name || ''), activity: describeTool(t.name, t.input) })
      }
      const text = blocks.filter(b => b?.type === 'text').map(b => b.text).join(' ').trim()
      if (!text) return state
      return upsert(state, id, { status: 'thinking', activity: tail(text) })
    }

    case 'ma_task_done': {
      if (!ev.role) return state
      const id = roleId(ev.role)
      let s = upsert(state, id, { status: 'done', tool: '', activity: clip(ev.summary || 'Görev tamamlandı') })
      s = plane(s, id, LEAD_ID, ev.summary || 'tamam')
      if (ev.role === REVIEWER_ROLE) s = leave(s, id)
      return { ...s, activeId: s.activeId === id ? null : s.activeId }
    }

    case 'ma_task_conflict': {
      if (!ev.role) return state
      const id = roleId(ev.role)
      const files = (ev.files || []).slice(0, 3).join(', ')
      const s = upsert(state, id, { status: 'waiting', tool: '', activity: clip(`Birleştirmede çakışma: ${files} — çözülecek`) })
      return { ...s, activeId: s.activeId === id ? null : s.activeId }
    }

    case 'loop_verifying': {
      let s = state
      if (!s.agents[VERIFIER_ID] || s.agents[VERIFIER_ID].leaving) {
        s = upsert(s, VERIFIER_ID, { role: 'verifier', name: 'Denetçi', kind: 'verifier' }, { join: true, instant: false })
      }
      s = upsert(s, VERIFIER_ID, { status: 'thinking', activity: 'Hedefi dosyalar üzerinden denetliyor' })
      return { ...s, phase: 'verifying', activeId: null }
    }

    case 'loop_iteration': {
      let s = state
      const chk = ev.recall?.lastCheck
      // Denetçi yalnız gerçek bir doğrulama yaptıysa raporunu uçakla iletir.
      if (s.agents[VERIFIER_ID] && !s.agents[VERIFIER_ID].leaving && s.phase === 'verifying') {
        s = upsert(s, VERIFIER_ID, { status: chk?.met ? 'done' : 'idle', activity: clip(chk?.reason || '') })
        s = plane(s, VERIFIER_ID, LEAD_ID, chk?.reason || 'rapor')
        s = leave(s, VERIFIER_ID)
      }
      return { ...s, phase: null }
    }

    case 'loop_done': {
      let s = state
      if (s.agents[VERIFIER_ID]) s = leave(s, VERIFIER_ID)
      const st = ev.recall?.status
      if (st === 'met') {
        s = setAll(s, () => ({ status: 'done', tool: '' }))
        if (s.agents[LEAD_ID]) s = upsert(s, LEAD_ID, { activity: 'Proje tamamlandı — hedef doğrulandı' })
      }
      else if (st === 'maxed') s = upsert(s, LEAD_ID, { status: 'waiting', activity: 'İterasyon tavanı doldu — senin kararın bekleniyor' })
      else if (st === 'error') s = upsert(s, LEAD_ID, { status: 'error', activity: clip(ev.recall?.lastError || 'Koşu hatayla durdu') })
      else if (st === 'stopped') s = setAll(s, (a) => ({ status: a.status === 'done' ? 'done' : 'idle', tool: '' }))
      return { ...s, phase: null, activeId: null }
    }

    case 'error': {
      const id = state.activeId && state.agents[state.activeId] ? state.activeId : LEAD_ID
      if (!state.agents[id]) return state
      return upsert(state, id, { status: 'error', activity: clip(ev.message) })
    }

    case 'crew_reset':
      return initialCrew()

    default:
      return state
  }
}

// ── Yerleşim (metre biriminde, tile'a göre yerel çerçeve) ─────────────────────
// x: duvar boyunca (tile'ın sağı +), z: duvardan odaya doğru (+), y: yukarı.
// Karakterlerin "ileri" yönü -Z'dir (agent-floor geleneği): yaw 0 → duvara bakar.

export const DESK_SPACING = 1.75
export const ROW_GAP = 1.9
export const FIRST_ROW_Z = 3.4
export const MAX_COLS = 3

// Masalı koltuklar: lider (baş masa, ekibe bakar) + işçi/misafir sıraları.
// halfWidth: tile'ın metre cinsinden yarı genişliği.
export function layoutSeats(seatIds, halfWidth) {
  const seats = {}
  const n = seatIds.length
  const cols = Math.max(1, Math.min(MAX_COLS, n))
  const rows = Math.max(1, Math.ceil(n / cols))
  const backZ = FIRST_ROW_Z + (rows - 1) * ROW_GAP
  seatIds.forEach((id, i) => {
    const r = Math.floor(i / cols)
    const inRow = Math.min(cols, n - r * cols)
    const c = i % cols
    const x = (c - (inRow - 1) / 2) * DESK_SPACING
    seats[id] = { x, z: FIRST_ROW_Z + r * ROW_GAP, yaw: 0, desk: true }
  })
  const leadX = -(Math.max(halfWidth, ((cols - 1) / 2) * DESK_SPACING) + 1.3)
  seats[LEAD_ID] = { x: leadX, z: 1.5, yaw: Math.PI, desk: true }
  const verX = Math.max(halfWidth, ((cols - 1) / 2) * DESK_SPACING) + 1.0
  // Denetçi masasız: tile'ın yanında ayakta, tile'a dönük durur.
  seats[VERIFIER_ID] = { x: verX, z: 1.2, yaw: Math.atan2(verX, 1.2), desk: false, standing: true }
  return { seats, backZ, cols, rows }
}

// Kapıdan koltuğa yürüme yolu (masaların arasından geçmeyecek koridor noktaları).
export function pathToSeat(entry, seat, id, backZ) {
  const lobbyZ = backZ + 1.5
  const pts = [[entry[0], entry[1]], [entry[0] * 0.5, lobbyZ]]
  if (id === LEAD_ID) {
    pts.push([seat.x - 0.9, lobbyZ], [seat.x - 0.9, seat.z - 0.85], [seat.x, seat.z - 0.85])
  } else if (seat.standing) {
    pts.push([seat.x, lobbyZ])
  } else {
    const aisle = seat.x + DESK_SPACING / 2
    pts.push([aisle, lobbyZ], [aisle, seat.z + 0.75], [seat.x, seat.z + 0.75])
  }
  pts.push([seat.x, seat.z])
  return pts
}

// Koltuk sırası: kalıcı ekip önce (manifest sırası), misafirler (reviewer) sonda.
export function seatOrder(state) {
  // Ayrılanın masası kalkar; karakter çıkış yolunu kendi kayıtlı koltuğundan yürür.
  const ids = state.order.filter(id => id !== LEAD_ID && id !== VERIFIER_ID && state.agents[id] && !state.agents[id].leaving)
  const workers = ids.filter(id => state.agents[id].kind === 'worker')
  const guests = ids.filter(id => state.agents[id].kind === 'guest')
  return [...workers, ...guests]
}
