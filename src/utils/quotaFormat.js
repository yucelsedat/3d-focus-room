// Aşama 8 — kota/bağlam biçimlendirme yardımcıları (QuotaLine ve session tile'ları).

// 0.0056 → "0,0056" · 0.0129 → "0,013" · 1.234 → "1,23"
export function fmtQuota(x) {
  if (!Number.isFinite(x) || x <= 0) return '0'
  const s = x >= 1 ? x.toFixed(2) : String(Number(x.toPrecision(2)))
  return s.replace('.', ',')
}

// result olayındaki modelUsage'dan gerçek bağlam penceresi (Opus/Sonnet 5.5: 1M).
export function contextWindowOf(ev, fallback = 200000) {
  for (const v of Object.values(ev?.modelUsage || {})) {
    if (v && Number(v.contextWindow) > 0) return Number(v.contextWindow)
  }
  return fallback
}

// Bağlam doluluğu. result.usage turdaki TÜM API isteklerinin toplamıdır (araç çağrılı
// turda gerçek bağlamın 10 katına çıkabilir); sunucu son ana-konuşma isteğini
// ev.contextUsage olarak ekler. Eski sunucu için yedek: usage.iterations[0] (son istek).
export function contextUsageOf(ev) {
  if (ev?.contextUsage && Number.isFinite(ev.contextUsage.used)) return ev.contextUsage
  const u = ev?.usage?.iterations?.[0] || ev?.usage || {}
  const fresh = u.input_tokens || 0
  const cached = u.cache_read_input_tokens || 0
  const created = u.cache_creation_input_tokens || 0
  return { used: fresh + cached + created, fresh, cached, created }
}

export function fmtTokens(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}
