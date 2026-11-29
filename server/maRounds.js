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
  const LABEL = { met: 'tamamlandı', maxed: 'hedef karşılanmadı', error: 'hata', stopped: 'durduruldu', running: 'çalışıyor', planned: 'planlandı', undone: 'GERİ ALINDI — değişiklikleri artık projede yok' }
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

// ── Artımlı planlayıcı (Aşama 2) ──────────────────────────────────────────────
// Boyut kapısı "team" dediğinde tek atış, araçsız bir model çağrısı isteği mevcut
// ekibe dağıtılmış en küçük görev planına çevirir (spawnProfiles 'round-plan').
// Model ne derse desin güvenlik kuralları burada kodla uygulanır: en fazla 4 görev,
// yalnız mevcut ajanlar, "baştan yaz" görevi yok, owns'suz görev sıraya bağlanır.
const MAX_ROUND_TASKS = 4
// Yalnız PROJE düzeyinde yeniden yazma. Geniş desen (sıfırdan kur / yeniden yaz) meşru
// görevleri düşürüyordu (2026-11-29 e2e: "sayacı sıfırdan kur…" içeren arayüz görevi düştü,
// plan tek göreve indi, kurtarma turu yanlış role gitti). Dosya düzeyi disiplin worker prompt'unda.
const REWRITE_RE = /(proje|uygulama|kod\s*taban|her\s*şey|tamam)\S*\s+(\S+\s+){0,2}?(baştan|sıfırdan)\s*(yaz|oluştur|kur|yap)|(baştan|sıfırdan)\s+(yeni\s+)?(bir\s+)?(proje|uygulama)\b|rewrite\s+(the\s+)?(whole|entire)\b/i

export const CHANGE_PLAN_SYSTEM = `Sen çalışan bir yazılım projesinin değişiklik planlayıcısısın. Kullanıcının değişiklik isteğini, projenin MEVCUT ekibindeki ajanlara dağıtılacak en küçük artımlı görev planına çevirirsin. Kod yazmazsın, araç kullanamazsın; yalnız JSON üretirsin.

Kurallar:
- Proje zaten çalışıyor. Yalnız isteğin gerektirdiği değişiklikleri planla. Projeyi baştan yazma ya da var olan bir dosyayı yeniden oluşturma görevi verme; görevler mevcut dosyalarda hedefli değişiklik ya da yeni dosya ekleme olsun.
- Yalnız verilen ajanları kullan ("agent" alanı onlardan birinin adı). İstek mevcut ajanların hiçbirinin işine girmiyorsa (ör. ekipte olmayan yeni bir dil ya da altyapı) "needsReassess": true yaz, nedenini "reassessReason"a koy ve "tasks"ı boş bırak.
- En fazla ${MAX_ROUND_TASKS} görev. İş tek ajanın tek turda bitireceği kadar küçükse TEK görev yaz.
- Her görev "owns" alanında oluşturacağı ya da değiştireceği dosyaları listeler. Aynı anda koşabilecek iki görev ortak dosya paylaşmasın. Gerçek bağımlılık yoksa "dependsOn": [] — bağımsız görevler paralel koşar.
- Yeni paket gerekiyorsa package.json değişikliği ve kurulum TEK bir ilk görevde olsun; ona ihtiyaç duyan görevler dependsOn ile ona bağlansın.
- "goal" bağımsız bir doğrulayıcı tarafından denetlenir: dosyaları okuyabilir ve kısa kabuk komutları çalıştırabilir, ama tarayıcı AÇAMAZ. Her kriter bir dosyanın içeriği ya da bir komutun çıkış koduyla kanıtlanabilsin. Projenin kontrol komutları verildiyse "hâlâ 0 ile çıkıyor" kriterini ekle. "Görünüyor", "güzel" gibi göz isteyen ifadeler kullanma.

SADECE şu JSON'u üret (başka metin yok):
{"needsReassess": false, "reassessReason": "", "goal": "<doğrulanabilir hedef>", "tasks": [{"id": "<R<tur>-01>", "agent": "<ajan adı>", "text": "<somut görev>", "dependsOn": [], "owns": ["<dosya yolu>"]}], "why": "<1 cümle: neden bu bölüş>"}`

const fmDescription = (content) => /^description:\s*(.+)$/m.exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(content || '')?.[1] || '')?.[1]?.replace(/^["']|["']$/g, '').trim() || ''

// agents: RoomEnv.readEnv().agents ({ name, content }). snapshot: RoomEnv.projectSnapshot().
export function buildChangePlanPrompt({ n, request, plan, agents, claudeMd = '', snapshot = null, lastDiffStat = '', history = '', checks = [] }) {
  const ag = agents.map(a => `- ${a.name}: ${fmDescription(a.content) || '(açıklama yok)'}`).join('\n') || '- (yok)'
  const planTxt = plan ? `Hedef: ${plan.goal}\n${(plan.tasks || []).map(t => `- [${t.agent}] ${t.text}${t.owns?.length ? ` (dosyalar: ${t.owns.join(', ')})` : ''}`).join('\n')}` : '(yok)'
  const files = snapshot ? `${(snapshot.files || []).map(f => `- ${f}`).join('\n') || '- (boş)'}${snapshot.truncated ? `\n(toplam ${snapshot.total} dosya, ilk ${snapshot.files.length} gösterildi)` : ''}` : '(bilinmiyor)'
  return `# Değişiklik isteği (Tur ${n})
${request}

## Ekip (yalnız bunlar)
${ag}

## Projenin ilk planı
${planTxt}

## Önceki değişiklik turları
${history || '(yok)'}
${lastDiffStat ? `\n## Son turda değişen dosyalar\n${lastDiffStat}\n` : ''}
## Proje talimatları (CLAUDE.md, baş)
${String(claudeMd || '').slice(0, 2000) || '(yok)'}

## Dosyalar
${files}
${snapshot?.packageJson ? `\npackage.json:\n\`\`\`json\n${snapshot.packageJson}\n\`\`\`` : ''}
## Kontrol komutları
${checks.length ? checks.join(', ') : '(yok)'}

Görev id'lerini R${n}-01, R${n}-02 … biçiminde yaz. Sistem yönergendeki JSON'u üret.`
}

function extractJson(text) {
  const t = String(text || '')
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t)
  const body = fence ? fence[1] : t
  const a = body.indexOf('{'), b = body.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try { return JSON.parse(body.slice(a, b + 1)) } catch { return null }
}

// Model çıktısı → güvenli tur planı. normalizePlan: RoomEnv.normalizePlan (bilinmeyen ajan düşer).
// Döner: null (geçersiz) | { needsReassess, reason } | { plan: { goal, tasks }, scale, dropped, why }
export function parseChangePlan(text, { n, agentNames, normalizePlan }) {
  const j = extractJson(text)
  if (!j || typeof j !== 'object') return null
  if (j.needsReassess === true) return { needsReassess: true, reason: String(j.reassessReason || 'İstek mevcut ekibin dışında.').slice(0, 400) }
  const dropped = []
  const raw = (Array.isArray(j.tasks) ? j.tasks : []).filter(t => {
    if (t && typeof t.text === 'string' && REWRITE_RE.test(t.text)) { dropped.push(`baştan yazma görevi: ${t.text.slice(0, 40)}`); return false }
    return true
  })
  const np = normalizePlan({ goal: j.goal, tasks: raw }, agentNames)
  dropped.push(...(np?.dropped || []))
  if (!np?.plan) return { plan: null, dropped }
  let tasks = np.plan.tasks
  if (tasks.length > MAX_ROUND_TASKS) {
    dropped.push(...tasks.slice(MAX_ROUND_TASKS).map(t => `görev (fazla): ${t.text.slice(0, 40)}`))
    tasks = tasks.slice(0, MAX_ROUND_TASKS)
  }
  // Kararlı id'ler (R<n>-NN) — dependsOn eşlenir; kesilen görevlere bağımlılık düşer.
  const map = new Map(tasks.map((t, i) => [t.id, `R${n}-${String(i + 1).padStart(2, '0')}`]))
  tasks = tasks.map(t => ({ ...t, id: map.get(t.id), dependsOn: t.dependsOn.filter(d => map.has(d)).map(d => map.get(d)) }))
  // owns'suz görev hangi dosyalara dokunacağını söylemiyor → paralel koşmasın: öncekine bağla.
  for (let i = 1; i < tasks.length; i++) {
    const t = tasks[i]
    if ((!t.owns.length || !tasks[i - 1].owns.length) && !t.dependsOn.length) t.dependsOn = [tasks[i - 1].id]
  }
  return { plan: { goal: np.plan.goal, tasks }, scale: tasks.length === 1 ? 'direct' : 'team', dropped, why: String(j.why || '').slice(0, 300) }
}

// Görevi olmayan oda ajanları da tur manifestinde (tasks: []) — doğrulama eksik bulunca
// orkestratörün kurtarma görevi işi doğru role verebilsin (yalnız görevli roller olsaydı
// arayüz işi mantık ajanına gidiyordu). members: [{ name, model }].
export function withIdleMembers(team, members) {
  const have = new Set(team.map(t => t.role))
  return [...team, ...members.filter(a => !have.has(a.name)).map(a => ({ role: a.name, agentProfile: a.name, model: a.model || 'sonnet', tasks: [] }))]
}

// Planlanmış turun ham manifest'i (görevler ajana göre gruplanır). models: { ajan: model }.
export function teamRoundSpec({ n, plan, models, brief, stack = [] }) {
  const order = []
  const byAgent = new Map()
  for (const t of plan.tasks) {
    if (!byAgent.has(t.agent)) { byAgent.set(t.agent, []); order.push(t.agent) }
    byAgent.get(t.agent).push({ id: t.id, text: `Değişiklik turu ${n}: ${t.text}`, dependsOn: t.dependsOn, owns: t.owns })
  }
  return {
    stack, goal: plan.goal, projectBrief: brief || '',
    team: order.map(a => ({ role: a, agentProfile: a, model: models[a] || 'sonnet', tasks: byAgent.get(a) })),
  }
}
