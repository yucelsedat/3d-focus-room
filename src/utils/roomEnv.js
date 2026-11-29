// Agent Setups tile'ının ortak sabitleri (EditModal boyut önerisi + RoomEnvTile düzeni).
// Tile, metin tile'ının sütun ölçüsünü kullanır (MD_COL_PX_W = 640 px = 4 birim);
// her ayar bölümü bir sütun, sütunlar duvarda yan yana.
export const ROOMENV_SECTIONS = [
  { id: 'idea',     title: 'Fikir',      file: 'ajan ortamı önerir · sen onaylarsın' },
  { id: 'claudeMd', title: 'Talimatlar', file: 'CLAUDE.md' },
  { id: 'rules',    title: 'Kurallar',   file: '.claude/rules/*.md' },
  { id: 'agents',   title: 'Ajanlar',    file: '.claude/agents/*.md · rol profilleri' },
  { id: 'mcp',      title: 'MCP',        file: 'oturum başına seçim' },
  { id: 'skills',   title: "Skill'ler",  file: '.claude/skills/' },
  { id: 'hooks',    title: "Hook'lar",   file: '.claude/settings.json' },
  // Ortam onaylandıktan sonra ekip, önericinin planıyla bu sütundan başlar (eski bağımsız MultiAgent tile'ı).
  { id: 'multiagent', title: 'MultiAgent', file: 'Ajanlar sütunundaki ekip · plan → Başla', span: 1.5 },
]
// Toplam genişlik sütun birimi cinsinden (span'lı sütunlar daha geniş).
export const ROOMENV_COLS = ROOMENV_SECTIONS.reduce((n, s) => n + (s.span || 1), 0)

// Hazır hook kalıpları — settings.json'a eklenir (kullanıcı görür, düzenler, kaydeder).
// Focus Room'un kendi Bash koruma kilidi (bash-guard-hook.js) her oturuma zaten
// sistem tarafından eklenir; burada yalnız projeye özgü kalıplar var.
// Hook girdisi (stdin JSON) → düzenlenen dosya → prettier. jq'ya bağımlı değil (node her yerde var).
const FORMAT_EDITED_FILE = `node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const f=JSON.parse(d).tool_input.file_path;if(f&&!/[\\\\/]\\.claude[\\\\/]/.test(f))require('child_process').spawnSync('npx',['--no-install','prettier','--write','--log-level=warn',f],{stdio:'ignore'})}catch{}})"`

export const HOOK_PRESETS = [
  {
    id: 'test-after-edit',
    title: 'Düzenlemeden sonra testler',
    note: 'Edit/Write sonrası npm test (package.json yoksa sessiz; başarısızlık ajana geri bildirilir).',
    event: 'PostToolUse',
    entry: { matcher: 'Edit|Write', hooks: [{ type: 'command', command: '[ -f package.json ] && npm test --silent 2>&1 | tail -20 || true' }] },
  },
  {
    id: 'format-after-edit',
    title: 'Düzenlemeden sonra biçimlendir',
    // Yalnız DÜZENLENEN dosya (hook girdisindeki tool_input.file_path) — önceki sürüm
    // `prettier --write .` ile tüm klasörü (kopyalanmış .claude/skills dahil) yeniden
    // biçimlendiriyordu (2026-11-29 çiçekçi koşusu). .claude/ altına hiç dokunmaz.
    note: 'Edit/Write sonrası yalnız düzenlenen dosyaya prettier (kurulu değilse sessizce geçer; .claude/ hariç).',
    event: 'PostToolUse',
    entry: { matcher: 'Edit|Write', hooks: [{ type: 'command', command: FORMAT_EDITED_FILE }] },
  },
  {
    id: 'block-env-read',
    title: '.env okumayı engelle',
    note: 'Gizli anahtar dosyalarının ajan bağlamına girmesini önler (permissions.deny).',
    permissionsDeny: ['Read(./.env)', 'Read(./.env.*)'],
  },
]

// Ön kalıbı settings nesnesine uygula (aynı kalıp iki kez eklenmez).
export function applyHookPreset(settings, preset) {
  const s = settings && typeof settings === 'object' ? structuredClone(settings) : {}
  if (preset.permissionsDeny) {
    s.permissions = s.permissions || {}
    const deny = new Set(s.permissions.deny || [])
    for (const r of preset.permissionsDeny) deny.add(r)
    s.permissions.deny = [...deny]
    return s
  }
  s.hooks = s.hooks || {}
  const list = s.hooks[preset.event] = s.hooks[preset.event] || []
  const sig = JSON.stringify(preset.entry)
  if (!list.some(e => JSON.stringify(e) === sig)) list.push(structuredClone(preset.entry))
  return s
}

// Kalıpların eski sürümleri (göç): bunları taşıyan hook girdisi "bilinen kalıp" sayılır.
// 2026-11-29: biçimlendirme `prettier --write .` tüm klasörü (kopyalanmış skill'ler dahil)
// biçimlendiriyordu; test kalıbı package.json yokken her düzenlemede npm hatası basıyordu.
const LEGACY_PRESET_COMMANDS = [
  'npx --no-install prettier --write . --log-level=warn >/dev/null 2>&1 || true',
  'npm test --silent 2>&1 | tail -20 || true',
]
const isKnownHookEntry = (e) => {
  const sig = JSON.stringify(e)
  if (HOOK_PRESETS.some(p => p.entry && JSON.stringify(p.entry) === sig)) return true
  const cmds = (e?.hooks || []).map(h => h?.command)
  return cmds.length > 0 && cmds.every(c => LEGACY_PRESET_COMMANDS.includes(c))
}

// Önerinin kalıp seçimini uygula: bilinen kalıplar (eski sürümleri dahil) seçime göre
// eklenir/çıkarılır; kullanıcının elle yazdığı hook'lar ve izinler korunur.
export function applyPresetSelection(settings, chosenIds) {
  let s = settings && typeof settings === 'object' ? structuredClone(settings) : {}
  for (const ev of Object.keys(s.hooks || {})) {
    s.hooks[ev] = (s.hooks[ev] || []).filter(e => !isKnownHookEntry(e))
    if (!s.hooks[ev].length) delete s.hooks[ev]
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks
  const denyPresetRules = new Set(HOOK_PRESETS.flatMap(p => p.permissionsDeny || []))
  if (s.permissions?.deny) {
    s.permissions.deny = s.permissions.deny.filter(r => !denyPresetRules.has(r))
    if (!s.permissions.deny.length) delete s.permissions.deny
    if (!Object.keys(s.permissions).length) delete s.permissions
  }
  for (const p of HOOK_PRESETS) if (chosenIds.includes(p.id)) s = applyHookPreset(s, p)
  return s
}
