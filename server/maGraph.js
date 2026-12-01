// MultiAgent görev grafiği — SAF modül (I/O yok; scripts/verify-ma-graph.mjs test eder).
//
// Manifest görevleri artık bağımlılık (dependsOn) ve dosya sahipliği (owns) taşıyabilir.
// Bağımlılıkları bitmiş görevler aynı "dalga"da paralel koşar.
//
// GERİYE UYUM: dependsOn VERMEYEN manifest (eski tile'lar, mimarın eski formatı)
// tam sıralı kalır — her görev bir öncekine bağlanır. Böylece eski davranış bitişik.
//
// Paralel kurallar (arxdsilva/agent-office PARALLEL_WORK.md'den uyarlandı):
//   • aynı dalgada aynı rolden iki görev yok (rol = tek oturum anahtarı, tek sahip)
//   • aynı dalgada ortak `owns` dosyası olan iki görev yok
//   • çakışma çözümü bekleyen görev dalgada YALNIZ koşar

const ID_RE = /^[A-Za-z0-9ğüşıöçĞÜŞİÖÇ_-]{1,24}$/
const MAX_OWNS = 30

const cleanList = (v, max) => (Array.isArray(v) ? v : [])
  .map(x => String(x || '').trim()).filter(Boolean).slice(0, max)

// team[].tasks: string | { id?, text, dependsOn?, owns?, skills?, mcp? }  →  { id, text, deps?, owns, skills?, mcp? }
// Kararlı okunur ID'ler (BE-01) korunur; mimarın verdiği ID geçersiz/tekrar ise üretilir.
// Döner: { team, parallel } — parallel=true ise en az bir görev açık bağımlılık bildirdi.
export function normalizeTaskGraph(team) {
  const usedPrefix = new Set()
  const usedIds = new Set()
  const flat = []
  let explicit = false
  for (const t of team) {
    const base = String(t.role || '').replace(/[^a-zA-ZğüşıöçĞÜŞİÖÇ0-9]/g, '').slice(0, 3).toUpperCase() || 'AG'
    let pre = base
    for (let k = 2; usedPrefix.has(pre); k++) pre = `${base}${k}`
    usedPrefix.add(pre)
    t.tasks = (Array.isArray(t.tasks) ? t.tasks : []).map((x, i) => {
      const gen = `${pre}-${String(i + 1).padStart(2, '0')}`
      const obj = typeof x === 'string' ? { text: x } : (x || {})
      const text = String(obj.text ?? '').trim()
      let id = String(obj.id || '').trim()
      if (!ID_RE.test(id) || usedIds.has(id)) id = gen
      for (let k = 2; usedIds.has(id); k++) id = `${gen}-${k}`
      usedIds.add(id)
      const out = { id, text, owns: cleanList(obj.owns, MAX_OWNS) }
      // Görevin kullanacağı skill (oda .claude/skills/<ad>) ve MCP sunucu adları — worker prompt'u anar.
      const skills = cleanList(obj.skills, 6), mcp = cleanList(obj.mcp, 6)
      if (skills.length) out.skills = skills
      if (mcp.length) out.mcp = mcp
      // Görev bazlı model (önerici karmaşıklığa göre atadıysa) — rolün modelini bu görev için ezer.
      if (typeof obj.model === 'string' && /^(opus|sonnet|haiku|fable|claude-[a-z0-9.-]+)$/.test(obj.model)) out.model = obj.model
      // dependsOn: mimarın çıktısı; deps: daha önce çözülüp kaydedilmiş manifest (loop/start
      // yeniden normalize eder — kayıtlı grafik bozulmasın).
      const depsIn = obj.dependsOn ?? obj.deps
      if (Array.isArray(depsIn)) { out.dependsOn = cleanList(depsIn, 50); explicit = true }
      return out
    }).filter(x => x.text)
    for (const x of t.tasks) flat.push(x)
  }

  // Bağımlılık çöz: bilinmeyen/öz-referans atılır; dependsOn vermeyen görev bir
  // öncekine bağlanır (kısmi bilgi = temkinli sıralı). Hiç açık bilgi yoksa tamamen sıralı.
  const known = new Set(flat.map(x => x.id))
  flat.forEach((x, i) => {
    const prev = i > 0 ? [flat[i - 1].id] : []
    x.deps = explicit && Array.isArray(x.dependsOn)
      ? [...new Set(x.dependsOn.filter(d => known.has(d) && d !== x.id))]
      : prev
    delete x.dependsOn
  })

  // Döngü varsa (mimar hatası) güvenli tarafa: tamamen sıralı.
  if (hasCycle(flat)) {
    flat.forEach((x, i) => { x.deps = i > 0 ? [flat[i - 1].id] : [] })
    explicit = false
  }
  return { team, parallel: explicit }
}

function hasCycle(tasks) {
  const indeg = new Map(tasks.map(t => [t.id, 0]))
  const out = new Map(tasks.map(t => [t.id, []]))
  for (const t of tasks) for (const d of t.deps) { indeg.set(t.id, indeg.get(t.id) + 1); out.get(d).push(t.id) }
  const q = [...indeg].filter(([, n]) => n === 0).map(([id]) => id)
  let seen = 0
  while (q.length) {
    const id = q.shift(); seen++
    for (const nx of out.get(id)) { indeg.set(nx, indeg.get(nx) - 1); if (indeg.get(nx) === 0) q.push(nx) }
  }
  return seen !== tasks.length
}

// rec.tasks üzerinde: bağımlılıkları tamamlanmış bekleyen görevler (manifest sırasıyla).
// `deps` alanı olmayan kayıt (eski recall) → önceki TÜM görevler bitince hazır (sıralı).
export function readyTasks(tasks) {
  const done = new Set(tasks.filter(t => t.status === 'done').map(t => t.id))
  return tasks.filter((t, i) => t.status === 'pending' && (
    Array.isArray(t.deps)
      ? t.deps.every(d => done.has(d) || !tasks.some(x => x.id === d))
      : tasks.slice(0, i).every(p => p.status === 'done')
  ))
}

// Bu turda koşacak görevler. maxParallel=1 veya parallelOk=false → tek görev (eski davranış).
export function pickWave(tasks, { maxParallel = 1, parallelOk = false } = {}) {
  const ready = readyTasks(tasks)
  if (!ready.length) {
    // Savunma: bekleyen var ama hiçbiri hazır değil (bozuk kayıt) → ilk bekleyeni al, loop takılmasın.
    const p = tasks.find(t => t.status === 'pending')
    return p ? [p] : []
  }
  const solo = ready.find(t => t.wt?.conflict)
  if (solo) return [solo]
  if (!parallelOk || maxParallel <= 1) return [ready[0]]
  const wave = []
  const roles = new Set()
  const owned = new Set()
  for (const t of ready) {
    if (wave.length >= maxParallel) break
    if (t.wt?.conflict) continue
    if (roles.has(t.role)) continue
    const own = t.owns || []
    if (own.some(f => owned.has(f))) continue
    wave.push(t)
    roles.add(t.role)
    for (const f of own) owned.add(f)
  }
  return wave
}
