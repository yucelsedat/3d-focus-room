// Model <select>'lerinin seçenekleri — tek kaynak: src/utils/models.js.
// Etiket kısa tutulur (tile başlığındaki dar select'e sığsın); not yalnız ipucunda.
// Güncel aile üstte, eski modeller ayrı grupta (kayıtlı oturumlar seçili kalsın diye listede).
import { MODEL_OPTIONS } from '../utils/models'

const GROUPS = [
  { key: 'current', label: 'Güncel' },
  { key: 'older',   label: 'Eski' },
]

export default function ModelOptions() {
  return GROUPS.map((g) => (
    <optgroup key={g.key} label={g.label}>
      {MODEL_OPTIONS.filter((o) => o.group === g.key).map((o) => (
        <option key={o.value} value={o.value} title={o.note || undefined}>
          {o.label}
        </option>
      ))}
    </optgroup>
  ))
}
