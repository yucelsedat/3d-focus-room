#!/usr/bin/env node
// Faz 1 İş 1.3 — A/B koşum düzeneği.
// Aynı sabit senaryoyu optimizasyon öncesi/sonrası koşup farkı tabloya dökmek için.
//
// Kullanım:
//   node scripts/bench.mjs --scenario direct-cafe --label baseline
//   node scripts/bench.mjs --scenario roomsession-crud --label faz2 [--base http://localhost:5001] [--keep]
//
// Ne yapar:
//   1. '__bench__' adlı izole oda bulunur/oluşturulur ve aktive edilir
//      (önceki aktif oda koşu sonunda geri aktive edilir).
//   2. Bench odasının proje klasörü temizlenir (determinizm: her koşu aynı sıfır noktadan).
//   3. GET /api/usage/daily snapshot'ı alınır, senaryo koşulur, snapshot tekrar alınır.
//   4. Delta (tile-tipi kırılımı + processedTotal) + varsa recall (iterasyon, respawns,
//      rec.usage) data/bench/<label>-<ts>.json'a yazılır.
//      Aşama 1: quotaPoints (tahmini haftalık sayaç %'si — asıl karşılaştırma metriği),
//      coldTurns, turns (araç-tur), cw1h/cw5m (TTL kırılımı), thinking de delta'ya girer.
//
// DİKKAT: gerçek API tüketir — senaryolar küçük tutuldu; gün başına 1 baseline yeter.

import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

// ── Senaryolar: scripts/bench-scenarios.mjs (bench/scenarios.md ile birebir) ──
import { SCENARIOS, chatPromptsOf, CHANGE_REQUESTS, ROUND_AGENTS, ROUND_BASE_PLAN, roundEnvKey, fakeBaseRecall } from './bench-scenarios.mjs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import * as RoomEnv from '../server/roomEnv.js'
import * as maGit from '../server/maGit.js'

// ── CLI argümanları ───────────────────────────────────────────────────────────
function arg(name, def = null) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def
}
const scenarioName = arg('scenario')
const label = arg('label')
const BASE = arg('base', `http://localhost:${process.env.PORT || 5001}`)
const KEEP = process.argv.includes('--keep')
// Aşama 6: roomsession tile modeli (ör. --model sonnet). Yoksa sunucu varsayılanı.
const TILE_MODEL = arg('model')
// Aşama 4 (DEGISIKLIK-TURU-PLAN.md): change-* senaryolarında kol. 'chat' (varsayılan) =
// RoomProject sohbeti; 'round' = Agent Setups değişiklik turu (planlayıcı + ekip + verify).
const ARM = arg('arm', 'chat')
// Oda proje ortamı (kapı: ortamsız oda tile'ı başlamaz). Varsayılan en yalın ortam:
// kısa CLAUDE.md, MCP yok, skill yok. --env-mcp context7,exa · --env-skills user:recall,…
// · --env-claude-md <dosya>. Seçim sonuç JSON'una (roomEnv) yazılır.
const ENV_MCP = (arg('env-mcp') || '').split(',').map(s => s.trim()).filter(Boolean)
const ENV_SKILLS = (arg('env-skills') || '').split(',').map(s => s.trim()).filter(Boolean)
const ENV_CLAUDE_MD = arg('env-claude-md')

// --check-only <klasör>: yalnız deterministik API kontrolü (model/sunucu gerekmez).
const CHECK_ONLY = arg('check-only')
if (!CHECK_ONLY && (!scenarioName || !SCENARIOS[scenarioName] || !label)) {
  console.error(`Kullanım: node scripts/bench.mjs --scenario <${Object.keys(SCENARIOS).join('|')}> --label <etiket> [--base URL] [--keep] [--env-mcp a,b] [--env-skills id,…] [--env-claude-md dosya]`)
  process.exit(1)
}
const scenario = SCENARIOS[scenarioName] || {}

// ── HTTP yardımcıları ─────────────────────────────────────────────────────────
async function api(method, url, body) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`${method} ${url} → ${res.status}: ${text.slice(0, 300)}`)
  }
  return res.json()
}

// SSE akışını olay olay tüket (POST endpoint'leri SSE döndürür).
async function* sseEvents(method, url, body) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '')
    throw new Error(`${method} ${url} → ${res.status}: ${text.slice(0, 300)}`)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let idx
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data: ')) continue
        try { yield JSON.parse(line.slice(6)) } catch {}
      }
    }
  }
}

// SSE akışını "done" olayına (veya akış kapanana) kadar sür; olayları özetle logla.
// DİKKAT: node built-in fetch'in body-timeout'u (~5dk) uzun loop turlarında SSE'yi
// koparır. Bu FATAL DEĞİL: server tarafı loop client kopsa da devam eder (res.on
// 'close' yalnız sink'i düşürür). fetch koparsa uyar ve dön; çağıran bitişi status
// endpoint'iyle (pollLoopUntilDone) doğrular.
async function driveSSE(method, url, body, { onEvent } = {}) {
  try {
    for await (const ev of sseEvents(method, url, body)) {
      onEvent?.(ev)
      if (ev.type === 'error') console.error(`  [sse-error] ${ev.message || ''}`)
      if (ev.type === 'done') return true
    }
  } catch (e) {
    console.warn(`  [sse-koptu] ${e.message} — status polling'e düşülüyor`)
    return false
  }
  return true
}

// Loop bitişini status endpoint'iyle bekle (SSE koparsa güvenli düşüş). running=false
// ve terminal status (met/maxed/error/stopped) olunca döner. Uzun loop'lara dayanıklı.
async function pollLoopUntilDone(statusUrl, { timeoutMs = 30 * 60 * 1000, intervalMs = 5000 } = {}) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    let st
    try { st = await api('GET', statusUrl) } catch { await sleep(intervalMs); continue }
    const rec = st.recall || {}
    const terminal = ['met', 'maxed', 'error', 'stopped'].includes(rec.status)
    if (last !== rec.iteration && rec.iteration != null) {
      console.log(`  [poll] iterasyon=${rec.iteration}/${rec.maxIterations ?? '?'} status=${rec.status ?? '?'} running=${st.running}`)
      last = rec.iteration
    }
    if (!st.running && (terminal || rec.status)) return st
    await sleep(intervalMs)
  }
  throw new Error(`pollLoopUntilDone: ${Math.round(timeoutMs / 60000)}dk içinde loop bitmedi`)
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }

// ── usage-daily snapshot + delta ──────────────────────────────────────────────
const FIELDS = ['calls', 'input', 'cacheWrite', 'cacheRead', 'output', 'processedTotal',
  // Aşama 1 (server/quotaLedger.js): Aşama 1 öncesi sunucuda bu alanlar 0 gelir.
  'quotaPoints', 'turns', 'coldTurns', 'cw1h', 'cw5m', 'thinking', 'toolResultChars']
const round6 = (x) => Math.round(x * 1e6) / 1e6

// Son 2 günün tile bazında toplamı. Tek gün okumak, koşu UTC gece yarısını geçince
// sonraki günün turlarını kaçırıyordu (ttl5m-r2: 3. tur sayılmadı, bench/ASAMA3.md).
async function usageSnapshot() {
  const days = await api('GET', '/api/usage/daily?days=2')
  const sum = {}
  for (const byTile of Object.values(days)) {
    for (const [tile, t] of Object.entries(byTile)) {
      const s = sum[tile] || (sum[tile] = {})
      for (const f of FIELDS) s[f] = round6((s[f] || 0) + (t[f] || 0))
    }
  }
  return sum
}

function usageDelta(before, after) {
  const delta = {}
  for (const tile of Object.keys(after)) {
    const b = before[tile] || {}
    const a = after[tile]
    const d = {}
    let any = false
    for (const f of FIELDS) {
      d[f] = round6((a[f] || 0) - (b[f] || 0))
      if (d[f]) any = true
    }
    if (any) delta[tile] = d
  }
  return delta
}

function sumDelta(delta) {
  const total = Object.fromEntries(FIELDS.map(f => [f, 0]))
  for (const d of Object.values(delta)) for (const f of FIELDS) total[f] = round6(total[f] + (d[f] || 0))
  return total
}

// ── Bench odası: bul/oluştur + aktive et, koşu sonrası eski odaya dön ─────────
const BENCH_ROOM_NAME = '__bench__'

async function ensureBenchRoom() {
  const rooms = await api('GET', '/api/rooms')
  const prevActive = rooms.find(r => r.name !== BENCH_ROOM_NAME) || null   // liste lastActiveAt desc
  let bench = rooms.find(r => r.name === BENCH_ROOM_NAME)
  if (!bench) bench = await api('POST', '/api/rooms', { name: BENCH_ROOM_NAME })
  await api('POST', `/api/rooms/${bench.id}/activate`)
  return { bench, prevActive }
}

// Bench odasının proje klasörünü sıfırla — YALNIZ '__bench__' odası için (güvenlik).
function cleanBenchProjectDir(roomId) {
  const dir = path.join(ROOT, 'room-projects', String(roomId))
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  // multiagent görev worktree'leri proje klasörünün dışında tutulur
  try { fs.rmSync(path.join(ROOT, 'room-projects', '.worktrees', String(roomId)), { recursive: true, force: true }) } catch {}
  fs.mkdirSync(dir, { recursive: true })
}

// Bench odasına proje ortamını sunucunun kullandığı modülle doğrudan diske yaz
// (tile gerekmez; sunucu ortamı her kapı/spawn'da diskten okur). Oda kendi git
// deposu olur — gerçek akıştaki (PUT /api/roomenv) gibi.
function provisionBenchEnv(roomId) {
  const dir = path.join(ROOT, 'room-projects', String(roomId))
  const skillCatalog = RoomEnv.listSkills({
    userSkillsRoot: path.join(os.homedir(), '.claude', 'skills'),
    pluginsFile: path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json'),
  })
  let globalCfg = {}
  try { globalCfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')) } catch {}
  const claudeMd = ENV_CLAUDE_MD ? fs.readFileSync(ENV_CLAUDE_MD, 'utf8') : '# Bench odası\nÇalışma klasörü bu proje; dışına çıkma.\n'
  const v = RoomEnv.validatePayload({ claudeMd, mcp: ENV_MCP, skills: ENV_SKILLS, rules: [] },
    { skillCatalog, mcpCatalog: RoomEnv.listMcpServers(globalCfg) })
  if (!v.ok) throw new Error(`Bench oda ortamı geçersiz: ${v.errors.join('; ')}`)
  maGit.ensureRepo(dir)
  RoomEnv.writeEnv(dir, v, { skillCatalog, containerDir: path.join(ROOT, 'room-projects') })
  return { mcp: v.mcp, skills: v.skills, claudeMdBytes: Buffer.byteLength(claudeMd) }
}

// Aşama 11: senaryonun hazır projesini (bench/fixtures/<seed>) oda klasörüne kopyala ve
// commit'le — "tur 0'da kurulmuş proje" gibi. Ortam dosyaları (CLAUDE.md, .claude/)
// provisionBenchEnv'den gelir; seed onlara dokunmaz. Döner: seed commit'i.
function seedBenchProject(roomId, seed) {
  const src = path.join(ROOT, 'bench', 'fixtures', seed)
  if (!fs.existsSync(src)) throw new Error(`Seed bulunamadı: ${path.relative(ROOT, src)}`)
  const dir = path.join(ROOT, 'room-projects', String(roomId))
  fs.cpSync(src, dir, { recursive: true })
  return maGit.snapshot(dir, `bench: seed ${seed}`)
}

// ── Tile oluşturma ortak gövdesi ──────────────────────────────────────────────
function tileBody(extra = {}) {
  return {
    tileId: `bench-${Date.now()}`,
    width: 6, height: 4,
    position: '[0,0,0]',
    rotation: '[0,0,0,"XYZ"]',
    ...(TILE_MODEL ? { model: TILE_MODEL } : {}),
    ...extra,
  }
}

// ── Deterministik kalite kontrolü: üretilen todo API'yi gerçekten dene ─────────
// Model çağırmaz. verify'ın "met" demesinden bağımsız ikinci bir kalite ölçütü
// (Loop v2'deki deterministik oracle'ın prototipi). Sunucu boş bir portta
// (PORT env) başlatılır, süreç grubu öldürülerek kapatılır (pkill YOK).
function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)) })
  })
}
// team-todo: API kontrolü + frontend dosyaları (paralel kolun ikinci yarısı da birleşti mi).
async function checkTeamTodo(dir) {
  const r = await checkTodoApi(dir)
  r.checks.frontend = ['public/index.html', 'public/app.js'].every((f) => fs.existsSync(path.join(dir, f)))
  r.ok = r.ok && r.checks.frontend
  return r
}

async function checkTodoApi(dir) {
  const checks = {}
  let cmd = ['node', 'server.js']
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    if (pkg.scripts?.start) cmd = ['npm', 'start']
  } catch { return { ok: false, reason: 'package.json yok/okunamadı', checks } }
  const port = await freePort()
  const B = `http://127.0.0.1:${port}`
  const child = spawn(cmd[0], cmd.slice(1), { cwd: dir, env: { ...process.env, PORT: String(port) }, detached: true, stdio: 'ignore' })
  const req = async (method, url, body) => {
    const r = await fetch(B + url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
    let j = null
    try { j = await r.json() } catch {}
    return { status: r.status, body: j }
  }
  try {
    let up = false
    for (let i = 0; i < 60 && !up; i++) {
      try { await fetch(B + '/todos'); up = true } catch { await sleep(250) }
    }
    if (!up) return { ok: false, reason: `sunucu ${port} portunda açılmadı (PORT env'ine uymuyor olabilir)`, checks }
    const created = await req('POST', '/todos', { title: 'bench kontrol' })
    const id = created.body?.id
    checks.post = [200, 201].includes(created.status) && id != null && created.body?.title === 'bench kontrol'
    const list = await req('GET', '/todos')
    checks.get = list.status === 200 && Array.isArray(list.body) && list.body.some((t) => t.id === id)
    const upd = await req('PUT', `/todos/${id}`, { title: 'bench kontrol 2', completed: true })
    checks.put = upd.status === 200 && (upd.body?.title === 'bench kontrol 2' || upd.body?.completed === true || upd.body?.completed === 1)
    const del = await req('DELETE', `/todos/${id}`)
    checks.delete = [200, 204].includes(del.status)
    const after = await req('GET', '/todos')
    checks.deletedGone = after.status === 200 && Array.isArray(after.body) && !after.body.some((t) => t.id === id)
    const missing = await req('PUT', '/todos/99999999', { title: 'x' })
    checks.notFound404 = missing.status === 404
    return { ok: Object.values(checks).every(Boolean), checks }
  } catch (e) {
    return { ok: false, reason: e.message, checks }
  } finally {
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
  }
}

// ── Senaryo sürücüleri ────────────────────────────────────────────────────────
// --manifest <dosya>: mimarı atla, kayıtlı manifest'i tile'a yaz (A/B kolları AYNI planı
// koşsun — mimarın koşudan koşuya değişen çıktısı karşılaştırmayı bozmasın).
// --save-manifest <dosya>: mimarın ürettiği manifest'i sonraki kollar için kaydet.
const MANIFEST_IN = arg('manifest')
const MANIFEST_OUT = arg('save-manifest')

async function runDirectCafe() {
  const media = await api('POST', '/api/multiagent', tileBody({ idea: scenario.idea }))
  console.log(`  tile oluşturuldu: ${media.id}`)

  let manifest = null
  if (MANIFEST_IN) {
    manifest = JSON.parse(fs.readFileSync(path.resolve(MANIFEST_IN), 'utf8'))
    const content = JSON.stringify({ model: TILE_MODEL || undefined, effort: 'normal', permissionMode: 'bypassPermissions', idea: scenario.idea, status: 'planned', manifest })
    await api('PUT', `/api/media/${media.id}`, { content })
    console.log(`  manifest dosyadan yüklendi (${MANIFEST_IN}; roller=${manifest.team.map(t => t.role).join(',')})`)
  } else await driveSSE('POST', `/api/multiagent/${media.id}/architect`, { idea: scenario.idea }, {
    onEvent: (ev) => {
      if (ev.type === 'architect_done') {
        manifest = ev.manifest
        console.log(`  manifest hazır (direct=${!!ev.direct}, roller=${manifest.team.map(t => t.role).join(',')})`)
      }
      if (ev.type === 'architect_error') throw new Error(`architect: ${ev.message}`)
    },
  })
  if (!manifest) throw new Error('architect manifest üretmedi')
  if (MANIFEST_OUT && !MANIFEST_IN) {
    fs.writeFileSync(path.resolve(MANIFEST_OUT), JSON.stringify(manifest, null, 2))
    console.log(`  manifest kaydedildi: ${MANIFEST_OUT}`)
  }

  await driveSSE('POST', `/api/multiagent/${media.id}/loop/start`, {}, {
    onEvent: (ev) => {
      if (ev.type === 'ma_task') console.log(`  [iter ${ev.iteration}]${ev.parallel ? ' ‖' : ''} ${ev.role}: ${String(ev.task).slice(0, 80)}`)
      if (ev.type === 'ma_task_conflict') console.log(`  [iter ${ev.iteration}] ÇAKIŞMA ${ev.role}: ${(ev.files || []).join(', ')}`)
      if (ev.type === 'loop_iteration') console.log(`  iterasyon ${ev.recall?.iteration} bitti (status=${ev.recall?.status})`)
    },
  })
  // SSE koptuysa bile loop bitişini status ile doğrula (uzun worker turları).
  const status = await pollLoopUntilDone(`/api/multiagent/${media.id}/loop/status`)
  return { mediaId: media.id, recall: status.recall }
}

// api-plus: temel kontrol + ek kurallar + npm test. Her kural ayrı işaretlenir.
// SIRA ÖNEMLİ: npm test, API denemesinden ÖNCE ve temiz durumda koşar. API denemesi
// projenin varsayılan SQLite dosyasına kayıt bırakır; boş veritabanı varsayan ajan
// testleri sonra koşarsa yanlışlıkla kalır (feat-acc-r2: ajanın kendi çalıştırmasında
// 23/23 geçen testler düzenekte kaldı — bench/ASAMA5.md).
async function checkTodoApiPlus(dir) {
  const checks = {}
  // npm test (agent'ın kendi testleri) — kendi portunu seçmeli; 120 sn tavan.
  const t = spawn('npm', ['test'], { cwd: dir, env: { ...process.env, PORT: String(await freePort()) }, detached: true, stdio: 'ignore' })
  const npmTest = await new Promise((resolve) => {
    const timer = setTimeout(() => { try { process.kill(-t.pid, 'SIGKILL') } catch {} resolve(false) }, 120000)
    t.on('exit', (code) => { clearTimeout(timer); resolve(code === 0) })
  })
  const base = await checkTodoApi(dir)
  Object.assign(checks, base.checks)
  let cmd = ['node', 'server.js']
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    if (pkg.scripts?.start) cmd = ['npm', 'start']
  } catch { return { ok: false, reason: 'package.json yok', checks } }
  const port = await freePort()
  const B = `http://127.0.0.1:${port}`
  const child = spawn(cmd[0], cmd.slice(1), { cwd: dir, env: { ...process.env, PORT: String(port) }, detached: true, stdio: 'ignore' })
  const req = async (method, url, body) => {
    const r = await fetch(B + url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
    let j = null
    try { j = await r.json() } catch {}
    return { status: r.status, body: j }
  }
  try {
    let up = false
    for (let i = 0; i < 60 && !up; i++) { try { await fetch(B + '/todos'); up = true } catch { await sleep(250) } }
    if (!up) return { ok: false, reason: 'sunucu açılmadı', checks }
    const empty = await req('POST', '/todos', { title: '' })
    const missing = await req('POST', '/todos', {})
    checks.validation400 = empty.status === 400 && missing.status === 400 && (empty.body?.error != null)
    const ids = []
    for (const [title, done] of [['a', false], ['b', true], ['c', false], ['d', true]]) {
      const r = await req('POST', '/todos', { title })
      ids.push(r.body?.id)
      if (done) await req('PUT', `/todos/${r.body?.id}`, { title, completed: true })
    }
    const emptyPut = await req('PUT', `/todos/${ids[0]}`, { title: '' })
    checks.putValidation400 = emptyPut.status === 400
    checks.delete404 = (await req('DELETE', '/todos/99999999')).status === 404
    const isDone = (t) => t.completed === true || t.completed === 1
    const doneList = await req('GET', '/todos?completed=true')
    const openList = await req('GET', '/todos?completed=false')
    checks.filter = Array.isArray(doneList.body) && Array.isArray(openList.body)
      && ids.filter((_, i) => i % 2 === 1).every((id) => doneList.body.some((t) => t.id === id && isDone(t)))
      && doneList.body.every(isDone) && openList.body.every((t) => !isDone(t))
    const all = (await req('GET', '/todos')).body || []
    const page = await req('GET', '/todos?limit=2&offset=1')
    const sorted = [...all].sort((x, y) => x.id - y.id)
    checks.pagination = Array.isArray(page.body) && page.body.length === 2
      && page.body[0].id === sorted[1]?.id && page.body[1].id === sorted[2]?.id
  } catch (e) {
    checks.plusError = false
    base.reason = e.message
  } finally {
    try { process.kill(-child.pid, 'SIGTERM') } catch {}
  }
  checks.npmTest = npmTest
  return { ok: Object.values(checks).every(Boolean), checks, reason: base.reason }
}

// chat3 senaryosu: package.json (name, start) + index.js 'merhaba' basar. Model çağırmaz.
function checkChat3(dir) {
  const checks = { pkgName: false, startScript: false, prints: false }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    checks.pkgName = pkg.name === 'idlegap-demo'
    checks.startScript = pkg.scripts?.start === 'node index.js'
    const r = spawnSync('node', ['index.js'], { cwd: dir, encoding: 'utf8', timeout: 10000 })
    checks.prints = /merhaba/i.test(r.stdout || '')
  } catch {}
  return { ok: Object.values(checks).every(Boolean), checks }
}

// ── Aşama 11: değişiklik senaryoları (change-*) kontrolü ──────────────────────
// Proje modüllerini ayrı bir node sürecinde içe aktarır (taze modül, proje cwd'si).
// Kod stdout'a tek satır JSON yazmalı. Model çağırmaz.
function nodeEval(dir, code) {
  const r = spawnSync('node', ['--input-type=module', '-e', code], { cwd: dir, encoding: 'utf8', timeout: 15000 })
  try { return JSON.parse((r.stdout || '').trim().split('\n').pop()) } catch { return { error: (r.stderr || r.stdout || 'çıktı yok').slice(0, 300) } }
}
const readIf = (p) => { try { return fs.readFileSync(p, 'utf8') } catch { return '' } }
// Projedeki tüm .js dosyalarının metni (node_modules/.git/.claude hariç) — "bir yerde kullanılıyor mu" kontrolleri için.
function allJs(dir) {
  let out = ''
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', '.claude', '.focusroom', '.recall'].includes(e.name)) continue
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.m?js$/.test(e.name)) out += readIf(p) + '\n'
    }
  }
  walk(dir)
  return out
}
function testFilesText(dir) {
  const t = path.join(dir, 'test')
  let out = ''
  try { for (const f of fs.readdirSync(t)) out += readIf(path.join(t, f)) + '\n' } catch {}
  for (const f of fs.readdirSync(dir)) if (/\.test\.m?js$/.test(f)) out += readIf(path.join(dir, f)) + '\n'
  return out
}

const CHANGE_CHECKS = {
  text(dir, c) {
    const html = readIf(path.join(dir, 'index.html'))
    const css = readIf(path.join(dir, 'style.css'))
    c.textTitle = /<h1[^>]*>\s*Odak Sayacı\s*<\/h1>/.test(html)
    c.textAccent = /#2f6f4f/i.test(css) && !/#c0392b/i.test(css)
  },
  button(dir, c) {
    const html = readIf(path.join(dir, 'index.html'))
    const app = readIf(path.join(dir, 'app.js'))
    c.btnHtml = /id\s*=\s*["']add5["']/.test(html)
    c.btnWired = /add5/.test(app) && /addMinutes/.test(app)
    const r = nodeEval(dir, `import * as t from './timer.js'
      const s = t.createTimer(25); const r = t.addMinutes(s, 5)
      const run = t.addMinutes(t.start(t.createTimer(25)), 5)
      console.log(JSON.stringify({ ok: r.remaining === 1800 && s.remaining === 1500 && run.running === true }))`)
    c.btnLogic = r.ok === true
    c.btnTest = /addMinutes/.test(testFilesText(dir))
  },
  bugfix(dir, c) {
    const r = nodeEval(dir, `import { formatTime as f } from './timer.js'
      console.log(JSON.stringify({ ok: f(610) === '10:10' && f(10) === '00:10' && f(65) === '01:05' && f(1500) === '25:00' && f(59) === '00:59' }))`)
    c.bugFixed = r.ok === true
  },
  feature(dir, c) {
    const html = readIf(path.join(dir, 'index.html'))
    const js = allJs(dir)
    c.featHtml = /id\s*=\s*["']today-count["']/.test(html)
    c.featStorage = /pomodoro-history/.test(js) && /localStorage/.test(js)
    const r = nodeEval(dir, `import { addSession, countToday } from './history.js'
      const d1 = new Date(2026, 0, 2, 12, 0), d2 = new Date(2026, 0, 1, 12, 0)
      const e = []; const h1 = addSession(e, d1); const h = addSession(h1, d2)
      const iso = h.every(x => typeof x === 'string' && !isNaN(Date.parse(x)))
      console.log(JSON.stringify({ ok: e.length === 0 && h1.length === 1 && h.length === 2 && iso
        && countToday(h, new Date(2026, 0, 2, 18, 0)) === 1 && countToday([], new Date()) === 0 }))`)
    c.featLogic = r.ok === true
    c.featTest = /countToday/.test(testFilesText(dir))
  },
  settings(dir, c) {
    const html = readIf(path.join(dir, 'index.html'))
    const js = allJs(dir)
    c.setInputs = ['focus-minutes', 'break-minutes', 'mode'].every(id => new RegExp(`id\\s*=\\s*["']${id}["']`).test(html))
    c.setStorage = /pomodoro-settings/.test(js) && /localStorage/.test(js)
    const r = nodeEval(dir, `import { nextMode } from './timer.js'
      console.log(JSON.stringify({ ok: nextMode('focus') === 'break' && nextMode('break') === 'focus' }))`)
    c.setLogic = r.ok === true
    c.setTest = /nextMode/.test(testFilesText(dir))
  },
}

// keys: CHANGE_REQUESTS anahtarları. Regresyon: seed testleri yerinde + npm test 0.
async function checkChange(dir, keys) {
  const checks = {}
  for (const k of keys) CHANGE_CHECKS[k](dir, checks)
  checks.seedTestsIntact = /createTimer/.test(readIf(path.join(dir, 'test', 'timer.test.js')))
  const t = spawn('npm', ['test'], { cwd: dir, detached: true, stdio: 'ignore' })
  checks.npmTest = await new Promise((resolve) => {
    const timer = setTimeout(() => { try { process.kill(-t.pid, 'SIGKILL') } catch {} resolve(false) }, 60000)
    t.on('exit', (code) => { clearTimeout(timer); resolve(code === 0) })
  })
  return { ok: Object.values(checks).every(Boolean), checks }
}

// Değişiklik turu kolu: Agent Setups tile'ı + iki rollü ekip (bench-scenarios ROUND_*),
// temel koşu "bitmiş" sayılır; her istek bir tur → Başla → bitişi beklenir.
async function runChangeRounds(benchId) {
  const dir = path.join(ROOT, 'room-projects', String(benchId))
  for (const m of await api('GET', '/api/media')) if (m.type === 'roomenv') await api('DELETE', `/api/media/${m.id}`)
  const tile = await api('POST', '/api/roomenv', tileBody())
  const claudeMd = ENV_CLAUDE_MD ? fs.readFileSync(ENV_CLAUDE_MD, 'utf8') : '# Bench odası\nÇalışma klasörü bu proje; dışına çıkma.\n'
  await api('PUT', `/api/roomenv/${tile.id}`, { idea: 'Tek sayfalık Pomodoro sayacı', claudeMd, rules: [], mcp: ENV_MCP, skills: ENV_SKILLS, agents: ROUND_AGENTS, plan: ROUND_BASE_PLAN })
  fs.mkdirSync(path.join(dir, '.recall'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.recall', `${tile.id}.json`), JSON.stringify(fakeBaseRecall(tile.id)))
  await api('PUT', `/api/media/${tile.id}`, { content: JSON.stringify({ idea: 'Tek sayfalık Pomodoro sayacı', ma: { planKey: roundEnvKey(RoomEnv.readEnv(dir), createHash), status: 'planned' } }) })
  console.log(`  Agent Setups tile: ${tile.id} (ekip: ${ROUND_AGENTS.map(a => a.name).join(', ')})`)
  const rounds = []
  let status = null
  for (const key of scenario.changes) {
    const r = await api('POST', `/api/roomenv/${tile.id}/change`, { request: CHANGE_REQUESTS[key] })
    const busy = r.round.manifest.team.filter(t => t.tasks.length)
    console.log(`  tur ${r.round.n} [${key}] ${r.round.scale}: ${busy.map(t => `${t.role}×${t.tasks.length}`).join(' + ')}${r.round.plan ? ` (planlayıcı q=${r.round.plan.quotaPoints?.toFixed(4)})` : ''}`)
    await driveSSE('POST', `/api/multiagent/${tile.id}/loop/start`, {}, {
      onEvent: (ev) => { if (ev.type === 'ma_task') console.log(`    [iter ${ev.iteration}]${ev.parallel ? ' ‖' : ''} ${ev.role}: ${String(ev.task).slice(0, 70)}`) },
    })
    status = await pollLoopUntilDone(`/api/multiagent/${tile.id}/loop/status`)
    const done = status.rounds.find(x => x.n === r.round.n)
    console.log(`    → ${done?.status} (iter ${status.recall?.iteration}, q=${status.recall?.usage?.quotaPoints?.toFixed(4)})`)
    rounds.push({ n: r.round.n, change: key, scale: r.round.scale, roles: busy.map(t => t.role), tasks: busy.reduce((k, t) => k + t.tasks.length, 0),
      planQuota: r.round.plan?.quotaPoints ?? null, status: done?.status, iterations: status.recall?.iteration, quota: status.recall?.usage?.quotaPoints ?? null,
      adhoc: (status.recall?.tasks || []).filter(t => /^RC-/.test(t.id)).length, review: !!status.recall?.review })
    if (done?.status !== 'met') break
  }
  return { mediaId: tile.id, recall: status?.recall || null, rounds }
}

async function runRoomsessionCrud() {
  const goal = scenario.goal || SCENARIOS[scenario.goalFrom]?.goal
  const media = await api('POST', '/api/roomsession', tileBody({
    loop: { goal, maxIterations: scenario.maxIterations, ...(scenario.subagents ? { subagents: scenario.subagents } : {}) },
  }))
  console.log(`  tile oluşturuldu: ${media.id}`)

  await driveSSE('POST', `/api/roomsession/${media.id}/loop/start`, {}, {
    onEvent: (ev) => {
      if (ev.type === 'loop_working') console.log(`  iterasyon ${ev.iteration}/${ev.maxIterations} çalışıyor…`)
      if (ev.type === 'loop_iteration') console.log(`  iterasyon ${ev.recall?.iteration} bitti (met=${ev.recall?.lastCheck?.met})`)
    },
  })
  // SSE koptuysa bile loop bitişini status ile doğrula (roomsession iş turu 5dk'yı aşabilir).
  const status = await pollLoopUntilDone(`/api/roomsession/${media.id}/loop/status`)
  return { mediaId: media.id, recall: status.recall }
}

async function runRoomchat3turn() {
  const media = await api('POST', '/api/roomchat', tileBody())
  console.log(`  tile oluşturuldu: ${media.id}`)
  for (let i = 0; i < scenario.prompts.length; i++) {
    if (i > 0 && scenario.gapSec) {
      console.log(`  ${scenario.gapSec}s bekleniyor (idle-gap: cache/idle davranışı ölçümü)…`)
      await sleep(scenario.gapSec * 1000)
    }
    console.log(`  tur ${i + 1}/${scenario.prompts.length}: "${scenario.prompts[i].slice(0, 50)}…"`)
    await driveSSE('POST', '/api/roomchat/message', { mediaId: media.id, message: scenario.prompts[i] })
  }
  return { mediaId: media.id, recall: null }
}

async function runRoomsessionChatIdlegap() {
  const media = await api('POST', '/api/roomsession', tileBody())
  console.log(`  tile oluşturuldu: ${media.id}`)
  const prompts = chatPromptsOf(scenarioName)
  for (let i = 0; i < prompts.length; i++) {
    if (i > 0 && scenario.gapSec) {
      console.log(`  ${scenario.gapSec}s bekleniyor (TTL ölçümü)…`)
      await sleep(scenario.gapSec * 1000)
    }
    console.log(`  tur ${i + 1}/${prompts.length}`)
    await driveSSE('POST', '/api/roomsession/message', { mediaId: media.id, message: prompts[i] })
  }
  return { mediaId: media.id, recall: null }
}

const RUNNERS = {
  'direct-cafe': runDirectCafe,
  'team-todo': runDirectCafe,
  'roomsession-crud': runRoomsessionCrud,
  'roomsession-api-plus': runRoomsessionCrud,
  'roomsession-features': runRoomsessionCrud,
  'roomchat-3turn': runRoomchat3turn,
  'roomchat-idlegap': runRoomchat3turn,
  'roomsession-chat-idlegap': runRoomsessionChatIdlegap,
  'roomsession-api-plus-chat': runRoomsessionChatIdlegap,
  'roomsession-chat3': runRoomsessionChatIdlegap,
  // Aşama 11: hazır projede değişiklik (RoomProject sohbet kolu)
  'change-text': runRoomsessionChatIdlegap,
  'change-button': runRoomsessionChatIdlegap,
  'change-bugfix': runRoomsessionChatIdlegap,
  'change-feature': runRoomsessionChatIdlegap,
  'change-seq3': runRoomsessionChatIdlegap,
  'change-settings': runRoomsessionChatIdlegap,
}

// ── Ana akış ──────────────────────────────────────────────────────────────────
async function main() {
  console.log(`[bench] senaryo=${scenarioName} label=${label} base=${BASE}${scenario.changes ? ` kol=${ARM}` : ''}${TILE_MODEL ? ` model=${TILE_MODEL}` : ''}`)
  if (ARM === 'round' && !scenario.changes) throw new Error('--arm round yalnız change-* senaryolarında')

  // Sunucu ayakta mı?
  try { await api('GET', '/api/usage/daily?days=1') }
  catch { throw new Error(`Sunucuya ulaşılamadı (${BASE}). Önce sunucuyu başlat: node server.js`) }

  const { bench, prevActive } = await ensureBenchRoom()
  console.log(`[bench] oda: ${bench.id} (önceki aktif: ${prevActive ? prevActive.id : 'yok'})`)
  cleanBenchProjectDir(bench.id)
  const roomEnv = provisionBenchEnv(bench.id)
  console.log(`[bench] oda ortamı: mcp=[${roomEnv.mcp}] skills=[${roomEnv.skills}] claudeMd=${roomEnv.claudeMdBytes}B`)
  const seedCommit = scenario.seed ? seedBenchProject(bench.id, scenario.seed) : null
  if (seedCommit) console.log(`[bench] seed: ${scenario.seed} (${seedCommit.slice(0, 8)})`)

  const before = await usageSnapshot()
  const startedAt = new Date()
  let result, error = null
  try {
    result = (ARM === 'round' && scenario.changes) ? await runChangeRounds(bench.id) : await RUNNERS[scenarioName]()
  } catch (e) {
    error = e.message
    result = { mediaId: null, recall: null }
  }
  const finishedAt = new Date()
  // Kalite: roomsession-crud için deterministik API kontrolü (model çağırmaz).
  let functional = null
  let changedFiles = null
  if (scenario.changes && !error) {
    const dir = path.join(ROOT, 'room-projects', String(bench.id))
    functional = await checkChange(dir, scenario.changes)
    // Değişen dosyalar (seed'e göre): ajanın dokunduğu alan — "küçük iş küçük diff mi" izi.
    const after = maGit.snapshot(dir, 'bench: koşu sonu')
    changedFiles = maGit.diffSince(dir, seedCommit, 1).stat.split('\n').slice(0, -1).map(l => l.trim()).filter(l => !l.startsWith('.claude/'))   // ortam dosyaları (round kolu) sayılmaz
    console.log(`[bench] kalite (değişiklik kontrolü): ${functional.ok ? 'GEÇTİ' : 'KALDI'} ${JSON.stringify(functional.checks)}`)
    console.log(`[bench] değişen dosyalar (${after.slice(0, 8)}): ${changedFiles.join(' | ') || '(yok)'}`)
  } else if (['roomsession-crud', 'roomsession-api-plus', 'roomsession-features', 'roomsession-api-plus-chat', 'roomsession-chat3', 'team-todo'].includes(scenarioName) && !error) {
    const dir = path.join(ROOT, 'room-projects', String(bench.id))
    functional = scenarioName === 'team-todo' ? await checkTeamTodo(dir)
      : scenarioName === 'roomsession-crud' ? await checkTodoApi(dir)
      : scenarioName === 'roomsession-chat3' ? checkChat3(dir)
      : await checkTodoApiPlus(dir)
    console.log(`[bench] kalite (API kontrolü): ${functional.ok ? 'GEÇTİ' : 'KALDI'} ${JSON.stringify(functional.checks)}${functional.reason ? ' — ' + functional.reason : ''}`)
  }
  // usage-daily debounce'lu (5 sn) yazılır; flush'ı bekle.
  await new Promise(r => setTimeout(r, 7000))
  const after = await usageSnapshot()

  const delta = usageDelta(before, after)
  const out = {
    scenario: scenarioName,
    roomEnv,
    label,
    arm: scenario.changes ? ARM : null,
    rounds: result.rounds || null,
    note: scenario.note,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationSec: Math.round((finishedAt - startedAt) / 1000),
    mediaId: result.mediaId,
    error,
    tileModel: TILE_MODEL || null,
    functional,
    changedFiles,
    // verify "met" dedi ama deterministik kontrol kaldı → yanlış pozitif
    verifyFalsePositive: functional && result.recall ? (result.recall.status === 'met' && !functional.ok) : null,
    usageDelta: delta,
    totals: sumDelta(delta),
    recall: result.recall ? {
      iteration: result.recall.iteration,
      maxIterations: result.recall.maxIterations,
      status: result.recall.status,
      respawns: result.recall.respawns || 0,
      usage: result.recall.usage || null,
      epochMode: result.recall.epochMode || null,
      // Aşama 5: iterasyon başına verify kararı ve kalan iş sayısı (kalite/ilerleme izi)
      history: (result.recall.history || []).map((h) => ({ iter: h.iter, met: !!h.check?.met, remaining: (h.check?.remaining || []).length })),
      // multiagent: görev başına hangi iterasyonda bitti / merge sonucu / çakışma sayısı
      maxParallel: result.recall.maxParallel ?? null,
      tasks: (result.recall.tasks || []).map((t) => ({ id: t.id, role: t.role, iter: t.iter ?? null, deps: t.deps ?? null, merge: t.merge ?? null, conflicts: t.conflicts || 0 })),
    } : null,
  }

  const benchDir = path.join(ROOT, 'data', 'bench')
  fs.mkdirSync(benchDir, { recursive: true })
  const ts = startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const file = path.join(benchDir, `${label}-${scenarioName}-${ts}.json`)
  fs.writeFileSync(file, JSON.stringify(out, null, 2))
  console.log(`[bench] sonuç yazıldı: ${path.relative(ROOT, file)}`)
  console.log(`[bench] toplam: ${JSON.stringify(out.totals)}`)
  const t = out.totals
  console.log(`[bench] kota: ${t.quotaPoints.toFixed(4)}% haftalık (tahmin) · soğuk tur ${t.coldTurns}/${t.calls} · araç-tur ${t.turns}`)

  // Temizlik: tile'ı sil (recall zaten dosyaya kondu), önceki odayı geri aktive et.
  if (!KEEP && result.mediaId) {
    try { await api('DELETE', `/api/media/${result.mediaId}`) ; console.log('[bench] tile silindi') }
    catch (e) { console.error('[bench] tile silinemedi:', e.message) }
  }
  if (prevActive) {
    try { await api('POST', `/api/rooms/${prevActive.id}/activate`) ; console.log(`[bench] aktif oda geri alındı: ${prevActive.id}`) }
    catch (e) { console.error('[bench] oda geri aktive edilemedi:', e.message) }
  }
  if (error) { console.error(`[bench] senaryo HATA ile bitti: ${error}`); process.exit(2) }
}

if (CHECK_ONLY) {
  const changeKeys = arg('change') ? arg('change').split(',') : null   // --change text,button,…
  const fn = changeKeys ? (d) => checkChange(d, changeKeys)
    : process.argv.includes('--chat3') ? async (d) => checkChat3(d) : process.argv.includes('--plus') ? checkTodoApiPlus : checkTodoApi
  fn(path.resolve(CHECK_ONLY)).then((r) => { console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 3) })
} else {
  main().catch((e) => { console.error('[bench] hata:', e.message); process.exit(1) })
}
