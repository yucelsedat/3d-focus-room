// Oda proje ortamı kontrolü — model çağrısı YOK, token harcamaz.
//   1) server/roomEnv.js: kapı, doğrulama, diske yazma, skill kopyalama, MCP config, excludes
//   2) spawnProfiles.persistent: roomEnv verilince bayraklar; verilmezse argv değişmez
// Çalıştır: node scripts/verify-roomenv.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as RoomEnv from '../server/roomEnv.js'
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
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet')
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
  assert.ok(f.startsWith('---\nname: gorsel-tasarimci\ndescription: "Görsel \\"şölen\\" işleri"\nmodel: opus\n---'))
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

test('öneri: ajan adı temizlenir, model varsayılanı sonnet, frontmatter kurulur, gövdesiz düşer', () => {
  const out = RoomEnv.parseProposal(JSON.stringify({ claudeMd: '# x', agents: [
    { name: 'Görsel Tasarımcı', description: 'animasyon', model: 'gpt-9', body: 'Sen bir tasarımcısın.' },
    { name: 'görsel-tasarımcı', body: 'tekrar' }, { name: 'gövdesiz', body: '' },
  ] }), catalogs)
  assert.deepEqual(out.agents.map(a => a.name), ['gorsel-tasarimci'])
  assert.ok(out.agents[0].content.includes('model: sonnet'))
  assert.equal(RoomEnv.agentBody(out.agents[0].content), 'Sen bir tasarımcısın.')
  assert.ok(out.dropped.includes('ajan: görsel-tasarımcı'))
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
  const p = RoomEnv.buildProposePrompt({ idea: 'çiçekçi', ...catalogs, globalAgents: [{ name: 'generalist-developer', description: 'genel' }], mode: 'reassess', current, project })
  for (const frag of ['YENİDEN DEĞERLENDİRME', '# ESKİ-TALİMAT', 'ROL-İÇERİK', 'app.js (2 KB)', '"name":"cicek"', 'MCP: context7', 'generalist-developer: genel']) assert.ok(p.includes(frag), frag)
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

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} kontrol geçti`)
