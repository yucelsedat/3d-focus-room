import { createTimer, start, pause, reset, tick, isFinished, formatTime } from './timer.js'

let state = createTimer()
let interval = null

const display = document.getElementById('display')
const status = document.getElementById('status')

function render() {
  display.textContent = formatTime(state.remaining)
  document.title = `${formatTime(state.remaining)} · Pomodoro`
  status.textContent = isFinished(state) ? 'Bitti — mola zamanı!' : state.running ? 'Odaklan…' : 'Hazır'
}

function stopInterval() {
  clearInterval(interval)
  interval = null
}

document.getElementById('start').addEventListener('click', () => {
  state = start(state)
  if (!interval && state.running) {
    interval = setInterval(() => {
      state = tick(state)
      if (!state.running) stopInterval()
      render()
    }, 1000)
  }
  render()
})

document.getElementById('pause').addEventListener('click', () => {
  state = pause(state)
  stopInterval()
  render()
})

document.getElementById('reset').addEventListener('click', () => {
  state = reset(state)
  stopInterval()
  render()
})

render()
