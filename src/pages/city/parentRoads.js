import { CITY_DIRECTIONS, chunkAt, tileKey } from './model.js'

export function planParentRoads(parent, children, open, occupied) {
  const targets = new Set(children.map(tile => tileKey(tile.x, tile.y)))
  const start = tileKey(parent.x, parent.y)
  const previous = new Map([[start, null]])
  const queue = [{ x: parent.x, y: parent.y, key: start }]
  const route = new Map()

  for (let index = 0; index < queue.length && targets.size; index++) {
    const current = queue[index]
    for (const { dx, dy } of CITY_DIRECTIONS) {
      const x = current.x + dx
      const y = current.y + dy
      const key = tileKey(x, y)
      if (current.key !== start && targets.delete(key)) {
        for (let step = current; step.key !== start && !route.has(step.key); step = previous.get(step.key)) {
          route.set(step.key, { x: step.x, y: step.y })
        }
        continue
      }
      const tile = occupied.get(key)
      if (!targets.has(key) && !previous.has(key) && open.has(chunkAt(x, y)) && (!tile || tile.type === 'road')) {
        previous.set(key, current)
        queue.push({ x, y, key })
      }
    }
  }

  return targets.size ? null : [...route.values()]
}
