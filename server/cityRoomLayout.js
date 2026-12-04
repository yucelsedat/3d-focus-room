import { CITY_TYPES, chunkAt, tileKey } from '../src/pages/city/model.js'
import { roomBuildingTypes } from './cityRoomTypes.js'

const ORIENTATIONS = [
  ([x, y]) => [x, y],
  ([x, y]) => [-x, -y],
  ([x, y]) => [y, -x],
  ([x, y]) => [-y, x],
]

function roomTree(root, rooms) {
  const byParent = new Map()
  for (const room of rooms) {
    const siblings = byParent.get(room.parentId) ?? []
    siblings.push(room)
    byParent.set(room.parentId, siblings)
  }

  const seen = new Set()
  function visit(room) {
    if (seen.has(room.id)) return null
    seen.add(room.id)
    const children = (byParent.get(room.id) ?? []).map(visit).filter(Boolean)
    const width = Math.max(1, children.reduce((total, child) => total + child.width, 0))
    return { room, children, width }
  }
  return visit(root)
}

function diagram(tree, spacing, types) {
  const structures = []
  const roads = new Map()

  function place(node, start, y, parentRoomId = null) {
    const x = start + Math.floor((node.width - 1) * spacing / 2)
    structures.push({ x, y, type: types.get(node.room.id), room: node.room, parentRoomId })
    if (!node.children.length) return x

    let next = start
    const childXs = node.children.map(child => {
      const childX = place(child, next, y + 2, node.room.id)
      next += child.width * spacing
      return childX
    })
    // Every parent shares a road one row below it with all its immediate children.
    const first = Math.min(x, childXs[0])
    const last = Math.max(x, childXs.at(-1))
    for (let column = first; column <= last; column++) {
      roads.set(tileKey(column, y + 1), { x: column, y: y + 1, type: 'road', parentRoomId: node.room.id })
    }
    return x
  }

  const rootX = place(tree, 0, 0)
  return [...structures, ...roads.values()].map(tile => ({ ...tile, x: tile.x - rootX }))
}

function* candidateLayouts(root, rooms, anchor) {
  const tree = roomTree(root, rooms)
  const members = [{ node: tree, parentId: null }]
  for (let index = 0; index < members.length; index++) {
    const { node } = members[index]
    for (const child of node.children) members.push({ node: child, parentId: node.room.id })
  }
  const types = roomBuildingTypes(members.map(({ node, parentId }) => ({ id: node.room.id, parentId })))
  for (const spacing of [2, 1]) {
    const relative = diagram(tree, spacing, types)
    for (const orient of ORIENTATIONS) {
      yield relative.map(tile => {
        const [dx, dy] = orient([tile.x, tile.y])
        return {
          x: anchor.x + dx, y: anchor.y + dy, type: tile.type, parentRoomId: tile.parentRoomId,
          roomId: tile.room?.id ?? null, roomName: tile.room?.name ?? null, name: tile.room?.name ?? CITY_TYPES.road.label,
        }
      })
    }
  }
}

export function planCityRoomLayout(root, rooms, anchor, chunks, buildings) {
  const regionKeys = new Set(chunks.map(({ x, y }) => tileKey(x, y)))
  const occupied = new Map(buildings.map(tile => [tileKey(tile.x, tile.y), tile]))
  for (const layout of candidateLayouts(root, rooms, anchor)) {
    if (!layout.every(tile => {
      const existing = occupied.get(tileKey(tile.x, tile.y))
      return regionKeys.has(chunkAt(tile.x, tile.y)) && (!existing || (tile.type === 'road' && existing.type === 'road'))
    })) continue
    return layout.map(tile => ({ ...tile, existingId: occupied.get(tileKey(tile.x, tile.y))?.id }))
  }
  return null
}

// Older imports have no edge records. Match their original layout before assigning ownership.
export function matchCityRoomLayout(root, rooms, anchor, occupied) {
  for (const layout of candidateLayouts(root, rooms, anchor)) {
    const matched = layout.map(tile => ({ ...tile, building: occupied.get(tileKey(tile.x, tile.y)) }))
    if (matched.every(({ building, roomId, type }) => building &&
      (roomId ? building.roomId === roomId : building.type === type))) return matched
  }
  return null
}
