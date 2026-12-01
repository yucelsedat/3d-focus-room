// Aşama 2 — claude CLI spawn argv/env'lerinin TEK kaynağı (SESSION-YOL-HARITASI.md §3, §4 Aşama 2).
//
// Önceden argümanlar server.js'te 8 ayrı yerde elle diziliyordu; bir bayrağı
// (ör. Aşama 3'ün --setting-sources'u) her yere eklemek hata yapmaya açıktı.
// Artık her spawn bu dosyadaki bir profilden türer.
//
// Bu dosya Aşama 2'de DAVRANIŞ DEĞİŞTİRMEZ: argv'ler bayrak sırası dahil eski
// inline dizilerle birebir aynıdır. Kanıt: scripts/verify-spawn-argv.mjs
// (eski dizilerin kopyasına karşı snapshot testi).
//
// Saf modül: yan etkili iki bağımlılık (mcpArgs: ~/.claude.json'dan tmp MCP
// config yazar; permissionArgs: permission-hook yolunu kurar) `ctx` ile verilir.

import { TILE_EFFORT_DEFAULTS, isEffortLevel } from '../../src/utils/effort.js'

// UI model adı → --model değeri. Boş ya da eski kayıtlı `claude-fable-5` → 'opus'
// (eskiden her fable* 'opus'a çevriliyordu; o oturumlar fiilen Opus'ta koştu, öyle kalır).
// Güncel adlar (claude-fable-5-2, claude-opus-5-5, …) ve takma adlar olduğu gibi geçer:
// CLI 2.1.x 'fable' takma adını ve tam Fable adlarını tanıyor.
export function cliModel(model) {
  const m = String(model || '').trim()
  if (!m || m === 'claude-fable-5') return 'opus'
  return m
}

// Doğrulama ve proje-türü tespiti: pahalı tile modeliyle koşturmak israf.
// Aşama 3: Haiku 4.5 → 5.5. Aynı doğrulama, --effort low (4.5 eforu desteklemiyor):
// liste maliyeti $0.0065-0.0089 → $0.0006 (~10-14×), çıktı ~650 → ~333, düşünme ~330 → 0,
// karar aynı (bench/ASAMA3.md). Sabit kimlik: bench tekrarlanabilir kalsın diye takma ad değil.
export const VERIFY_MODEL = 'claude-haiku-5-5'

// Faz D: token-token akış. Bu tile'ların spawn'ına --include-partial-messages
// eklenir. multiagent bilinçli hariç: hot-loop, UI'ı delta render etmiyor.
export const PARTIAL_STREAM_TILES = new Set(['ai-session', 'roomchat', 'bluprint', 'roomsession'])

// Tek-atış --print akışının ortak başı.
const PRINT_STREAM = ['--print', '--output-format=stream-json', '--verbose']
// Faz 2 İş 2.1: dinamik system-prompt bölümlerini ilk user mesajına taşı → prefix sabit.
const STABLE_PREFIX = '--exclude-dynamic-system-prompt-sections'
// Faz 3 İş 3.3: tek-atış spawn asla --resume edilmez; JSONL yazma.
const NO_PERSIST = '--no-session-persistence'
const SKIP_PERMS = '--dangerously-skip-permissions'
const TTL_5M = { FORCE_PROMPT_CACHING_5M: '1' }

// ─── Aşama 3: spawn diyeti ────────────────────────────────────────────────────
// Ölçüm (bench/ASAMA3.md): aynı 3 önemsiz tur, haiku, ai-session bayrakları.
//   varsayılan                       : ilk 3 tur cache yazma 26.1K, 3. tur bağlam 25.6K
//   --disable-slash-commands         : 19.6K yazma, 16.5K bağlam (skill listesi ~9K)
//   + --setting-sources project,local: 8.8K yazma, 16.3K bağlam
// --setting-sources project,local kullanıcı skill'lerini (graphify, reconstruct),
// eklentilerini ve ~/.claude/CLAUDE.md'yi de kapatır. Bu yüzden:
//   ISOLATE_FULL → skill/kişisel ayar istemeyen otomasyon rolleri
//   NO_SKILLS    → kod yazan oturumlar: global CLAUDE.md (ör. tipografi kuralları) korunur
// --bare KULLANILMAZ: abonelik girişini (OAuth) okumuyor, yalnız ANTHROPIC_API_KEY.
const ISOLATE_FULL = ['--setting-sources', 'project,local', '--disable-slash-commands']
const NO_SKILLS = ['--disable-slash-commands']

// Efor: belgelenmiş --effort bayrağı (eski CLAUDE_EFFORT env'i dokümanda yok; etkisi
// ölçümle kanıtlanamadı). Kullanıcının modelSettings'i (ör. Opus 5.5 = high) aksi halde
// her spawn'a sızıyor ve düşünme (= çıktı, kotanın en pahalı türü) token'ı yakıyor.
const effortArgs = (level) => (level ? ['--effort', level] : [])

// Aşama 3: model aşırı yüklüyken (529) döngü durmasın. CLI ana modeli her turun
// başında yeniden dener; yedek yalnız o tur için kullanılır (maliyet etkisi yok,
// güvenilirlik). Tek-atış Haiku 5.5 → 4.5; kalıcı Opus → Sonnet, Fable → Opus
// (diğer modellerde yok). Hem takma ad ('opus') hem tam ad (claude-opus-5-5) eşleşir.
export const VERIFY_FALLBACK_MODEL = 'claude-haiku-4-5-20251001'
const fallbackArgs = (model) => (model ? ['--fallback-model', model] : [])
const persistentFallback = (cliModelName) => {
  const m = String(cliModelName || '').toLowerCase()
  if (/fable/.test(m)) return 'opus'
  if (/opus/.test(m)) return 'sonnet'
  return null
}

// Kalıcı tile varsayılanları. Tile ayarı (settings.effort ≠ 'normal', settings.skills)
// bunların üstüne yazar. Listede olmayan tile = eski davranış (skill açık, efor miras).
// ttl (yalnız roomsession/multiagent; sohbet tile'ları ENABLE_PROMPT_CACHING_1H ile kalır):
//   roomsession 'default' — TTL A/B (bench/ASAMA3.md): 6 dk boşluklu sohbette 1h kolu
//   kotayı −%66 düşürdü, boşluk sonrası turlar ~10× ucuz. 'default' = env yok → Claude
//   Code abonelikte ana konuşmaya 1h verir, krediye düşünce kendisi 5m'ye iner.
//   multiagent '5m' — henüz ölçülmedi (Faz 2 kararı korunuyor).
// Efor varsayılanları tek kaynaktan (src/utils/effort.js — arayüz "oto"yu aynı tablodan gösterir).
export const PERSISTENT_DEFAULTS = {
  'ai-session': { skills: true,  effort: TILE_EFFORT_DEFAULTS['ai-session'] },
  roomchat:     { skills: true,  effort: TILE_EFFORT_DEFAULTS.roomchat },
  bluprint:     { skills: true,  effort: TILE_EFFORT_DEFAULTS.bluprint },
  // skills: true — kullanıcı kararı (2026-11-28, bench/ASAMA10.md): skill listesi istek başına
  // ~9K token (proje turu ~+%15-20) ama frontend-design/ui-ux-pro-max gibi skill'ler proje
  // kalitesi için gerekli; tile yine VS Code'dan ucuz kalır. Tile başlığındaki anahtarla kapatılır.
  roomsession:  { skills: true,  effort: TILE_EFFORT_DEFAULTS.roomsession, ttl: 'default' },
  multiagent:   { skills: false, effort: TILE_EFFORT_DEFAULTS.multiagent, ttl: '5m' },
}

// ─── Tek-atış profiller ───────────────────────────────────────────────────────
// Her profil: build(opts, ctx) → { args, env, usageType }
// env: buildSpawnEnv'e verilecek envOverrides (yoksa {}).
export const ONESHOT = {
  // VS Code oturumuna köprü: kullanıcının kendi oturumunu --resume eder.
  'live-session': {
    usageType: 'live-session',
    build: ({ sessionId, message }) => [
      ...PRINT_STREAM,
      '--resume', sessionId, SKIP_PERMS,
      message,
    ],
  },

  // Proje türü belirsizse Haiku klasörü inceler (projectview).
  'projectview-detect': {
    usageType: 'projectview-detect',
    env: TTL_5M,
    build: ({ prompt }, ctx) => [
      ...PRINT_STREAM, '--max-turns', '6',
      '--tools', 'Read,Glob,Grep',
      STABLE_PREFIX,
      NO_PERSIST,
      '--model', cliModel(VERIFY_MODEL), ...ctx.mcpArgs('verify'),
      ...ISOLATE_FULL, ...effortArgs('low'), ...fallbackArgs(VERIFY_FALLBACK_MODEL),
      SKIP_PERMS, prompt,
    ],
  },

  // Oda sohbeti bilgi grafı (graphify) kurulumu/güncellemesi.
  'roomchat-graph': {
    usageType: 'roomchat-graph',
    build: ({ model, prompt }, ctx) => [
      ...PRINT_STREAM,
      '--model', cliModel(model),
      STABLE_PREFIX,
      NO_PERSIST,
      ...ctx.mcpArgs('roomchat'),
      SKIP_PERMS,
      prompt,
    ],
  },

  // LoopFlow doğrulayıcısı: salt-okur (+ test koşturabilsin diye Bash).
  verify: {
    usageType: 'verify',
    env: TTL_5M,
    build: ({ model, prompt }, ctx) => [
      ...PRINT_STREAM, '--max-turns', '12',
      '--tools', 'Read,Glob,Grep,Bash',
      STABLE_PREFIX,
      NO_PERSIST,
      '--model', cliModel(model || VERIFY_MODEL), ...ctx.mcpArgs('verify'),
      ...ISOLATE_FULL, ...effortArgs('low'), ...fallbackArgs(VERIFY_FALLBACK_MODEL),
      SKIP_PERMS, prompt,
    ],
  },

  // MultiAgent kurtarma orkestratörü (tüm görevler bitti ama hedef karşılanmadı).
  orchestrate: {
    usageType: 'orchestrate',
    env: TTL_5M,
    build: ({ prompt }, ctx) => [
      ...PRINT_STREAM, '--max-turns', '4',
      STABLE_PREFIX,
      NO_PERSIST,
      '--model', cliModel('sonnet'), ...ctx.mcpArgs('orchestrate'),
      ...ISOLATE_FULL, ...effortArgs('low'),
      SKIP_PERMS, prompt,
    ],
  },

  // MultiAgent mimarı: yalnız okur + JSON manifest üretir.
  architect: {
    usageType: 'architect',
    build: ({ model, systemPrompt, prompt }, ctx) => [
      ...PRINT_STREAM,
      '--model', cliModel(model || 'opus'),
      '--tools', 'Read',
      STABLE_PREFIX,
      NO_PERSIST,
      ...ctx.mcpArgs('architect'),
      '--append-system-prompt', systemPrompt,
      // Mimar planlama yapar: izolasyonla kullanıcı efor ayarı düştüğü için açıkça high.
      ...ISOLATE_FULL, ...effortArgs('high'),
      SKIP_PERMS,
      prompt,
    ],
  },

  // Proje Ortamı önericisi: fikir → CLAUDE.md + kural/MCP/skill/hook önerisi (JSON).
  // Araçsız (--tools ""), MCP'siz, izole; bağlam = sistem yönergesi + katalog. Tek tur.
  // Kullanıcı kararı (2026-11-30): tek seçenek Opus 5.5 + high efor (max: tek çağrı ~%0.21 kota) — öneri tüm koşunun
  // ekibini, planını ve skill/MCP seçimini belirliyor; isabet maliyetten önemli.
  'roomenv-propose': {
    usageType: 'roomenv-propose',
    env: TTL_5M,
    build: ({ model, effort, systemPrompt, prompt }, ctx) => [
      ...PRINT_STREAM, '--max-turns', '2',
      '--model', cliModel(model || 'opus'),
      '--tools', '',
      STABLE_PREFIX,
      NO_PERSIST,
      ...ctx.mcpArgs('architect'),
      '--append-system-prompt', systemPrompt,
      ...ISOLATE_FULL, ...effortArgs(effort || 'high'),
      SKIP_PERMS,
      prompt,
    ],
  },

  // Değişiklik turu planlayıcısı (DEGISIKLIK-TURU-PLAN.md Aşama 2): istek + proje özeti →
  // mevcut ekibe artımlı görev planı (JSON). Önericiyle aynı yapı: araçsız, izole, tek tur.
  'round-plan': {
    usageType: 'round-plan',
    env: TTL_5M,
    build: ({ model, systemPrompt, prompt }, ctx) => [
      ...PRINT_STREAM, '--max-turns', '2',
      '--model', cliModel(model || 'sonnet'),
      '--tools', '',
      STABLE_PREFIX,
      NO_PERSIST,
      ...ctx.mcpArgs('architect'),
      '--append-system-prompt', systemPrompt,
      ...ISOLATE_FULL, ...effortArgs('medium'),
      SKIP_PERMS,
      prompt,
    ],
  },

  // Blueprint spec üretimi (reconstruct vb. skill).
  'bluprint-build': {
    usageType: 'bluprint-build',
    build: ({ model, prompt }, ctx) => [
      ...PRINT_STREAM,
      '--model', cliModel(model),
      STABLE_PREFIX,
      NO_PERSIST,
      ...ctx.mcpArgs('bluprint'),
      SKIP_PERMS,
      prompt,
    ],
  },
}

// Tek-atış profilinden argv + env + usageType üret.
export function oneShot(name, opts, ctx) {
  const p = ONESHOT[name]
  if (!p) throw new Error(`Bilinmeyen spawn profili: ${name}`)
  return { args: p.build(opts, ctx), env: { ...(p.env || {}) }, usageType: p.usageType }
}

// ─── Kalıcı (stream-json girdili) oturum ──────────────────────────────────────
// tile: key'in ilk parçası (ai-session | roomchat | roomsession | bluprint | multiagent)
// settings: { model, effort, permissionMode }
// sys/maxTurns/tools/maxBudgetUsd: PersistentSession kurucusundan
// sessionId: varsa --resume
// loopTtl (deney anahtarı, Aşama 3 TTL A/B): roomsession/multiagent için
//   '5m' (varsayılan, Faz 2 kararı) · '1h' (ana konuşma 1 saat, subagent'lar 5 dk) ·
//   'default' (env yok → abonelikte ana konuşma 1 saat). server.js FOCUS_ROOM_LOOP_TTL'den verir.
// roomEnv (oda proje ortamı, server/roomEnv.js): { mcpArgs, skills, mcp } — verilince
//   oturum YALNIZ odanın ayarlarıyla koşar: --setting-sources project,local (global
//   CLAUDE.md/skill/eklenti/hook girmez), MCP = odanın seçtikleri, skill = odada skill
//   seçiliyse açık (tile anahtarı açıkça kapatmadıysa). Kısıtlı tool setine Skill (skill
//   varsa) ve ToolSearch (MCP varsa — ertelenmiş MCP araçlarının şeması için) eklenir:
//   --tools yalnız yerleşik araçları kısar, MCP araçlarını değil.
//   Verilmezse argv eskisiyle birebir aynı (scripts/verify-spawn-argv.mjs).
export function persistent({ tile, settings = {}, sys, maxTurns, tools, maxBudgetUsd, sessionId, loopTtl, roomEnv }, ctx) {
  const def = PERSISTENT_DEFAULTS[tile] || { skills: true, effort: null }
  const skills = roomEnv
    ? (roomEnv.skills && settings.skills !== false)
    : (typeof settings.skills === 'boolean' ? settings.skills : def.skills)
  if (roomEnv && tools) {
    const set = tools.split(',').map(s => s.trim()).filter(Boolean)
    if (skills && !set.includes('Skill')) set.push('Skill')
    if (roomEnv.mcp?.length && !set.includes('ToolSearch')) set.push('ToolSearch')
    tools = set.join(',')
  }
  // Aşama 10b: 5 seviye (low…max). 'normal' (oto) ya da geçersiz değer → tile varsayılanı.
  const effort = isEffortLevel(settings.effort) ? settings.effort : def.effort
  const a = [
    '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--model', cliModel(settings.model),
    STABLE_PREFIX,
    ...(roomEnv ? [...roomEnv.mcpArgs, '--setting-sources', 'project,local'] : ctx.mcpArgs(tile)),
    ...(skills ? [] : NO_SKILLS),
    ...effortArgs(effort),
    ...((tile === 'roomsession' || tile === 'multiagent') ? fallbackArgs(persistentFallback(cliModel(settings.model))) : []),
  ]
  if (PARTIAL_STREAM_TILES.has(tile)) a.push('--include-partial-messages')
  if (sys) a.push('--append-system-prompt', sys)
  if (maxTurns) a.push('--max-turns', String(maxTurns))
  // Tool kısıtı: tool tanım yükünü (→ her spawn'ın cacheWrite'ı) düşürür (plan.md P2-B).
  if (tools) a.push('--tools', tools)
  if (maxBudgetUsd) a.push('--max-budget-usd', String(maxBudgetUsd))
  a.push(...ctx.permissionArgs(settings.permissionMode))
  if (sessionId) a.push('--resume', sessionId)

  const env = {}
  // Faz 2 İş 2.2: hot loop (roomsession/multiagent) 5m, interaktif sohbet 1h.
  // Aşama 3'te abonelik varsayılanına (1h) karşı A/B ile yeniden değerlendirilecek.
  if (tile === 'roomsession' || tile === 'multiagent') {
    const ttl = loopTtl || def.ttl || '5m'
    if (ttl === '5m') env.FORCE_PROMPT_CACHING_5M = '1'
    else if (ttl === '1h') env.CLAUDE_CODE_PROMPT_CACHE_TTL = '1h'
    // 'default': env yok
  } else env.ENABLE_PROMPT_CACHING_1H = '1'

  return { args: a, env }
}

// Tile'ın fiilen kullanacağı skill ayarı (arayüz anahtarı bunu gösterir).
export function skillsEnabled(tile, settings = {}) {
  if (typeof settings.skills === 'boolean') return settings.skills
  return (PERSISTENT_DEFAULTS[tile] || { skills: true }).skills
}
