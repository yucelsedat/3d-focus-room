// Agent Setups değişiklik turu — uçtan uca API kontrolü (DEGISIKLIK-TURU-PLAN.md Aşama 1-2).
// Çalışan bir sunucuya karşı koşar; '__bench__' odasını kullanır (bench.mjs ile aynı oda).
//
//   node scripts/verify-rounds-e2e.mjs [--base URL]   # model çağrısı YOK (kapılar, tur kaydı, durum)
//     --run        Faz A: direct tur 1 (bugfix) gerçekten koşar (Sonnet worker + Haiku verify, ~%0.003)
//     --plan       Faz B: ekip ölçekli istek → artımlı planlayıcı gerçekten çağrılır (~%0.002)
//     --run-team   Faz B: + planlanan ekip turu koşar (worker'lar + inceleme + verify, ~%0.02)
//
// Her faz odayı sıfırdan kurar. Temel koşu sahte bir recall ile "bitmiş" sayılır (planKey
// sunucunun envManifest anahtarıyla aynı yoldan hesaplanır).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as RoomEnv from '../server/roomEnv.js'
import { CHANGE_REQUESTS } from './bench-scenarios.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argOf = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d }
const BASE = argOf('base', 'http://localhost:5099')
const RUN = process.argv.includes('--run')
const RUN_TEAM = process.argv.includes('--run-team')
const PLAN = RUN_TEAM || process.argv.includes('--plan')

async function call(method, url, body) {
  const r = await fetch(BASE + url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  let j = null
  try { j = await r.json() } catch {}
  return { status: r.status, body: j }
}
const ok = async (method, url, body) => {
  const r = await call(method, url, body)
  if (r.status >= 400) throw new Error(`${method} ${url} → ${r.status}: ${JSON.stringify(r.body)}`)
  return r.body
}
let passed = 0
const check = (name, cond, extra = '') => { assert.ok(cond, `${name} ${extra}`); passed++; console.log(`  ✓ ${name}`) }

// İki rollü ekip: arayüz (html/css/app.js) ve mantık (timer.js + testler, 2 görev → "en çok görevli").
const agentMd = (name, desc, body) => `---\nname: ${name}\ndescription: ${desc}\nmodel: sonnet\n---\n${body}\n`
const AGENTS = [
  { name: 'arayuz', content: agentMd('arayuz', 'Pomodoro sayacının arayüzü: index.html, style.css, app.js (DOM)', 'Sen bu küçük web projesinin arayüz geliştiricisisin. Vanilla JS, bağımlılık yok. DOM bağlantıları app.js\'te; mantığı timer.js\'ten içe aktar. Değişiklikleri hedefli Edit\'le yap.') },
  { name: 'mantik', content: agentMd('mantik', 'Sayaç mantığı ve testleri: timer.js, test/', 'Sen bu projenin mantık geliştiricisisin. timer.js saf ve değişmez (her fonksiyon yeni durum döner); her değişikliğe node:test ile test yaz, npm test yeşil kalsın. Değişiklikleri hedefli Edit\'le yap.') },
]
const BASE_PLAN = {
  stack: ['vanilla-js'],
  goal: 'index.html, app.js, timer.js ve style.css mevcut; npm test 0 ile çıkıyor.',
  tasks: [
    { id: 'MAN-01', agent: 'mantik', text: 'Sayaç mantığı', dependsOn: [], owns: ['timer.js'] },
    { id: 'MAN-02', agent: 'mantik', text: 'Mantık testleri', dependsOn: ['MAN-01'], owns: ['test/timer.test.js'] },
    { id: 'ARA-01', agent: 'arayuz', text: 'Arayüz', dependsOn: ['MAN-01'], owns: ['index.html', 'style.css', 'app.js'] },
  ],
}

// server.js envManifest() anahtarının aynısı (plan değişince eski koşu geçersiz sayılır).
function envKey(dir) {
  const env = RoomEnv.readEnv(dir)
  const modelOf = (c) => (/^model:\s*(\S+)/m.exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(c || '')?.[1] || '')?.[1] || 'sonnet').replace(/["']/g, '')
  const team = env.agents.map(a => ({ role: a.name, model: modelOf(a.content), n: env.plan.tasks.filter(t => t.agent === a.name).length })).filter(t => t.n)
  return createHash('sha1').update(JSON.stringify({ g: env.plan.goal, t: env.plan.tasks, a: team.map(t => [t.role, t.model]) })).digest('hex').slice(0, 16)
}

// Odayı sıfırdan kur: seed + ortam + sahte bitmiş temel koşu. Döner: { mediaId, dir, key }.
async function setup(benchId) {
  const dir = path.join(ROOT, 'room-projects', String(benchId))
  for (const m of await ok('GET', '/api/media')) if (m.type === 'roomenv') await ok('DELETE', `/api/media/${m.id}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(path.join(ROOT, 'room-projects', '.worktrees', String(benchId)), { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  fs.cpSync(path.join(ROOT, 'bench', 'fixtures', 'change-seed'), dir, { recursive: true })
  const tile = await ok('POST', '/api/roomenv', { tileId: `e2e-${Date.now()}`, position: '[0,0,0]', rotation: '[0,0,0,"XYZ"]' })
  await ok('PUT', `/api/roomenv/${tile.id}`, {
    idea: 'Tek sayfalık Pomodoro sayacı', claudeMd: '# Pomodoro\nVanilla JS sayaç. Mantık timer.js (saf), DOM app.js. Test: npm test.\n',
    rules: [], mcp: [], skills: [], agents: AGENTS, plan: BASE_PLAN,
  })
  const key = envKey(dir)
  return { mediaId: tile.id, dir, key }
}
function fakeBaseRun({ mediaId, dir, key }) {
  fs.mkdirSync(path.join(dir, '.recall'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.recall', `${mediaId}.json`), JSON.stringify({
    mediaId: String(mediaId), goal: BASE_PLAN.goal, iteration: 3, maxIterations: 6, status: 'met',
    lastCheck: { met: true, reason: 'sahte temel koşu', remaining: [] }, history: [], usage: { output: 1 },
    tasks: BASE_PLAN.tasks.map(t => ({ id: t.id, role: t.agent, task: t.text, status: 'done' })),
  }))
  return ok('PUT', `/api/media/${mediaId}`, { content: JSON.stringify({ idea: 'Tek sayfalık Pomodoro sayacı', ma: { planKey: key, status: 'planned' } }) })
}

// Turu Başla ile koştur, bitişi status ile bekle.
async function runRound(mediaId, label) {
  console.log(`[e2e] ${label} koşuyor…`)
  const t0 = Date.now()
  const res = await fetch(`${BASE}/api/multiagent/${mediaId}/loop/start`, { method: 'POST' })
  const reader = res.body.getReader()
  for (;;) { const { done } = await reader.read(); if (done) break }
  let st
  for (let i = 0; i < 720; i++) {
    st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
    if (!st.running && ['met', 'maxed', 'error', 'stopped'].includes(st.recall?.status)) break
    await new Promise(r => setTimeout(r, 5000))
  }
  const u = st.recall?.usage || {}
  console.log(`[e2e] ${label} bitti: status=${st.recall?.status} iter=${st.recall?.iteration} ${Math.round((Date.now() - t0) / 1000)} sn · q=${u.quotaPoints} ${JSON.stringify(u.quotaByFamily || {})}`)
  return st
}
const quality = (dir, keys) => spawnSync('node', ['scripts/bench.mjs', '--check-only', dir, '--change', keys], { cwd: ROOT, encoding: 'utf8' })
const changed = (dir, a, b) => spawnSync('git', ['diff', '--name-only', a, b], { cwd: dir, encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean)

async function phaseDirect(benchId) {
  console.log('\n[e2e] Faz A — direct tur')
  const ctx = await setup(benchId)
  const { mediaId, dir } = ctx
  let r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.bugfix })
  check('koşu yokken değişiklik → 400', r.status === 400, JSON.stringify(r.body))
  await fakeBaseRun(ctx)
  let st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
  check('durum: temel koşu görünüyor (planKey eşleşti)', st.recall?.status === 'met')
  check('durum: rounds alanı var, tur yok', Array.isArray(st.rounds) && st.rounds.length === 0 && st.round === null)
  r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: ' ' })
  check('boş istek → 400', r.status === 400)

  r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.bugfix })
  check('direct istek → 200 (planlayıcı çağrılmadan)', r.status === 200 && !r.body.round.plan, JSON.stringify(r.body))
  const m = r.body.round.manifest
  const busy = m.team.filter(t => t.tasks.length)
  check('tur 1: tek görev, sahibi en çok görevli ajan (mantik); diğer ajan görevsiz üye', r.body.round.n === 1 && busy.length === 1 && busy[0].agentProfile === 'mantik' && busy[0].tasks[0].id === 'R1-01' && m.team.some(t => t.role === 'arayuz' && !t.tasks.length))
  check('tur 1: direct + round + regresyon hedefi', m.direct === true && m.round === 1 && /npm run test/.test(m.goal))
  check('tur 1: önceki recall Başla\'ya kadar korunuyor', fs.existsSync(path.join(dir, '.recall', `${mediaId}.json`)))
  const rounds = JSON.parse(fs.readFileSync(path.join(dir, '.focusroom', 'rounds.json'), 'utf8'))
  check('rounds.json: tur 0 (met, özetli) + tur 1 (planned)', rounds.baseKey === ctx.key && rounds.rounds.length === 2
    && rounds.rounds[0].status === 'met' && rounds.rounds[0].tasks?.length === 3 && rounds.rounds[1].status === 'planned' && rounds.rounds[1].owner === 'mantik')
  st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
  check('durum: tur 1 planı gösteriliyor (eski recall gizli)', st.round?.n === 1 && st.round.status === 'planned' && st.manifest?.round === 1 && st.recall === null && st.rounds.length === 2)
  r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.text })
  check('tur 1 koşmadan tur 2 → 400', r.status === 400 && /Vazgeç/.test(r.body?.error || ''))
  r = await call('POST', `/api/roomenv/${mediaId}/rounds/1/undo`)
  check('planlanmış tur geri alınamaz → 400', r.status === 400)
  r = await call('POST', `/api/roomenv/${mediaId}/rounds/1/cancel`)
  check('Vazgeç → 200', r.status === 200, JSON.stringify(r.body))
  st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
  check('Vazgeç sonrası: önceki koşu geri, tur 1 yok', st.round === null && st.recall?.status === 'met' && st.rounds.length === 1 && st.rounds[0].n === 0)
  r = await call('POST', `/api/roomenv/${mediaId}/rounds/0/cancel`)
  check('tur 0 vazgeçilemez → 400', r.status === 400)
  r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.bugfix })
  check('vazgeçtikten sonra yeni tur 1 açılır', r.status === 200 && r.body.round.n === 1)
  r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: "style.css'teki ana rengi #2f6f4f yap" })
  check('dosya anan istek de koşmamış turda reddedilir', r.status === 400)
  if (!RUN) return

  st = await runRound(mediaId, 'tur 1 (direct)')
  check('tur 1: met', st.recall?.status === 'met', st.recall?.lastError || st.recall?.lastCheck?.reason)
  const q = quality(dir, 'bugfix')
  check('tur 1: deterministik kalite (bugfix + npm test)', q.status === 0, q.stdout)
  const r1 = st.rounds.find(x => x.n === 1)
  check('rounds: tur 1 met, commit\'ler ve kullanım kayıtlı', r1?.status === 'met' && r1.startCommit && r1.endCommit && r1.startCommit !== r1.endCommit && r1.usage?.output > 0, JSON.stringify(r1))
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', r1.startCommit, r1.endCommit], { cwd: dir })
  check('git: başlangıç commit\'i bitişin atası', anc.status === 0)
  console.log(`[e2e] tur 1 değişen dosyalar: ${changed(dir, r1.startCommit, r1.endCommit).join(', ')}`)
  st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
  check('tur 1 bitince recall bu turun (eski koşu değil)', st.recall?.status === 'met' && (st.recall.tasks || []).some(t => t.id === 'R1-01') && st.round?.status === 'met')
  r = await call('POST', `/api/roomenv/${mediaId}/rounds/1/cancel`)
  check('biten tur vazgeçilemez → 400', r.status === 400)
  // Geri al: kirli ağaç reddedilir, temizse dosyalar tur başına döner.
  fs.writeFileSync(path.join(dir, 'elle.txt'), 'x')
  r = await call('POST', `/api/roomenv/${mediaId}/rounds/1/undo`)
  check('kaydedilmemiş değişiklik varken Geri al → 409', r.status === 409)
  fs.rmSync(path.join(dir, 'elle.txt'))
  r = await call('POST', `/api/roomenv/${mediaId}/rounds/1/undo`)
  check('Geri al → 200', r.status === 200, JSON.stringify(r.body))
  check('Geri al: düzeltme geri gitti (bugfix kontrolü kalıyor), seed testleri geçiyor', quality(dir, 'bugfix').status !== 0
    && /"bugFixed":false/.test(quality(dir, 'bugfix').stdout) && /"npmTest":true/.test(quality(dir, 'bugfix').stdout))
  st = await ok('GET', `/api/multiagent/${mediaId}/loop/status`)
  check('Geri al: tur 1 undone, ikinci kez geri alınamaz', st.rounds.find(x => x.n === 1)?.status === 'undone' && (await call('POST', `/api/roomenv/${mediaId}/rounds/1/undo`)).status === 400)
  r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: "style.css'teki ana rengi #2f6f4f yap" })
  check('tur 2: dosya sahibi seçilir (style.css → arayuz), bağlamda tur 1 geri alındı olarak', r.status === 200 && r.body.round.manifest.team.find(t => t.tasks.length)?.agentProfile === 'arayuz' && /Tur 1 \(GERİ ALINDI/.test(r.body.round.manifest.roundContext || ''), JSON.stringify(r.body?.round?.manifest?.team?.find(t => t.tasks.length)?.agentProfile))
  return mediaId
}

async function phaseTeam(benchId) {
  console.log('\n[e2e] Faz B — ekip turu (artımlı planlayıcı)')
  const ctx = await setup(benchId)
  const { mediaId, dir } = ctx
  await fakeBaseRun(ctx)
  const r = await call('POST', `/api/roomenv/${mediaId}/change`, { request: CHANGE_REQUESTS.settings })
  check('çok parçalı istek → planlayıcı → 200', r.status === 200 && r.body.round.plan, JSON.stringify(r.body))
  const m = r.body.round.manifest
  const tasks = m.team.flatMap(t => t.tasks.map(x => ({ ...x, role: t.role })))
  const scale = r.body.round.scale
  console.log(`[e2e] plan (${r.body.round.scale}, q=${r.body.round.plan.quotaPoints}): ${r.body.round.plan.why}`)
  for (const t of tasks) console.log(`    ${t.id} [${t.role}] deps=${JSON.stringify(t.deps ?? t.dependsOn)} owns=${JSON.stringify(t.owns)} — ${t.text.slice(0, 110)}`)
  if (r.body.round.plan.dropped?.length) console.log(`    düşen: ${r.body.round.plan.dropped.join(' | ')}`)
  check('plan: 1-4 görev, yalnız ekip ajanları, R1-NN id\'leri', tasks.length >= 1 && tasks.length <= 4 && tasks.every(t => ['arayuz', 'mantik'].includes(t.role) && /^R1-0\d$/.test(t.id)))
  check('plan: scale görev sayısıyla tutarlı', (tasks.length === 1) === (r.body.round.scale === 'direct') && (r.body.round.scale === 'direct') === !!m.direct)
  check('plan: hedef doğrulanabilir (npm test anılıyor)', /npm (run )?test/.test(m.goal), m.goal)
  check('manifest: görevsiz oda ajanları da ekipte (kurtarma için)', ['arayuz', 'mantik'].every(a => m.team.some(t => t.role === a)))
  const rounds = JSON.parse(fs.readFileSync(path.join(dir, '.focusroom', 'rounds.json'), 'utf8'))
  check('rounds.json: tur 1 planlayıcı bilgisiyle', rounds.rounds.find(x => x.n === 1)?.plan?.why != null)
  if (!RUN_TEAM) return mediaId

  const st = await runRound(mediaId, 'tur 1 (ekip)')
  check('ekip turu: met', st.recall?.status === 'met', st.recall?.lastError || st.recall?.lastCheck?.reason)
  const q = quality(dir, 'settings')
  console.log(`[e2e] kalite: ${q.stdout.trim()}`)
  check('ekip turu: deterministik kalite (settings + npm test)', q.status === 0, q.stdout)
  const r1 = st.rounds.find(x => x.n === 1)
  console.log(`[e2e] görevler: ${JSON.stringify(r1?.tasks)}`)
  console.log(`[e2e] değişen dosyalar: ${changed(dir, r1.startCommit, r1.endCommit).join(', ')}`)
  if (scale === 'team') check('ekip turu: inceleme yapıldı (tur diff\'i tabanlı)', !!r1?.review, JSON.stringify(r1?.review)?.slice(0, 120))
  else console.log('[e2e] plan tek göreve indi (direct) — inceleme beklenmez')
  const adhoc = (r1?.tasks || []).filter(t => /^RC-/.test(t.id))
  console.log(`[e2e] kurtarma görevi: ${adhoc.length ? adhoc.map(t => `${t.id}[${t.role}]`).join(', ') : 'yok'}`)
  return mediaId
}

async function main() {
  console.log(`[e2e] base=${BASE} run=${RUN} plan=${PLAN} runTeam=${RUN_TEAM}`)
  const rooms = await ok('GET', '/api/rooms')
  const prev = rooms.find(r => r.name !== '__bench__') || null
  const bench = rooms.find(r => r.name === '__bench__') || await ok('POST', '/api/rooms', { name: '__bench__' })
  await ok('POST', `/api/rooms/${bench.id}/activate`)
  let last = null
  try {
    last = await phaseDirect(bench.id) ?? last
    if (PLAN) last = await phaseTeam(bench.id)
    console.log(`\n[e2e] ${passed} kontrol geçti${PLAN || RUN ? '' : ' (model çağrısı yok; --run / --plan / --run-team)'}`)
  } finally {
    for (const m of await ok('GET', '/api/media').catch(() => [])) if (m.type === 'roomenv') await call('DELETE', `/api/media/${m.id}`)
    if (prev) { try { await ok('POST', `/api/rooms/${prev.id}/activate`) } catch {} }
  }
}

main().catch((e) => { console.error(`[e2e] HATA: ${e.message}`); process.exit(1) })
