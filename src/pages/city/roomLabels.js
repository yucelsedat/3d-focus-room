export function roomLabelHierarchy(buildings) {
  const rooms = new Map()
  for (const tile of buildings.values()) {
    if (tile.roomId) rooms.set(tile.id, { tile, children: [], depth: 0, descendants: 0 })
  }

  const ordered = []
  for (const room of rooms.values()) {
    const parentId = room.tile.diagramParents?.find(id => rooms.has(id))
    const parent = rooms.get(parentId)
    if (parent) parent.children.push(room)
    else ordered.push(room)
  }

  for (let index = 0; index < ordered.length; index++) {
    const room = ordered[index]
    for (const child of room.children) {
      child.depth = room.depth + 1
      ordered.push(child)
    }
  }

  for (let index = ordered.length - 1; index >= 0; index--) {
    const room = ordered[index]
    room.descendants = room.children.reduce((total, child) => total + child.descendants + 1, 0)
  }

  return new Map(ordered.map(room => [room.tile.id, {
    depth: room.depth,
    fontSize: 11 + 3.5 / (room.depth + 1) + 9 * room.descendants / (room.descendants + 4),
    leafDepth: room.descendants ? 0 : room.depth,
  }]))
}

// The first layer appears at 115%, with another layer every 25 percentage points.
export function visibleRoomLabelDepth(zoom) {
  return zoom >= 3 ? Infinity : Math.max(0, Math.floor((zoom - 0.9 + 1e-6) / 0.25))
}

export function labelsWithoutOverlap(labels, scale, selection) {
  const ordered = [...labels].sort((a, b) =>
    Number(b.key === selection) - Number(a.key === selection) ||
    a.depth - b.depth || b.fontSize - a.fontSize)
  const cells = new Map()
  const visible = []
  const cellSize = 64

  for (const label of ordered) {
    // The camera is fixed isometric. Panning translates all rectangles equally.
    const x = (label.x - label.z) * scale / Math.SQRT2
    const y = (label.x + label.z - 2 * label.height) * scale / Math.sqrt(6)
    const left = x - label.width / 2 - 2
    const right = x + label.width / 2 + 2
    const top = y - label.lineHeight / 2 - 2
    const bottom = y + label.lineHeight / 2 + 2
    const keys = []
    for (let column = Math.floor(left / cellSize); column <= Math.floor(right / cellSize); column++) {
      for (let row = Math.floor(top / cellSize); row <= Math.floor(bottom / cellSize); row++) {
        keys.push(`${column},${row}`)
      }
    }

    if (keys.some(key => cells.get(key)?.some(box =>
      left < box.right && right > box.left && top < box.bottom && bottom > box.top))) continue

    const rectangle = { left, right, top, bottom }
    for (const key of keys) {
      const boxes = cells.get(key) ?? []
      boxes.push(rectangle)
      cells.set(key, boxes)
    }
    visible.push(label)
  }
  return visible
}
