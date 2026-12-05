import { readCityBuildings, removeCityPlacementsForRooms } from './city.js'

async function collectDescendants(tx, rootId) {
  const rooms = await tx.room.findMany({ select: { id: true, parentId: true } })
  const children = new Map()
  for (const room of rooms) {
    const siblings = children.get(room.parentId) ?? []
    siblings.push(room.id)
    children.set(room.parentId, siblings)
  }

  const ids = new Set([rootId])
  const pending = [rootId]
  while (pending.length) {
    for (const childId of children.get(pending.pop()) ?? []) {
      if (ids.has(childId)) continue
      ids.add(childId)
      pending.push(childId)
    }
  }
  return [...ids]
}

export async function deleteRooms(tx, id, { cascade, protectedIds }) {
  if (protectedIds.has(id)) {
    return { status: 400, error: id === 'default' ? 'Varsayılan oda silinemez' : 'Bu oda silinemez.' }
  }
  const room = await tx.room.findUnique({ where: { id }, select: { id: true } })
  if (!room) return { status: 404, error: 'Oda bulunamadı.' }

  const deletedIds = cascade ? await collectDescendants(tx, id) : [id]
  if (deletedIds.some(roomId => protectedIds.has(roomId))) {
    return { status: 400, error: 'Silinecek dalda korunan bir oda var.' }
  }

  const mediaItems = await tx.media.findMany({
    where: { roomId: { in: deletedIds } },
    select: { id: true, roomId: true, type: true, url: true, content: true },
  })
  await removeCityPlacementsForRooms(tx, deletedIds)
  // Children outside the deletion set remain rooms. The Room foreign key clears their parent.
  await tx.room.deleteMany({ where: { id: { in: deletedIds } } })
  const cityBuildings = await readCityBuildings(tx, 'default')
  return { deletedIds, cityBuildings, mediaItems }
}
