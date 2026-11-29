// MultiAgent paralellik kontrolü — model çağrısı YOK, token harcamaz.
//   1) server/maGraph.js: bağımlılık grafiği + dalga seçimi (saf)
//   2) server/maGit.js: geçici klasörde gerçek git ile worktree → merge → çakışma → çözüm → diff
// Çalıştır: node scripts/verify-ma-parallel.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { normalizeTaskGraph, readyTasks, pickWave } from '../server/maGraph.js'
import * as maGit from '../server/maGit.js'

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`) }
const seed = (team) => team.flatMap(m => m.tasks.map(t => ({ id: t.id, role: m.role, task: t.text, status: 'pending', deps: t.deps, owns: t.owns })))

console.log('maGraph')

test('eski string görevler → tam sıralı (geriye uyum)', () => {
  const team = [{ role: 'backend', tasks: ['şema', 'api'] }, { role: 'frontend', tasks: ['ui'] }]
  const { parallel } = normalizeTaskGraph(team)
  assert.equal(parallel, false)
  assert.deepEqual(team.flatMap(t => t.tasks.map(x => [x.id, x.deps])), [['BAC-01', []], ['BAC-02', ['BAC-01']], ['FRO-01', ['BAC-02']]])
  const tasks = seed(team)
  assert.deepEqual(pickWave(tasks, { maxParallel: 2, parallelOk: true }).map(t => t.id), ['BAC-01'])
})

test('açık dependsOn → bağımsızlar aynı dalgada', () => {
  const team = [
    { role: 'setup', tasks: [{ id: 'SET-01', text: 'iskelet', dependsOn: [] }] },
    { role: 'backend', tasks: [{ id: 'BE-01', text: 'api', dependsOn: ['SET-01'], owns: ['server.js'] }] },
    { role: 'frontend', tasks: [{ id: 'FE-01', text: 'ui', dependsOn: ['SET-01'], owns: ['index.html'] }] },
    { role: 'tester', tasks: [{ id: 'TE-01', text: 'test', dependsOn: ['BE-01', 'FE-01'] }] },
  ]
  assert.equal(normalizeTaskGraph(team).parallel, true)
  const tasks = seed(team)
  assert.deepEqual(pickWave(tasks, { maxParallel: 2, parallelOk: true }).map(t => t.id), ['SET-01'])
  tasks[0].status = 'done'
  assert.deepEqual(pickWave(tasks, { maxParallel: 2, parallelOk: true }).map(t => t.id), ['BE-01', 'FE-01'])
  assert.deepEqual(pickWave(tasks, { maxParallel: 2, parallelOk: false }).map(t => t.id), ['BE-01'], 'git yoksa tek görev')
  tasks[1].status = 'done'
  assert.deepEqual(readyTasks(tasks).map(t => t.id), ['FE-01'], 'tester iki bağımlılığı da bekler')
})

test('aynı rol veya ortak dosya aynı dalgaya girmez', () => {
  const team = [
    { role: 'a', tasks: [{ id: 'A-1', text: 'x', dependsOn: [], owns: ['ortak.css'] }, { id: 'A-2', text: 'y', dependsOn: [] }] },
    { role: 'b', tasks: [{ id: 'B-1', text: 'z', dependsOn: [], owns: ['ortak.css'] }] },
    { role: 'c', tasks: [{ id: 'C-1', text: 'w', dependsOn: [] }] },
  ]
  normalizeTaskGraph(team)
  assert.deepEqual(pickWave(seed(team), { maxParallel: 3, parallelOk: true }).map(t => t.id), ['A-1', 'C-1'])
})

test('döngü → güvenli tarafa tam sıralı', () => {
  const team = [{ role: 'a', tasks: [{ id: 'A-1', text: 'x', dependsOn: ['B-1'] }] }, { role: 'b', tasks: [{ id: 'B-1', text: 'y', dependsOn: ['A-1'] }] }]
  assert.equal(normalizeTaskGraph(team).parallel, false)
  assert.deepEqual(team[1].tasks[0].deps, ['A-1'])
})

test('geçersiz/tekrar ID üretilir, bilinmeyen bağımlılık atılır', () => {
  const team = [{ role: 'web', tasks: [{ id: 'X 1!', text: 'a', dependsOn: ['YOK'] }, { id: 'WEB-01', text: 'b', dependsOn: [] }] }]
  normalizeTaskGraph(team)
  const ids = team[0].tasks.map(t => t.id)
  assert.equal(new Set(ids).size, 2)
  assert.deepEqual(team[0].tasks[0].deps, [])
})

test('kayıtlı manifest yeniden normalize edilince grafik korunur', () => {
  const team = [{ role: 'a', tasks: [{ id: 'A-1', text: 'x', dependsOn: [] }] }, { role: 'b', tasks: [{ id: 'B-1', text: 'y', dependsOn: [] }] }]
  normalizeTaskGraph(team)
  const stored = JSON.parse(JSON.stringify(team))   // DB'ye yazılan hâli ({id,text,deps,owns})
  normalizeTaskGraph(stored)
  assert.deepEqual(stored[1].tasks[0].deps, [], 'B-1 sıralıya dönmemeli')
})

test('çakışma çözümü bekleyen görev dalgada yalnız koşar', () => {
  const tasks = [
    { id: 'A', role: 'a', status: 'pending', deps: [] },
    { id: 'B', role: 'b', status: 'pending', deps: [], wt: { conflict: true } },
  ]
  assert.deepEqual(pickWave(tasks, { maxParallel: 2, parallelOk: true }).map(t => t.id), ['B'])
})

test('eski recall (deps alanı yok) → sıralı hazır olma', () => {
  const tasks = [{ id: 'A', role: 'a', status: 'pending' }, { id: 'B', role: 'b', status: 'pending' }]
  assert.deepEqual(readyTasks(tasks).map(t => t.id), ['A'])
})

console.log('maGit (geçici klasörde gerçek git)')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-git-'))
const dir = path.join(tmp, 'proje')
const wtRoot = path.join(tmp, '.worktrees')
const write = (d, f, t) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t) }
const read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8')
const gitOut = (d, ...a) => execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim()

try {
  fs.mkdirSync(dir)
  write(dir, 'index.html', '<h1>merhaba</h1>\n')
  write(dir, 'style.css', 'body { color: black; }\n')
  write(dir, '.recall/1.json', '{}')
  fs.mkdirSync(path.join(dir, 'node_modules', 'paket'), { recursive: true })

  let repo
  test('ensureRepo: düz klasörde yönetilen depo kurar, .recall/node_modules commit dışı', () => {
    repo = maGit.ensureRepo(dir)
    assert.equal(repo.ok, true)
    assert.equal(repo.managed, true)
    const files = gitOut(dir, 'ls-files').split('\n')
    assert.deepEqual(files.sort(), ['index.html', 'style.css'])
  })

  test('ensureRepo: kullanıcının kendi deposuna dokunmaz', () => {
    const own = path.join(tmp, 'kullanici')
    fs.mkdirSync(own)
    execFileSync('git', ['init', '-q'], { cwd: own })
    const r = maGit.ensureRepo(own)
    assert.equal(r.ok, true)
    assert.equal(r.managed, false)
  })

  const base = maGit.snapshot(dir, 'başlangıç')
  let a, b
  test('iki paralel worktree: farklı dosyalar → ikisi de temiz birleşir', () => {
    a = maGit.addWorktree(dir, path.join(wtRoot, '7-FE-01'), 'ma/7/FE-01')
    b = maGit.addWorktree(dir, path.join(wtRoot, '7-BE-01'), 'ma/7/BE-01')
    assert.ok(fs.lstatSync(path.join(a.path, 'node_modules')).isSymbolicLink(), 'node_modules symlink')
    write(a.path, 'index.html', '<h1>merhaba</h1>\n<button>tık</button>\n')
    write(b.path, 'server.js', 'console.log("api")\n')
    maGit.commitAll(a.path, 'FE')
    maGit.commitAll(b.path, 'BE')
    assert.equal(gitOut(a.path, 'ls-files').includes('node_modules'), false, 'symlink commit dışı')
    const r1 = maGit.mergeInto(dir, a.branch, 'merge FE')
    const r2 = maGit.mergeInto(dir, b.branch, 'merge BE')
    assert.equal(r1.merged && r2.merged, true)
    assert.deepEqual(r1.changed, ['index.html'], 'merge getirdiği dosyaları bildirir')
    assert.equal(maGit.needsInstall(r2.changed), false)
    assert.equal(maGit.needsInstall(['src/a.js', 'package.json']), true)
    assert.match(read(dir, 'index.html'), /button/)
    assert.equal(read(dir, 'server.js'), 'console.log("api")\n')
    maGit.removeWorktree(dir, a.path, a.branch)
    maGit.removeWorktree(dir, b.path, b.branch)
    assert.equal(fs.existsSync(a.path), false)
  })

  test('aynı satır → çakışma: trunk yarım kalmaz, worktree\'de çözülüp birleşir', () => {
    const x = maGit.addWorktree(dir, path.join(wtRoot, '7-X'), 'ma/7/X')
    const y = maGit.addWorktree(dir, path.join(wtRoot, '7-Y'), 'ma/7/Y')
    write(x.path, 'style.css', 'body { color: red; }\n')
    write(y.path, 'style.css', 'body { color: blue; }\n')
    maGit.commitAll(x.path, 'X')
    maGit.commitAll(y.path, 'Y')
    assert.equal(maGit.mergeInto(dir, x.branch, 'merge X').merged, true)
    const r = maGit.mergeInto(dir, y.branch, 'merge Y')
    assert.equal(r.merged, false)
    assert.equal(r.conflict, true)
    assert.deepEqual(r.files, ['style.css'])
    assert.equal(fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD')), false, 'trunk temiz kaldı')
    assert.equal(read(dir, 'style.css'), 'body { color: red; }\n')

    const m = maGit.mergeTrunkIntoWorktree(y.path, repo.trunk)
    assert.equal(m.clean, false)
    assert.deepEqual(maGit.leftoverMarkers(y.path, m.files), ['style.css'], 'işaretler görülüyor')
    write(y.path, 'style.css', 'body { color: purple; }\n')   // worker'ın çözümü
    assert.deepEqual(maGit.leftoverMarkers(y.path, m.files), [])
    maGit.commitAll(y.path, 'Y çözüm')
    const r2 = maGit.mergeInto(dir, y.branch, 'merge Y (çözüldü)')
    assert.equal(r2.merged, true)
    assert.equal(read(dir, 'style.css'), 'body { color: purple; }\n')
    maGit.removeWorktree(dir, x.path, x.branch)
    maGit.removeWorktree(dir, y.path, y.branch)
  })

  test('dış değişiklik (başka tile) merge öncesi kayda geçer', () => {
    const z = maGit.addWorktree(dir, path.join(wtRoot, '7-Z'), 'ma/7/Z')
    write(dir, 'notlar.md', 'roomsession yazdı\n')   // trunk'ta commit'lenmemiş değişiklik
    write(z.path, 'about.html', '<p>hakkında</p>\n')
    maGit.commitAll(z.path, 'Z')
    maGit.snapshot(dir, 'dış değişiklikler')
    assert.equal(maGit.mergeInto(dir, z.branch, 'merge Z').merged, true)
    assert.equal(read(dir, 'notlar.md'), 'roomsession yazdı\n')
    maGit.removeWorktree(dir, z.path, z.branch)
  })

  test('diffSince: stat + patch; tavan aşılınca yalnız stat', () => {
    const d = maGit.diffSince(dir, base, 60_000)
    assert.match(d.stat, /index\.html/)
    assert.match(d.stat, /server\.js/)
    assert.match(d.patch, /\+<button>tık<\/button>/)
    const small = maGit.diffSince(dir, base, 40)
    assert.equal(small.patch, '')
    assert.equal(small.truncated, true)
  })

  test('dropMediaWorktrees: tile\'ın worktree ve branch\'leri silinir', () => {
    maGit.addWorktree(dir, path.join(wtRoot, '9-A'), 'ma/9/A')
    maGit.addWorktree(dir, path.join(wtRoot, '8-A'), 'ma/8/A')
    maGit.dropMediaWorktrees(dir, wtRoot, '9')
    assert.equal(fs.existsSync(path.join(wtRoot, '9-A')), false)
    assert.equal(fs.existsSync(path.join(wtRoot, '8-A')), true, 'başka tile dokunulmaz')
    const br = gitOut(dir, 'branch', '--list', 'ma/*')
    assert.doesNotMatch(br, /ma\/9\/A/)
    assert.match(br, /ma\/8\/A/)
  })
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} kontrol geçti`)
