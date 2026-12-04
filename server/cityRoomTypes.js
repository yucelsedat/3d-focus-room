const ROOM_BUILDING_TYPES = ['house', 'tower', 'office', 'headquarters', 'campus', 'complex', 'landmark']

export function roomBuildingTypes(rooms) {
  const nodes = new Map(rooms.map(room => [room.id, { room, children: [], rank: 0, assignedRank: 0 }]))
  const ordered = []
  for (const node of nodes.values()) {
    const parent = nodes.get(node.room.parentId)
    if (parent) parent.children.push(node)
    else ordered.push(node)
  }

  for (let index = 0; index < ordered.length; index++) {
    ordered.push(...ordered[index].children)
  }
  for (let index = ordered.length - 1; index >= 0; index--) {
    const node = ordered[index]
    node.rank = node.children.reduce((rank, child) => Math.max(rank, child.rank + 1), 0)
    node.assignedRank = node.rank
  }
  for (const node of ordered) {
    // Branches share their highest sibling's building type, without changing their own children's rank.
    if (node.rank >= 2) {
      for (const child of node.children) child.assignedRank = node.rank - 1
    }
  }

  return new Map(ordered.map(node => [
    node.room.id,
    ROOM_BUILDING_TYPES[Math.min(node.assignedRank, ROOM_BUILDING_TYPES.length - 1)],
  ]))
}
