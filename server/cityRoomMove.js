import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { CITY_TYPES, chunkAt, tileKey } from '../src/pages/city/model.js'
import { planParentRoads } from '../src/pages/city/parentRoads.js'
import { matchCityRoomLayout } from './cityRoomLayout.js'
import { roomBuildingTypes } from './cityRoomTypes.js'

export async function insertCityDiagramEdges(tx, edges) {
  for (let offset = 0; offset < edges.length; offset += 200) {
    const rows = edges.slice(offset, offset + 200)
      .map(edge => Prisma.sql`(${edge.parentId}, ${edge.buildingId}, ${edge.shared})`)
    await tx.$executeRaw`
      INSERT INTO "CityRoomDiagramEdge" ("parentId", "buildingId", "shared") VALUES ${Prisma.join(rows)}
      ON CONFLICT ("parentId", "buildingId") DO NOTHING
    `
  }
}

export async function restoreCityRoomDiagrams(prisma, visibleRooms) {
  await prisma.$transaction(async tx => {
    const buildings = await tx.$queryRaw`
      SELECT building.*, link."roomId" FROM "CityBuilding" AS building
      LEFT JOIN "CityBuildingRoom" AS link ON link."buildingId" = building."id"
    `
    const edges = await tx.$queryRaw`SELECT * FROM "CityRoomDiagramEdge"`
    const known = new Set(edges.flatMap(edge => [edge.parentId, edge.buildingId]))
    const candidates = buildings.filter(tile => tile.roomId && !known.has(tile.id))
    if (!candidates.length) return

    const rooms = await tx.room.findMany({
      where: visibleRooms, select: { id: true, name: true, parentId: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    })
    const byId = new Map(rooms.map(room => [room.id, room]))
    const occupied = new Map(buildings.map(tile => [tileKey(tile.x, tile.y), tile]))
    const plans = candidates.flatMap(tile => {
      if (!byId.has(tile.roomId) || !rooms.some(room => room.parentId === tile.roomId)) return []
      const plan = matchCityRoomLayout(byId.get(tile.roomId), rooms, tile, occupied)
      return plan ? [plan] : []
    }).sort((a, b) => b.length - a.length)

    const recovered = []
    for (const plan of plans) {
      const roomTiles = plan.filter(tile => tile.roomId)
      if (roomTiles.some(tile => known.has(tile.building.id))) continue
      const roomBuildings = new Map(roomTiles.map(tile => [tile.roomId, tile.building.id]))
      for (const tile of plan) {
        if (tile.parentRoomId) {
          recovered.push({
            parentId: roomBuildings.get(tile.parentRoomId),
            buildingId: tile.building.id,
            shared: tile.type === 'road' && (known.has(tile.building.id) || tile.building.name !== CITY_TYPES.road.label),
          })
        }
        known.add(tile.building.id)
      }
    }
    await insertCityDiagramEdges(tx, recovered)
  })
}

export async function updateCityRoomBuildingTypes(prisma) {
  await prisma.$transaction(async tx => {
    const tiles = await tx.$queryRaw`
      SELECT building."id", building."type", incoming."parentId"
      FROM "CityBuilding" AS building
      JOIN "CityBuildingRoom" AS link ON link."buildingId" = building."id"
      LEFT JOIN "CityRoomDiagramEdge" AS incoming ON incoming."buildingId" = building."id" AND NOT incoming."shared"
      WHERE incoming."parentId" IS NOT NULL OR EXISTS (
        SELECT 1 FROM "CityRoomDiagramEdge" AS outgoing WHERE outgoing."parentId" = building."id" AND NOT outgoing."shared"
      )
    `
    const types = roomBuildingTypes(tiles)
    for (const tile of tiles) {
      const type = types.get(tile.id)
      if (type && type !== tile.type) {
        await tx.$executeRaw`UPDATE "CityBuilding" SET "type" = ${type} WHERE "id" = ${tile.id}`
      }
    }
  })
}

async function readCityBranch(tx, id) {
  const edges = await tx.$queryRaw`SELECT * FROM "CityRoomDiagramEdge"`
  const byParent = new Map()
  const byBuilding = new Map()
  for (const edge of edges) {
    const children = byParent.get(edge.parentId) ?? []
    children.push(edge)
    byParent.set(edge.parentId, children)
    const parents = byBuilding.get(edge.buildingId) ?? []
    parents.push(edge)
    byBuilding.set(edge.buildingId, parents)
  }

  const members = new Set([id])
  const subgroupEdges = []
  const pending = [id]
  while (pending.length) {
    for (const edge of byParent.get(pending.pop()) ?? []) {
      subgroupEdges.push(edge)
      if (!members.has(edge.buildingId)) {
        members.add(edge.buildingId)
        pending.push(edge.buildingId)
      }
    }
  }
  return { members, subgroupEdges, byParent, byBuilding }
}

export async function removeCityBranch(tx, id) {
  const tiles = await tx.$queryRaw`SELECT "id", "type" FROM "CityBuilding"`
  const byId = new Map(tiles.map(tile => [tile.id, tile]))
  if (!byId.has(id)) return { status: 404, error: 'Yapı artık mevcut değil.' }

  const { members, byBuilding } = await readCityBranch(tx, id)
  const remove = [...members].filter(memberId => {
    if (memberId === id || byId.get(memberId).type !== 'road') return true
    // A borrowed road, or a road serving another branch, still belongs on the map.
    return byBuilding.get(memberId).every(edge => !edge.shared && members.has(edge.parentId))
  })
  for (let offset = 0; offset < remove.length; offset += 200) {
    await tx.$executeRaw`
      DELETE FROM "CityBuilding" WHERE "id" IN (${Prisma.join(remove.slice(offset, offset + 200))})
    `
  }
  return {}
}

export async function moveCityBuildings(tx, id, x, y, isCoordinate, turn = 0) {
  const tiles = await tx.$queryRaw`SELECT * FROM "CityBuilding"`
  const byId = new Map(tiles.map(tile => [tile.id, tile]))
  const source = byId.get(id)
  if (!source) return { status: 404, error: 'Yapı artık mevcut değil.' }
  if (turn && source.type === 'road') return { status: 400, error: 'Yol yönünü komşu parseller belirler.' }
  const targetX = x ?? source.x
  const targetY = y ?? source.y
  const dx = targetX - source.x
  const dy = targetY - source.y
  if (!dx && !dy && !turn) return { moved: [] }

  const { members: moving, subgroupEdges, byParent, byBuilding } = await readCityBranch(tx, id)

  // A road borrowed from the map or shared with another branch stays at its old site.
  const copiedRoads = new Set(subgroupEdges
    .filter(edge => byId.get(edge.buildingId).type === 'road' && (edge.shared ||
      byBuilding.get(edge.buildingId).some(other => !moving.has(other.parentId))))
    .map(edge => edge.buildingId))
  const parents = source.type === 'road' ? [] : (byBuilding.get(id) ?? []).map(edge => edge.parentId)
  const parentRoadEdges = parents.flatMap(parentId =>
    (byParent.get(parentId) ?? []).filter(edge => byId.get(edge.buildingId).type === 'road'))
  const parentIds = new Set(parents)
  const ownedParentRoads = new Set(parentRoadEdges.filter(edge => !edge.shared &&
    byBuilding.get(edge.buildingId).every(other => parentIds.has(other.parentId))).map(edge => edge.buildingId))

  const chunks = await tx.$queryRaw`SELECT "x", "y" FROM "CityChunk"`
  const regions = new Set(chunks.map(tile => tileKey(tile.x, tile.y)))
  const occupied = new Map(tiles.map(tile => [tileKey(tile.x, tile.y), tile]))
  const moved = []
  const copied = new Map()

  for (const memberId of moving) {
    const member = byId.get(memberId)
    const relativeX = member.x - source.x
    const relativeY = member.y - source.y
    const x = targetX + (turn ? -turn * relativeY : relativeX)
    const y = targetY + (turn ? turn * relativeX : relativeY)
    const destination = occupied.get(tileKey(x, y))
    const blocked = destination && !ownedParentRoads.has(destination.id) &&
      (!moving.has(destination.id) || copiedRoads.has(destination.id))
    if (!isCoordinate(x) || !isCoordinate(y) || !regions.has(chunkAt(x, y)) ||
      (blocked && !(copiedRoads.has(memberId) && destination.type === 'road'))) {
      return { status: 409, error: 'Yapının ve alt odalarının sığacağı boş bir alan seç.' }
    }
    if (copiedRoads.has(memberId)) {
      copied.set(memberId, blocked
        ? { id: destination.id, shared: true }
        : { id: randomUUID(), x, y, shared: false })
    } else {
      moved.push({ id: memberId, x, y })
    }
  }

  const destinationBoard = new Map(occupied)
  for (const tile of moved) {
    const original = byId.get(tile.id)
    destinationBoard.delete(tileKey(original.x, original.y))
  }
  for (const tile of moved) destinationBoard.set(tileKey(tile.x, tile.y), { ...byId.get(tile.id), ...tile })
  for (const road of copied.values()) {
    if (!road.shared) destinationBoard.set(tileKey(road.x, road.y), { ...road, type: 'road' })
  }

  const positions = new Map(moved.map(tile => [tile.id, tile]))
  const parentPaths = []
  const newRoads = []
  const keptRoads = new Set()

  for (const parentId of parents) {
    const children = (byParent.get(parentId) ?? []).map(edge => byId.get(edge.buildingId))
      .filter(tile => tile.type !== 'road').map(tile => positions.get(tile.id) ?? tile)
    const path = planParentRoads(byId.get(parentId), children, regions, destinationBoard)
    if (!path) return { status: 409, error: 'Bu konumdan üst odaya yol açılamıyor.' }

    const previousRoads = new Map(parentRoadEdges.filter(edge => edge.parentId === parentId)
      .map(edge => [edge.buildingId, edge.shared]))
    for (const point of path) {
      const key = tileKey(point.x, point.y)
      let road = destinationBoard.get(key)
      const shared = road ? (previousRoads.get(road.id) ?? true) : false
      if (!road) {
        road = { ...point, id: randomUUID(), type: 'road' }
        destinationBoard.set(key, road)
        newRoads.push(road)
      }
      keptRoads.add(road.id)
      parentPaths.push({ parentId, buildingId: road.id, shared })
    }
  }

  for (const edge of parentRoadEdges) {
    await tx.$executeRaw`
      DELETE FROM "CityRoomDiagramEdge" WHERE "parentId" = ${edge.parentId} AND "buildingId" = ${edge.buildingId}
    `
  }
  for (const roadId of ownedParentRoads) {
    if (!keptRoads.has(roadId)) {
      await tx.$executeRaw`DELETE FROM "CityBuilding" WHERE "id" = ${roadId}`
    }
  }

  if (turn) {
    // Move changing tiles outside the public coordinate range before writing overlapping rotations.
    const staging = moved.filter(tile => tile.x !== byId.get(tile.id).x || tile.y !== byId.get(tile.id).y)
    for (const [index, tile] of staging.entries()) {
      await tx.$executeRaw`UPDATE "CityBuilding" SET "x" = 2147483648, "y" = ${index} WHERE "id" = ${tile.id}`
    }
  } else {
    // Release unique coordinates from the leading edge when a translation overlaps itself.
    moved.sort(dx ? (a, b) => Math.sign(dx) * (b.x - a.x) : (a, b) => Math.sign(dy) * (b.y - a.y))
  }
  for (const tile of moved) {
    await tx.$executeRaw`UPDATE "CityBuilding" SET "x" = ${tile.x}, "y" = ${tile.y} WHERE "id" = ${tile.id}`
  }
  const roadsToInsert = [...newRoads, ...[...copied.values()].filter(road => !road.shared)]
  for (const road of roadsToInsert) {
    await tx.$executeRaw`
      INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name")
      VALUES (${road.id}, ${road.x}, ${road.y}, 'road', ${CITY_TYPES.road.label})
    `
  }
  await insertCityDiagramEdges(tx, parentPaths)
  const rewired = subgroupEdges.flatMap(edge => {
    const road = copied.get(edge.buildingId)
    return road && road.id !== edge.buildingId ? [{ edge, road }] : []
  })
  for (const { edge } of rewired) {
    await tx.$executeRaw`
      DELETE FROM "CityRoomDiagramEdge" WHERE "parentId" = ${edge.parentId} AND "buildingId" = ${edge.buildingId}
    `
  }
  await insertCityDiagramEdges(tx, rewired.map(({ edge, road }) => ({
    parentId: edge.parentId, buildingId: road.id, shared: road.shared,
  })))
  return { moved }
}
