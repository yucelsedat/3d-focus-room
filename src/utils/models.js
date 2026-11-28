// Tile model seçicilerinin TEK kaynağı (EditModal + MediaOverlay + sunucu varsayılanları).
//
// Önceden liste 6 yerde elle yazılıydı ve eskimişti: Opus/Sonnet/Haiku 5.5 yoktu,
// "Claude Fable 5 (Opus 4.7)" etiketi yanlıştı. Asıl sorun: `claude-fable-5` değeri
// cliModel() içinde sessizce 'opus'a çevriliyordu, yani "Fable" seçen her oturum
// gerçekte Opus 5.5 ile koştu (transcript'lerde hiç fable modeli yok).
//
// Varsayılan Opus 5.5: fiilen çalışan modelin aynısı (kullanıcı kararı: Opus varsayılanı
// korunur). Fable 5.2 artık gerçekten Fable'a gider — kotayı Opus'tan ~2,5× hızlı yer.

export const DEFAULT_MODEL = 'claude-opus-5-5'

export const MODEL_OPTIONS = [
  { value: 'claude-fable-5-2',          label: 'Fable 5.2',  group: 'current', note: 'en yetenekli · kota ~2,5× Opus' },
  { value: 'claude-opus-5-5',           label: 'Opus 5.5',   group: 'current' },
  { value: 'claude-sonnet-5-5',         label: 'Sonnet 5.5', group: 'current' },
  { value: 'claude-haiku-5-5',          label: 'Haiku 5.5',  group: 'current' },
  { value: 'claude-opus-4-8',           label: 'Opus 4.8',   group: 'older' },
  { value: 'claude-sonnet-4-6',         label: 'Sonnet 4.6', group: 'older' },
  { value: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5',  group: 'older' },
]

// Kayıtlı eski değerler → fiilen çalıştıkları model. Davranış değişmesin diye
// `claude-fable-5` Opus 5.5'e eşlenir (eskiden de cliModel ile 'opus' koşuyordu).
const LEGACY_MODELS = { 'claude-fable-5': DEFAULT_MODEL }

export function normalizeModel(model) {
  const m = String(model || '').trim()
  if (!m) return DEFAULT_MODEL
  return LEGACY_MODELS[m] || m
}

export function modelLabel(model) {
  const m = normalizeModel(model)
  return MODEL_OPTIONS.find((o) => o.value === m)?.label || m
}
