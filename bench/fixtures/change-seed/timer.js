// Sayaç mantığı — DOM'a dokunmaz; hem tarayıcıda (app.js) hem testte kullanılır.
// Durum değişmez (immutable): her fonksiyon yeni bir durum nesnesi döner.

export const DEFAULT_MINUTES = 25

export function createTimer(minutes = DEFAULT_MINUTES) {
  return { remaining: minutes * 60, running: false, minutes }
}

export function start(state) {
  if (state.remaining === 0) return state
  return { ...state, running: true }
}

export function pause(state) {
  return { ...state, running: false }
}

export function reset(state) {
  return createTimer(state.minutes)
}

// Bir saniye ilerlet. Süre bitince sayaç durur.
export function tick(state) {
  if (!state.running) return state
  const remaining = Math.max(0, state.remaining - 1)
  return { ...state, remaining, running: remaining > 0 }
}

export function isFinished(state) {
  return state.remaining === 0
}

// Saniyeyi "MM:SS" biçimine çevirir.
export function formatTime(totalSeconds) {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return String(m).padStart(2, '0') + ':' + (s > 10 ? String(s) : '0' + s)
}
