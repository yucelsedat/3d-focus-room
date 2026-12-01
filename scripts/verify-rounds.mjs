// Agent Setups değişiklik turları — server/maRounds.js kontrolü. Model çağrısı YOK.
// Çalıştır: node scripts/verify-rounds.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as R from '../server/maRounds.js'
import * as RoomEnv from '../server/roomEnv.js'
import * as Spawn from '../server/sessions/spawnProfiles.js'
import * as maGit from '../server/maGit.js'
import { execFileSync } from 'node:child_process'
import { CHANGE_REQUESTS } from './bench-scenarios.mjs'

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`) }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rounds-verify-'))

test('boyut kapısı: bench küçük/orta istekleri direct, settings team', () => {
  assert.equal(R.classifyChangeScale(CHANGE_REQUESTS.settings).scale, 'team')
  for (const [k, req] of Object.entries(CHANGE_REQUESTS).filter(([k]) => k !== 'settings')) {
    assert.equal(R.classifyChangeScale(req).scale, 'direct', `${k}: ${R.classifyChangeScale(req).reason}`)
  }
})

test('boyut kapısı: proje türü kelimesi (oyun, react) tek başına ekip işi değil', () => {
  assert.equal(R.classifyChangeScale('Oyuna skor tablosu ekle, en yüksek skor localStorage\'da dursun.').scale, 'direct')
  assert.equal(R.classifyChangeScale('React bileşenindeki butonun rengini maviye çevir.').scale, 'direct')
})

test('boyut kapısı: yapısal değişiklik / uzun / çok parçalı istek team', () => {
  assert.equal(R.classifyChangeScale('Projeyi baştan TypeScript ile yaz.').scale, 'team')
  assert.equal(R.classifyChangeScale('Kullanıcı girişi (login) ve üyelik ekle.').scale, 'team')
  assert.equal(R.classifyChangeScale('Express backend ile skorları sakla.').scale, 'team')
  assert.equal(R.classifyChangeScale('x'.repeat(700)).scale, 'team')
  assert.equal(R.classifyChangeScale('- başlığı değiştir\n- rengi değiştir\n- buton ekle\n- footer ekle\n- favicon ekle').scale, 'team')
})

test('mentionedFiles: istekteki dosya adları', () => {
  assert.deepEqual(R.mentionedFiles("style.css'teki rengi ve ./src/app.js içindeki sayacı düzelt"), ['style.css', 'src/app.js'])
  assert.deepEqual(R.mentionedFiles('rengi değiştir'), [])
})

test('pickOwner: dosya sahibi > en çok görevli > ilk ajan', () => {
  const agents = [{ name: 'backend', model: 'sonnet' }, { name: 'frontend', model: 'haiku' }]
  const plan = { tasks: [
    { agent: 'backend', owns: ['server.js'] }, { agent: 'backend', owns: ['db.js'] },
    { agent: 'frontend', owns: ['public/style.css'] },
  ] }
  assert.equal(R.pickOwner({ request: 'style.css rengini değiştir', plan, agents }).name, 'frontend')
  assert.equal(R.pickOwner({ request: 'rengi değiştir', plan, agents }).name, 'backend')
  assert.equal(R.pickOwner({ request: 'x', plan: null, agents }).name, 'backend')
  assert.equal(R.pickOwner({ request: 'x', plan, agents: [] }), null)
})

test('projectChecks + roundGoal: package.json script\'leri regresyon kriteri', () => {
  const d = path.join(tmp, 'p1')
  fs.mkdirSync(d)
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'node --test', build: 'vite build', dev: 'vite' } }))
  assert.deepEqual(R.projectChecks(d), ['npm run build', 'npm run test'])
  assert.match(R.roundGoal('rengi değiştir', R.projectChecks(d)), /npm run build, npm run test.*0 ile/)
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }))
  assert.deepEqual(R.projectChecks(d), [])
  assert.match(R.roundGoal('x', []), /bozulmadı/)
})

test('directRoundSpec: tek rol, tek görev, istek ve dosyalar', () => {
  const s = R.directRoundSpec({ n: 2, request: 'app.js sayacını düzelt', owner: { name: 'frontend', model: 'haiku' }, checks: ['npm run test'], brief: 'Pomodoro' })
  assert.equal(s.team.length, 1)
  assert.equal(s.team[0].model, 'haiku')
  assert.equal(s.team[0].tasks[0].id, 'R2-01')
  assert.deepEqual(s.team[0].tasks[0].owns, ['app.js'])
  assert.match(s.team[0].tasks[0].text, /Tur 2.*app\.js sayacını düzelt/s)
  assert.match(s.goal, /npm run test/)
})

test('tur kaydı: yaz/oku, upsert, sıra numarası', () => {
  const d = path.join(tmp, 'p2')
  let st = R.readRounds(d)
  assert.equal(st.rounds.length, 0)
  assert.equal(R.nextRoundNo(st), 1)
  st = R.ensureBase(st, 'k1').store
  st = R.upsertRound(st, 0, { request: null, status: 'met' })
  st = R.upsertRound(st, 1, { request: 'a', status: 'planned' })
  st = R.upsertRound(st, 1, { status: 'met', endCommit: 'abc' })
  R.writeRounds(d, st)
  const back = R.readRounds(d)
  assert.equal(back.baseKey, 'k1')
  assert.deepEqual(back.rounds.map(r => [r.n, r.status]), [[0, 'met'], [1, 'met']])
  assert.equal(back.rounds[1].request, 'a')
  assert.equal(back.rounds[1].endCommit, 'abc')
  assert.equal(R.nextRoundNo(back), 2)
})

test('ensureBase: plan değişince turlar arşive, sayaç sıfır', () => {
  let st = R.upsertRound(R.ensureBase(R.readRounds(path.join(tmp, 'yok')), 'k1').store, 1, { request: 'a' })
  const { store, archived } = R.ensureBase(st, 'k2')
  assert.equal(archived, 1)
  assert.equal(store.rounds.length, 0)
  assert.equal(store.archived[0].baseKey, 'k1')
  assert.equal(R.ensureBase(store, 'k2').archived, 0)
})

test('roundContext: son 3 değişiklik turu, tur 0 hariç', () => {
  let st = R.ensureBase(R.readRounds(path.join(tmp, 'yok2')), 'k').store
  st = R.upsertRound(st, 0, { status: 'met' })
  for (let i = 1; i <= 4; i++) st = R.upsertRound(st, i, { request: `istek ${i}`, status: i === 4 ? 'planned' : 'met' })
  const c = R.roundContext(st)
  assert.doesNotMatch(c, /istek 1/)
  assert.match(c, /Tur 2 \(tamamlandı\): istek 2/)
  assert.match(c, /Tur 4 \(planlandı\): istek 4/)
})

test('summarizeRecall: kalıcı özet', () => {
  const s = R.summarizeRecall({ status: 'met', iteration: 2, lastCheck: { met: true, reason: 'ok' }, usage: { output: 10, quotaPoints: 0.01 }, tasks: [{ id: 'A', role: 'r', task: 't', status: 'done' }] })
  assert.equal(s.status, 'met')
  assert.equal(s.verdict.met, true)
  assert.equal(s.usage.output, 10)
  assert.deepEqual(s.tasks, [{ id: 'A', role: 'r', task: 't', status: 'done' }])
  assert.deepEqual(R.summarizeRecall(null), {})
})

test('validateRequest', () => {
  assert.equal(R.validateRequest('  ').ok, false)
  assert.equal(R.validateRequest('x'.repeat(5000)).ok, false)
  assert.equal(R.validateRequest(' rengi değiştir ').request, 'rengi değiştir')
})

// ── Aşama 2: artımlı planlayıcı ──────────────────────────────────────────────
const AG = ['frontend', 'backend']
const parse = (obj, n = 3) => R.parseChangePlan(typeof obj === 'string' ? obj : JSON.stringify(obj), { n, agentNames: AG, normalizePlan: RoomEnv.normalizePlan })

test('buildChangePlanPrompt: istek, ekip açıklaması, dosyalar, geçmiş, kontroller, id biçimi', () => {
  const p = R.buildChangePlanPrompt({
    n: 3, request: 'Ayarlar paneli ekle', plan: { goal: 'G', tasks: [{ agent: 'frontend', text: 'arayüz', owns: ['index.html'] }] },
    agents: [{ name: 'frontend', content: '---\nname: frontend\ndescription: "Arayüz uzmanı"\n---\nbody' }],
    claudeMd: '# Proje', snapshot: { files: ['index.html (1 KB)'], total: 1, truncated: false, packageJson: '{"name":"x"}' },
    lastDiffStat: ' app.js | 2 +-', history: '- Tur 2 (tamamlandı): renk', checks: ['npm run test'],
  })
  for (const s of ['Tur 3', 'Ayarlar paneli ekle', 'frontend: Arayüz uzmanı', '[frontend] arayüz (dosyalar: index.html)', 'index.html (1 KB)', 'app.js | 2', 'Tur 2 (tamamlandı)', 'npm run test', 'R3-01', '"name":"x"']) {
    assert.ok(p.includes(s), `prompt'ta yok: ${s}`)
  }
})

test('parseChangePlan: geçerli plan → id R<n>-NN, bağımlılık eşlenir, team', () => {
  const r = parse({ goal: 'g', tasks: [
    { id: 'A', agent: 'backend', text: 'API ucu', owns: ['server.js'] },
    { id: 'B', agent: 'frontend', text: 'form', owns: ['app.js'], dependsOn: ['A'] },
  ], why: 'iki katman' })
  assert.equal(r.scale, 'team')
  assert.deepEqual(r.plan.tasks.map(t => [t.id, t.dependsOn]), [['R3-01', []], ['R3-02', ['R3-01']]])
  assert.equal(r.why, 'iki katman')
})

test('parseChangePlan: tek görev → direct; code fence içindeki JSON okunur', () => {
  const r = parse('Plan:\n```json\n{"goal":"g","tasks":[{"id":"x","agent":"frontend","text":"t","owns":["a.js"]}]}\n```')
  assert.equal(r.scale, 'direct')
  assert.equal(r.plan.tasks[0].id, 'R3-01')
})

test('parseChangePlan: bilinmeyen ajan ve baştan yazma görevi düşer, 4 görev tavanı', () => {
  const r = parse({ goal: 'g', tasks: [
    { agent: 'devops', text: 'docker' },
    { agent: 'frontend', text: 'Projeyi baştan yaz' },
    ...[1, 2, 3, 4, 5].map(i => ({ agent: 'frontend', text: `iş ${i}`, owns: [`f${i}.js`] })),
  ] })
  assert.equal(r.plan.tasks.length, 4)
  assert.ok(r.plan.tasks.every(t => !/baştan/.test(t.text)))
  assert.ok(r.dropped.some(d => /baştan yazma/.test(d)) && r.dropped.some(d => /devops/.test(d)) && r.dropped.some(d => /fazla/.test(d)), r.dropped.join(' | '))
})

test('parseChangePlan: baştan yazma filtresi yalnız proje düzeyi (meşru görev düşmez)', () => {
  const keep = ["index.html'e alanları ekle; mod değişince sayacı sıfırdan kur ve ekranı yeniden yazdır", 'Mola bitince süreyi sıfırdan başlat', 'Testleri yeniden yaz: nextMode için']
  const drop = ['Projeyi baştan yaz', 'Uygulamayı sıfırdan oluştur', 'Tüm kod tabanını baştan yaz', 'Sıfırdan yeni bir proje kur', 'Rewrite the whole app']
  const r = parse({ goal: 'g', tasks: [...keep, ...drop].map((text, i) => ({ agent: 'frontend', text, owns: [`f${i}.js`] })) })
  assert.deepEqual(r.plan.tasks.map(t => t.text).slice(0, 3), keep)
  assert.equal(r.dropped.filter(d => /baştan yazma/.test(d)).length, drop.length, r.dropped.join(' | '))
})

test('withIdleMembers: görevsiz oda ajanları kurtarma için eklenir, tekrar yok', () => {
  const t = R.withIdleMembers([{ role: 'mantik', agentProfile: 'mantik', model: 'sonnet', tasks: [{ id: 'R1-01' }] }], [{ name: 'mantik', model: 'sonnet' }, { name: 'arayuz', model: 'haiku' }])
  assert.deepEqual(t.map(x => [x.role, x.model, x.tasks.length]), [['mantik', 'sonnet', 1], ['arayuz', 'haiku', 0]])
})

test('parseChangePlan: owns\'suz görev paralel koşmaz (öncekine bağlanır); kesilen göreve bağımlılık düşer', () => {
  const r = parse({ goal: 'g', tasks: [
    { id: 'A', agent: 'backend', text: 'a', owns: ['s.js'] },
    { id: 'B', agent: 'frontend', text: 'b' },
    { id: 'C', agent: 'frontend', text: 'c', owns: ['c.js'] },
    { id: 'D', agent: 'backend', text: 'd', owns: ['d.js'] },
    { id: 'E', agent: 'frontend', text: 'e', owns: ['e.js'] },
  ] })
  const t = Object.fromEntries(r.plan.tasks.map(x => [x.id, x.dependsOn]))
  assert.deepEqual(t['R3-02'], ['R3-01'])
  assert.deepEqual(t['R3-03'], ['R3-02'])
  assert.deepEqual(t['R3-04'], [])
})

test('parseChangePlan: needsReassess, boş plan, bozuk çıktı', () => {
  assert.deepEqual(parse({ needsReassess: true, reassessReason: 'Python gerekiyor' }), { needsReassess: true, reason: 'Python gerekiyor' })
  assert.equal(parse({ goal: 'g', tasks: [{ agent: 'devops', text: 'x' }] }).plan, null)
  assert.equal(parse('üzgünüm, plan yok'), null)
})

test('teamRoundSpec: görevler ajana göre gruplanır, model eşlenir, metin tur önekli', () => {
  const r = parse({ goal: 'g', tasks: [
    { agent: 'frontend', text: 'a', owns: ['a.js'] }, { agent: 'backend', text: 'b', owns: ['b.js'] }, { agent: 'frontend', text: 'c', owns: ['c.js'] },
  ] })
  const s = R.teamRoundSpec({ n: 3, plan: r.plan, models: { frontend: 'haiku' }, brief: 'B' })
  assert.deepEqual(s.team.map(t => [t.role, t.model, t.tasks.map(x => x.id)]), [['frontend', 'haiku', ['R3-01', 'R3-03']], ['backend', 'opus', ['R3-02']]])   // model verilmeyen rol: varsayılan opus
  assert.match(s.team[0].tasks[0].text, /^Değişiklik turu 3: a/)
  assert.equal(s.goal, 'g')
})

test('spawn profili round-plan: araçsız, sonnet, izole, tek atış', () => {
  const { args, usageType } = Spawn.oneShot('round-plan', { systemPrompt: R.CHANGE_PLAN_SYSTEM, prompt: 'p' }, { mcpArgs: () => ['--strict-mcp-config'], permissionArgs: () => [] })
  assert.equal(usageType, 'round-plan')
  assert.equal(args[args.indexOf('--tools') + 1], '')
  assert.match(args[args.indexOf('--model') + 1], /sonnet/)
  assert.equal(args[args.indexOf('--max-turns') + 1], '2')
  assert.equal(args.at(-1), 'p')
})

// ── Aşama 3: Geri al (maGit.restoreTree) — gerçek git, merge commit'li tur ────
test('restoreTree: merge commit\'li turu geri alır (yeni commit, eklenen dosya silinir, ignore\'daki kalır)', () => {
  const d = path.join(tmp, 'git1')
  fs.mkdirSync(d)
  fs.writeFileSync(path.join(d, 'a.js'), 'v1\n')
  assert.ok(maGit.ensureRepo(d).managed)
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, encoding: 'utf8' }).trim()
  const start = maGit.snapshot(d, 'tur başı')
  // ekip turu gibi: dalda iş + --no-ff merge
  g('checkout', '-q', '-b', 'w')
  fs.writeFileSync(path.join(d, 'b.js'), 'yeni\n')
  g('add', '-A'); g('commit', '-q', '-m', 'w')
  g('checkout', '-q', '-'); g('merge', '-q', '--no-ff', '-m', 'merge w', 'w')
  fs.writeFileSync(path.join(d, 'a.js'), 'v2\n')
  const end = maGit.snapshot(d, 'tur sonu')
  fs.mkdirSync(path.join(d, '.focusroom'), { recursive: true })
  fs.writeFileSync(path.join(d, '.focusroom', 'rounds.json'), '{}')
  assert.ok(maGit.isClean(d), 'ignore\'daki .focusroom ağacı kirletmemeli')
  assert.equal(maGit.head(d), end)
  const r = maGit.restoreTree(d, start, 'geri alındı')
  assert.ok(r.ok, r.error)
  assert.notEqual(r.commit, end)
  assert.equal(fs.readFileSync(path.join(d, 'a.js'), 'utf8'), 'v1\n')
  assert.ok(!fs.existsSync(path.join(d, 'b.js')))
  assert.ok(fs.existsSync(path.join(d, '.focusroom', 'rounds.json')))
  assert.match(g('log', '--format=%s', '-1'), /geri alındı/)
  // geri almanın geri alınması: bitiş hâline dönülebilir
  assert.ok(maGit.restoreTree(d, end, 'yeniden').ok)
  assert.ok(fs.existsSync(path.join(d, 'b.js')))
})

test('restoreTree: değişiklik yoksa commit açmaz; isClean kirli ağacı yakalar', () => {
  const d = path.join(tmp, 'git2')
  fs.mkdirSync(d)
  fs.writeFileSync(path.join(d, 'a.js'), '1')
  maGit.ensureRepo(d)
  const h = maGit.snapshot(d, 'x')
  const r = maGit.restoreTree(d, h, 'y')
  assert.ok(r.ok && r.unchanged && r.commit === h)
  fs.writeFileSync(path.join(d, 'a.js'), '2')
  assert.equal(maGit.isClean(d), false)
})

test('roundContext: geri alınan tur ajana açıkça söylenir', () => {
  let st = R.upsertRound(R.ensureBase(R.readRounds(path.join(tmp, 'yok3')), 'k').store, 1, { request: 'buton ekle', status: 'undone' })
  assert.match(R.roundContext(st), /Tur 1 \(GERİ ALINDI[^)]*\): buton ekle/)
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nverify-rounds: ${passed} kontrol geçti`)
