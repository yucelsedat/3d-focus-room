import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { connectRoomsByRoad, disconnectCityRoomPair, disconnectRoomsByRoad, pruneCityRoomParents, readGlobalRoomParents, roadBuildOptions, planRoadCut, planRoadCleanupForDeletedRooms, roadCutToken, syncRoadPaths } from './cityRoadConnections.js'
import { planCityRoomLayout } from './cityRoomLayout.js'
import { roomBuildingTypes } from './cityRoomTypes.js'
import { insertCityDiagramEdges, moveCityBuildings, removeCityBranch } from './cityRoomMove.js'
import { CITY_SIZE, CITY_TYPES, canLinkRoom, chunkAt, tileKey } from '../src/pages/city/model.js'

import { planParentRoads } from '../src/pages/city/parentRoads.js'
import { buildingsInArea, planAreaMove } from '../src/pages/city/areaSelection.js'
import { defaultFloorTexture } from '../src/utils/roomConfig.js'
import { MAX_ROAD_STROKE } from '../src/pages/city/roadStroke.js'

const MAX_NAME = 60
const ROOM_BUILDING_TYPES = Object.keys(CITY_TYPES).filter(canLinkRoom)
const isCoordinate = value => Number.isSafeInteger(value) && Math.abs(value) <= 2_147_483_647
const cleanName = value => typeof value === 'string' ? value.trim() : ''

const STARTER = [
  ...Array.from({ length: 10 }, (_, i) => [i + 1, 5, 'road', 'Çınar Caddesi']),
  ...[2, 3, 4, 6, 7, 8, 9].map(y => [6, y, 'road', 'Sahil Yolu']),
  [2, 4, 'house', 'Çınar Evi'], [3, 4, 'house', 'Kiremit Ev'],
  [4, 6, 'shop', 'Mahalle Fırını'], [5, 4, 'tower', 'Çınar Apartmanı'],
  [5, 6, 'park', 'Çınar Parkı'], [5, 8, 'house', 'Bahçe Evi'],
  [7, 3, 'office', 'Cam Kule'], [7, 4, 'shop', 'Köşe Kahvesi'],
  [7, 6, 'tower', 'Sahil Apartmanı'], [8, 4, 'tower', 'Güneş Apartmanı'],
  [8, 6, 'park', 'Sahil Parkı'], [9, 4, 'house', 'Defne Evi'],
  [9, 6, 'shop', 'Sahil Marketi'], [10, 6, 'office', 'Sahil Ofisleri'],
]

export async function readCityBuildings(prisma, mapId, id) {
  const buildings = await prisma.$queryRaw`
    WITH coding_rooms AS (
      SELECT DISTINCT "roomId" FROM "Media" WHERE "type" = 'roomsession'
    )
    SELECT building."id", building."x", building."y", building."name",
      building."type", coding_rooms."roomId" IS NOT NULL AS "isCodingRoom",
      room."id" AS "roomId", room."name" AS "roomName",
      room."parentId" AS "parentRoomId", parent."name" AS "parentRoomName",
      (SELECT json_group_array(peer."name") FROM "Room" AS peer WHERE peer."id" IN (
        SELECT "targetRoomId" FROM "RoomLink" WHERE "roomId" = room."id"
        UNION
        SELECT "roomId" FROM "RoomLink" WHERE "targetRoomId" = room."id"
      )) AS "peerRooms",
      (SELECT json_group_array(edge."parentId") FROM "CityRoomDiagramEdge" AS edge
        WHERE edge."buildingId" = building."id") AS "diagramParents",
      EXISTS (SELECT 1 FROM "CityRoomDiagramEdge" AS edge
        WHERE edge."buildingId" = building."id" AND edge."shared") AS "diagramShared"
    FROM "CityBuilding" AS building
    LEFT JOIN "CityBuildingRoom" AS link ON link."buildingId" = building."id" AND building."type" IN (${Prisma.join(ROOM_BUILDING_TYPES)})
    LEFT JOIN "Room" AS room ON room."id" = link."roomId"
    LEFT JOIN "Room" AS parent ON parent."id" = room."parentId"
    LEFT JOIN coding_rooms ON coding_rooms."roomId" = room."id"
    WHERE building."mapId" = ${mapId}
    ${id ? Prisma.sql`AND building."id" = ${id}` : Prisma.empty}
    ORDER BY building."y", building."x"
  `
  // The room tree is shared by every map, even where part of a branch is unplaced.
  const roomTypes = buildings.some(tile => tile.roomId)
    ? roomBuildingTypes(await prisma.room.findMany({
      where: { roomType: { not: 'canvas-page' } },
      select: { id: true, parentId: true },
    }))
    : new Map()
  return buildings.map(({ isCodingRoom, ...tile }) => ({
    ...tile,
    type: isCodingRoom ? 'shop' : (roomTypes.get(tile.roomId) ?? tile.type),
    peerRooms: JSON.parse(tile.peerRooms),
    diagramParents: JSON.parse(tile.diagramParents),
    diagramShared: Boolean(tile.diagramShared),
  }))
}

async function syncMapRoadPaths(tx, parents) {
  if (!parents.length) return
  const maps = await tx.$queryRaw`SELECT "id" FROM "CityMap"`
  for (const { id } of maps) await syncRoadPaths(tx, await readCityBuildings(tx, id), parents)
}

export async function syncCityRoomDisconnect(tx, id, otherId) {
  await syncMapRoadPaths(tx, await disconnectCityRoomPair(tx, id, otherId))
}

const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

function nearestPlacement(placements, anchor) {
  return Array.from(placements).reduce((best, tile) =>
    !best || distance(tile, anchor) < distance(best, anchor) ? tile : best, null)
}

async function placeRoom(tx, mapId, room, anchor, occupied, open) {
  const origin = anchor ?? { x: Math.floor(CITY_SIZE / 2), y: Math.floor(CITY_SIZE / 2) }
  let plot = null
  let score = Infinity
  for (const chunk of open.values()) {
    for (let dy = 0; dy < CITY_SIZE; dy++) {
      for (let dx = 0; dx < CITY_SIZE; dx++) {
        const candidate = { x: chunk.x * CITY_SIZE + dx, y: chunk.y * CITY_SIZE + dy }
        const steps = distance(candidate, origin)
        const rank = anchor && steps === 1 ? 3 : steps
        if (rank >= score || !isCoordinate(candidate.x) || !isCoordinate(candidate.y) ||
          occupied.has(tileKey(candidate.x, candidate.y))) continue
        plot = candidate
        score = rank
      }
    }
  }
  if (!plot) {
    const frontier = new Map()
    for (const chunk of open.values()) {
      for (const neighbor of [
        { x: chunk.x + 1, y: chunk.y }, { x: chunk.x - 1, y: chunk.y },
        { x: chunk.x, y: chunk.y + 1 }, { x: chunk.x, y: chunk.y - 1 },
      ]) {
        const key = tileKey(neighbor.x, neighbor.y)
        if (!open.has(key) && isCoordinate(neighbor.x * CITY_SIZE) && isCoordinate(neighbor.y * CITY_SIZE) &&
          isCoordinate(neighbor.x * CITY_SIZE + CITY_SIZE - 1) && isCoordinate(neighbor.y * CITY_SIZE + CITY_SIZE - 1)) {
          frontier.set(key, neighbor)
        }
      }
    }
    const chunk = nearestPlacement(frontier.values(), {
      x: Math.floor(origin.x / CITY_SIZE), y: Math.floor(origin.y / CITY_SIZE),
    })
    if (!chunk) throw new Error('Haritada oda için yeni bölge açılamadı.')
    await tx.$executeRaw`INSERT INTO "CityChunk" ("mapId", "x", "y") VALUES (${mapId}, ${chunk.x}, ${chunk.y})`
    open.set(tileKey(chunk.x, chunk.y), chunk)
    plot = {
      x: Math.max(chunk.x * CITY_SIZE, Math.min(origin.x, (chunk.x + 1) * CITY_SIZE - 1)),
      y: Math.max(chunk.y * CITY_SIZE, Math.min(origin.y, (chunk.y + 1) * CITY_SIZE - 1)),
    }
  }

  const id = randomUUID()
  const name = room.name.slice(0, MAX_NAME).trim()
  await tx.$executeRaw`
    INSERT INTO "CityBuilding" ("id", "mapId", "x", "y", "type", "name")
    VALUES (${id}, ${mapId}, ${plot.x}, ${plot.y}, 'house', ${name})
  `
  await tx.$executeRaw`INSERT INTO "CityBuildingRoom" ("buildingId", "roomId") VALUES (${id}, ${room.id})`
  const tile = { ...plot, id, roomId: room.id, type: 'house', diagramParents: [] }
  occupied.set(tileKey(tile.x, tile.y), tile)
  return tile
}

async function addParentRoad(tx, mapId, parent, child, occupied, open) {
  const path = distance(parent, child) > 1 ? planParentRoads(parent, [child], open, occupied) : null
  const edges = [{ parentId: parent.id, buildingId: child.id, shared: true }]
  for (const { x, y } of path ?? []) {
    const key = tileKey(x, y)
    let road = occupied.get(key)
    const shared = Boolean(road)
    if (!road) {
      road = { id: randomUUID(), x, y, type: 'road' }
      await tx.$executeRaw`
        INSERT INTO "CityBuilding" ("id", "mapId", "x", "y", "type", "name")
        VALUES (${road.id}, ${mapId}, ${x}, ${y}, 'road', ${CITY_TYPES.road.label})
      `
      occupied.set(key, road)
    }
    edges.push({ parentId: parent.id, buildingId: road.id, shared })
  }
  await insertCityDiagramEdges(tx, edges)
}

async function placeRoomDescendants(tx, mapId, root, rooms, occupied, open) {
  const childrenByParent = new Map()
  for (const room of rooms) {
    const children = childrenByParent.get(room.parentId) ?? []
    children.push(room)
    childrenByParent.set(room.parentId, children)
  }

  const placements = new Map()
  for (const tile of occupied.values()) {
    if (!tile.roomId) continue
    const matches = placements.get(tile.roomId) ?? []
    matches.push(tile)
    placements.set(tile.roomId, matches)
  }
  const queue = [root]
  const visited = new Set([root.roomId])
  for (let index = 0; index < queue.length; index++) {
    const parent = queue[index]
    for (const room of childrenByParent.get(parent.roomId) ?? []) {
      if (visited.has(room.id)) continue
      visited.add(room.id)
      const child = nearestPlacement(placements.get(room.id) ?? [], parent) ??
        await placeRoom(tx, mapId, room, parent, occupied, open)
      if (!child.diagramParents.length) await addParentRoad(tx, mapId, parent, child, occupied, open)
      queue.push(child)
    }
  }
}

export async function syncCityRoomParent(tx, id, parentId, { create = false, nearRoomId = null } = {}) {
  const previousParents = await pruneCityRoomParents(tx, id, parentId)
  await syncMapRoadPaths(tx, previousParents)
  if (!parentId && !create) return

  const room = await tx.room.findUnique({ where: { id }, select: { id: true, name: true, roomType: true } })
  const parent = parentId && await tx.room.findUnique({ where: { id: parentId }, select: { id: true, name: true, roomType: true } })
  if (!room || room.roomType === 'canvas-page' || parent?.roomType === 'canvas-page') return

  let maps = await tx.$queryRaw`
    SELECT DISTINCT building."mapId" AS "id" FROM "CityBuildingRoom" AS link
    JOIN "CityBuilding" AS building ON building."id" = link."buildingId"
    WHERE link."roomId" IN (${id}, ${parentId ?? nearRoomId})
  `
  if (!maps.length) {
    maps = await tx.$queryRaw`
      SELECT "id" FROM "CityMap" ORDER BY ("id" = 'default') DESC, "createdAt", "id" LIMIT 1
    `
  }
  let descendants
  for (const { id: mapId } of maps) {
    const tiles = await readCityBuildings(tx, mapId)
    const chunks = await tx.$queryRaw`SELECT "x", "y" FROM "CityChunk" WHERE "mapId" = ${mapId} ORDER BY "y", "x"`
    const open = new Map(chunks.map(chunk => [tileKey(chunk.x, chunk.y), chunk]))
    const occupied = new Map(tiles.map(tile => [tileKey(tile.x, tile.y), tile]))
    const parents = parent ? tiles.filter(tile => tile.roomId === parent.id) : []
    const children = tiles.filter(tile => tile.roomId === room.id)
    if (parent && !parents.length) parents.push(await placeRoom(tx, mapId, parent, children[0], occupied, open))
    if (!children.length) {
      const anchor = parents[0] ?? tiles.find(tile => nearRoomId && tile.roomId === nearRoomId)
      const root = await placeRoom(tx, mapId, room, anchor, occupied, open)
      children.push(root)
      if (!create) {
        descendants ??= await tx.$queryRaw`
          WITH RECURSIVE branch("id", "name", "parentId") AS (
            SELECT "id", "name", "parentId" FROM "Room" WHERE "id" = ${room.id}
            UNION
            SELECT child."id", child."name", child."parentId" FROM "Room" AS child
            JOIN branch ON child."parentId" = branch."id"
            WHERE child."roomType" != 'canvas-page'
          )
          SELECT * FROM branch WHERE "id" != ${room.id} ORDER BY "name", "id"
        `
        await placeRoomDescendants(tx, mapId, root, descendants, occupied, open)
      }
    }
    if (!parent) continue
    const parentIds = new Set(parents.map(tile => tile.id))
    for (const child of children) {
      if (child.diagramParents.some(parentId => parentIds.has(parentId))) continue
      await addParentRoad(tx, mapId, nearestPlacement(parents, child), child, occupied, open)
    }
  }
}

async function reconcileBuildingRoom(tx, mapId, id) {
  const tiles = await readCityBuildings(tx, mapId)
  const building = tiles.find(tile => tile.id === id)
  const attachedRoads = tiles.filter(tile => tile.type === 'road' &&
    tile.diagramParents.includes(id) && !tile.diagramShared)
  await tx.$executeRaw`
    DELETE FROM "CityRoomDiagramEdge" WHERE "parentId" = ${id} OR "buildingId" = ${id}
  `
  for (const road of attachedRoads) {
    await tx.$executeRaw`
      DELETE FROM "CityBuilding" WHERE "id" = ${road.id}
        AND NOT EXISTS (SELECT 1 FROM "CityRoomDiagramEdge" WHERE "buildingId" = ${road.id})
    `
  }
  await syncRoadPaths(tx, await readCityBuildings(tx, mapId), building.diagramParents)
  if (!building.roomId) return
  const parent = nearestPlacement(tiles.filter(tile => tile.roomId && tile.roomId === building.parentRoomId), building)
  const children = tiles.filter(tile => tile.parentRoomId === building.roomId &&
    !tile.diagramParents.some(parentId => parentId !== id))
  const edges = children.map(tile => ({ parentId: id, buildingId: tile.id, shared: true }))
  if (parent) edges.push({ parentId: parent.id, buildingId: id, shared: true })
  await insertCityDiagramEdges(tx, edges)
  await syncRoadPaths(tx, await readCityBuildings(tx, mapId), [id, ...(parent ? [parent.id] : [])])
}

export async function syncCityRoomName(tx, id, previous, name) {
  await tx.$executeRaw`
    UPDATE "CityBuilding" SET "name" = ${name.slice(0, MAX_NAME).trim()}
    WHERE "name" = ${previous.slice(0, MAX_NAME).trim()}
      AND "id" IN (SELECT "buildingId" FROM "CityBuildingRoom" WHERE "roomId" = ${id})
  `
}

export async function removeCityPlacementsForRooms(tx, roomIds) {
  const maps = await tx.$queryRaw`SELECT "id" FROM "CityMap"`
  for (const { id } of maps) await removeMapPlacementsForRooms(tx, id, roomIds)
}

async function removeMapPlacementsForRooms(tx, mapId, roomIds) {
  const rooms = new Set(roomIds)
  const buildings = await readCityBuildings(tx, mapId)
  const placements = buildings.filter(tile => rooms.has(tile.roomId))
  if (!placements.length) return

  const removed = new Set(placements.map(tile => tile.id))
  const globalParents = await readGlobalRoomParents(tx)
  for (const roadId of planRoadCleanupForDeletedRooms(buildings, removed, globalParents)) removed.add(roadId)

  const ids = [...removed]
  for (let offset = 0; offset < ids.length; offset += 200) {
    await tx.$executeRaw`DELETE FROM "CityBuilding" WHERE "id" IN (${Prisma.join(ids.slice(offset, offset + 200))})`
  }

  const parents = buildings.filter(tile => removed.has(tile.id))
    .flatMap(tile => tile.diagramParents).filter(id => !removed.has(id))
  if (parents.length) await syncRoadPaths(tx, await readCityBuildings(tx, mapId), parents)
}

async function commitRoads(tx, mapId, roads, requested, allowExisting = false) {
  const tiles = await readCityBuildings(tx, mapId)
  const chunks = await tx.$queryRaw`SELECT "x", "y" FROM "CityChunk" WHERE "mapId" = ${mapId}`
  const open = new Set(chunks.map(({ x, y }) => tileKey(x, y)))
  const occupied = new Map(tiles.map(tile => [tileKey(tile.x, tile.y), tile]))
  const additions = []
  for (const road of roads) {
    if (!open.has(chunkAt(road.x, road.y))) return { status: 400, error: 'Bu parsel açık bir bölgede değil.' }
    const current = occupied.get(tileKey(road.x, road.y))
    if (current?.type === 'road' && allowExisting) continue
    if (current) return { status: 409, error: 'Güzergâhtaki bir parsel zaten dolu.' }
    additions.push(road)
  }

  const pairs = additions.length ? roadBuildOptions(tiles, additions, await readGlobalRoomParents(tx)) : []
  const choice = pairs.flatMap(pair => pair.choices).find(item =>
    item.parentId === requested?.parentId && item.childId === requested?.childId &&
    item.replacingParent === requested?.replacingParent && item.previousParentRoomId === requested?.previousParentRoomId)
  if (!choice && pairs.length) return {
    status: 409, error: 'Yolun bağladığı odalar için bir üst oda seç.', action: 'connect-road', pairs,
  }
  if (requested && !choice) return { status: 409, error: 'Yol bağlantısı değişti. Güzergâhı yeniden çiz.' }

  for (let offset = 0; offset < additions.length; offset += 150) {
    const values = additions.slice(offset, offset + 150)
      .map(road => Prisma.sql`(${road.id}, ${road.x}, ${road.y}, 'road', ${road.name}, ${mapId})`)
    await tx.$executeRaw`
      INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name", "mapId") VALUES ${Prisma.join(values)}
    `
  }
  if (!choice) return {}
  const parents = await connectRoomsByRoad(tx, choice, tiles)
  await syncMapRoadPaths(tx, parents)
  const child = tiles.find(tile => tile.id === choice.childId)
  const parent = tiles.find(tile => tile.id === choice.parentId)
  await syncCityRoomParent(tx, child.roomId, parent.roomId)
  return { buildings: await readCityBuildings(tx, mapId) }
}

export function registerCityRoutes(app, prisma, visibleRooms) {
  app.get('/api/city/maps', async (_req, res) => {
    const maps = await prisma.$queryRaw`
      SELECT "id", "name" FROM "CityMap" ORDER BY ("id" = 'default') DESC, "createdAt", "id"
    `
    res.json(maps)
  })

  app.post('/api/city/maps', async (req, res) => {
    const name = cleanName(req.body?.name)
    if (!name || name.length > MAX_NAME) {
      return res.status(400).json({ error: 'Harita adı 1–60 karakter olmalı.' })
    }
    const id = randomUUID()
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO "CityMap" ("id", "name") VALUES (${id}, ${name})`
      await tx.$executeRaw`INSERT INTO "CityChunk" ("mapId", "x", "y") VALUES (${id}, 0, 0)`
    })
    res.status(201).json({ id, name })
  })

  app.delete('/api/city/maps/:id', async (req, res) => {
    const { id } = req.params
    const removed = await prisma.$transaction(async tx => {
      const [map] = await tx.$queryRaw`SELECT "id" FROM "CityMap" WHERE "id" = ${id}`
      if (!map) return { status: 404, error: 'Harita bulunamadı.' }
      const [other] = await tx.$queryRaw`SELECT "id" FROM "CityMap" WHERE "id" != ${id} LIMIT 1`
      if (!other) return { status: 409, error: 'Son harita silinemez.' }
      await tx.$executeRaw`DELETE FROM "CityMap" WHERE "id" = ${id}`
      return {}
    })
    if (removed.error) return res.status(removed.status).json(removed)
    res.status(204).end()
  })

  app.use(['/api/city/chunks', '/api/city/buildings'], async (req, res, next) => {
    const mapId = req.query.mapId
    if (mapId !== undefined && typeof mapId !== 'string') return res.status(400).json({ error: 'Geçersiz harita.' })
    const [map] = await prisma.$queryRaw`
      SELECT "id" FROM "CityMap" WHERE ${mapId ?? null} IS NULL OR "id" = ${mapId ?? null}
      ORDER BY ("id" = 'default') DESC, "createdAt", "id" LIMIT 1
    `
    if (!map) return res.status(404).json({ error: 'Harita bulunamadı.' })
    res.locals.mapId = map.id
    next()
  })

  app.get('/api/city/chunks', async (_req, res) => {
    const { mapId } = res.locals
    const chunks = await prisma.$queryRaw`SELECT "x", "y" FROM "CityChunk" WHERE "mapId" = ${mapId} ORDER BY "y", "x"`
    res.json(chunks)
  })

  app.post('/api/city/chunks', async (req, res) => {
    const { mapId } = res.locals
    const { x, y } = req.body ?? {}
    if (!isCoordinate(x) || !isCoordinate(y) || !isCoordinate(x * CITY_SIZE) || !isCoordinate(y * CITY_SIZE)) {
      return res.status(400).json({ error: 'Geçersiz bölge konumu.' })
    }
    const [chunk] = await prisma.$queryRaw`
      INSERT INTO "CityChunk" ("mapId", "x", "y")
      SELECT ${mapId}, ${x}, ${y} WHERE EXISTS (
        SELECT 1 FROM "CityChunk"
        WHERE "mapId" = ${mapId} AND (("x" IN (${x - 1}, ${x + 1}) AND "y" = ${y})
           OR ("y" IN (${y - 1}, ${y + 1}) AND "x" = ${x}))
      )
      ON CONFLICT ("mapId", "x", "y") DO NOTHING
      RETURNING "x", "y"
    `
    if (!chunk) return res.status(409).json({ error: 'Bölge zaten açık veya şehre bitişik değil.' })
    res.status(201).json(chunk)
  })

  app.get('/api/city/buildings', async (_req, res) => {
    const { mapId } = res.locals
    res.json(await prisma.$transaction(tx => readCityBuildings(tx, mapId)))
  })

  app.post('/api/city/buildings/starter', async (_req, res) => {
    const { mapId } = res.locals
    const rows = STARTER.map(([x, y, type, name]) => Prisma.sql`(${randomUUID()}, ${x}, ${y}, ${type}, ${name})`)
    const buildings = await prisma.$queryRaw`
      WITH starter ("id", "x", "y", "type", "name") AS (VALUES ${Prisma.join(rows)})
      INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name", "mapId")
      SELECT *, ${mapId} FROM starter WHERE EXISTS (SELECT 1 FROM "CityMap" WHERE "id" = ${mapId})
        AND NOT EXISTS (SELECT 1 FROM "CityBuilding" WHERE "mapId" = ${mapId})
      RETURNING "id", "x", "y", "type", "name"
    `
    if (!buildings.length) return res.status(409).json({ error: 'Başlangıç mahallesi yalnızca boş şehre eklenebilir.' })
    res.status(201).json(buildings)
  })

  app.post('/api/city/buildings/area', async (req, res) => {
    const { mapId } = res.locals
    const { action, area, selection, target } = req.body ?? {}
    const validArea = area && [area.minX, area.minY, area.maxX, area.maxY].every(isCoordinate) &&
      area.minX <= area.maxX && area.minY <= area.maxY
    if (!validArea || !['move', 'clear'].includes(action) || !Array.isArray(selection) || !selection.length ||
      !selection.every(tile => typeof tile?.id === 'string' && isCoordinate(tile.x) && isCoordinate(tile.y)) ||
      (action === 'move' && (!isCoordinate(target?.x) || !isCoordinate(target?.y)))) {
      return res.status(400).json({ error: 'Geçersiz alan seçimi.' })
    }

    const result = await prisma.$transaction(async tx => {
      const tiles = await readCityBuildings(tx, mapId)
      const selected = buildingsInArea(tiles, area)
      const expected = new Map(selection.map(tile => [tile.id, tileKey(tile.x, tile.y)]))
      if (selected.length !== selection.length || selected.some(tile => expected.get(tile.id) !== tileKey(tile.x, tile.y))) {
        return { status: 409, error: 'Alandaki yapılar değişti. Alanı yeniden seç.' }
      }

      if (action === 'clear') {
        for (let offset = 0; offset < selected.length; offset += 200) {
          const ids = selected.slice(offset, offset + 200).map(tile => tile.id)
          await tx.$executeRaw`DELETE FROM "CityBuilding" WHERE "mapId" = ${mapId} AND "id" IN (${Prisma.join(ids)})`
        }
      } else {
        const dx = target.x - area.minX
        const dy = target.y - area.minY
        if (!dx && !dy) return { buildings: tiles }
        const chunks = await tx.$queryRaw`SELECT "x", "y" FROM "CityChunk" WHERE "mapId" = ${mapId}`
        const open = new Set(chunks.map(tile => tileKey(tile.x, tile.y)))
        const occupied = new Map(tiles.map(tile => [tileKey(tile.x, tile.y), tile]))
        const { destinations, blocked } = planAreaMove(occupied, selected, open, dx, dy)
        if (blocked || destinations.some(tile => !isCoordinate(tile.x) || !isCoordinate(tile.y))) {
          return { status: 409, error: 'Hedef parseller açık ve boş olmalı.' }
        }

        // Write leading tiles first so overlapping translations free each destination in order.
        destinations.sort(dx ? (a, b) => Math.sign(dx) * (b.x - a.x) : (a, b) => Math.sign(dy) * (b.y - a.y))
        for (const tile of destinations) {
          await tx.$executeRaw`UPDATE "CityBuilding" SET "x" = ${tile.x}, "y" = ${tile.y} WHERE "id" = ${tile.id}`
        }
      }

      const updated = await readCityBuildings(tx, mapId)
      const owners = updated.flatMap(tile => tile.diagramParents)
      await syncRoadPaths(tx, updated, owners, { removeOrphans: false })
      return { buildings: await readCityBuildings(tx, mapId) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    return res.json(result)
  })

  app.post('/api/city/buildings/from-room', async (req, res) => {
    const { mapId } = res.locals
    const { roomId, newRoomName, x, y } = req.body ?? {}
    const creating = newRoomName !== undefined
    const name = cleanName(newRoomName)
    const validRoom = creating ? roomId === undefined && name && name.length <= MAX_NAME : typeof roomId === 'string' && roomId
    if (!validRoom || !isCoordinate(x) || !isCoordinate(y)) {
      return res.status(400).json({ error: 'Geçersiz oda veya parsel.' })
    }

    const result = await prisma.$transaction(async tx => {
      const draft = creating ? { id: `room-${randomUUID()}`, name, parentId: null } : null
      const rooms = draft ? [draft] : await tx.room.findMany({
        where: visibleRooms,
        select: { id: true, name: true, parentId: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      })
      const root = draft ?? rooms.find(room => room.id === roomId)
      if (!root) return { status: 404, error: 'Oda bulunamadı.' }
      const chunks = await tx.$queryRaw`SELECT "x", "y" FROM "CityChunk" WHERE "mapId" = ${mapId}`
      const buildings = await tx.$queryRaw`SELECT "id", "x", "y", "type" FROM "CityBuilding" WHERE "mapId" = ${mapId}`
      const plan = planCityRoomLayout(root, rooms, { x, y }, chunks, buildings)
      if (!plan) return { status: 409, error: 'Bu oda düzeni seçilen parsele sığmıyor. Başka bir boş parsel seç veya haritayı genişlet.' }

      if (draft) {
        await tx.room.create({ data: draft })
        await tx.floor.create({ data: { roomId: draft.id, texture: defaultFloorTexture('room') } })
      }

      const placed = plan.map(tile => ({ ...tile, id: tile.existingId ?? randomUUID(), name: tile.name.slice(0, MAX_NAME).trim() }))
      const created = placed.filter(tile => !tile.existingId)
      for (let offset = 0; offset < created.length; offset += 150) {
        const batch = created.slice(offset, offset + 150)
        const entries = batch.map(tile => Prisma.sql`(${tile.id}, ${tile.x}, ${tile.y}, ${tile.type}, ${tile.name}, ${mapId})`)
        await tx.$executeRaw`
          INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name", "mapId") VALUES ${Prisma.join(entries)}
        `
        const links = batch.filter(tile => tile.roomId).map(tile => Prisma.sql`(${tile.id}, ${tile.roomId})`)
        if (links.length) {
          await tx.$executeRaw`
            INSERT INTO "CityBuildingRoom" ("buildingId", "roomId") VALUES ${Prisma.join(links)}
          `
        }
      }
      const roomIds = new Map(placed.filter(tile => tile.roomId).map(tile => [tile.roomId, tile.id]))
      await insertCityDiagramEdges(tx, placed.filter(tile => tile.parentRoomId).map(tile => ({
        parentId: roomIds.get(tile.parentRoomId),
        buildingId: tile.id,
        shared: Boolean(tile.existingId),
      })))
      return { buildings: await readCityBuildings(tx, mapId) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.status(201).json(result)
  })

  app.post('/api/city/buildings/roads', async (req, res) => {
    const { mapId } = res.locals
    const { plots, connection } = req.body ?? {}
    if (!Array.isArray(plots) || !plots.length || plots.length > MAX_ROAD_STROKE ||
      !plots.every(plot => isCoordinate(plot?.x) && isCoordinate(plot?.y))) {
      return res.status(400).json({ error: 'Geçersiz yol güzergâhı.' })
    }
    const unique = new Map(plots.map(({ x, y }) => [tileKey(x, y), { x, y }]))
    const roads = [...unique.values()].map(plot => ({ ...plot, id: randomUUID(), type: 'road', name: CITY_TYPES.road.label }))
    const result = await prisma.$transaction(async tx => {
      const committed = await commitRoads(tx, mapId, roads, connection, true)
      if (committed.error) return committed
      return { buildings: committed.buildings ?? await readCityBuildings(tx, mapId) }
    })
    if (result.error) return res.status(result.status).json(result)
    res.status(201).json(result)
  })

  app.post('/api/city/buildings', async (req, res) => {
    const { mapId } = res.locals
    const { x, y, type, name: inputName } = req.body ?? {}
    if (!isCoordinate(x) || !isCoordinate(y) || typeof type !== 'string' || !Object.hasOwn(CITY_TYPES, type)) {
      return res.status(400).json({ error: 'Geçersiz yapı türü veya konum.' })
    }
    const name = inputName === undefined ? CITY_TYPES[type].label : cleanName(inputName)
    if (!name || name.length > MAX_NAME) {
      return res.status(400).json({ error: 'Yapı adı 1–60 karakter olmalı.' })
    }
    const id = randomUUID()
    const building = { id, x, y, type, name }
    const result = await prisma.$transaction(async tx => {
      if (type === 'road') {
        const road = await commitRoads(tx, mapId, [building], req.body?.connection)
        if (road.error) return road
        return { building: { ...building, ...road } }
      }
      const [chunk] = await tx.$queryRaw`
        SELECT "x" FROM "CityChunk" WHERE "mapId" = ${mapId} AND "x" = ${Math.floor(x / CITY_SIZE)} AND "y" = ${Math.floor(y / CITY_SIZE)}
      `
      if (!chunk) return { status: 400, error: 'Bu parsel açık bir bölgede değil.' }
      const [occupied] = await tx.$queryRaw`SELECT "id" FROM "CityBuilding" WHERE "mapId" = ${mapId} AND "x" = ${x} AND "y" = ${y}`
      if (occupied) return { status: 409, error: 'Bu parsel zaten dolu.' }

      const inserted = await tx.$executeRaw`
        INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name", "mapId") VALUES (${id}, ${x}, ${y}, ${type}, ${name}, ${mapId})
        ON CONFLICT ("mapId", "x", "y") DO NOTHING
      `
      if (!inserted) return { status: 409, error: 'Bu parsel zaten dolu.' }
      return { building }
    })
    if (result.error) return res.status(result.status).json(result)
    res.status(201).json(result.building)
  })

  app.patch('/api/city/buildings/:id', async (req, res) => {
    const { mapId } = res.locals
    const name = cleanName(req.body?.name)
    if (!name || name.length > MAX_NAME) {
      return res.status(400).json({ error: 'Yapı adı 1–60 karakter olmalı.' })
    }
    const { roomId } = req.body
    if (roomId !== undefined && roomId !== null && (typeof roomId !== 'string' || !roomId.trim())) {
      return res.status(400).json({ error: 'Geçersiz oda.' })
    }
    const result = await prisma.$transaction(async tx => {
      const [previous] = await readCityBuildings(tx, mapId, req.params.id)
      if (!previous) return { status: 404, error: 'Yapı artık mevcut değil.' }
      if (roomId) {
        if (!canLinkRoom(previous.type)) return { status: 400, error: 'Yollara ve parklara oda bağlanamaz.' }
        const room = await tx.room.findFirst({ where: { AND: [{ id: roomId }, visibleRooms] }, select: { id: true } })
        if (!room) return { status: 404, error: 'Oda bulunamadı.' }
      }
      const [building] = await tx.$queryRaw`
        UPDATE "CityBuilding" SET "name" = ${name}
        WHERE "mapId" = ${mapId} AND "id" = ${req.params.id}
        RETURNING "id", "x", "y", "type", "name"
      `
      if (!building) return { status: 404, error: 'Yapı artık mevcut değil.' }
      if (roomId === null) {
        await tx.$executeRaw`DELETE FROM "CityBuildingRoom" WHERE "buildingId" = ${building.id}`
      } else if (roomId !== undefined) {
        await tx.$executeRaw`
          INSERT INTO "CityBuildingRoom" ("buildingId", "roomId") VALUES (${building.id}, ${roomId})
          ON CONFLICT ("buildingId") DO UPDATE SET "roomId" = excluded."roomId"
        `
      }
      if (roomId !== undefined && roomId !== previous.roomId) await reconcileBuildingRoom(tx, mapId, building.id)
      const [updated] = await readCityBuildings(tx, mapId, building.id)
      return { building: updated }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    const { building } = result
    res.json(building)
  })

  app.patch('/api/city/buildings/:id/location', async (req, res) => {
    const { mapId } = res.locals
    const { x, y } = req.body ?? {}
    if (!isCoordinate(x) || !isCoordinate(y)) {
      return res.status(400).json({ error: 'Geçersiz parsel konumu.' })
    }
    const result = await prisma.$transaction(async tx => {
      const move = await moveCityBuildings(tx, mapId, req.params.id, x, y, isCoordinate)
      if (move.error) return move
      return { id: req.params.id, x, y, buildings: await readCityBuildings(tx, mapId) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.json(result)
  })

  app.patch('/api/city/buildings/:id/rotation', async (req, res) => {
    const { mapId } = res.locals
    const turn = req.body?.turn
    if (turn !== 1 && turn !== -1) {
      return res.status(400).json({ error: 'Dönüş yönü geçersiz.' })
    }
    const result = await prisma.$transaction(async tx => {
      const rotated = await moveCityBuildings(tx, mapId, req.params.id, null, null, isCoordinate, turn)
      if (rotated.error) return rotated
      return { buildings: await readCityBuildings(tx, mapId) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.json(result)
  })

  app.delete('/api/city/buildings/:id/branch', async (req, res) => {
    const { mapId } = res.locals
    const result = await prisma.$transaction(async tx => {
      const removed = await removeCityBranch(tx, mapId, req.params.id)
      if (removed.error) return removed
      return { buildings: await readCityBuildings(tx, mapId) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.json(result)
  })

  app.delete('/api/city/buildings/:id', async (req, res) => {
    const { mapId } = res.locals
    const result = await prisma.$transaction(async tx => {
      const [tile] = await tx.$queryRaw`SELECT "type" FROM "CityBuilding" WHERE "mapId" = ${mapId} AND "id" = ${req.params.id}`
      if (tile?.type !== 'road') {
        await tx.$executeRaw`DELETE FROM "CityBuilding" WHERE "mapId" = ${mapId} AND "id" = ${req.params.id}`
        return {}
      }

      const tiles = await readCityBuildings(tx, mapId)
      const parents = await readGlobalRoomParents(tx)
      const cut = planRoadCut(tiles, req.params.id, parents)
      const { connections, roadIds } = cut
      const token = roadCutToken(cut, parents)
      if (connections.length && req.body?.connectionToken !== token) return {
        status: 409, error: 'Bu yol oda bağlantılarını kesecek.', action: 'cut-road', connections, roadCount: roadIds.length, token,
      }
      if (req.body?.connectionToken && req.body.connectionToken !== token) {
        return { status: 409, error: 'Yol bağlantıları değişti. Yolu yeniden seç.' }
      }

      const removed = new Set(roadIds)
      const roadParents = tiles.filter(item => removed.has(item.id)).flatMap(item => item.diagramParents)
      const affectedParents = await disconnectRoomsByRoad(tx, connections)
      for (let offset = 0; offset < roadIds.length; offset += 200) {
        await tx.$executeRaw`
          DELETE FROM "CityBuilding" WHERE "type" = 'road' AND "id" IN (${Prisma.join(roadIds.slice(offset, offset + 200))})
        `
      }
      await syncMapRoadPaths(tx, [...roadParents, ...affectedParents])
      return { buildings: await readCityBuildings(tx, mapId) }
    })
    if (result.error) return res.status(result.status).json(result)
    if (result.buildings) return res.json(result)
    res.sendStatus(204)
  })
}
