// Efor seçici — VS Code / Claude Code ile aynı 5 seviye (low, medium, high, xhigh, max)
// + "oto" (tile varsayılanı). Aşama 10b.
//
// Görsel dil: yükselen 5 basamak (sinyal çubuğu). Dolu basamak sayısı = fiilen çalışacak
// seviye. "oto" seçiliyken basamaklar soluk dolar: kullanıcı neyin uygulandığını görür ama
// bunun kendi seçimi olmadığını da anlar (VS Code'daki model seçicisinin efor kaydırıcısı
// gibi "şu an ne çalışıyor" sorusunu tek bakışta cevaplar).
// Modelin desteklemediği basamak kesik çizgili; tıklanırsa CLI bir alt seviyeye iner
// (ipucu bunu söyler). Haiku 4.5 efor desteklemez → seçici kilitli.
//
// variant: 'tile' (3D tile başlığı, büyük px — tile ölçeklenerek çizilir) | 'form' (EditModal)

import { useEffect, useState } from 'react'
import {
  EFFORT_LEVELS, EFFORT_META, EFFORT_AUTO, EFFORT_COST_NOTE,
  resolveAutoEffort, runsAs, isEffortLevel,
} from '../utils/effort.js'

const TILE_LABELS = {
  'ai-session': 'AI Session',
  roomchat: 'Oda Sohbeti',
  roomsession: 'Oda Projesi',
  bluprint: 'Blueprint',
}

// Kullanıcının kayıtlı seviyeleri sayfa başına bir kez çekilir (tüm tile'lar paylaşır).
let _userEffortPromise = null
function loadUserEffort() {
  if (!_userEffortPromise) {
    _userEffortPromise = fetch('/api/effort/defaults')
      .then(r => (r.ok ? r.json() : { userSaved: {}, userTopLevel: null }))
      .catch(() => ({ userSaved: {}, userTopLevel: null }))
  }
  return _userEffortPromise
}

function useUserEffort() {
  const [u, setU] = useState({ userSaved: {}, userTopLevel: null })
  useEffect(() => {
    let alive = true
    loadUserEffort().then(v => { if (alive) setU(v) })
    return () => { alive = false }
  }, [])
  return u
}

function autoDescription(auto, tileType) {
  if (!auto.level) return 'Bu model efor ayarını desteklemiyor.'
  const name = `${EFFORT_META[auto.level].label} (${auto.level})`
  if (auto.source === 'tile') return `${TILE_LABELS[tileType] || 'Bu tile'} varsayılanı: ${name}`
  if (auto.source === 'user') return `Kişisel ayarın (VS Code ile aynı, ~/.claude/settings.json): ${name}`
  return `Model varsayılanı: ${name}`
}

export default function EffortPicker({ value, onChange, tileType, model, accent = '#60a5fa', variant = 'tile', style }) {
  const user = useUserEffort()
  const auto = resolveAutoEffort(tileType, model, user)
  const levels = auto.levels
  const isAuto = !isEffortLevel(value)
  const effective = isAuto ? auto.level : runsAs(value, levels)
  const effIdx = effective ? EFFORT_LEVELS.indexOf(effective) : -1
  const big = variant === 'tile'
  const stop = big ? (e) => e.stopPropagation() : undefined

  const pick = (v) => { if (v !== value) onChange(v) }

  // Ok tuşları: oto ↔ 5 seviye arasında gezinme (radiogroup davranışı).
  const order = [EFFORT_AUTO, ...EFFORT_LEVELS]
  const onKeyDown = (e) => {
    const i = order.indexOf(isAuto ? EFFORT_AUTO : value)
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); pick(order[Math.min(order.length - 1, i + 1)]) }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); pick(order[Math.max(0, i - 1)]) }
  }

  const sz = big
    ? { bar: 10, step: 5, base: 8, gap: 3, chip: 17, label: 20, caption: 15, pad: '2px 8px', radius: 4 }
    : { bar: 14, step: 5, base: 8, gap: 5, chip: 11, label: 13, caption: 10, pad: '6px 10px', radius: 6 }

  if (!levels.length) {
    return (
      <div
        title="Bu model (Haiku 4.5) efor ayarını desteklemiyor; seviye seçimi etkisiz."
        style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px', padding: sz.pad, borderRadius: sz.radius,
          border: '1px dashed #3a3a4a', color: '#5a5a6a', fontSize: sz.caption, fontWeight: 200, ...style,
        }}
      >efor yok</div>
    )
  }

  const meta = effective ? EFFORT_META[effective] : null
  const chosenNote = !isAuto && effective !== value
    ? ` → bu model ${EFFORT_META[effective].label.toLowerCase()} çalıştırır`
    : ''

  const control = (
    <div
      role="radiogroup"
      aria-label="Efor (düşünce derinliği)"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onClick={stop}
      onPointerDown={stop}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: big ? '8px' : '10px',
        padding: sz.pad, borderRadius: sz.radius,
        border: `1px solid ${big ? accent + '55' : '#333'}`,
        background: big ? 'rgba(0,0,0,0.18)' : '#1a1a2e',
        outline: 'none', pointerEvents: 'auto',
        ...(big ? {} : { width: '100%', boxSizing: 'border-box' }),
        ...style,
      }}
    >
      {/* oto */}
      <button
        type="button"
        role="radio"
        aria-checked={isAuto}
        onClick={(e) => { stop?.(e); pick(EFFORT_AUTO) }}
        onPointerDown={stop}
        title={`Oto — ${autoDescription(auto, tileType)}`}
        style={{
          padding: big ? '1px 7px' : '3px 9px', borderRadius: 999, cursor: 'pointer',
          fontSize: sz.chip, fontWeight: isAuto ? 800 : 200, letterSpacing: '0.04em',
          border: `1px solid ${isAuto ? accent : '#3a3a4a'}`,
          background: isAuto ? accent + '26' : 'transparent',
          color: isAuto ? accent : '#7a7a8a',
        }}
      >oto</button>

      {/* 5 basamak */}
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: sz.gap, height: sz.base + sz.step * 4 }}>
        {EFFORT_LEVELS.map((lv, i) => {
          const supported = levels.includes(lv)
          const filled = i <= effIdx
          const selected = !isAuto && value === lv
          const m = EFFORT_META[lv]
          const tip = `${m.label} (${lv}) — ${m.hint}`
            + (supported ? '' : ` Bu model desteklemiyor; ${EFFORT_META[runsAs(lv, levels)].label.toLowerCase()} olarak çalışır.`)
            + `\n${EFFORT_COST_NOTE}`
          return (
            <button
              key={lv}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`${m.label} (${lv})`}
              onClick={(e) => { stop?.(e); pick(lv) }}
              onPointerDown={stop}
              title={tip}
              style={{
                width: sz.bar, height: sz.base + sz.step * i, padding: 0, cursor: 'pointer',
                borderRadius: 2,
                border: supported ? `1px solid ${filled ? accent : '#3a3a4a'}` : '1px dashed #4a4a5a',
                background: filled ? accent : 'transparent',
                opacity: filled && isAuto ? 0.45 : 1,
                boxShadow: selected ? `0 0 0 2px ${accent}40` : 'none',
              }}
            />
          )
        })}
      </div>

      {/* seviye adı */}
      <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: '6px', whiteSpace: 'nowrap' }}>
        <span style={{ fontSize: sz.label, fontWeight: 800, color: isAuto ? '#c8c8d8' : accent }}>
          {meta ? meta.label : '—'}
        </span>
        <span style={{ fontSize: sz.caption, fontWeight: 200, color: '#8a8a9a' }}>
          {isAuto
            ? (auto.source === 'tile' ? 'oto · tile' : auto.source === 'user' ? 'oto · senin ayarın' : 'oto · model')
            : (effective === value ? value : `${value} → ${effective}`)}
        </span>
      </span>
    </div>
  )

  if (big) return control

  // Form: altında seçili seviyenin açıklaması ve kota notu.
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {control}
      <p style={{ margin: 0, fontSize: '10px', fontWeight: 200, color: '#8a8a9a', lineHeight: 1.5 }}>
        {isAuto ? autoDescription(auto, tileType) + '. ' : ''}{meta ? meta.hint : ''}{chosenNote}
        <br />{EFFORT_COST_NOTE}
      </p>
    </div>
  )
}
