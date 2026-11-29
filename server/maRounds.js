// Agent Setups değişiklik turları (DEGISIKLIK-TURU-PLAN.md, Aşama 1).
//
// Tur 0 = onaylı ortam planının koşusu; Tur N = koşu bittikten sonra gelen bir değişiklik
// isteği. Kayıt proje klasöründe, ortam meta dosyasının yanında:
//
//   room-projects/<oda>/.focusroom/rounds.json
//     { version, baseKey, rounds: [Round], archived: [{ baseKey, archivedAt, rounds }] }
//
// baseKey = envManifest().key (ortam planının özeti). Ortam yeniden onaylanıp plan
// değişirse eski turlar arşive taşınır ve sayaç sıfırlanır (resetMaRun semantiği).
//
// Model çağrısı YOK; yan etki yalnız dosya sistemi (yollar çağırandan gelir).

import fs from 'fs'
import path from 'path'

export const ROUNDS_VERSION = 1
const MAX_REQUEST = 4000
const MAX_ARCHIVED = 10

const roundsPath = (dir) => path.join(dir, '.focusroom', 'rounds.json')

const empty = (baseKey = null) => ({ version: ROUNDS_VERSION, baseKey, rounds: [], archived: [] })

export function readRounds(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(roundsPath(dir), 'utf8'))
    if (!j || !Array.isArray(j.rounds)) return empty()
    return { ...empty(), ...j, archived: Array.isArray(j.archived) ? j.archived : [] }
  } catch { return empty() }
}

export function writeRounds(dir, data) {
  const p = roundsPath(dir)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
  fs.renameSync(tmp, p)
}

// Ortam planı değiştiyse (baseKey farklı) mevcut turları arşivle, sayacı sıfırla.
// Döner: { store, archived } — archived: bu çağrıda arşive giden tur sayısı.
export function ensureBase(store, baseKey) {
  if (store.baseKey === baseKey) return { store, archived: 0 }
  const archived = store.rounds.length
  const next = { ...store, baseKey, rounds: [] }
  if (archived) {
    next.archived = [{ baseKey: store.baseKey, archivedAt: new Date().toISOString(), rounds: store.rounds }, ...store.archived].slice(0, MAX_ARCHIVED)
  }
  return { store: next, archived }
}

export const lastRound = (store) => store.rounds.reduce((a, r) => (!a || r.n > a.n ? r : a), null)
export const nextRoundNo = (store) => (lastRound(store)?.n ?? 0) + 1

// Koşu sonucu (recall) → turun kalıcı özeti. Recall bir sonraki turda silinir; tarih bu.
export function summarizeRecall(rec) {
  if (!rec) return {}
  const u = rec.usage || {}
  return {
    status: rec.status || null,
    iterations: rec.iteration || 0,
    verdict: rec.lastCheck ? { met: !!rec.lastCheck.met, reason: String(rec.lastCheck.reason || '').slice(0, 400) } : null,
    usage: { output: u.output || 0, cacheWrite: u.cacheWrite || 0, cacheRead: u.cacheRead || 0, input: u.input || 0, calls: u.calls || 0, quotaPoints: u.quotaPoints ?? null },
    tasks: (rec.tasks || []).map(t => ({ id: t.id, role: t.role, task: String(t.task || '').slice(0, 200), status: t.status })),
    review: rec.review ? String(rec.review).slice(0, 600) : null,
  }
}

// Turu ekle ya da güncelle (n'e göre). Yalnız verilen alanlar değişir.
export function upsertRound(store, n, fields) {
  const i = store.rounds.findIndex(r => r.n === n)
  const rounds = [...store.rounds]
  if (i >= 0) rounds[i] = { ...rounds[i], ...fields }
  else rounds.push({ n, ...fields })
  rounds.sort((a, b) => a.n - b.n)
  return { ...store, rounds }
}

// ── Boyut kapısı ──────────────────────────────────────────────────────────────
// 'direct': tek ajan, tek görev. 'team': artımlı planlayıcı gerekir (Aşama 2).
// Ölçüt istek METNİ — projenin büyüklüğü değil: "oyuna skor ekle" küçük bir değişikliktir,
// "oyun" kelimesi onu ekip işine çevirmez (classifyIdeaScale'in tersine). Ekip sinyali
// yapı değiştiren işler: baştan yazma, yeni katman (backend/veritabanı/auth), taşıma.
const TEAM_RE = /baştan|sıfırdan|yeniden\s*yaz|rewrite|refactor|yeniden\s*yapılandır|mimari|architecture|backend|sunucu\s*tarafı|server[\s-]*side|\bapi\b|veri\s*taban|database|sqlite|postgres|mongo|prisma|\bauth|kimlik\s*doğrula|login|giriş\s*yap|üyelik|kayıt\s*ol|ödeme|payment|websocket|gerçek\s*zaman|realtime|çok\s*oyunculu|multiplayer|docker|deploy|yayına\s*al|migration|taşı(?!n)|framework|react'?[ae]\b|vue'?[ay]a\b|typescript'?e\b|yeni\s*sayfa|sayfalar|çok\s*sayfa|multi-?page|i18n|çok\s*dil/i
const MAX_DIRECT_CHARS = 600
const MAX_DIRECT_ASKS = 4

// İstekteki ayrı iş sayısı (madde işaretli / numaralı satırlar ya da cümleler).
function askCount(text) {
  const bullets = text.split('\n').filter(l => /^\s*([-*•]|\d+[.)])\s+/.test(l)).length
  if (bullets) return bullets
  return text.split(/[.!?](?:\s|$)/).map(s => s.trim()).filter(s => s.length > 8).length
}

export function classifyChangeScale(request) {
  const t = String(request || '').trim()
  if (TEAM_RE.test(t)) return { scale: 'team', reason: 'yapısal değişiklik sinyali' }
  if (t.length > MAX_DIRECT_CHARS) return { scale: 'team', reason: `uzun istek (${t.length} > ${MAX_DIRECT_CHARS} karakter)` }
  const asks = askCount(t)
  if (asks > MAX_DIRECT_ASKS) return { scale: 'team', reason: `çok parçalı istek (${asks} iş)` }
  return { scale: 'direct', reason: 'küçük değişiklik' }
}

// ── Direct tur ────────────────────────────────────────────────────────────────
// İstekte geçen dosya adları ("style.css'i", "app.js içinde").
export function mentionedFiles(request) {
  const out = new Set()
  for (const m of String(request || '').matchAll(/[\w./-]+\.(?:m?js|jsx|tsx?|css|scss|html?|json|md|py|svg)\b/gi)) out.add(m[0].replace(/^\.\//, ''))
  return [...out]
}

// Görevin sahibi: isteğin andığı dosyaları planda "owns" eden ajan; yoksa planda en çok
// görevi olan ajan (projeyi kuran); plan yoksa ilk ajan. agents: [{ name, model }].
export function pickOwner({ request, plan, agents }) {
  if (!agents?.length) return null
  const tasks = plan?.tasks || []
  const files = mentionedFiles(request).map(f => path.basename(f).toLowerCase())
  const score = new Map(agents.map(a => [a.name, { owns: 0, tasks: 0 }]))
  for (const t of tasks) {
    const s = score.get(t.agent)
    if (!s) continue
    s.tasks++
    if (files.length) s.owns += (t.owns || []).filter(o => files.includes(path.basename(o).toLowerCase())).length
  }
  const ranked = [...agents].sort((a, b) => {
    const x = score.get(a.name), y = score.get(b.name)
    return (y.owns - x.owns) || (y.tasks - x.tasks)
  })
  return ranked[0]
}

// Projenin kendi kontrol komutları — regresyon kriteri (package.json scripts).
export function projectChecks(dir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    return ['build', 'test', 'smoke'].filter(s => typeof pkg.scripts?.[s] === 'string' && !/no test specified/.test(pkg.scripts[s])).map(s => `npm run ${s}`)
  } catch { return [] }
}

export function roundGoal(request, checks) {
  const reg = checks.length
    ? `Projenin mevcut kontrol komutları (${checks.join(', ')}) hâlâ 0 ile çıkıyor.`
    : 'İsteğin dışındaki mevcut dosyalar ve davranış bozulmadı.'
  return `Değişiklik isteği projede karşılandı: "${request}". ${reg}`
}

// Ajan prompt'una girecek kısa geçmiş: son k turun isteği + sonucu.
export function roundContext(store, k = 3) {
  const rs = store.rounds.filter(r => r.n > 0 && r.request).slice(-k)
  if (!rs.length) return ''
  const LABEL = { met: 'tamamlandı', maxed: 'hedef karşılanmadı', error: 'hata', stopped: 'durduruldu', running: 'çalışıyor', planned: 'planlandı' }
  const st = (r) => LABEL[r.status] || 'planlandı'
  return rs.map(r => `- Tur ${r.n} (${st(r)}): ${String(r.request).replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')
}

// Direct turun ham manifest'i — çağıran parseManifest'ten geçirir (görev grafiği
// normalizasyonu orada). owner: { name, model }.
export function directRoundSpec({ n, request, owner, checks, brief, stack = [] }) {
  const text = `Değişiklik isteği (Tur ${n}): ${request}\n`
    + 'Proje zaten çalışıyor: önce ilgili dosyaları oku, yalnız bu isteğin gerektirdiği yerleri Edit ile değiştir. '
    + 'İstek dışındaki davranışı bozma; projede test varsa ilgili testi ekle ya da güncelle.'
  return {
    stack,
    goal: roundGoal(request, checks),
    projectBrief: brief || '',
    team: [{ role: owner.name, agentProfile: owner.name, model: owner.model || 'sonnet', tasks: [{ id: `R${n}-01`, text, dependsOn: [], owns: mentionedFiles(request) }] }],
  }
}

export function validateRequest(request) {
  const t = String(request || '').trim()
  if (t.length < 3) return { ok: false, error: 'Değişiklik isteğini yaz.' }
  if (t.length > MAX_REQUEST) return { ok: false, error: `İstek çok uzun (en fazla ${MAX_REQUEST} karakter).` }
  return { ok: true, request: t }
}
