// Oda proje ortamı kontrolü — model çağrısı YOK, token harcamaz.
//   1) server/roomEnv.js: kapı, doğrulama, diske yazma, skill kopyalama, MCP config, excludes
//   2) spawnProfiles.persistent: roomEnv verilince bayraklar; verilmezse argv değişmez
// Çalıştır: node scripts/verify-roomenv.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as RoomEnv from '../server/roomEnv.js'
import * as Harness from '../server/harness.js'
import * as Spawn from '../server/sessions/spawnProfiles.js'
import { applyHookPreset, applyPresetSelection, HOOK_PRESETS } from '../src/utils/roomEnv.js'
import { ROOMENV_TEMPLATES } from '../server/roomEnvTemplates.js'

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`) }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'roomenv-verify-'))
const container = path.join(tmp, 'app', 'room-projects')
const room = path.join(container, 'room-1')
fs.mkdirSync(room, { recursive: true })

// Sahte skill kaynakları: kullanıcı skill'i (symlink) + iki eklentide aynı adlı skill
const userSkills = path.join(tmp, 'home', 'skills')
const realSkill = path.join(tmp, 'agents-skills', 'alpha')
fs.mkdirSync(path.join(realSkill, 'node_modules', 'x'), { recursive: true })
fs.writeFileSync(path.join(realSkill, 'SKILL.md'), '---\nname: alpha\ndescription: "Alfa skill"\n---\nbody')
fs.writeFileSync(path.join(realSkill, 'node_modules', 'x', 'big.js'), 'x')
fs.mkdirSync(userSkills, { recursive: true })
fs.symlinkSync(realSkill, path.join(userSkills, 'alpha'))
fs.mkdirSync(path.join(userSkills, 'not-a-skill'))
const mkPlugin = (plugin, name) => {
  const root = path.join(tmp, 'plugins', plugin)
  fs.mkdirSync(path.join(root, 'skills', name), { recursive: true })
  fs.writeFileSync(path.join(root, 'skills', name, 'SKILL.md'), `---\ndescription: ${plugin} ${name}\n---\n`)
  return root
}
const pluginsFile = path.join(tmp, 'installed_plugins.json')
fs.writeFileSync(pluginsFile, JSON.stringify({ version: 2, plugins: {
  'p1@m': [{ installPath: mkPlugin('p1', 'design') }],
  'p2@m': [{ installPath: mkPlugin('p2', 'design') }],
} }))
const skillCatalog = RoomEnv.listSkills({ userSkillsRoot: userSkills, pluginsFile })
const globalCfg = { mcpServers: { context7: { type: 'http', url: 'https://x/?key=SECRET' }, exa: { command: 'npx', args: ['exa'], env: { EXA_API_KEY: 'SECRET2' } } } }
const mcpCatalog = RoomEnv.listMcpServers(globalCfg)

console.log('roomEnv')

test('katalog: SKILL.md olanlar, symlink izlenir, aynı adda ilki düz, sonraki eklenti önekli', () => {
  assert.deepEqual(skillCatalog.map(s => [s.id, s.dir]), [
    ['user:alpha', 'alpha'], ['plugin:p1:design', 'design'], ['plugin:p2:design', 'p2-design'],
  ])
  assert.equal(skillCatalog[0].description, 'Alfa skill')
})

test('MCP kataloğu anahtar/komut/URL sızdırmaz', () => {
  assert.deepEqual(mcpCatalog, [{ name: 'context7', type: 'http' }, { name: 'exa', type: 'stdio' }])
  assert.ok(!JSON.stringify(mcpCatalog).includes('SECRET'))
})

test('kapı: boş odada hazır değil, iki eksik', () => {
  const st = RoomEnv.envStatus(room)
  assert.equal(st.ready, false)
  assert.equal(st.missing.length, 2)
  assert.equal(RoomEnv.spawnInfo(room), null)
})

test('doğrulama: boş CLAUDE.md, eksik seçim, bilinmeyen ad, bozuk JSON, sistem anahtarı reddedilir', () => {
  const v = RoomEnv.validatePayload({ claudeMd: '  ', settings: '{bad', rules: [{ name: '../x', content: '' }], mcp: ['nope'] }, { skillCatalog, mcpCatalog })
  assert.equal(v.ok, false)
  const all = v.errors.join('\n')
  for (const frag of ['CLAUDE.md boş', 'geçerli JSON değil', 'Geçersiz kural adı', 'Bilinmeyen MCP', 'Skill seçimi eksik']) assert.ok(all.includes(frag), frag)
  const v2 = RoomEnv.validatePayload({ claudeMd: 'x', mcp: [], skills: [], settings: '{"claudeMdExcludes":[]}' }, { skillCatalog, mcpCatalog })
  assert.ok(v2.errors.join().includes('claudeMdExcludes'))
})

test('bilinçli "hiçbiri" seçimi geçerli; yazınca kapı açılır', () => {
  const v = RoomEnv.validatePayload({ claudeMd: '# Proje', mcp: [], skills: [], rules: [] }, { skillCatalog, mcpCatalog })
  assert.equal(v.ok, true, v.errors.join())
  RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  assert.equal(RoomEnv.envStatus(room).ready, true)
  assert.deepEqual(RoomEnv.spawnInfo(room), { mcp: [], skills: false })
})

test('tam yazım: CLAUDE.md, kurallar, settings.json, settings.local.json excludes, skill kopyası', () => {
  fs.mkdirSync(path.join(room, '.claude', 'skills', 'elle-konan'), { recursive: true })   // kullanıcının kendi skill'i
  const v = RoomEnv.validatePayload({
    claudeMd: '# Proje\nKural', mcp: ['context7'], skills: ['user:alpha', 'plugin:p2:design'],
    rules: [{ name: 'test', content: '- testleri koş' }, { name: 'api', content: '- REST' }],
    settings: JSON.stringify({ permissions: { deny: ['Read(./.env)'] } }),
  }, { skillCatalog, mcpCatalog })
  assert.equal(v.ok, true, v.errors.join())
  const { changed } = RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  assert.equal(changed, true)
  assert.equal(fs.readFileSync(path.join(room, 'CLAUDE.md'), 'utf8'), '# Proje\nKural\n')
  assert.deepEqual(fs.readdirSync(path.join(room, '.claude', 'rules')).sort(), ['api.md', 'test.md'])
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(room, '.claude', 'settings.json'), 'utf8')).permissions.deny, ['Read(./.env)'])
  const local = JSON.parse(fs.readFileSync(path.join(room, '.claude', 'settings.local.json'), 'utf8'))
  assert.ok(local.claudeMdExcludes.includes(path.join(tmp, 'app', 'CLAUDE.md')), 'uygulama kökünün CLAUDE.md\'si dışlanır')
  assert.ok(local.claudeMdExcludes.includes(path.join(tmp, 'app', '.claude', 'rules', '**')))
  assert.ok(!local.claudeMdExcludes.includes(path.join(room, 'CLAUDE.md')), 'odanın kendi CLAUDE.md\'si dışlanmaz')
  const sk = path.join(room, '.claude', 'skills')
  assert.ok(fs.existsSync(path.join(sk, 'alpha', 'SKILL.md')))
  assert.ok(!fs.lstatSync(path.join(sk, 'alpha')).isSymbolicLink(), 'kopya, symlink değil')
  assert.ok(!fs.existsSync(path.join(sk, 'alpha', 'node_modules')), 'node_modules kopyalanmaz')
  assert.ok(fs.existsSync(path.join(sk, 'p2-design', 'SKILL.md')))
  assert.deepEqual(RoomEnv.spawnInfo(room), { mcp: ['context7'], skills: true })
  const env = RoomEnv.readEnv(room)
  assert.deepEqual(env.rules.map(r => r.name), ['api', 'test'])
})

test('seçimden çıkan sistem skill\'i silinir, elle konan kalır; kural silinir; değişmeyen kayıt changed=false', () => {
  const v = RoomEnv.validatePayload({ claudeMd: '# Proje\nKural', mcp: ['context7'], skills: ['plugin:p2:design'],
    rules: [{ name: 'api', content: '- REST' }], settings: JSON.stringify({ permissions: { deny: ['Read(./.env)'] } }) }, { skillCatalog, mcpCatalog })
  RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  const sk = path.join(room, '.claude', 'skills')
  assert.ok(!fs.existsSync(path.join(sk, 'alpha')))
  assert.ok(fs.existsSync(path.join(sk, 'elle-konan')))
  assert.deepEqual(fs.readdirSync(path.join(room, '.claude', 'rules')), ['api.md'])
  const again = RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  assert.equal(again.changed, false)
})

test('buildMcpConfig yalnız seçilenleri (anahtarlarıyla) verir; bilinmeyen düşer', () => {
  const { mcpServers, count } = RoomEnv.buildMcpConfig(['exa', 'gone'], globalCfg)
  assert.equal(count, 1)
  assert.equal(mcpServers.exa.env.EXA_API_KEY, 'SECRET2')
  assert.ok(!fs.readdirSync(room).some(f => f === '.mcp.json'), 'odaya .mcp.json yazılmaz')
})

test('roomIdForCwd: oda, alt klasör, worktree, dışarısı', () => {
  assert.equal(RoomEnv.roomIdForCwd(container, room), 'room-1')
  assert.equal(RoomEnv.roomIdForCwd(container, path.join(room, 'src')), 'room-1')
  assert.equal(RoomEnv.roomIdForCwd(container, path.join(container, '.worktrees', 'room-1', '17-BE-01')), 'room-1')
  assert.equal(RoomEnv.roomIdForCwd(container, tmp), null)
  assert.equal(RoomEnv.roomIdForCwd(container, container), null)
})

test('hook kalıbı settings\'e bir kez eklenir; permissions.deny birleşir', () => {
  let s = applyHookPreset({}, HOOK_PRESETS[0])
  s = applyHookPreset(s, HOOK_PRESETS[0])
  assert.equal(s.hooks.PostToolUse.length, 1)
  s = applyHookPreset({ permissions: { deny: ['Bash(rm *)'] } }, HOOK_PRESETS.find(p => p.permissionsDeny))
  assert.deepEqual(s.permissions.deny, ['Bash(rm *)', 'Read(./.env)', 'Read(./.env.*)'])
})

console.log('önerici (fikir → ortam)')
const catalogs = { templates: ROOMENV_TEMPLATES, skillCatalog, mcpCatalog, hookPresets: HOOK_PRESETS }

test('prompt: fikir, şablon id\'leri, skill id\'leri, MCP adları, kalıplar var; anahtar yok', () => {
  const p = RoomEnv.buildProposePrompt({ idea: 'Kitap takip uygulaması', ...catalogs })
  for (const frag of ['Kitap takip uygulaması', 'node-api', 'user:alpha', 'plugin:p2:design', 'context7 (http) — kütüphane', 'test-after-edit']) assert.ok(p.includes(frag), frag)
  assert.ok(RoomEnv.PROPOSE_SYSTEM.includes('blender'), 'masaüstü MCP kuralı')
  assert.ok(!p.includes('SECRET'))
})

test('ayrıştırma: çitli JSON, uydurma adlar düşer, kural adı temizlenir, sınırlar uygulanır', () => {
  const out = RoomEnv.parseProposal('İşte öneri:\n```json\n' + JSON.stringify({
    template: 'node-api', claudeMd: '# Kitap API',
    rules: [{ name: 'API Tasarımı!', content: '- REST' }, { name: 'api-tasarımı', content: '- tekrar' }, { name: 'boş', content: '  ' }],
    mcp: ['context7', 'uydurma-mcp', 'context7'], skills: ['user:alpha', 'user:yok'], hookPresets: ['test-after-edit', 'rm-rf'],
    why: { mcp: 'kütüphane dokümanı', skills: 42 },
  }) + '\n```', catalogs)
  assert.equal(out.template, 'node-api')
  assert.equal(out.claudeMd, '# Kitap API\n')
  assert.deepEqual(out.rules.map(r => r.name), ['api-tasarimi'], 'Türkçe ad ASCII, aynı ad ikinci kez girmez')
  assert.deepEqual(out.mcp, ['context7'])
  assert.deepEqual(out.skills, ['user:alpha'])
  assert.deepEqual(out.hookPresets, ['test-after-edit'])
  assert.deepEqual(out.why, { mcp: 'kütüphane dokümanı' })
  for (const d of ['kural: api-tasarımı', 'MCP: uydurma-mcp', 'skill: user:yok', 'hook: rm-rf']) assert.ok(out.dropped.includes(d), d)
})

test('ayrıştırma: JSON yok ya da CLAUDE.md boş → null; bilinmeyen şablon → null şablon', () => {
  assert.equal(RoomEnv.parseProposal('üzgünüm', catalogs), null)
  assert.equal(RoomEnv.parseProposal('{"claudeMd":"  "}', catalogs), null)
  assert.equal(RoomEnv.parseProposal('{"claudeMd":"# x","template":"yok"}', catalogs).template, null)
})

test('fikir ortam kaydına girer ve geri okunur', () => {
  const v = RoomEnv.validatePayload({ idea: 'Kitap takip', claudeMd: '# Proje\nKural', mcp: [], skills: [], rules: [] }, { skillCatalog, mcpCatalog })
  RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  assert.equal(RoomEnv.readEnv(room).idea, 'Kitap takip')
})

test('önerici spawn: araçsız, MCP\'siz, izole, sistem yönergesi ekli', () => {
  const { args } = Spawn.oneShot('roomenv-propose', { systemPrompt: RoomEnv.PROPOSE_SYSTEM, prompt: 'p' }, { mcpArgs: () => ['--strict-mcp-config'], permissionArgs: () => [] })
  assert.equal(args[args.indexOf('--tools') + 1], '')
  assert.equal(args[args.indexOf('--model') + 1], 'opus')     // kullanıcı kararı 2026-11-30: Opus 5.5 + high
  assert.equal(args[args.indexOf('--effort') + 1], 'high')
  assert.ok(args.includes('--strict-mcp-config'))
  assert.equal(args[args.indexOf('--setting-sources') + 1], 'project,local')
  assert.equal(args.at(-1), 'p')
})

console.log('ajan rolleri + yeniden değerlendirme')

test('ajan profilleri: yazılır/okunur; agents verilmezse klasöre dokunulmaz; geçersiz ad ve boş gövde reddedilir', () => {
  const base = { idea: 'x', claudeMd: '# P', mcp: [], skills: [], rules: [] }
  const good = { name: 'gorsel-tasarimci', content: RoomEnv.agentFile({ name: 'gorsel-tasarimci', description: 'Görsel "şölen" işleri', model: 'opus', body: 'Sen görsel tasarımcısın.' }) }
  let v = RoomEnv.validatePayload({ ...base, agents: [good] }, { skillCatalog, mcpCatalog })
  assert.equal(v.ok, true, v.errors.join())
  RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  const f = fs.readFileSync(path.join(room, '.claude', 'agents', 'gorsel-tasarimci.md'), 'utf8')
  assert.ok(f.startsWith('---\nname: gorsel-tasarimci\ndescription: "Görsel \\"şölen\\" işleri"\nmodel: opus\neffort: high\n---'))
  assert.deepEqual(RoomEnv.readEnv(room).agents.map(a => a.name), ['gorsel-tasarimci'])
  v = RoomEnv.validatePayload(base, { skillCatalog, mcpCatalog })
  assert.equal(v.agents, null)
  RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  assert.ok(fs.existsSync(path.join(room, '.claude', 'agents', 'gorsel-tasarimci.md')), 'eski istemci ajanları silmez')
  v = RoomEnv.validatePayload({ ...base, agents: [{ name: 'Büyük Ad', content: 'x' }, { name: 'bos', content: '---\nname: bos\n---\n  ' }] }, { skillCatalog, mcpCatalog })
  assert.ok(v.errors.join().includes('Geçersiz ajan adı'))
  assert.ok(v.errors.join().includes('boş ya da geçersiz: bos'))
  v = RoomEnv.validatePayload({ ...base, agents: [] }, { skillCatalog, mcpCatalog })
  RoomEnv.writeEnv(room, v, { skillCatalog, containerDir: container })
  assert.deepEqual(fs.readdirSync(path.join(room, '.claude', 'agents')), [], 'boş liste = hepsi silinir')
})

test('proje anlık görüntüsü: gürültü klasörleri hariç, boyutlu, package.json dahil, sınırlı', () => {
  const pdir = path.join(tmp, 'snap')
  for (const f of ['index.html', 'src/app.js', 'node_modules/x/i.js', '.git/HEAD', '.claude/settings.json', 'dist/b.js']) {
    fs.mkdirSync(path.dirname(path.join(pdir, f)), { recursive: true }); fs.writeFileSync(path.join(pdir, f), 'x'.repeat(10))
  }
  fs.writeFileSync(path.join(pdir, 'package.json'), '{"scripts":{"test":"node --test"}}')
  const snap = RoomEnv.projectSnapshot(pdir, { maxFiles: 2 })
  assert.equal(snap.total, 3)
  assert.deepEqual(snap.files, ['index.html (10 B)', 'package.json (34 B)'])
  assert.equal(snap.truncated, true)
  assert.ok(snap.packageJson.includes('node --test'))
})

test('yeniden değerlendirme prompt\'u mevcut ortamı ve dosyaları içerir; yeni modda içermez', () => {
  const current = { claudeMd: '# ESKİ-TALİMAT', rules: [], agents: [{ name: 'r1', content: 'ROL-İÇERİK' }], mcp: ['context7'], skills: [], settings: '' }
  const project = { files: ['app.js (2 KB)'], total: 1, truncated: false, packageJson: '{"name":"cicek"}', readme: null }
  const p = RoomEnv.buildProposePrompt({ idea: 'çiçekçi', ...catalogs, mode: 'reassess', current: { ...current, plan: { mode: 'harness', spec: 'ESKİ-TANIM' } }, project })
  for (const frag of ['YENİDEN DEĞERLENDİRME', '# ESKİ-TALİMAT', 'ESKİ-TANIM', 'app.js (2 KB)', '"name":"cicek"', 'MCP: context7']) assert.ok(p.includes(frag), frag)
  assert.ok(!p.includes('ROL-İÇERİK'), 'roller planlayıcıya verilmez (sistem kurar)')
  const pn = RoomEnv.buildProposePrompt({ idea: 'çiçekçi', ...catalogs, current, project })
  assert.ok(!pn.includes('YENİDEN DEĞERLENDİRME'))
})

test('kalıp seçimi: eski bozuk kalıp çıkar, seçilen eklenir, elle yazılan hook/izin korunur', () => {
  const custom = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo benim' }] }
  const current = {
    hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx --no-install prettier --write . --log-level=warn >/dev/null 2>&1 || true' }] }], PreToolUse: [custom] },
    permissions: { deny: ['Read(./.env)', 'Bash(rm -rf *)'] }, env: { A: '1' },
  }
  const out = applyPresetSelection(current, ['format-after-edit'])
  assert.equal(out.hooks.PostToolUse.length, 1)
  assert.ok(out.hooks.PostToolUse[0].hooks[0].command.startsWith('node -e'), 'yeni kalıp')
  assert.deepEqual(out.hooks.PreToolUse, [custom])
  assert.deepEqual(out.permissions.deny, ['Bash(rm -rf *)'], '.env kalıbı seçilmedi → çıkar, elle yazılan kalır')
  assert.deepEqual(out.env, { A: '1' })
  assert.deepEqual(applyPresetSelection({}, []), {})
})

console.log('spawnProfiles.persistent + roomEnv')
const ctx = { mcpArgs: () => ['--strict-mcp-config'], permissionArgs: () => ['--dangerously-skip-permissions'] }

test('roomEnv yoksa argv eskisi gibi (oda bayrağı yok)', () => {
  const { args } = Spawn.persistent({ tile: 'multiagent', settings: { model: 'sonnet' }, tools: 'Read,Edit' }, ctx)
  assert.ok(!args.includes('--setting-sources'))
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Edit')
  assert.ok(args.includes('--disable-slash-commands'))
})

test('roomEnv: setting-sources project,local + oda MCP; skill + MCP varsa Skill/ToolSearch eklenir', () => {
  const roomEnv = { mcpArgs: ['--strict-mcp-config', '--mcp-config', '/tmp/x.json'], skills: true, mcp: ['context7'] }
  const { args } = Spawn.persistent({ tile: 'multiagent', settings: { model: 'sonnet' }, tools: 'Read,Edit', roomEnv }, ctx)
  const i = args.indexOf('--setting-sources')
  assert.equal(args[i + 1], 'project,local')
  assert.equal(args[args.indexOf('--mcp-config') + 1], '/tmp/x.json')
  assert.ok(!args.includes('--disable-slash-commands'))
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Edit,Skill,ToolSearch')
})

test('roomEnv: skill yoksa slash kapalı; tile anahtarı skill\'i açıkça kapatabilir', () => {
  const base = { mcpArgs: ['--strict-mcp-config'], skills: false, mcp: [] }
  let { args } = Spawn.persistent({ tile: 'roomsession', settings: {}, roomEnv: base }, ctx)
  assert.ok(args.includes('--disable-slash-commands'))
  ;({ args } = Spawn.persistent({ tile: 'roomsession', settings: { skills: false }, roomEnv: { ...base, skills: true } }, ctx))
  assert.ok(args.includes('--disable-slash-commands'))
  ;({ args } = Spawn.persistent({ tile: 'roomsession', settings: {}, roomEnv: { ...base, skills: true } }, ctx))
  assert.ok(!args.includes('--disable-slash-commands'))
  assert.ok(!args.includes('--tools'), 'kısıtsız oturuma --tools eklenmez')
})

console.log('isabet: görev bazlı skill/MCP + görsel inceleme (2026-11-30)')
const BUILTIN = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'server', 'builtin-skills')
const skillCatalogB = RoomEnv.listSkills({ userSkillsRoot: userSkills, pluginsFile, builtinRoot: BUILTIN })
const catalogsB = { ...catalogs, skillCatalog: skillCatalogB }

test('katalog: yerleşik gorsel-inceleme skill\'i en önde, açıklamasıyla', () => {
  assert.equal(skillCatalogB[0].id, 'builtin:gorsel-inceleme')
  assert.equal(skillCatalogB[0].dir, 'gorsel-inceleme')
  assert.equal(skillCatalogB[0].source, 'Focus Room')
  assert.ok(skillCatalogB[0].description.length > 100 && skillCatalogB[0].description.includes('Chrome'))
  assert.ok(fs.existsSync(path.join(skillCatalogB[0].src, 'shot.mjs')))
})

test('kayıt: görev skill/MCP\'si yalnız ortamda seçili olanlardan; eski plan (alansız) bozulmaz', () => {
  const plan = { goal: 'g', tasks: [{ id: 'A-01', agent: 'dev', text: 't', skills: ['user:alpha', 'plugin:p2:design'], mcp: ['context7', 'exa'] }, { id: 'A-02', agent: 'dev', text: 'eski' }] }
  const v = RoomEnv.validatePayload({ idea: 'x', claudeMd: '# P', rules: [], mcp: ['context7'], skills: ['user:alpha'],
    agents: [{ name: 'dev', content: RoomEnv.agentFile({ name: 'dev', body: 'b' }) }], plan }, { skillCatalog: skillCatalogB, mcpCatalog })
  assert.equal(v.ok, true, v.errors.join())
  assert.deepEqual(v.plan.tasks[0].skills, ['user:alpha'])
  assert.deepEqual(v.plan.tasks[0].mcp, ['context7'])
  assert.deepEqual([v.plan.tasks[1].skills, v.plan.tasks[1].mcp], [[], []])
})

console.log('planlayıcı → üretici → değerlendirici (2026-12-01)')
const harnessProposal = (plan = {}, extra = {}) => JSON.stringify({
  claudeMd: '# Çiçek sitesi', mcp: ['context7', 'exa', 'uydurma'], skills: ['plugin:p2:design', 'user:alpha'],
  agents: [{ name: 'motion', body: 'yok sayılır' }],
  plan: { stack: ['Vite', 'Three.js'], spec: '## Genel bakış\nÇiçek sitesi…', criteria: [
    { id: 'tasarim', name: 'Tasarım kalitesi', description: 'bütünlük', threshold: 8 },
    { name: 'Özgünlük!', description: 'şablon değil', threshold: 42 },
    { id: 'x', name: '', description: 'adsız düşer' },
  ], ...plan },
  why: { plan: 'iddialı kapsam' },
  ...extra,
})

test('öneri: plan = ürün tanımı + ölçütler; roller sistemce (üretici + değerlendirici, opus + high)', () => {
  const out = RoomEnv.parseProposal(harnessProposal(), { ...catalogsB, idea: 'çiçek web sitesi' })
  assert.equal(out.plan.mode, 'harness')
  assert.ok(out.plan.spec.startsWith('## Genel bakış'))
  assert.deepEqual(out.plan.criteria.map(c => [c.id, c.threshold]), [['tasarim', 8], ['ozgunluk', 7]], 'adsız düşer, eşik 1-10 dışı → 7, id Türkçe karaktersiz')
  assert.ok(out.plan.goal.includes('Tasarım kalitesi ≥ 8/10'))
  assert.deepEqual(out.agents.map(a => a.name), ['uretici', 'degerlendirici'])
  for (const a of out.agents) assert.ok(a.content.includes('model: opus\neffort: high'))
  assert.ok(RoomEnv.agentBody(out.agents[0].content).includes('TEK geliştiricisisin'))
  assert.ok(RoomEnv.agentBody(out.agents[1].content).includes('ŞÜPHECİ'))
  assert.equal(out.why.plan, 'iddialı kapsam')
})

test('öneri: skill/MCP katalogla süzülür, görsel projede gorsel-inceleme eklenir; MCP en fazla 3', () => {
  const out = RoomEnv.parseProposal(harnessProposal(), { ...catalogsB, idea: 'çiçek web sitesi' })
  assert.deepEqual(out.mcp, ['context7', 'exa'])
  assert.ok(out.dropped.includes('MCP: uydurma'))
  assert.ok(out.skills.includes('builtin:gorsel-inceleme') && out.skills.includes('plugin:p2:design'))
  const cli = RoomEnv.parseProposal(harnessProposal({ stack: ['Node'] }), { ...catalogsB, idea: 'CSV dosyalarını birleştiren komut satırı aracı' })
  assert.ok(!cli.skills.includes('builtin:gorsel-inceleme'))
})

test('öneri: tanımsız plan → null plan; 2\'den az geçerli ölçüt → kaynaktaki varsayılan set', () => {
  assert.equal(RoomEnv.parseProposal(harnessProposal({ spec: '' }), { ...catalogsB, idea: 'site' }).plan, null)
  const v = RoomEnv.parseProposal(harnessProposal({ criteria: [] }), { ...catalogsB, idea: 'çiçek web sitesi' })
  assert.deepEqual(v.plan.criteria.map(c => c.id), Harness.VISUAL_CRITERIA.map(c => c.id))
  const a = RoomEnv.parseProposal(harnessProposal({ criteria: [], stack: ['FastAPI'] }), { ...catalogsB, idea: 'stok takibi için REST servisi' })
  assert.deepEqual(a.plan.criteria.map(c => c.id), Harness.APP_CRITERIA.map(c => c.id))
})

test('yeniden değerlendirme: kullanıcının düzenlediği üretici korunur', () => {
  const mine = { name: 'uretici', content: RoomEnv.agentFile({ name: 'uretici', model: 'sonnet', body: 'benim gövdem' }) }
  const out = RoomEnv.parseProposal(harnessProposal(), { ...catalogsB, idea: 'site', keepAgents: [mine, { name: 'baska', content: 'x' }] })
  assert.equal(out.agents[0], mine)
  assert.equal(out.agents[1].name, 'degerlendirici')
})

test('kayıt: harness planı tanım/ölçütleriyle saklanır; eski görev planı yolu bozulmaz', () => {
  const plan = RoomEnv.parseProposal(harnessProposal(), { ...catalogsB, idea: 'site' }).plan
  const v = RoomEnv.validatePayload({ idea: 'x', claudeMd: '# P', rules: [], mcp: [], skills: [], agents: RoomEnv.harnessAgents(), plan }, { skillCatalog: skillCatalogB, mcpCatalog })
  assert.equal(v.ok, true, v.errors.join())
  assert.equal(v.plan.mode, 'harness')
  assert.equal(v.plan.spec, plan.spec)
  assert.deepEqual(v.plan.criteria, plan.criteria)
})

test('planlayıcı yönergesi: ürün tanımı üst düzey, ayrıntılı görev ve rol yok; tasarım rehberi isteme girer', () => {
  for (const frag of ['ÜRÜN TANIMINA', 'AYRINTILI UYGULAMA YAZMA', 'varlık hazırlama araçları', 'Ajan rolü YAZMA', 'Tasarım dili', 'Özgünlük']) assert.ok(RoomEnv.PROPOSE_SYSTEM.includes(frag), frag)
  for (const gone of ['dependsOn', 'Model dağıtımı', 'en fazla 9 görev']) assert.ok(!RoomEnv.PROPOSE_SYSTEM.includes(gone), gone)
  const p = RoomEnv.buildProposePrompt({ idea: 'x', ...catalogsB, designGuide: 'CESUR TİPOGRAFİ' })
  assert.ok(p.includes('"criteria"') && p.includes('"spec"') && !p.includes('"tasks"'))
  assert.ok(p.includes('## Tasarım rehberi') && p.includes('CESUR TİPOGRAFİ'))
  assert.ok(!RoomEnv.buildProposePrompt({ idea: 'x', ...catalogsB }).includes('## Tasarım rehberi'))
})

test('değerlendirme: geçti/kaldı puanlardan hesaplanır (modelin beyanından değil); eksik puan → geçersiz', () => {
  const cr = Harness.normalizeCriteria([{ id: 'a', name: 'A', description: 'x', threshold: 7 }, { id: 'b', name: 'B', description: 'y', threshold: 6 }])
  const text = 'Notlar…\n```json\n{"scores":{"a":1,"b":1}}\n```\nSon:\n```json\n{"scores":{"a":8,"b":5},"pass":true,"findings":[{"severity":"cok","criterion":"b","text":"menü açılmıyor"}],"summary":"iyi ama"}\n```'
  const ev = Harness.parseEvaluation(text, cr)
  assert.deepEqual(ev.scores, { a: 8, b: 5 }, 'son JSON bloğu')
  assert.equal(ev.pass, false)
  assert.deepEqual(ev.failing, ['b'])
  assert.equal(ev.findings[0].severity, 'onemli', 'bilinmeyen ağırlık → önemli')
  assert.equal(ev.scoreLine, 'A 8/7 · B 5/6')
  assert.equal(Harness.parseEvaluation('{"scores":{"a":9}}', cr), null)
  assert.equal(Harness.parseEvaluation('JSON yok', cr), null)
  const md = Harness.qaMarkdown({ round: 2, ev, criteria: cr, url: 'http://x/' })
  assert.ok(md.includes('| B | 5 | 6 | **KALDI** |') && md.includes('**Önemli** [b]: menü açılmıyor') && md.includes('BAŞARISIZ'))
})

test('tur yönergeleri: üretici 1. tur tanımı okur, sonraki tur raporu + iyileştir/geç kararı; değerlendirici URL ve şema', () => {
  const p1 = Harness.generatorPrompt({ round: 1, maxRounds: 3, idea: 'çiçek', skills: ['frontend-design'], mcp: ['exa'], mcpHints: { exa: 'web araması' } })
  assert.ok(p1.includes(Harness.SPEC_FILE) && p1.includes('"frontend-design"') && p1.includes('exa (web araması)') && p1.includes('init.sh'))
  assert.ok(!p1.includes('GB RAM'))
  const pm = Harness.generatorPrompt({ round: 1, maxRounds: 3, skills: [], mcp: [], machine: { ramGb: 7, cpus: 4 } })
  assert.ok(pm.includes('7 GB RAM, 4 çekirdek') && pm.includes('rembg'))
  const p2 = Harness.generatorPrompt({ round: 2, maxRounds: 3, prevQa: { scoreLine: 'A 5/7', pass: false, failing: ['a'] }, skills: [], mcp: [] })
  assert.ok(p2.includes(Harness.qaFile(1)) && p2.includes('İYİLEŞTİR') && p2.includes('GEÇ') && p2.includes('eşik altı: a'))
  const cr = Harness.VISUAL_CRITERIA
  const e = Harness.evaluatorPrompt({ round: 2, maxRounds: 3, url: 'http://127.0.0.1:9/', criteria: cr, prevQaPath: Harness.qaFile(1) })
  assert.ok(e.includes('http://127.0.0.1:9/') && e.includes('"tasarim": <1-10>') && e.includes(Harness.qaFile(1)) && e.includes('390×844'))
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} kontrol geçti`)
