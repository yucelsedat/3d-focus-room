// Ekip renkleri: anlamsal durum renkleri + role göre sabit gömlek, ajana göre görünüm.
// Durum renkleri ve görünüm havuzları develop212/agent-floor (MIT) paletinden.

export const STATUS_COLORS = {
  idle: '#8a94a6',
  thinking: '#38bdf8',
  working: '#3b82f6',
  waiting: '#f5a524',
  done: '#22c55e',
  error: '#ef4444',
}

export const STATUS_LABEL = {
  idle: 'Boşta',
  thinking: 'Düşünüyor',
  working: 'Çalışıyor',
  waiting: 'Seni bekliyor',
  done: 'Bitti',
  error: 'Hata',
}

// Mimar = turuncu (agent-floor'daki "lead" vurgusu), denetçi = nötr gri-mavi.
const ROLE_SHIRT = { lead: '#ff5f2e', verifier: '#475569', 'code-reviewer': '#6d597a' }
const SHIRTS = ['#3d5a80', '#e07a5f', '#81b29a', '#f2cc8f', '#457b9d', '#e76f51', '#2a9d8f', '#bc6c25', '#577590', '#4d908e']
const SKIN = ['#f1c7a5', '#e0ac85', '#c68863', '#9c6644', '#7a4a2e', '#f6d5bd', '#d9a066']
const HAIR = ['#1f1a17', '#3b2a20', '#6b4423', '#a5682a', '#d9b26f', '#b6b6b6', '#2f2f3a', '#7c2d12']
const PANTS = ['#2b2f3a', '#3a4252', '#4a3f35', '#23324a']

export function hash(value) {
  let h = 2166136261
  const s = String(value)
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

export function shirtFor(role) {
  const key = String(role || '').toLowerCase()
  return ROLE_SHIRT[key] || SHIRTS[hash(key) % SHIRTS.length]
}

export function looksFor(id) {
  const h = hash(id)
  return {
    skin: SKIN[h % SKIN.length],
    hair: HAIR[(h >>> 4) % HAIR.length],
    hairStyle: (h >>> 8) % 5,
    glasses: ((h >>> 12) & 7) === 0,
    pants: PANTS[(h >>> 14) % PANTS.length],
  }
}
