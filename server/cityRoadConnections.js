import { CITY_DIRECTIONS, tileKey } from '../src/pages/city/model.js'
import { disconnectRoomPair } from './roomRelationships.js'
import { insertCityDiagramEdges } from './cityRoomMove.js'

function adjacent(tile) {
  return CITY_DIRECTIONS.map(({ dx, dy }) => tileKey(tile.x + dx, tile.y + dy))
}

function roadNetwork(tiles) {
  const roads = new Map(tiles.filter(tile => tile.type === 'road').map(tile => [tileKey(tile.x, tile.y), tile]))
  const components = new Map()
  for (const [key, road] of roads) {
    if (components.has(key)) continue
    const queue = [road]
    components.set(key, key)
    for (let index = 0; index < queue.length; index++) {
      for (const next of adjacent(queue[index])) {
        if (!roads.has(next) || components.has(next)) continue
        components.set(next, key)
        queue.push(roads.get(next))
      }
    }
  }

  const rooms = new Map(tiles.filter(tile => tile.roomId).map(tile => [tile.id, tile]))
  const entrances = new Map()
  for (const tile of rooms.values()) {
    entrances.set(tile.id, new Set(adjacent(tile).map(key => components.get(key)).filter(Boolean)))
  }
  return { roads, components, rooms, entrances }
}

function connected(network, left, right) {
  return [...network.entrances.get(left)].some(component => network.entrances.get(right).has(component))
}

function allowsParent(network, parentId, childId) {
  const pending = [parentId]
  const seen = new Set()
  while (pending.length) {
    const id = pending.pop()
    if (id === childId) return false
    if (seen.has(id)) continue
    seen.add(id)
    pending.push(...(network.rooms.get(id)?.diagramParents ?? []))
  }
  return true
}

function roomOption(tile) {
  return { id: tile.id, roomId: tile.roomId, name: tile.name, x: tile.x, y: tile.y }
}

function allowsGlobalParent(parents, parentId, childId) {
  const seen = new Set()
  for (let id = parentId; id; id = parents.get(id)) {
    if (id === childId || seen.has(id)) return false
    seen.add(id)
  }
  return true
}

export async function readGlobalRoomParents(tx) {
  const rooms = await tx.room.findMany({ select: { id: true, parentId: true } })
  return new Map(rooms.map(room => [room.id, room.parentId]))
}

export function roadBuildOptions(tiles, roads, parents) {
  const additions = Array.isArray(roads) ? roads : [roads]
  const before = roadNetwork(tiles)
  const after = roadNetwork([...tiles, ...additions])
  const components = new Set(additions.map(road => after.components.get(tileKey(road.x, road.y))))
  const pairs = new Map()

  for (const component of components) {
    const nearby = [...after.rooms.values()].filter(room => after.entrances.get(room.id).has(component))
    if (nearby.length < 2 || [...before.entrances.get(nearby[0].id)]
      .some(previous => nearby.every(room => before.entrances.get(room.id).has(previous)))) continue

    for (let index = 0; index < nearby.length; index++) {
      const left = nearby[index]
      for (const right of nearby.slice(index + 1)) {
        if (left.roomId === right.roomId || connected(before, left.id, right.id) ||
          left.diagramParents.includes(right.id) || right.diagramParents.includes(left.id)) continue
        const key = JSON.stringify([left.id, right.id].sort())
        if (pairs.has(key)) continue
        const directions = [[left, right], [right, left]].filter(([parent, child]) =>
          allowsParent(after, parent.id, child.id) && allowsGlobalParent(parents, parent.roomId, child.roomId))
        if (!directions.length) continue
        pairs.set(key, {
          rooms: [roomOption(left), roomOption(right)],
          choices: directions.map(([parent, child]) => ({
            parentId: parent.id, childId: child.id, previousParentRoomId: parents.get(child.roomId) ?? null,
            replacingParent: child.diagramParents.length > 0 ||
              Boolean(parents.get(child.roomId) && parents.get(child.roomId) !== parent.roomId),
          })),
        })
      }
    }
  }
  return [...pairs.values()]
}

export function planRoadCut(tiles, roadId, parents) {
  const before = roadNetwork(tiles)
  const after = roadNetwork(tiles.filter(tile => tile.id !== roadId))
  const byRoom = new Map()
  for (const tile of before.rooms.values()) {
    const instances = byRoom.get(tile.roomId) ?? []
    instances.push(tile.id)
    byRoom.set(tile.roomId, instances)
  }

  const connections = new Map()
  const candidates = new Set()
  for (const child of before.rooms.values()) {
    const parentIds = new Set([...child.diagramParents, ...(byRoom.get(parents.get(child.roomId)) ?? [])])
    for (const parentId of parentIds) {
      const parent = before.rooms.get(parentId)
      if (!parent || parent.roomId === child.roomId) continue
      if (connected(before, parentId, child.id) && !connected(after, parentId, child.id)) {
        const key = JSON.stringify([parent.roomId, child.roomId].sort())
        connections.set(key, { parent: roomOption(parent), child: roomOption(child) })
        for (const id of existingRoadPath(before, parent, child)) candidates.add(id)
      }
    }
  }
  const retained = roadsServingOtherRooms(after, candidates)
  const roadIds = [roadId, ...[...candidates].filter(id => id !== roadId && !retained.has(id))]
  return { connections: [...connections.values()], roadIds }
}

export const roadCutToken = ({ connections, roadIds }, parents) => JSON.stringify({
  connections: connections.map(({ parent, child }) => [
    parent.roomId, child.roomId, parents.get(parent.roomId), parents.get(child.roomId),
  ]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])),
  roadIds: [...roadIds].sort(),
})

function roadsServingOtherRooms(network, candidates) {
  const affected = new Map()
  for (const [key, road] of network.roads) {
    if (candidates.has(road.id)) affected.set(network.components.get(key), [])
  }

  for (const room of network.rooms.values()) {
    for (const component of network.entrances.get(room.id)) affected.get(component)?.push(room)
  }

  const retained = new Set()
  for (const [component, rooms] of affected) {
    const [anchor, ...others] = rooms
    for (const room of others) {
      for (const id of existingRoadPath(network, anchor, room, component)) retained.add(id)
    }
  }
  return retained
}

export function planRoadCleanupForDeletedRooms(tiles, removed, parents) {
  const before = roadNetwork(tiles)
  const byRoom = new Map()
  for (const tile of before.rooms.values()) {
    const instances = byRoom.get(tile.roomId) ?? []
    instances.push(tile.id)
    byRoom.set(tile.roomId, instances)
  }

  const ownedRoads = new Set(tiles.filter(tile => tile.type === 'road' && !tile.diagramShared && tile.diagramParents.length).map(tile => tile.id))
  const candidates = new Set(tiles.filter(tile =>
    tile.type === 'road' && !tile.diagramShared && tile.diagramParents.length &&
      tile.diagramParents.every(id => removed.has(id))).map(tile => tile.id))

  for (const child of before.rooms.values()) {
    const parentIds = new Set([...child.diagramParents, ...(byRoom.get(parents.get(child.roomId)) ?? [])])
    for (const parentId of parentIds) {
      const parent = before.rooms.get(parentId)
      if (!parent || (!removed.has(parentId) && !removed.has(child.id))) continue
      if (!connected(before, parentId, child.id)) continue
      for (const id of existingRoadPath(before, parent, child)) {
        if (ownedRoads.has(id)) candidates.add(id)
      }
    }
  }

  if (!candidates.size) return []
  const remaining = roadNetwork(tiles.filter(tile => !removed.has(tile.id)))
  const retained = roadsServingOtherRooms(remaining, candidates)
  return [...candidates].filter(id => !retained.has(id))
}

function existingRoadPath(network, parent, child, component) {
  const destination = new Set(adjacent(child))
  const previous = new Map()
  const queue = []
  for (const key of adjacent(parent)) {
    if (!network.roads.has(key) || (component && network.components.get(key) !== component)) continue
    previous.set(key, null)
    queue.push(key)
  }
  for (let index = 0; index < queue.length; index++) {
    const key = queue[index]
    if (destination.has(key)) {
      const path = []
      for (let step = key; step !== null; step = previous.get(step)) path.push(network.roads.get(step).id)
      return path
    }
    for (const next of adjacent(network.roads.get(key))) {
      if (!network.roads.has(next) || previous.has(next)) continue
      previous.set(next, key)
      queue.push(next)
    }
  }
  return []
}

export async function pruneCityRoomParents(tx, childRoomId, parentRoomId, keepPlacementId = null) {
  const edges = await tx.$queryRaw`
    SELECT edge."parentId", edge."buildingId" FROM "CityRoomDiagramEdge" AS edge
    JOIN "CityBuildingRoom" AS child ON child."buildingId" = edge."buildingId"
    WHERE child."roomId" = ${childRoomId}
      AND (edge."buildingId" = ${keepPlacementId} OR NOT EXISTS (
        SELECT 1 FROM "CityBuildingRoom" AS parent
        WHERE parent."buildingId" = edge."parentId" AND parent."roomId" = ${parentRoomId}
      ))
  `
  for (const edge of edges) {
    await tx.$executeRaw`
      DELETE FROM "CityRoomDiagramEdge" WHERE "parentId" = ${edge.parentId} AND "buildingId" = ${edge.buildingId}
    `
  }
  return edges.map(edge => edge.parentId)
}

export async function connectRoomsByRoad(tx, { parentId, childId }, tiles) {
  const parent = tiles.find(tile => tile.id === parentId)
  const child = tiles.find(tile => tile.id === childId)
  await tx.room.update({ where: { id: child.roomId }, data: { parentId: parent.roomId }, select: { id: true } })
  const previous = await pruneCityRoomParents(tx, child.roomId, parent.roomId, childId)
  await insertCityDiagramEdges(tx, [{ parentId, buildingId: childId, shared: true }])
  return [parentId, ...previous]
}

export async function disconnectCityRoomPair(tx, leftId, rightId) {
  const edges = await tx.$queryRaw`
    SELECT edge."parentId", edge."buildingId" FROM "CityRoomDiagramEdge" AS edge
    JOIN "CityBuildingRoom" AS parent ON parent."buildingId" = edge."parentId"
    JOIN "CityBuildingRoom" AS child ON child."buildingId" = edge."buildingId"
    WHERE (parent."roomId" = ${leftId} AND child."roomId" = ${rightId})
       OR (parent."roomId" = ${rightId} AND child."roomId" = ${leftId})
  `
  for (const edge of edges) {
    await tx.$executeRaw`
      DELETE FROM "CityRoomDiagramEdge" WHERE "parentId" = ${edge.parentId} AND "buildingId" = ${edge.buildingId}
    `
  }
  return edges.map(edge => edge.parentId)
}

export async function disconnectRoomsByRoad(tx, connections) {
  const affectedParents = []
  for (const { parent, child } of connections) {
    await disconnectRoomPair(tx, parent.roomId, child.roomId)
    affectedParents.push(...await disconnectCityRoomPair(tx, parent.roomId, child.roomId))
  }
  return affectedParents
}

export async function syncRoadPaths(tx, tiles, parentIds, { removeOrphans = true } = {}) {
  const network = roadNetwork(tiles)
  const potentiallyOrphaned = new Set()
  for (const parentId of new Set(parentIds)) {
    const parent = network.rooms.get(parentId)
    if (!parent) continue
    const oldRoads = new Map(tiles.filter(tile => tile.type === 'road' && tile.diagramParents.includes(parentId))
      .map(tile => [tile.id, tile]))
    const children = [...network.rooms.values()].filter(tile => tile.diagramParents.includes(parentId))
    const paths = new Set(children.flatMap(child => existingRoadPath(network, parent, child)))
    for (const [roadId, road] of oldRoads) {
      if (!paths.has(roadId)) {
        if (removeOrphans && !road.diagramShared) potentiallyOrphaned.add(roadId)
        await tx.$executeRaw`
          DELETE FROM "CityRoomDiagramEdge" WHERE "parentId" = ${parentId} AND "buildingId" = ${roadId}
        `
      }
    }
    await insertCityDiagramEdges(tx, [...paths].filter(id => !oldRoads.has(id))
      .map(buildingId => ({ parentId, buildingId, shared: true })))
  }
  for (const roadId of potentiallyOrphaned) {
    await tx.$executeRaw`
      DELETE FROM "CityBuilding" WHERE "id" = ${roadId} AND "type" = 'road'
        AND NOT EXISTS (SELECT 1 FROM "CityRoomDiagramEdge" WHERE "buildingId" = ${roadId})
    `
  }
}
