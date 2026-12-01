// Efor seviyeleri — VS Code / Claude Code CLI ile aynı 5 derece (Aşama 10b).
//
// Saf modül: hem sunucu (server.js, server/sessions/spawnProfiles.js) hem arayüz
// (EffortPicker) buradan okur. Kaynak: code.claude.com/docs/en/model-config
// "Adjust effort level" (2026-11-28):
//   - 5.5 ailesi, Fable, Opus 5/4.8/4.7: low, medium, high, xhigh, max
//   - Opus 4.6, Sonnet 4.6: low, medium, high, max (xhigh → high'a düşer)
//   - Haiku 4.5: efor desteklemez
//   - model varsayılanı: Fable 5.2 / Opus 5.5 / Sonnet 5.5 / Haiku 5.5 → medium,
//     Opus 4.7 → xhigh, diğerleri → high
//   - desteklenmeyen seviye seçilirse CLI kendisi desteklenen en yakın ALT seviyeye iner.
//
// Saklanan tile ayarı: 5 seviyeden biri ya da 'normal' (= "oto": tile varsayılanı).
// 'normal' eski 3 düğmeli seçiciden kalan değerdir; anlamı korunur.

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
export const EFFORT_AUTO = 'normal'

export const EFFORT_META = {
  low:    { label: 'Düşük',      hint: 'Az düşünür, hızlı yanıtlar. Küçük düzenlemeler ve basit sorular için.' },
  medium: { label: 'Orta',       hint: 'Dengeli. Çoğu geliştirme işi için yeterli; 5.5 modellerinin varsayılanı.' },
  high:   { label: 'Yüksek',     hint: 'Derin düşünür. Zor hatalar, mimari kararlar.' },
  xhigh:  { label: 'Çok yüksek', hint: 'Uzun akıl yürütme. Çok adımlı, zor problemler.' },
  max:    { label: 'Maksimum',   hint: 'Düşünmeye sınır koymaz. En pahalısı; yalnız gerçekten zor işler için.' },
}

// Kota notu: düşünme çıktı token'ı sayılır, çıktı da sayacın en pahalı türü.
// Ölçüm (bench/ASAMA10.md, api-plus): high, medium'a göre ~%25 fazla çıktı üretti.
export const EFFORT_COST_NOTE = 'Efor yükseldikçe model daha çok düşünür; düşünme çıktı sayılır ve çıktı kotanın en pahalı kalemidir.'

// Kalıcı tile'ların açık varsayılanı (oto). null = Focus Room bayrak vermez → CLI
// kullanıcının kayıtlı seviyesini (modelSettings) ya da model varsayılanını kullanır.
// roomsession/multiagent: bench/ASAMA3.md (spawn diyeti) ve ASAMA10.md kararı.
export const TILE_EFFORT_DEFAULTS = {
  'ai-session': null,
  roomchat:     null,
  bluprint:     null,
  roomsession:  'medium',
  // multiagent: kullanıcı kararı (2026-11-30, VS Code karşılaştırması) — ajanlar Opus 5.5 + high.
  multiagent:   'high',
}

export const isEffortLevel = (v) => EFFORT_LEVELS.includes(v)

// Saklanacak değer: geçerli seviye ya da 'normal' (geçersiz/boş → oto).
export function normalizeEffortSetting(v) {
  return isEffortLevel(v) ? v : EFFORT_AUTO
}

// Tile UI model adı → CLI'ın kanonik model adı (modelSettings anahtarı bununla eşleşir).
// cliModel() (spawnProfiles) boş/eski `claude-fable-5` → 'opus' eşlemesini yapar; 'opus' bugün Opus 5.5.
const ALIAS_CANONICAL = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2' }
export function canonicalModel(model) {
  const m = String(model || '').trim().toLowerCase()
  if (!m || m === 'claude-fable-5') return ALIAS_CANONICAL.opus   // cliModel ile aynı eşleme
  return ALIAS_CANONICAL[m] || m
}

// Modelin desteklediği seviyeler ve model varsayılanı.
export function modelEffortInfo(model) {
  const m = canonicalModel(model)
  if (/haiku-4/.test(m)) return { levels: [], modelDefault: null }
  if (/(opus|sonnet)-4-6/.test(m)) return { levels: ['low', 'medium', 'high', 'max'], modelDefault: 'high' }
  if (/opus-4-7/.test(m)) return { levels: EFFORT_LEVELS, modelDefault: 'xhigh' }
  if (/-5-5|fable-5-2/.test(m)) return { levels: EFFORT_LEVELS, modelDefault: 'medium' }
  return { levels: EFFORT_LEVELS, modelDefault: 'high' }
}

// Seçilen seviye model tarafından desteklenmiyorsa CLI'ın fiilen çalıştıracağı seviye.
export function runsAs(level, levels) {
  if (!level || !levels?.length) return null
  if (levels.includes(level)) return level
  for (let i = EFFORT_LEVELS.indexOf(level); i >= 0; i--) if (levels.includes(EFFORT_LEVELS[i])) return EFFORT_LEVELS[i]
  return levels[0]
}

// "oto" seçiliyken fiilen uygulanacak seviye ve kaynağı.
//   userSaved: { 'claude-opus-5-5': 'high', ... } (~/.claude/settings.json modelSettings)
//   userTopLevel: üst düzey effortLevel — 5.5 ve sonrası modellerde YOK sayılır (doküman).
export function resolveAutoEffort(tileType, model, { userSaved = {}, userTopLevel = null } = {}) {
  const { levels, modelDefault } = modelEffortInfo(model)
  if (!levels.length) return { level: null, source: 'unsupported', levels }
  const tileDef = TILE_EFFORT_DEFAULTS[tileType]
  if (tileDef) return { level: runsAs(tileDef, levels), source: 'tile', levels }
  const canon = canonicalModel(model)
  const saved = userSaved[canon]
  if (isEffortLevel(saved)) return { level: runsAs(saved, levels), source: 'user', levels }
  if (isEffortLevel(userTopLevel) && !/-5-5|fable-5-2/.test(canon)) return { level: runsAs(userTopLevel, levels), source: 'user', levels }
  return { level: modelDefault, source: 'model', levels }
}
