import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { connectRoomsByRoad, disconnectCityRoomPair, disconnectRoomsByRoad, pruneCityRoomParents, readGlobalRoomParents, roadBuildOptions, planRoadCut, planRoadCleanupForDeletedRooms, roadCutToken, syncRoadPaths } from './cityRoadConnections.js'
import { planCityRoomLayout } from './cityRoomLayout.js'
import { insertCityDiagramEdges, moveCityBuildings, removeCityBranch } from './cityRoomMove.js'
import { CITY_SIZE, CITY_TYPES, canLinkRoom, chunkAt, tileKey } from '../src/pages/city/model.js'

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

export async function ensureCityTable(prisma) {
  for (const migration of ['20261204000000_add_city_buildings', '20261204000001_add_city_chunks', '20261204000002_add_city_building_rooms', '20261204000003_add_city_room_diagram']) {
    const schema = readFileSync(new URL(`../prisma/migrations/${migration}/migration.sql`, import.meta.url), 'utf8')
    for (const statement of schema.split(';').map(part => part.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(statement)
    }
  }
}

async function readCityBuildings(prisma, id) {
  const buildings = await prisma.$queryRaw`
    WITH coding_rooms AS (
      SELECT DISTINCT "roomId" FROM "Media" WHERE "type" = 'roomsession'
    )
    SELECT building."id", building."x", building."y", building."name",
      CASE WHEN coding_rooms."roomId" IS NOT NULL THEN 'shop' ELSE building."type" END AS "type",
      room."id" AS "roomId", room."name" AS "roomName",
      (SELECT json_group_array(edge."parentId") FROM "CityRoomDiagramEdge" AS edge
        WHERE edge."buildingId" = building."id") AS "diagramParents",
      EXISTS (SELECT 1 FROM "CityRoomDiagramEdge" AS edge
        WHERE edge."buildingId" = building."id" AND edge."shared") AS "diagramShared"
    FROM "CityBuilding" AS building
    LEFT JOIN "CityBuildingRoom" AS link ON link."buildingId" = building."id" AND building."type" IN (${Prisma.join(ROOM_BUILDING_TYPES)})
    LEFT JOIN "Room" AS room ON room."id" = link."roomId"
    LEFT JOIN coding_rooms ON coding_rooms."roomId" = room."id"
    ${id ? Prisma.sql`WHERE building."id" = ${id}` : Prisma.empty}
    ORDER BY building."y", building."x"
  `
  return buildings.map(tile => ({ ...tile, diagramParents: JSON.parse(tile.diagramParents), diagramShared: Boolean(tile.diagramShared) }))
}

export async function syncCityRoomDisconnect(tx, id, otherId) {
  const parents = await disconnectCityRoomPair(tx, id, otherId)
  if (parents.length) await syncRoadPaths(tx, await readCityBuildings(tx), parents)
}

export async function syncCityRoomParent(tx, id, parentId) {
  const parents = await pruneCityRoomParents(tx, id, parentId)
  if (parents.length) await syncRoadPaths(tx, await readCityBuildings(tx), parents)
}

export async function removeCityPlacementsForRooms(tx, roomIds) {
  const rooms = new Set(roomIds)
  const buildings = await readCityBuildings(tx)
  const placements = buildings.filter(tile => rooms.has(tile.roomId))
  if (!placements.length) return null

  const removed = new Set(placements.map(tile => tile.id))
  const globalParents = await readGlobalRoomParents(tx)
  for (const roadId of planRoadCleanupForDeletedRooms(buildings, removed, globalParents)) removed.add(roadId)

  const ids = [...removed]
  for (let offset = 0; offset < ids.length; offset += 200) {
    await tx.$executeRaw`DELETE FROM "CityBuilding" WHERE "id" IN (${Prisma.join(ids.slice(offset, offset + 200))})`
  }

  const parents = buildings.filter(tile => removed.has(tile.id))
    .flatMap(tile => tile.diagramParents).filter(id => !removed.has(id))
  const remaining = await readCityBuildings(tx)
  if (!parents.length) return remaining
  await syncRoadPaths(tx, remaining, parents)
  return readCityBuildings(tx)
}

async function commitRoads(tx, roads, requested, allowExisting = false) {
  const tiles = await readCityBuildings(tx)
  const chunks = await tx.$queryRaw`SELECT "x", "y" FROM "CityChunk"`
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
      .map(road => Prisma.sql`(${road.id}, ${road.x}, ${road.y}, 'road', ${road.name})`)
    await tx.$executeRaw`
      INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name") VALUES ${Prisma.join(values)}
    `
  }
  if (!choice) return {}
  const parents = await connectRoomsByRoad(tx, choice, tiles)
  await syncRoadPaths(tx, await readCityBuildings(tx), parents)
  return { buildings: await readCityBuildings(tx) }
}

export function registerCityRoutes(app, prisma, visibleRooms) {
  app.get('/api/city/chunks', async (_req, res) => {
    const chunks = await prisma.$queryRaw`SELECT "x", "y" FROM "CityChunk" ORDER BY "y", "x"`
    res.json(chunks)
  })

  app.post('/api/city/chunks', async (req, res) => {
    const { x, y } = req.body ?? {}
    if (!isCoordinate(x) || !isCoordinate(y) || !isCoordinate(x * CITY_SIZE) || !isCoordinate(y * CITY_SIZE)) {
      return res.status(400).json({ error: 'Geçersiz bölge konumu.' })
    }
    const [chunk] = await prisma.$queryRaw`
      INSERT INTO "CityChunk" ("x", "y")
      SELECT ${x}, ${y} WHERE EXISTS (
        SELECT 1 FROM "CityChunk"
        WHERE ("x" IN (${x - 1}, ${x + 1}) AND "y" = ${y})
           OR ("y" IN (${y - 1}, ${y + 1}) AND "x" = ${x})
      )
      ON CONFLICT ("x", "y") DO NOTHING
      RETURNING "x", "y"
    `
    if (!chunk) return res.status(409).json({ error: 'Bölge zaten açık veya şehre bitişik değil.' })
    res.status(201).json(chunk)
  })

  app.get('/api/city/buildings', async (_req, res) => {
    res.json(await readCityBuildings(prisma))
  })

  app.post('/api/city/buildings/starter', async (_req, res) => {
    const rows = STARTER.map(([x, y, type, name]) => Prisma.sql`(${randomUUID()}, ${x}, ${y}, ${type}, ${name})`)
    const buildings = await prisma.$queryRaw`
      WITH starter ("id", "x", "y", "type", "name") AS (VALUES ${Prisma.join(rows)})
      INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name")
      SELECT * FROM starter WHERE NOT EXISTS (SELECT 1 FROM "CityBuilding")
      RETURNING "id", "x", "y", "type", "name"
    `
    if (!buildings.length) return res.status(409).json({ error: 'Başlangıç mahallesi yalnızca boş şehre eklenebilir.' })
    res.status(201).json(buildings)
  })

  app.post('/api/city/buildings/from-room', async (req, res) => {
    const { roomId, x, y } = req.body ?? {}
    if (typeof roomId !== 'string' || !roomId || !isCoordinate(x) || !isCoordinate(y)) {
      return res.status(400).json({ error: 'Geçersiz oda veya parsel.' })
    }

    const result = await prisma.$transaction(async tx => {
      const rooms = await tx.room.findMany({
        where: visibleRooms,
        select: { id: true, name: true, parentId: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      })
      const root = rooms.find(room => room.id === roomId)
      if (!root) return { status: 404, error: 'Oda bulunamadı.' }
      const chunks = await tx.$queryRaw`SELECT "x", "y" FROM "CityChunk"`
      const buildings = await tx.$queryRaw`SELECT "id", "x", "y", "type" FROM "CityBuilding"`
      const plan = planCityRoomLayout(root, rooms, { x, y }, chunks, buildings)
      if (!plan) return { status: 409, error: 'Bu oda düzeni seçilen parsele sığmıyor. Başka bir boş parsel seç veya haritayı genişlet.' }

      const placed = plan.map(tile => ({ ...tile, id: tile.existingId ?? randomUUID(), name: tile.name.slice(0, MAX_NAME).trim() }))
      const created = placed.filter(tile => !tile.existingId)
      for (let offset = 0; offset < created.length; offset += 150) {
        const batch = created.slice(offset, offset + 150)
        const entries = batch.map(tile => Prisma.sql`(${tile.id}, ${tile.x}, ${tile.y}, ${tile.type}, ${tile.name})`)
        await tx.$executeRaw`
          INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name") VALUES ${Prisma.join(entries)}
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
      return { buildings: await readCityBuildings(tx) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.status(201).json(result)
  })

  app.post('/api/city/buildings/roads', async (req, res) => {
    const { plots, connection } = req.body ?? {}
    if (!Array.isArray(plots) || !plots.length || plots.length > MAX_ROAD_STROKE ||
      !plots.every(plot => isCoordinate(plot?.x) && isCoordinate(plot?.y))) {
      return res.status(400).json({ error: 'Geçersiz yol güzergâhı.' })
    }
    const unique = new Map(plots.map(({ x, y }) => [tileKey(x, y), { x, y }]))
    const roads = [...unique.values()].map(plot => ({ ...plot, id: randomUUID(), type: 'road', name: CITY_TYPES.road.label }))
    const result = await prisma.$transaction(async tx => {
      const committed = await commitRoads(tx, roads, connection, true)
      if (committed.error) return committed
      return { buildings: committed.buildings ?? await readCityBuildings(tx) }
    })
    if (result.error) return res.status(result.status).json(result)
    res.status(201).json(result)
  })

  app.post('/api/city/buildings', async (req, res) => {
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
        const road = await commitRoads(tx, [building], req.body?.connection)
        if (road.error) return road
        return { building: { ...building, ...road } }
      }
      const [chunk] = await tx.$queryRaw`
        SELECT "x" FROM "CityChunk" WHERE "x" = ${Math.floor(x / CITY_SIZE)} AND "y" = ${Math.floor(y / CITY_SIZE)}
      `
      if (!chunk) return { status: 400, error: 'Bu parsel açık bir bölgede değil.' }
      const [occupied] = await tx.$queryRaw`SELECT "id" FROM "CityBuilding" WHERE "x" = ${x} AND "y" = ${y}`
      if (occupied) return { status: 409, error: 'Bu parsel zaten dolu.' }

      const inserted = await tx.$executeRaw`
        INSERT INTO "CityBuilding" ("id", "x", "y", "type", "name") VALUES (${id}, ${x}, ${y}, ${type}, ${name})
        ON CONFLICT ("x", "y") DO NOTHING
      `
      if (!inserted) return { status: 409, error: 'Bu parsel zaten dolu.' }
      return { building }
    })
    if (result.error) return res.status(result.status).json(result)
    res.status(201).json(result.building)
  })

  app.patch('/api/city/buildings/:id', async (req, res) => {
    const name = cleanName(req.body?.name)
    if (!name || name.length > MAX_NAME) {
      return res.status(400).json({ error: 'Yapı adı 1–60 karakter olmalı.' })
    }
    const { roomId } = req.body
    if (roomId !== undefined && roomId !== null && (typeof roomId !== 'string' || !roomId.trim())) {
      return res.status(400).json({ error: 'Geçersiz oda.' })
    }
    const result = await prisma.$transaction(async tx => {
      if (roomId) {
        const [target] = await tx.$queryRaw`SELECT "type" FROM "CityBuilding" WHERE "id" = ${req.params.id}`
        if (!target) return { status: 404, error: 'Yapı artık mevcut değil.' }
        if (!canLinkRoom(target.type)) return { status: 400, error: 'Yollara ve parklara oda bağlanamaz.' }
        const room = await tx.room.findFirst({ where: { AND: [{ id: roomId }, visibleRooms] }, select: { id: true } })
        if (!room) return { status: 404, error: 'Oda bulunamadı.' }
      }
      const [building] = await tx.$queryRaw`
        UPDATE "CityBuilding" SET "name" = ${name}
        WHERE "id" = ${req.params.id}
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
      const [updated] = await readCityBuildings(tx, building.id)
      return { building: updated }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    const { building } = result
    res.json(building)
  })

  app.patch('/api/city/buildings/:id/location', async (req, res) => {
    const { x, y } = req.body ?? {}
    if (!isCoordinate(x) || !isCoordinate(y)) {
      return res.status(400).json({ error: 'Geçersiz parsel konumu.' })
    }
    const result = await prisma.$transaction(async tx => {
      const move = await moveCityBuildings(tx, req.params.id, x, y, isCoordinate)
      if (move.error) return move
      return { id: req.params.id, x, y, buildings: await readCityBuildings(tx) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.json(result)
  })

  app.patch('/api/city/buildings/:id/rotation', async (req, res) => {
    const turn = req.body?.turn
    if (turn !== 1 && turn !== -1) {
      return res.status(400).json({ error: 'Dönüş yönü geçersiz.' })
    }
    const result = await prisma.$transaction(async tx => {
      const rotated = await moveCityBuildings(tx, req.params.id, null, null, isCoordinate, turn)
      if (rotated.error) return rotated
      return { buildings: await readCityBuildings(tx) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.json(result)
  })

  app.delete('/api/city/buildings/:id/branch', async (req, res) => {
    const result = await prisma.$transaction(async tx => {
      const removed = await removeCityBranch(tx, req.params.id)
      if (removed.error) return removed
      return { buildings: await readCityBuildings(tx) }
    })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.json(result)
  })

  app.delete('/api/city/buildings/:id', async (req, res) => {
    const result = await prisma.$transaction(async tx => {
      const [tile] = await tx.$queryRaw`SELECT "type" FROM "CityBuilding" WHERE "id" = ${req.params.id}`
      if (tile?.type !== 'road') {
        await tx.$executeRaw`DELETE FROM "CityBuilding" WHERE "id" = ${req.params.id}`
        return {}
      }

      const tiles = await readCityBuildings(tx)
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
      await syncRoadPaths(tx, await readCityBuildings(tx), [...roadParents, ...affectedParents])
      return { buildings: await readCityBuildings(tx) }
    })
    if (result.error) return res.status(result.status).json(result)
    if (result.buildings) return res.json(result)
    res.sendStatus(204)
  })
}
