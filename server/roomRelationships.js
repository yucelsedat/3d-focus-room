// The map and room screens use the same global disconnect operation.
export async function disconnectRoomPair(tx, id, otherId) {
  const pair = { OR: [{ roomId: id, targetRoomId: otherId }, { roomId: otherId, targetRoomId: id }] }
  const doors = await tx.specialDoor.deleteMany({ where: pair })
  const links = await tx.roomLink.deleteMany({ where: pair })
  const parent = await tx.room.updateMany({
    where: { OR: [{ id: otherId, parentId: id }, { id, parentId: otherId }] },
    data: { parentId: null },
  })
  return { specialDoors: doors.count, roomLinks: links.count, parent: parent.count }
}
