// Oda proje ortamı — her oda projesi kendi Claude Code proje düzenini taşır:
//
//   room-projects/<oda>/
//     CLAUDE.md                    proje talimatları (kullanıcı yazar)
//     .claude/rules/*.md           kurallar (kullanıcı yazar)
//     .claude/settings.json        hook'lar, izinler, env (kullanıcı yazar)
//     .claude/settings.local.json  SİSTEM: claudeMdExcludes (üst klasör CLAUDE.md sızıntısı)
//     .claude/skills/<ad>/         seçilen skill'lerin kopyası
//     .focusroom/env.json          SİSTEM: seçim kaydı (MCP adları, skill'ler, onay zamanı)
//
// Neden yerel düzen: oda klasörü terminalde / VS Code'da açıldığında da aynı talimat,
// skill ve hook'lar yüklenir (VS Code paritesi); paralel görev worktree'leri .claude/'ı
// commit'ten alır. Oda ajanları `--setting-sources project,local` ile koşar: kullanıcının
// global ayarları/skill'leri/eklentileri girmez, yalnız odanınkiler.
//
// MCP anahtarları odaya YAZILMAZ: env.json yalnız sunucu ADLARINI tutar; spawn anında
// ~/.claude.json'dan geçici bir --mcp-config üretilir (buildMcpConfig). Oda klasörü git
// deposu olduğu için .mcp.json'a anahtar yazmak onu commit'lere ve worktree'lere taşırdı.
//
// Saf olmayan tek bağımlılık dosya sistemi; yollar çağırandan gelir (test edilebilir).

import fs from 'fs'
import path from 'path'
import { DEFAULT_AGENT_MODEL, DEFAULT_AGENT_EFFORT, proposedModel } from '../src/utils/roomEnv.js'
import { normalizeHarnessPlan, GENERATOR, EVALUATOR, GENERATOR_BODY, EVALUATOR_BODY } from './harness.js'

export const ENV_VERSION = 1
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_TEXT = 200_000          // CLAUDE.md / kural / settings başına üst sınır (bayt)
const MAX_RULES = 40
const MAX_IDEA = 20_000
const SKILL_COPY_SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv'])

const metaPath = (dir) => path.join(dir, '.focusroom', 'env.json')
const rulesDir = (dir) => path.join(dir, '.claude', 'rules')
const agentsDir = (dir) => path.join(dir, '.claude', 'agents')
// Ajan profili adı: MultiAgent'ın readAgentProfile'ı [a-zA-Z0-9_-] dışını atar → aynı kısıt.
const AGENT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/
const MAX_AGENTS = 12

function readMdDir(d) {
  try {
    return fs.readdirSync(d).filter(f => f.endsWith('.md')).sort()
      .map(f => ({ name: f.slice(0, -3), content: readText(path.join(d, f)) || '' }))
  } catch { return [] }
}
// Profilin gövdesi (frontmatter hariç) — MultiAgent boş gövdeli profili yok sayar.
export function agentBody(content) {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(content || '')
  return (m ? content.slice(m[0].length) : content || '').trim()
}
// Claude Code alt-ajan / MultiAgent rol profili dosyası.
export function agentFile({ name, description = '', model = DEFAULT_AGENT_MODEL, effort = DEFAULT_AGENT_EFFORT, body }) {
  const d = String(description).replace(/\s+/g, ' ').trim()
  return `---\nname: ${name}\ndescription: ${JSON.stringify(d)}\nmodel: ${model}\neffort: ${effort}\n---\n\n${String(body).trim()}\n`
}

// Tile klasörün sahibidir: listede olmayan .md silinir, listedekiler yazılır.
function syncMdDir(d, items) {
  fs.mkdirSync(d, { recursive: true })
  const keep = new Set(items.map(r => `${r.name}.md`))
  for (const f of fs.readdirSync(d)) if (f.endsWith('.md') && !keep.has(f)) fs.rmSync(path.join(d, f), { force: true })
  for (const r of items) writeAtomic(path.join(d, `${r.name}.md`), r.content)
}
const skillsDir = (dir) => path.join(dir, '.claude', 'skills')

function readText(p) { try { return fs.readFileSync(p, 'utf8') } catch { return null } }
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null } }
function writeAtomic(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.tmp-${process.pid}`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, p)
}

const companionsPath = dir => path.join(dir, '.focus-room', 'companions.json')

function existingCompanions(dir, companions) {
  return companions.filter(({ profile }) =>
    fs.statSync(path.join(agentsDir(dir), `${profile}.md`), { throwIfNoEntry: false })?.isFile()
  )
}

function writeCompanions(dir, companions) {
  writeAtomic(companionsPath(dir), `${JSON.stringify(companions, null, 2)}\n`)
}

export function saveCompanions(dir, companions) {
  const saved = existingCompanions(dir, companions)
  writeCompanions(dir, saved)
  return saved
}

export function readCompanions(dir) {
  const saved = readJson(companionsPath(dir))
  if (!Array.isArray(saved)) return []
  const companions = saved.filter(agent => (
    agent && typeof agent.profile === 'string' && AGENT_NAME_RE.test(agent.profile)
      && /^\d+$/.test(String(agent.roomEnvId)) && /^\d+$/.test(String(agent.kodcuId))
  )).map(agent => ({
    profile: agent.profile, roomEnvId: String(agent.roomEnvId), kodcuId: String(agent.kodcuId),
    side: Array.isArray(agent.side) && agent.side.length === 2 && agent.side.every(Number.isFinite) ? agent.side : null,
  }))
  const existing = existingCompanions(dir, companions)
  if (existing.length !== companions.length) writeCompanions(dir, existing)
  return existing
}

export function readMeta(dir) {
  const m = readJson(metaPath(dir))
  return m && typeof m === 'object' ? m : null
}

// Kapı: CLAUDE.md boş değil VE seçim (MCP + skill; bilinçli "hiçbiri" de seçimdir)
// kaydedilip onaylanmış. Eksikler kullanıcıya gösterilecek sırayla döner.
export function envStatus(dir) {
  const meta = readMeta(dir)
  const claudeMd = readText(path.join(dir, 'CLAUDE.md')) || ''
  const missing = []
  if (!claudeMd.trim()) missing.push('CLAUDE.md (proje talimatları) boş')
  if (!meta?.confirmedAt) missing.push('MCP ve skill seçimi kaydedilip onaylanmadı')
  return { ready: missing.length === 0, missing, confirmedAt: meta?.confirmedAt || null }
}

// Tile'ın düzenleyeceği her şey.
export function readEnv(dir) {
  const meta = readMeta(dir) || {}
  const rules = readMdDir(rulesDir(dir))
  const agents = readMdDir(agentsDir(dir))
  return {
    idea: typeof meta.idea === 'string' ? meta.idea : '',
    claudeMd: readText(path.join(dir, 'CLAUDE.md')) || '',
    rules,
    agents,
    settings: readText(path.join(dir, '.claude', 'settings.json')) || '',
    mcp: Array.isArray(meta.mcp) ? meta.mcp : [],
    skills: Array.isArray(meta.skills) ? meta.skills : [],
    plan: meta.plan && typeof meta.plan === 'object' ? meta.plan : null,
    confirmedAt: meta.confirmedAt || null,
    status: envStatus(dir),
  }
}

// ── Ekip planı ────────────────────────────────────────────────────────────────
// Önerici, Ajanlar sütunundaki rollerle çalışacak görev planını da yazar; Agent Setups
// tile'ının MultiAgent sütunu bu planla doğrudan başlar (ayrı mimar çağrısı yok).
// { stack: string[], goal: string, tasks: [{ id, agent, text, dependsOn[], owns[], skills[], mcp[] }] }
// skills/mcp (2026-11-30): görevin KULLANACAĞI skill id'leri ve MCP sunucuları. Worker'ın
// prompt'u bunları adıyla anar ("önce Skill aracıyla X'i çağır"). allowed verilirse
// (kayıt anı) yalnız ortamda seçili olanlar kalır.
const MAX_PLAN_TASKS = 12
const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/
export function normalizePlan(plan, agentNames, allowed = {}) {
  if (!plan || typeof plan !== 'object') return null
  const names = new Set(agentNames)
  const goal = typeof plan.goal === 'string' ? plan.goal.trim().slice(0, 4000) : ''
  const stack = (Array.isArray(plan.stack) ? plan.stack : []).filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 60)).slice(0, 12)
  const tasks = []
  const dropped = []
  for (const t of Array.isArray(plan.tasks) ? plan.tasks : []) {
    const text = typeof t?.text === 'string' ? t.text.trim().slice(0, 1000) : ''
    const agent = typeof t?.agent === 'string' ? t.agent.trim() : ''
    if (!text) continue
    if (!names.has(agent)) { dropped.push(`görev (${agent || 'rolsüz'}): ${text.slice(0, 40)}`); continue }
    if (tasks.length >= MAX_PLAN_TASKS) { dropped.push(`görev (fazla): ${text.slice(0, 40)}`); continue }
    let id = typeof t.id === 'string' && TASK_ID_RE.test(t.id.trim()) ? t.id.trim() : ''
    if (!id || tasks.some(x => x.id === id)) id = `T-${String(tasks.length + 1).padStart(2, '0')}`
    const strs = (a) => (Array.isArray(a) ? a : []).filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 200)).slice(0, 20)
    const pick = (a, ok) => strs(a).filter(x => !ok || ok.has(x)).slice(0, 6)
    const task = { id, agent, text, dependsOn: strs(t.dependsOn), owns: strs(t.owns), skills: pick(t.skills, allowed.skills), mcp: pick(t.mcp, allowed.mcp) }
    const model = proposedModel(t.model)   // isteğe bağlı: rolün modelinden farklıysa görev bazlı
    if (model) task.model = model
    tasks.push(task)
  }
  const ids = new Set(tasks.map(t => t.id))
  for (const t of tasks) t.dependsOn = t.dependsOn.filter(d => ids.has(d) && d !== t.id)
  if (!goal || !tasks.length) return { plan: null, dropped }
  return { plan: { stack, goal, tasks }, dropped }
}

// ── Kataloglar ────────────────────────────────────────────────────────────────

function skillDescription(skillMd) {
  const text = readText(skillMd) || ''
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)
  const d = fm && /^description:\s*(.+)$/m.exec(fm[1])
  return d ? d[1].replace(/^["']|["']$/g, '').trim().slice(0, 500) : ''
}

// Kullanıcı skill'leri (~/.claude/skills/<ad>/SKILL.md, symlink olabilir) + kurulu
// eklentilerin skill'leri (installed_plugins.json → installPath/skills/<ad>/SKILL.md).
// id: 'user:<ad>' | 'plugin:<eklenti>:<ad>'. dir: odadaki .claude/skills/<dir> adı —
// aynı adlı iki skill çakışırsa eklenti olanı '<eklenti>-<ad>' olur.
// builtinRoot: Focus Room'un kendi skill'leri (server/builtin-skills/<ad>/) — id 'builtin:<ad>',
// en önce gelir (düz adı alır).
export function listSkills({ userSkillsRoot, pluginsFile, builtinRoot = null }) {
  const out = []
  if (builtinRoot) {
    try {
      for (const name of fs.readdirSync(builtinRoot).sort()) {
        const src = path.join(builtinRoot, name)
        const md = path.join(src, 'SKILL.md')
        if (!NAME_RE.test(name) || !fs.existsSync(md)) continue
        out.push({ id: `builtin:${name}`, name, source: 'Focus Room', src, description: skillDescription(md) })
      }
    } catch {}
  }
  try {
    for (const name of fs.readdirSync(userSkillsRoot).sort()) {
      const src = path.join(userSkillsRoot, name)
      const md = path.join(src, 'SKILL.md')
      if (!NAME_RE.test(name) || !fs.existsSync(md)) continue
      out.push({ id: `user:${name}`, name, source: 'kullanıcı', src, description: skillDescription(md) })
    }
  } catch {}
  const installed = readJson(pluginsFile)?.plugins || {}
  for (const [key, entries] of Object.entries(installed)) {
    const plugin = key.split('@')[0]
    const entry = (Array.isArray(entries) ? entries : [entries]).find(e => e?.installPath)
    if (!entry || !NAME_RE.test(plugin)) continue
    const root = path.join(entry.installPath, 'skills')
    let names = []
    try { names = fs.readdirSync(root).sort() } catch { continue }
    for (const name of names) {
      const src = path.join(root, name)
      const md = path.join(src, 'SKILL.md')
      if (!NAME_RE.test(name) || !fs.existsSync(md)) continue
      out.push({ id: `plugin:${plugin}:${name}`, name, source: `eklenti: ${plugin}`, plugin, src, description: skillDescription(md) })
    }
  }
  // İlk gelen (kullanıcı skill'leri önce) düz adı alır; aynı adlı sonrakiler eklenti
  // önekiyle ayrışır (eklenti adı skill adıyla aynıysa '<ad>-plugin').
  const used = new Set()
  for (const s of out) {
    let d = s.name
    if (used.has(d)) d = s.plugin && s.plugin !== s.name ? `${s.plugin}-${s.name}` : `${s.name}-plugin`
    for (let n = 2; used.has(d); n++) d = `${s.name}-${n}`
    used.add(d)
    s.dir = d
  }
  return out
}

// ~/.claude.json mcpServers → istemciye gidecek güvenli özet (komut/URL/anahtar YOK).
export function listMcpServers(globalCfg) {
  const servers = globalCfg?.mcpServers || {}
  return Object.entries(servers).map(([name, s]) => ({
    name,
    type: s?.type || (s?.url ? 'http' : 'stdio'),
  }))
}

// Spawn anında: seçili adlar → --mcp-config içeriği. Bilinmeyen ad sessizce düşer.
export function buildMcpConfig(selected, globalCfg) {
  const servers = globalCfg?.mcpServers || {}
  const mcpServers = {}
  for (const name of selected || []) if (servers[name]) mcpServers[name] = servers[name]
  return { mcpServers, count: Object.keys(mcpServers).length }
}

// cwd → oda kimliği: <root>/<oda>/… ya da görev worktree'si <root>/.worktrees/<oda>/<görev>/…
export function roomIdForCwd(root, cwd) {
  const rel = path.relative(path.resolve(root), path.resolve(cwd || ''))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  const parts = rel.split(path.sep)
  return parts[0] === '.worktrees' ? (parts[1] || null) : parts[0]
}

// ── Üst klasör CLAUDE.md sızıntısı ────────────────────────────────────────────
// Claude Code CLAUDE.md ve .claude/rules'u cwd'den köke kadar HER üst klasörden yükler.
// Oda klasörü (ve görev worktree'leri) uygulamanın kendi deposunun içinde durduğu için
// uygulamanın CLAUDE.md'si (graphify talimatı, push kuralı) oda ajanlarına sızıyordu.
// containerDir'in (room-projects/) kendisi ve tüm ataları için kalıplar.
export function parentExcludes(containerDir) {
  const out = []
  let d = path.resolve(containerDir)
  for (;;) {
    out.push(path.join(d, 'CLAUDE.md'), path.join(d, 'CLAUDE.local.md'),
      path.join(d, '.claude', 'CLAUDE.md'), path.join(d, '.claude', 'rules', '**'))
    const up = path.dirname(d)
    if (up === d) break
    d = up
  }
  return out
}

// ── Doğrulama + yazma ─────────────────────────────────────────────────────────

export function validatePayload(p, { skillCatalog, mcpCatalog }) {
  const errs = []
  if (typeof p?.claudeMd !== 'string' || !p.claudeMd.trim()) errs.push('CLAUDE.md boş olamaz')
  else if (Buffer.byteLength(p.claudeMd) > MAX_TEXT) errs.push('CLAUDE.md çok büyük')
  const rules = Array.isArray(p?.rules) ? p.rules : []
  if (rules.length > MAX_RULES) errs.push(`En fazla ${MAX_RULES} kural dosyası`)
  const seen = new Set()
  for (const r of rules) {
    if (!r || typeof r.name !== 'string' || !NAME_RE.test(r.name)) { errs.push(`Geçersiz kural adı: ${r?.name}`); continue }
    if (seen.has(r.name)) errs.push(`Aynı adlı iki kural: ${r.name}`)
    seen.add(r.name)
    if (typeof r.content !== 'string' || Buffer.byteLength(r.content) > MAX_TEXT) errs.push(`Kural içeriği geçersiz: ${r.name}`)
  }
  // agents verilmezse (eski istemci/bench) .claude/agents'a dokunulmaz → null.
  const agents = Array.isArray(p?.agents) ? p.agents : null
  if (agents) {
    if (agents.length > MAX_AGENTS) errs.push(`En fazla ${MAX_AGENTS} ajan profili`)
    const seenA = new Set()
    for (const a of agents) {
      if (!a || typeof a.name !== 'string' || !AGENT_NAME_RE.test(a.name)) { errs.push(`Geçersiz ajan adı: ${a?.name} (küçük harf, rakam, - _)`); continue }
      if (seenA.has(a.name)) errs.push(`Aynı adlı iki ajan: ${a.name}`)
      seenA.add(a.name)
      if (typeof a.content !== 'string' || !agentBody(a.content) || Buffer.byteLength(a.content) > MAX_TEXT) errs.push(`Ajan profili boş ya da geçersiz: ${a.name}`)
    }
  }
  let settings = null
  if (typeof p?.settings === 'string' && p.settings.trim()) {
    try { settings = JSON.parse(p.settings) } catch (e) { errs.push(`settings.json geçerli JSON değil: ${e.message}`) }
    if (settings && (typeof settings !== 'object' || Array.isArray(settings))) errs.push('settings.json bir nesne olmalı')
    if (settings && 'claudeMdExcludes' in settings) errs.push('claudeMdExcludes sistem tarafından yönetilir (settings.local.json); settings.json\'dan çıkar')
  }
  const mcpNames = new Set(mcpCatalog.map(m => m.name))
  const mcp = Array.isArray(p?.mcp) ? [...new Set(p.mcp)] : null
  if (!mcp) errs.push('MCP seçimi eksik (hiçbiri için boş liste gönder)')
  else for (const n of mcp) if (!mcpNames.has(n)) errs.push(`Bilinmeyen MCP sunucusu: ${n}`)
  const skillIds = new Set(skillCatalog.map(s => s.id))
  const skills = Array.isArray(p?.skills) ? [...new Set(p.skills)] : null
  if (!skills) errs.push('Skill seçimi eksik (hiçbiri için boş liste gönder)')
  else for (const id of skills) if (!skillIds.has(id)) errs.push(`Bilinmeyen skill: ${id}`)
  const idea = typeof p?.idea === 'string' ? p.idea : ''
  if (Buffer.byteLength(idea) > MAX_IDEA) errs.push('Fikir metni çok uzun')
  // Plan yalnız Ajanlar sütunundaki rollere görev verebilir; diğer görevler düşer.
  let plan = null
  if (p?.plan) {
    if (p.plan.mode === 'harness' || typeof p.plan.spec === 'string') plan = normalizeHarnessPlan(p.plan)   // planlayıcı-üretici-değerlendirici
    else {
      // Eski ekip planı (görevler + roller) — geriye uyumluluk.
      const names = (agents || []).filter(a => a && typeof a.name === 'string').map(a => a.name)
      plan = normalizePlan(p.plan, names, { skills: new Set(skills || []), mcp: new Set(mcp || []) })?.plan || null
    }
  }
  return { ok: errs.length === 0, errors: errs, idea, claudeMd: p?.claudeMd ?? '', settings, rules, agents, mcp: mcp || [], skills: skills || [], plan }
}

function copySkill(src, dest) {
  fs.rmSync(dest, { recursive: true, force: true })
  fs.cpSync(src, dest, {
    recursive: true, dereference: true,
    filter: (s) => !SKILL_COPY_SKIP.has(path.basename(s)),
  })
}

// Doğrulanmış payload'ı diske yazar. Yalnız sistemin kurduğu skill'ler (meta.skillDirs)
// seçimden çıkınca silinir; kullanıcının elle koyduğu .claude/skills/* dokunulmaz.
// Dönüş: { meta, changed } — changed: süreçleri yeniden doğurmak gerekir mi.
export function writeEnv(dir, v, { skillCatalog, containerDir, now = new Date() }) {
  fs.mkdirSync(dir, { recursive: true })
  // Plan değişikliği oturumları yeniden doğurmayı gerektirmez → karşılaştırmaya girmez.
  const envNoPlan = () => { const e = readEnv(dir); delete e.plan; return JSON.stringify(e) }
  const before = envNoPlan()
  writeAtomic(path.join(dir, 'CLAUDE.md'), v.claudeMd.endsWith('\n') ? v.claudeMd : `${v.claudeMd}\n`)

  // Kurallar ve ajan profilleri: tile bu klasörlerin sahibidir (listede olmayan .md silinir).
  syncMdDir(rulesDir(dir), v.rules)
  if (v.agents) syncMdDir(agentsDir(dir), v.agents)

  const settingsPath = path.join(dir, '.claude', 'settings.json')
  if (v.settings) writeAtomic(settingsPath, `${JSON.stringify(v.settings, null, 2)}\n`)
  else fs.rmSync(settingsPath, { force: true })

  // settings.local.json: sistemin anahtarı (claudeMdExcludes) yazılır, diğerleri korunur.
  const localPath = path.join(dir, '.claude', 'settings.local.json')
  const local = readJson(localPath) || {}
  local.claudeMdExcludes = parentExcludes(containerDir)
  writeAtomic(localPath, `${JSON.stringify(local, null, 2)}\n`)

  // Skill'ler
  const prev = readMeta(dir) || {}
  const byId = new Map(skillCatalog.map(s => [s.id, s]))
  const wantDirs = new Set(v.skills.map(id => byId.get(id).dir))
  for (const d of prev.skillDirs || []) {
    if (!wantDirs.has(d) && NAME_RE.test(d)) fs.rmSync(path.join(skillsDir(dir), d), { recursive: true, force: true })
  }
  const prevIds = new Set(prev.skills || [])
  for (const id of v.skills) {
    const s = byId.get(id)
    const dest = path.join(skillsDir(dir), s.dir)
    if (!prevIds.has(id) || !fs.existsSync(dest)) copySkill(s.src, dest)
  }

  const meta = {
    version: ENV_VERSION,
    confirmedAt: now.toISOString(),
    idea: v.idea || '',
    mcp: v.mcp,
    skills: v.skills,
    skillDirs: [...wantDirs],
    plan: v.plan || null,
  }
  writeAtomic(metaPath(dir), `${JSON.stringify(meta, null, 2)}\n`)
  const after = envNoPlan()
  const strip = (s) => s.replace(/"confirmedAt":"[^"]*"/g, '').replace(/"status":\{[^}]*\}/g, '')
  return { meta, changed: strip(before) !== strip(after) }
}

// Spawn'ın ihtiyacı: hazır mı, hangi MCP'ler, skill var mı.
export function spawnInfo(dir) {
  const st = envStatus(dir)
  if (!st.ready) return null
  const meta = readMeta(dir) || {}
  return { mcp: Array.isArray(meta.mcp) ? meta.mcp : [], skills: (meta.skills || []).length > 0 }
}

// ── Önerici ajan: fikir → ortam önerisi ───────────────────────────────────────
// Tek atış, araçsız model çağrısı (spawnProfiles 'roomenv-propose'). Ajan hazır
// şablonlardan birini seçip fikre göre CLAUDE.md yazar; kural/ajan rolü/MCP/skill/hook
// seçer. Çıktı kataloglara karşı süzülür (uydurma ad geçmez) ve KAYDEDİLMEZ — tile'daki
// alanlara dolar, kullanıcı inceleyip "Kaydet ve onayla" der (tam zorunlu onay).
// mode 'reassess': mevcut ortam + projenin şimdiki hâli (dosya listesi, package.json)
// verilir; ajan ortamı günceller ve why'da NEYİN DEĞİŞTİĞİNİ yazar.

// Planlayıcı (2026-12-01, kaynak: Anthropic "Harness design for long-running application
// development"): fikri iddialı bir ÜRÜN TANIMINA genişletir — ürün bağlamı ve üst düzey teknik
// tasarım; ayrıntılı görev/rol/dosya planı YAZMAZ (yanlış ayrıntı aşağıya yayılır). Tanımı tek bir
// üretici ajan tek oturumda uygular, ayrı bir değerlendirici çalışan uygulamada puanlar.
export const PROPOSE_SYSTEM = `Sen bir ürün planlayıcısısın. Kullanıcının 1-4 cümlelik proje fikrini, tek bir kodlama ajanının (üretici) uygulayacağı iddialı ama tutarlı bir ÜRÜN TANIMINA genişletirsin. Ayrıca projenin Claude Code ortamını (CLAUDE.md, kurallar, MCP, skill, hook) önerirsin. Ayrı bir değerlendirici ajan, bitmiş uygulamayı tarayıcıda kullanıp senin yazdığın ölçütlerle puanlayacak.

Ürün tanımı ("plan.spec", markdown):
- Kapsam konusunda iddialı ol: fikrin gerçekten iyi bir sürümünde olması gereken özellikleri ve bölümleri yaz; tek geçişte yazılabilecek en sıradan sürümle yetinme.
- Ürün bağlamında ve ÜST DÜZEY teknik tasarımda kal: genel bakış, hedef kitle ve his, özellikler/bölümler (her biri için kullanıcı hikâyeleri: "Kullanıcı olarak … isterim ki …"), içerik ve varlık ihtiyaçları (ör. ücretsiz lisanslı görsel/3D model gerekiyorsa bunu ve lisans/atıf beklentisini yaz), üst düzey teknoloji seçimi.
- AYRINTILI UYGULAMA YAZMA: dosya yolları, modül/fonksiyon adları, görev listesi, adım sırası, rol dağılımı, varlık hazırlama araçları ve işlem hatları (ör. hangi arka plan kaldırma aracı) yok; yalnız sonucu tarif et. Varlık gerekiyorsa hazır, hafif ve lisansı açık kaynakları (ör. şeffaf PNG/WebP) öncele. "plan.stack" yalnız uygulamanın çalışma zamanı teknolojileridir. Planlayıcı ayrıntıyı önceden belirler ve yanılırsa hata tüm uygulamaya yayılır; yolu üretici çalışırken kendisi bulur.
- Görsel arayüzü olan projede "Tasarım dili" bölümü yaz: ruh hâli ve kimlik, renk paleti (somut değerlerle), tipografi eşleşmesi, düzen ve ızgara yaklaşımı, hareket ilkeleri, kaçınılacak sıradan kalıplar. Verilmişse aşağıdaki tasarım rehberini uygula; güvenli, tahmin edilebilir şablon görünümünden kaçın.
- Fikrin dilinde yaz. Uzunluk: gerektiği kadar, tipik olarak 80-200 satır.

Değerlendirme ölçütleri ("plan.criteria"):
- 3-5 ölçüt; her biri {id, name, description, threshold}. Değerlendirici her ölçüte 1-10 puan verir; biri bile eşiğin altındaysa tur başarısız olur ve üretici düzeltir.
- Görsel ağırlıklı projede (site, arayüz, oyun) şu dört ölçütü temel al ve fikre göre somutlaştır: Tasarım kalitesi (bütünlük ve ayırt edici kimlik), Özgünlük (şablon/kütüphane varsayılanı/"AI slop" değil, bilinçli kararlar), İşçilik (tipografi hiyerarşisi, boşluk, renk uyumu, kontrast; masaüstü+mobil), İşlevsellik (her özellik gerçekten çalışıyor, kullanıcı tahmin etmeden kullanabiliyor). Tasarım kalitesi ve özgünlük Claude'un zayıf kaldığı yerlerdir: açıklamalarını en somut onlara yaz.
- Uygulama/araç ağırlıklı projede şunları temel al: Ürün derinliği (özellikler göstermelik değil), İşlevsellik (akışlar uçtan uca, uç durumlar), Görsel tasarım, Kod kalitesi.
- Eşik varsayılanı 7; yalnız gerekçen varsa değiştir.

Ortam:
- CLAUDE.md her istekte üreticinin bağlamına girer: KISA ve somut tut (en fazla ~60 satır): proje özeti, komutlar, çalışma kuralları. Ürün tanımını CLAUDE.md'ye kopyalama (üretici onu ayrıca okur). Verilen şablonlardan fikre en uygun olanı seç, yorum satırlarını (<!-- -->) doldur ya da kaldır, fikirde olmayan ayrıntı uydurma.
- Kurallar (.claude/rules/*.md) isteğe bağlı: yalnız CLAUDE.md'yi şişirecek konuya özel talimat varsa, en fazla 3 tane, kısa.
- Ajan rolü YAZMA: üretici ve değerlendirici sistemce kurulur.

Skill ve MCP seçimi (isabet kuralları):
- Yalnız üreticinin bu projede GERÇEKTEN çağıracağını seç. Skill'i adına göre değil açıklamasındaki "ne zaman kullan" koşuluna göre seç; koşul projenin işiyle örtüşmüyorsa seçme. Görsel arayüzü olan projede bir tasarım skill'i (ör. frontend-design) ve "builtin:gorsel-inceleme" (üreticinin teslimden önce kendi işine bakması için) seç.
- Aynı işi gören iki skill'i ya da aynı işi gören skill + MCP ikilisini seçme (ör. context7 MCP seçiliyse "context7-mcp" skill'i gereksiz); en özgün olanı seç. En fazla 5 skill.
- MCP'yi yalnız çağrılacak somut bir iş için seç: dışarıdan varlık/bilgi bulma (ücretsiz model, görsel, lisans araştırması → web araması MCP'si), hızlı değişen bir kütüphanenin güncel API'si (→ context7). En fazla 3. Masaüstü uygulaması gerektiren MCP'leri (ör. blender) yalnız proje o uygulamanın kendisiyle çalışıyorsa seç.
- Hook kalıplarını yalnız proje türüne uyuyorsa seç (ör. testi olan projede "düzenlemeden sonra testler").
- Bana soru sorma; yalnız istenen JSON'u üret.`

// Yaygın MCP sunucularının ne işe yaradığı — önerici adından tahmin etmesin
// (yakan top koşusu: Opus önerisi blender'ı bir web oyununa seçti; hiç çağrılmadı).
export const MCP_HINTS = {
  context7: 'kütüphane/çerçeve güncel dokümantasyonu',
  exa: 'web araması ve sayfa okuma',
  tavily: 'web araması ve sayfa okuma',
  github: 'GitHub API: issue/PR/depo işlemleri',
  blender: 'çalışan bir Blender masaüstü uygulamasını yönetir (Blender açık olmalı); yalnız Blender içinde 3D model/sahne üretme işi için',
}

const SCHEMA = `{
  "template": "<şablon id>",
  "claudeMd": "<markdown>",
  "rules": [{ "name": "<a-z0-9-_>", "content": "<markdown>" }],
  "mcp": ["<sunucu adı>"],
  "skills": ["<skill id>"],
  "hookPresets": ["<kalıp id>"],
  "plan": { "stack": ["<teknoloji>"], "spec": "<ürün tanımı, markdown>", "criteria": [{ "id": "<a-z0-9_>", "name": "<ölçüt adı>", "description": "<neye bakılır, somut>", "threshold": 7 }] },
  "why": { "claudeMd": "<1 cümle>", "rules": "<1 cümle>", "mcp": "<üretici neden çağıracak, 1 cümle>", "skills": "<üretici neden kullanacak, 1 cümle>", "hooks": "<1 cümle>", "plan": "<kapsam ve ölçüt kararları, 1-2 cümle>" }
}`

export function buildProposePrompt({ idea, templates, skillCatalog, mcpCatalog, hookPresets, mode = 'new', current = null, project = null, designGuide = '' }) {
  const tpl = templates.map(t => `### ${t.id} — ${t.title}\n${t.summary}\n\`\`\`markdown\n${t.content}\`\`\``).join('\n\n')
  const sk = skillCatalog.map(s => `- ${s.id}: ${(s.description || s.name).slice(0, 500)}`).join('\n')
  const mc = mcpCatalog.map(m => `- ${m.name} (${m.type})${MCP_HINTS[m.name] ? ' — ' + MCP_HINTS[m.name] : ''}`).join('\n') || '- (yok)'
  const hk = hookPresets.map(h => `- ${h.id}: ${h.title} — ${h.note}`).join('\n')
  let reassess = ''
  if (mode === 'reassess' && current) {
    const list = (arr, f) => (arr || []).map(f).join('\n') || '- (yok)'
    reassess = `
## YENİDEN DEĞERLENDİRME
Bu proje zaten çalışıyor. Mevcut ortamı ve ürün tanımını projenin ŞİMDİKİ hâline göre güncelle: işe yarayanı koru, eksik olanı ekle, artık gereksiz olanı çıkar; CLAUDE.md'yi gerçek dosya yapısı ve komutlarla (package.json script'leri) uyumlu hâle getir. Tam ortamı aynı şemada döndür; "why" alanlarında NEYİN DEĞİŞTİĞİNİ (ya da neden değişmediğini) yaz.

### Mevcut CLAUDE.md
\`\`\`markdown
${current.claudeMd || ''}\`\`\`

### Mevcut kurallar
${list(current.rules, r => `#### ${r.name}\n${r.content}`)}

### Mevcut plan
${current.plan ? JSON.stringify(current.plan) : '(yok)'}

### Mevcut seçimler
- MCP: ${(current.mcp || []).join(', ') || '(yok)'}
- Skill: ${(current.skills || []).join(', ') || '(yok)'}
- settings.json: ${current.settings ? current.settings.replace(/\s+/g, ' ').slice(0, 1500) : '(yok)'}

### Proje durumu
Dosyalar (${project?.total ?? 0}${project?.truncated ? ', ilk ' + project.files.length + ' gösterildi' : ''}):
${(project?.files || []).map(f => `- ${f}`).join('\n') || '- (boş)'}
${project?.packageJson ? `\npackage.json:\n\`\`\`json\n${project.packageJson}\n\`\`\`` : ''}${project?.readme ? `\nREADME (baş):\n${project.readme}` : ''}
`
  }
  return `Proje fikri:
${idea || '(belirtilmedi — mevcut ortamdan ve dosyalardan çıkar)'}
${reassess}
## Şablonlar
${tpl}

## Kurulu skill'ler (id: açıklama)
${sk}

## MCP sunucuları
${mc}

## Hook kalıpları
${hk}
${designGuide ? `\n## Tasarım rehberi (frontend-design skill'i — tanımdaki tasarım dilini buna göre yaz)\n${designGuide}\n` : ''}
SADECE şu JSON'u üret (başka metin yok):
${SCHEMA}`
}

// Yeniden değerlendirme için projenin özeti: dosya listesi (gürültü klasörleri hariç),
// package.json ve README başı. Model çağrısına girdiği için sınırlı.
const SNAP_SKIP = new Set(['node_modules', '.git', '.claude', '.focusroom', '.recall', 'dist', 'build', 'out', '.next', '.cache', 'coverage', '.vite', '.turbo'])
export function projectSnapshot(dir, { maxFiles = 150 } = {}) {
  const files = []
  let total = 0
  const walk = (d, rel) => {
    let ents = []
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    ents.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of ents) {
      if (SNAP_SKIP.has(e.name)) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(d, e.name), r)
      else if (e.isFile()) {
        total++
        if (files.length < maxFiles) {
          let size = 0
          try { size = fs.statSync(path.join(d, e.name)).size } catch {}
          files.push(`${r} (${size < 1024 ? size + ' B' : Math.round(size / 1024) + ' KB'})`)
        }
      }
    }
  }
  walk(dir, '')
  const pj = readText(path.join(dir, 'package.json'))
  const readme = readText(path.join(dir, 'README.md'))
  return {
    files, total, truncated: total > files.length,
    packageJson: pj ? pj.slice(0, 4000) : null,
    readme: readme ? readme.slice(0, 1500) : null,
  }
}

const TR_ASCII = { 'ı': 'i', 'ü': 'u', 'ş': 's', 'ğ': 'g', 'ö': 'o', 'ç': 'c' }
const slug = (x) => String(x || '').toLocaleLowerCase('tr')
  .replace(/[ıüşğöç]/g, (ch) => TR_ASCII[ch])
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '').slice(0, 64)

function extractJson(text) {
  const t = String(text || '')
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t)
  const body = fence ? fence[1] : t
  const a = body.indexOf('{'), b = body.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try { return JSON.parse(body.slice(a, b + 1)) } catch { return null }
}

// Model çıktısı → güvenli öneri. Bilinmeyen ad/kalıp düşer ve `dropped`'da raporlanır.
// Üretici ve değerlendirici rol profilleri: sistem kurar (model Opus, efor high — kullanıcı
// kararı), kullanıcı Ajanlar sütunundan gövdeyi/modeli değiştirebilir.
export function harnessAgents() {
  return [
    { name: GENERATOR, content: agentFile({ name: GENERATOR, description: 'Ürün tanımının tamamını tek sürekli oturumda yazan tek geliştirici', body: GENERATOR_BODY }) },
    { name: EVALUATOR, content: agentFile({ name: EVALUATOR, description: 'Çalışan uygulamayı tarayıcıda kullanıp ölçütlere göre puanlayan bağımsız değerlendirici', body: EVALUATOR_BODY }) },
  ]
}

// keepAgents: yeniden değerlendirmede kullanıcının düzenlediği üretici/değerlendirici korunur.
export function parseProposal(text, { templates, skillCatalog, mcpCatalog, hookPresets, idea = '', keepAgents = null }) {
  const j = extractJson(text)
  if (!j || typeof j.claudeMd !== 'string' || !j.claudeMd.trim()) return null
  const dropped = []
  const pick = (arr, known, kind, max) => {
    const out = []
    for (const x of Array.isArray(arr) ? arr : []) {
      if (typeof x !== 'string') continue
      if (!known.has(x)) { dropped.push(`${kind}: ${x}`); continue }
      if (!out.includes(x) && out.length < max) out.push(x)
    }
    return out
  }
  const rules = []
  for (const r of Array.isArray(j.rules) ? j.rules : []) {
    if (!r || typeof r.content !== 'string' || !r.content.trim()) continue
    const name = slug(r.name)
    if (!NAME_RE.test(name) || rules.some(x => x.name === name)) { dropped.push(`kural: ${r.name}`); continue }
    if (rules.length < 5) rules.push({ name, content: r.content.endsWith('\n') ? r.content : `${r.content}\n` })
  }
  const skillIds = new Set(skillCatalog.map(s => s.id))
  const mcpNames = new Set(mcpCatalog.map(m => m.name))
  const visual = VISUAL_RE.test(`${idea} ${(Array.isArray(j.plan?.stack) ? j.plan.stack : []).join(' ')}`)
  const plan = normalizeHarnessPlan(j.plan, { visual })
  const skills = pick(j.skills, skillIds, 'skill', 5)
  // Kaynak: üretici teslimden önce kendi işini kontrol eder → görsel projede ekran görüntüsü aracı.
  if (visual && skillIds.has(VISUAL_SKILL) && !skills.includes(VISUAL_SKILL)) skills.push(VISUAL_SKILL)
  const why = {}
  for (const k of ['claudeMd', 'rules', 'mcp', 'skills', 'hooks', 'plan']) {
    if (typeof j.why?.[k] === 'string' && j.why[k].trim()) why[k] = j.why[k].trim().slice(0, 400)
  }
  const keep = Array.isArray(keepAgents) ? keepAgents.filter(a => a?.name === GENERATOR || a?.name === EVALUATOR) : []
  const agents = harnessAgents().map(d => keep.find(a => a.name === d.name) || d)
  const tplIds = new Set(templates.map(t => t.id))
  return {
    template: tplIds.has(j.template) ? j.template : null,
    claudeMd: j.claudeMd.endsWith('\n') ? j.claudeMd : `${j.claudeMd}\n`,
    rules,
    agents,
    mcp: pick(j.mcp, mcpNames, 'MCP', 3),
    skills,
    hookPresets: pick(j.hookPresets, new Set(hookPresets.map(h => h.id)), 'hook', 5),
    plan,
    why,
    dropped,
  }
}

// Görev bazlı seçim: üst düzey skill/MCP listesi görevlerin kullandıklarının birleşimidir.
// Hiçbir görevin anmadığı seçim düşer (bağlam yükü, isabetsizlik); görevde anılıp üst
// listede unutulan eklenir. Plan yoksa (eski/ham öneri) dokunulmaz.
export function bindSelectionToTasks(p) {
  for (const [key, label, max] of [['skills', 'skill', 6], ['mcp', 'MCP', 6]]) {
    const used = []
    for (const t of p.plan.tasks) for (const x of t[key] || []) if (!used.includes(x)) used.push(x)
    for (const x of p[key]) if (!used.includes(x)) p.dropped.push(`${label} (hiçbir görev kullanmıyor): ${x}`)
    p[key] = used.slice(0, max)
  }
}

// Görsel arayüzlü projede görsel inceleme görevi garanti edilir (önerici unutsa bile):
// skill seçilir, arayüz sahibi role son görev olarak eklenir, hedefe dosya kriteri girer.
export const VISUAL_SKILL = 'builtin:gorsel-inceleme'
const VISUAL_RE = /site|web|sayfa|landing|aray[üu]z|\bui\b|ux|oyun|game|3d|three|webgl|canvas|gsap|animasyon|parallax|react|vue|svelte|vite|html|css|tasar[ıi]m|portfoly|portfolio|dashboard|panel|vitrin/i
const UI_TASK_RE = /html|css|aray[üu]z|\bui\b|tasar[ıi]m|stil|style|frontend|ön\s*y[üu]z|sayfa|b[öo]l[üu]m|section|motion|animasyon|g[öo]rsel/i
export const VISUAL_TASK_TEXT = "Görsel inceleme ve rötuş: gorsel-inceleme skill'ini Skill aracıyla çağır ve yönergesini uygula — projeyi derle, `node .claude/skills/gorsel-inceleme/shot.mjs --mobile` ile masaüstü ve mobil ekran görüntüsü paftalarını al ve oku; proje fikrindeki kalite hedefine göre en önemli sorunları (boş/karanlık alan, kesilen metin, kötü kırpılmış görsel, görünmeyen 3D sahne, mobil taşma, konsol hatası) düzelt, tekrar çek ve karşılaştır (en fazla 3 tur). Her turu .focusroom/gorsel-inceleme.md'ye '## Tur N' başlığıyla yaz."
export function ensureVisualReview(p, { idea = '', skillIds }) {
  const plan = p.plan
  if (!plan || !skillIds.has(VISUAL_SKILL)) return
  const text = `${idea} ${plan.stack.join(' ')} ${plan.goal} ${plan.tasks.map(t => t.text).join(' ')}`
  const has = plan.tasks.some(t => t.skills?.includes(VISUAL_SKILL))
  // Görsel sinyal (fikir/stack) VE en az bir arayüz görevi — salt API projesi ("web API") yakalanmasın.
  if (!has && !(VISUAL_RE.test(text) && plan.tasks.some(t => UI_TASK_RE.test(`${t.text} ${t.owns.join(' ')}`)))) return
  if (!has) {
    const score = new Map()
    for (const t of plan.tasks) score.set(t.agent, (score.get(t.agent) || 0) + (UI_TASK_RE.test(`${t.text} ${t.owns.join(' ')}`) ? 3 : 1))
    const owner = [...score.entries()].sort((a, b) => b[1] - a[1])[0][0]
    const design = [...new Set(plan.tasks.filter(t => t.agent === owner).flatMap(t => t.skills || []))]
    const skills = [VISUAL_SKILL, ...design.filter(x => x !== VISUAL_SKILL)].slice(0, 6)
    if (plan.tasks.length < MAX_PLAN_TASKS) {
      let id = 'VIS-01'
      for (let n = 2; plan.tasks.some(t => t.id === id); n++) id = `VIS-0${n}`
      plan.tasks.push({ id, agent: owner, text: VISUAL_TASK_TEXT, dependsOn: plan.tasks.map(t => t.id), owns: [], skills, mcp: [], model: 'opus' })
    } else {
      // Görev tavanı dolu: son arayüz görevine yükle.
      const last = [...plan.tasks].reverse().find(t => t.agent === owner)
      last.skills = [...new Set([VISUAL_SKILL, ...(last.skills || [])])].slice(0, 6)
      last.text = `${last.text}\n\nBitirmeden önce: ${VISUAL_TASK_TEXT}`
      last.model = 'opus'
    }
  }
  // Görsel inceleme görevi göz ve zevk ister: önerici ne yazarsa yazsın Opus'ta koşar.
  for (const t of plan.tasks) if (t.skills?.includes(VISUAL_SKILL)) t.model = 'opus'
  if (!p.skills.includes(VISUAL_SKILL)) p.skills = [VISUAL_SKILL, ...p.skills]
  if (!/gorsel-inceleme\.md/.test(plan.goal)) {
    plan.goal = `${plan.goal.trim()} Ek kriter: .focusroom/gorsel-inceleme.md var ve en az bir '## Tur' kaydı içeriyor.`
  }
}
