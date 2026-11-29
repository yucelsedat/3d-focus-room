// MultiAgent gövdesinin temaları (MultiAgentBody): eski tile (mor) ve Agent Setups sütunu (teal).
// k: yazı ölçeği çarpanı; wBold/wBody: kalın/gövde ağırlıkları.

export const MA_THEME_LEGACY = {
  k: 1, font: 'system-ui, sans-serif', mono: 'monospace', wBold: 600, wBody: 400,
  c: {
    panel: '#16121f', line: '#2a2a3e', lineAccent: '#3a2a5e', chip: '#241a3a', accent: '#c084fc', accent2: '#a78bfa',
    primary: '#7c3aed', primaryInk: '#fff', ink: '#e0e0e0', mute: '#8888a8', faint: '#666680', soft: '#9898b8',
    review: '#c0c0d8', ok: '#4ade80', warn: '#f59e0b', bad: '#f87171', badBg: '#2a1a1a', badLine: '#7f1d1d', dim: '#4a3a6e',
  },
}

export const MA_THEME_ROOMENV = {
  k: 1.2, font: "'DM Sans', system-ui, sans-serif", mono: "'JetBrains Mono', ui-monospace, monospace", wBold: 800, wBody: 200,
  c: {
    panel: '#0a0d0d', line: '#1f2b29', lineAccent: '#1f2b29', chip: 'rgba(94,234,212,0.10)', accent: '#5eead4', accent2: '#5eead4',
    primary: '#5eead4', primaryInk: '#06201c', ink: '#e7efe9', mute: '#7d918c', faint: '#4a5b57', soft: '#9fb3ad',
    review: '#c9d6d1', ok: '#4ade80', warn: '#fbbf24', bad: '#f87171', badBg: '#1f1414', badLine: '#7f1d1d', dim: '#4a5b57',
  },
}

export const MA_KEYFRAMES = `
  @keyframes maBar{0%{left:-40%}100%{left:110%}}
  @keyframes maPulse{0%,100%{opacity:0.4}50%{opacity:1}}
`
