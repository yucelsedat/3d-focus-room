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
export function agentFile({ name, description = '', model = 'sonnet', body }) {
  const d = String(description).replace(/\s+/g, ' ').trim()
  return `---\nname: ${name}\ndescription: ${JSON.stringify(d)}\nmodel: ${model}\n---\n\n${String(body).trim()}\n`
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
// { stack: string[], goal: string, tasks: [{ id, agent, text, dependsOn[], owns[] }] }
const MAX_PLAN_TASKS = 12
const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/
export function normalizePlan(plan, agentNames) {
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
    tasks.push({ id, agent, text, dependsOn: strs(t.dependsOn), owns: strs(t.owns) })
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
  return d ? d[1].replace(/^["']|["']$/g, '').trim().slice(0, 240) : ''
}

// Kullanıcı skill'leri (~/.claude/skills/<ad>/SKILL.md, symlink olabilir) + kurulu
// eklentilerin skill'leri (installed_plugins.json → installPath/skills/<ad>/SKILL.md).
// id: 'user:<ad>' | 'plugin:<eklenti>:<ad>'. dir: odadaki .claude/skills/<dir> adı —
// aynı adlı iki skill çakışırsa eklenti olanı '<eklenti>-<ad>' olur.
export function listSkills({ userSkillsRoot, pluginsFile }) {
  const out = []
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
    const names = (agents || []).filter(a => a && typeof a.name === 'string').map(a => a.name)
    plan = normalizePlan(p.plan, names)?.plan || null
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

export const PROPOSE_SYSTEM = `Sen bir Claude Code proje ortamı kurucususun. Kullanıcının proje fikrine göre, bu projede çalışacak kodlama ajanlarının (Claude Code) ortamını önerirsin: CLAUDE.md, kurallar, ajan rolleri, MCP sunucuları, skill'ler ve hook kalıpları.

İlkeler:
- CLAUDE.md her istekte ajanın bağlamına girer: KISA ve somut tut (en fazla ~60 satır). Verilen şablonlardan fikre en uygun olanı seç, yorum satırlarını (<!-- -->) fikre göre doldur ya da kaldır, fikirde olmayan ayrıntı uydurma. Fikrin dilinde yaz.
- Kurallar (.claude/rules/*.md) isteğe bağlı: yalnız CLAUDE.md'yi şişirecek konuya özel talimat varsa, en fazla 3 tane, kısa.
- Ajan rolleri (.claude/agents/*.md): projeyi geliştirecek ekip YALNIZ bu rollerden oluşur — en az 1, en fazla 4. Küçük iş tek rolle yapılır; ayrı uzmanlık isteyen parçalar (ör. 3D/animasyon, arka uç) ayrı rol olur. Kurulu genel profillerden biri işe uyuyorsa onu temel alıp fikre göre uyarlayarak yaz. Her rol gövdesi kısa: odak, sorumluluklar, kalite ölçütü ve maliyet disiplini (ör. ekran görüntüsünü az ve küçük al, büyük dosyaları bütünüyle okuma). Rol modeli sonnet ya da haiku olsun.
- Plan ("plan"): ekip bu planla doğrudan başlar, ayrıca mimar çağrılmaz. Her görev "agent" alanında yukarıdaki rollerden birinin adını taşır; somut ve tek iş turunda bitirilebilir olsun; toplam en fazla 8 görev. Proje iskeleti, package.json, paket kurulumu ve ortak yapılandırma TEK bir ilk görevde olsun; ona ihtiyaç duyan görevler "dependsOn" ile ona bağlansın. Gerçek bağımlılık yoksa dependsOn [] — bağımsız görevler paralel koşar; aynı anda koşabilecek iki görev aynı dosyayı ("owns") paylaşmasın.
- Hedef ("plan.goal") bağımsız bir doğrulayıcı tarafından denetlenir: dosyaları okuyabilir ve kısa kabuk komutları çalıştırabilir (npm run build, npm test, npm run smoke…), ama tarayıcı AÇAMAZ, ekran göremez. Her kriter bir dosyanın varlığı/içeriği ya da bir komutun çıkış koduyla kanıtlanabilsin. Çalışma-zamanı davranışı önemliyse onu otomatik sınayan bir komutu (ör. package.json'da "smoke" script'i) projeye ekleyen bir görev yaz ve kriteri "npm run smoke 0 ile çıkıyor" biçiminde ver. "Görünüyor", "akıcı", "güzel" gibi göz isteyen ifadeleri kriter yapma.
- Her MCP sunucusu araç tanımı ve her oturumda ayrı bir bağlantı/süreç, her skill bağlam yükü ekler (maliyet). MCP'yi YALNIZ ajanların görev sırasında onu gerçekten ÇAĞIRACAĞI somut bir iş varsa seç; varsayılan "hiçbiri" ya da yalnız context7. Kütüphane/çerçeve kullanan projelerde güncel dokümantasyon için context7 genelde değerlidir.
- Masaüstü uygulaması gerektiren MCP'leri (ör. blender — Blender açık olmalı) yalnız proje o uygulamanın kendisiyle çalışıyorsa seç; web sitesi/oyun kodu yazmak için seçme (hazır model/görsel indirmek için de gerekmez).
- Aynı işi gören iki skill'i ya da aynı işi gören skill + MCP ikilisini seçme (ör. context7 MCP seçiliyse "context7-mcp" skill'i gereksiz).
- Skill'leri açıklamalarına göre seç; en fazla 4.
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
  "agents": [{ "name": "<a-z0-9-_>", "description": "<ne zaman kullanılır, 1 cümle>", "model": "sonnet|opus|haiku", "body": "<rolün system prompt'u, markdown>" }],
  "mcp": ["<sunucu adı>"],
  "skills": ["<skill id>"],
  "hookPresets": ["<kalıp id>"],
  "plan": { "stack": ["<teknoloji>"], "goal": "<doğrulanabilir hedef>", "tasks": [{ "id": "<ROL-01>", "agent": "<agents[].name>", "text": "<somut görev>", "dependsOn": ["<görev id>"], "owns": ["<dosya yolu>"] }] },
  "why": { "claudeMd": "<1 cümle>", "rules": "<1 cümle>", "agents": "<1 cümle>", "mcp": "<1 cümle>", "skills": "<1 cümle>", "hooks": "<1 cümle>", "plan": "<1 cümle>" }
}`

export function buildProposePrompt({ idea, templates, skillCatalog, mcpCatalog, hookPresets, globalAgents = [], mode = 'new', current = null, project = null }) {
  const tpl = templates.map(t => `### ${t.id} — ${t.title}\n${t.summary}\n\`\`\`markdown\n${t.content}\`\`\``).join('\n\n')
  const sk = skillCatalog.map(s => `- ${s.id}: ${(s.description || s.name).slice(0, 180)}`).join('\n')
  const mc = mcpCatalog.map(m => `- ${m.name} (${m.type})${MCP_HINTS[m.name] ? ' — ' + MCP_HINTS[m.name] : ''}`).join('\n') || '- (yok)'
  const hk = hookPresets.map(h => `- ${h.id}: ${h.title} — ${h.note}`).join('\n')
  const ga = globalAgents.map(a => `- ${a.name}: ${a.description || ''}`.trim()).join('\n') || '- (yok)'
  let reassess = ''
  if (mode === 'reassess' && current) {
    const list = (arr, f) => (arr || []).map(f).join('\n') || '- (yok)'
    reassess = `
## YENİDEN DEĞERLENDİRME
Bu proje zaten çalışıyor. Mevcut ortamı projenin ŞİMDİKİ hâline göre güncelle: işe yarayanı koru, eksik olanı ekle, artık gereksiz olanı çıkar; CLAUDE.md'yi gerçek dosya yapısı ve komutlarla (package.json script'leri) uyumlu hâle getir. Tam ortamı aynı şemada döndür; "why" alanlarında NEYİN DEĞİŞTİĞİNİ (ya da neden değişmediğini) yaz.

### Mevcut CLAUDE.md
\`\`\`markdown
${current.claudeMd || ''}\`\`\`

### Mevcut kurallar
${list(current.rules, r => `#### ${r.name}\n${r.content}`)}

### Mevcut ajan rolleri
${list(current.agents, a => `#### ${a.name}\n${a.content}`)}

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

## Kurulu genel ajan profilleri (zaten var; aynı işi görüyorsa yeni rol yazma)
${ga}

## MCP sunucuları
${mc}

## Hook kalıpları
${hk}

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
const agentSlug = (x) => slug(x).replace(/\./g, '-').slice(0, 48)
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
export function parseProposal(text, { templates, skillCatalog, mcpCatalog, hookPresets }) {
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
  const agents = []
  for (const a of Array.isArray(j.agents) ? j.agents : []) {
    if (!a || typeof a.body !== 'string' || !a.body.trim()) continue
    const name = agentSlug(a.name)
    if (!AGENT_NAME_RE.test(name) || agents.some(x => x.name === name)) { dropped.push(`ajan: ${a.name}`); continue }
    const model = ['sonnet', 'opus', 'haiku'].includes(a.model) ? a.model : 'sonnet'
    if (agents.length < 4) agents.push({ name, content: agentFile({ name, description: a.description || '', model, body: a.body }) })
  }
  const why = {}
  // Görevlerdeki ajan adı, rol adıyla aynı biçime getirilir ("3D Animatör" → "3d-animator").
  const planIn = j.plan && typeof j.plan === 'object'
    ? { ...j.plan, tasks: (Array.isArray(j.plan.tasks) ? j.plan.tasks : []).map(t => ({ ...t, agent: agentSlug(t?.agent) })) }
    : null
  const np = normalizePlan(planIn, agents.map(a => a.name))
  if (np) dropped.push(...np.dropped)
  for (const k of ['claudeMd', 'rules', 'agents', 'mcp', 'skills', 'hooks', 'plan']) {
    if (typeof j.why?.[k] === 'string' && j.why[k].trim()) why[k] = j.why[k].trim().slice(0, 300)
  }
  const tplIds = new Set(templates.map(t => t.id))
  return {
    template: tplIds.has(j.template) ? j.template : null,
    claudeMd: j.claudeMd.endsWith('\n') ? j.claudeMd : `${j.claudeMd}\n`,
    rules,
    agents,
    mcp: pick(j.mcp, new Set(mcpCatalog.map(m => m.name)), 'MCP', 6),
    skills: pick(j.skills, new Set(skillCatalog.map(s => s.id)), 'skill', 6),
    hookPresets: pick(j.hookPresets, new Set(hookPresets.map(h => h.id)), 'hook', 5),
    plan: np?.plan || null,
    why,
    dropped,
  }
}
