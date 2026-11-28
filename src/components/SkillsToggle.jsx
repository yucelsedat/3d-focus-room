// Skill anahtarı — tile'ın kullanıcı skill'lerine (frontend-design, ui-ux-pro-max, astryx…)
// erişip erişmeyeceği. Kapalıyken spawn'a --disable-slash-commands eklenir.
//
// Ölçüm (bench/ASAMA10.md): skill LİSTESİ her istekte ~9K token taşır (proje turu ~%15-20
// pahalı); bir skill'in içeriği yalnız o skill çağrıldığında yüklenir. Oda Projesi'nde
// varsayılan açık (kullanıcı kararı). Değiştirmek oturumu yeniden başlatır; geçmiş --resume
// ile korunur.

export default function SkillsToggle({ value, onChange, accent = '#60a5fa', style }) {
  const on = value !== false
  const stop = (e) => e.stopPropagation()
  const tip = on
    ? "Skill'ler açık — model frontend-design, ui-ux-pro-max gibi skill'lerini kullanabilir. "
      + "Skill listesi her istekte ~9K token taşır (proje turu ~%15-20 daha pahalı); bir skill'in içeriği yalnız çağrılınca yüklenir. "
      + 'Tıkla: kapat (oturum yeniden başlar, geçmiş korunur).'
    : "Skill'ler kapalı — daha ucuz ama skill'lerin yönergeleri (tasarım, UI vb.) kullanılamaz. "
      + 'Tıkla: aç (oturum yeniden başlar, geçmiş korunur).'
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Skill'ler"
      onClick={(e) => { stop(e); onChange(!on) }}
      onPointerDown={stop}
      title={tip}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: '6px',
        padding: '2px 10px', borderRadius: 999, cursor: 'pointer', pointerEvents: 'auto',
        border: on ? `1px solid ${accent}` : '1px dashed #3a3a4a',
        background: on ? accent + '26' : 'transparent',
        color: on ? accent : '#6a6a7a',
        fontSize: 18, whiteSpace: 'nowrap',
        ...style,
      }}
    >
      <span aria-hidden="true" style={{ fontSize: 16 }}>✦</span>
      <span style={{ fontWeight: 800 }}>skill</span>
      <span style={{ fontWeight: 200 }}>{on ? 'açık' : 'kapalı'}</span>
    </button>
  )
}
