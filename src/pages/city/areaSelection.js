import { chunkAt, tileKey } from './model.js'

export function areaBetween(start, end) {
  return {
    minX: Math.min(start.x, end.x), minY: Math.min(start.y, end.y),
    maxX: Math.max(start.x, end.x), maxY: Math.max(start.y, end.y),
  }
}

export function buildingsInArea(buildings, area) {
  return [...buildings].filter(({ x, y }) =>
    x >= area.minX && x <= area.maxX && y >= area.minY && y <= area.maxY)
}

export function planAreaMove(buildings, selection, open, dx, dy) {
  const selected = new Set(selection.map(tile => tile.id))
  const destinations = selection.map(tile => ({ ...tile, x: tile.x + dx, y: tile.y + dy }))
  const blocked = destinations.some(({ x, y }) => {
    const occupant = buildings.get(tileKey(x, y))
    return !open.has(chunkAt(x, y)) || (occupant && !selected.has(occupant.id))
  })
  return { destinations, blocked }
}
