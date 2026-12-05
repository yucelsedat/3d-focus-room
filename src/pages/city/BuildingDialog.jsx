import { useEffect, useRef, useState } from 'react'
import { Text } from '@astryxdesign/core/Text'
import { CITY_TYPES } from './model.js'

import { useCityRooms } from './useCityRooms.js'

export default function BuildingDialog({ building, busy, onClose, onSave, onRemove, onDeleteRoom, onEnter }) {
  const dialog = useRef(null)
  const { rooms, error: roomError } = useCityRooms()
  const [draftName, setDraftName] = useState(null)
  const name = draftName ?? building.name
  const [roomId, setRoomId] = useState(building.roomId ?? '')
  const [saveError, setSaveError] = useState('')
  const [deleteScope, setDeleteScope] = useState(null)

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  const linkedRoom = rooms?.find(room => room.id === roomId)

  async function submit(event) {
    event.preventDefault()
    const enter = event.nativeEvent.submitter?.value === 'enter'
    const room = linkedRoom
    if (enter && !room) return

    setSaveError('')
    try {
      const settings = rooms ? { name: name.trim(), roomId: room?.id ?? null } : { name: name.trim() }
      await onSave(building.id, settings)
      if (enter) onEnter(room)
      else onClose()
    } catch (error) {
      setSaveError(error.message)
    }
  }

  async function remove() {
    setSaveError('')
    try {
      await onRemove(building.id)
      onClose()
    } catch (error) {
      setSaveError(error.message)
    }
  }

  const confirmDelete = deleteScope !== null
  const canDelete = Boolean(building.roomId && building.roomId !== 'default')

  function cancelDelete() {
    setDeleteScope(null)
    setSaveError('')
  }

  async function deleteRoom(event) {
    event.preventDefault()
    if (!canDelete || busy) return
    setSaveError('')
    try {
      await onDeleteRoom(building.roomId, deleteScope === 'branch')
      onClose()
    } catch (error) {
      setSaveError(error.message)
    }
  }

  return (
    <dialog className="city-building-dialog" ref={dialog} aria-labelledby="city-building-title"
      onCancel={event => {
        event.preventDefault()
        if (busy) return
        if (confirmDelete) cancelDelete()
        else onClose()
      }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
      {confirmDelete ? (
        <form onSubmit={deleteRoom}>
          <header>
            <h2 id="city-building-title">{deleteScope === 'branch' ? 'Kökleriyle birlikte sil' : 'Odayı sil'}</h2>
          </header>
          <p className="city-room-delete-note">
            {deleteScope === 'branch'
              ? `“${building.roomName ?? building.name}” ve tüm alt odaları, içerikleriyle birlikte Focus Room’dan kalıcı olarak silinecek.`
              : `“${building.roomName ?? building.name}” ve içeriği Focus Room’dan kalıcı olarak silinecek. Alt odalar korunacak.`}
          </p>
          {building.parentRoomName && <Text className="city-placement-note">Üst oda · {building.parentRoomName}</Text>}
          {building.peerRooms?.length > 0 && (
            <Text className="city-placement-note">Bağlantı kapıları · {building.peerRooms.join(', ')}</Text>
          )}
          {saveError && <p className="city-dialog-error" role="alert">{saveError}</p>}
          <footer>
            <button type="button" autoFocus disabled={busy} onClick={cancelDelete}>Vazgeç</button>
            <button className="city-dialog-remove" type="submit" disabled={busy}>Silmeyi onayla</button>
          </footer>
        </form>
      ) : (
        <form onSubmit={submit}>
          <header>
            <h2 id="city-building-title">{CITY_TYPES[building.type].label}</h2>
            <button type="button" disabled={busy} aria-label="Yapı penceresini kapat" onClick={onClose}>✕</button>
          </header>

          <label>Yapı adı
            <input name="name" required maxLength={60} value={name} onChange={event => setDraftName(event.target.value)} disabled={busy} />
          </label>
          <label>Oda bağla
            <select value={linkedRoom?.id ?? ''} disabled={busy || !rooms} onChange={event => setRoomId(event.target.value)}>
              <option value="">{rooms ? 'Oda seçilmedi' : roomError || 'Odalar yükleniyor…'}</option>
              {rooms?.map(room => <option value={room.id} key={room.id}>{room.name}</option>)}
            </select>
          </label>
          {building.parentRoomName && <Text className="city-placement-note">Üst oda · {building.parentRoomName}</Text>}
          {building.peerRooms?.length > 0 && (
            <Text className="city-placement-note">Bağlantı kapıları · {building.peerRooms.join(', ')}</Text>
          )}
          {saveError && <p className="city-dialog-error" role="alert">{saveError}</p>}
          <p className="city-placement-note">Haritadan kaldırma, bu yapı ve alt odalarının City yerleşimini kaldırır. Odalar ve içerikleri korunur.</p>
          <footer>
            <button className="city-dialog-remove" type="button" disabled={busy} onClick={remove}>Haritadan kaldır</button>
            <button type="submit" disabled={busy}>Kaydet</button>
            <button type="submit" value="enter" disabled={busy || !linkedRoom}>Gir</button>
          </footer>
          {building.roomId && (
            <div className="city-room-delete-actions">
              <button type="button" className="city-dialog-remove" disabled={busy || !canDelete}
                onClick={() => { setSaveError(''); setDeleteScope('room') }}>Odayı sil</button>
              <button type="button" className="city-dialog-remove" disabled={busy || !canDelete}
                onClick={() => { setSaveError(''); setDeleteScope('branch') }}>Kökleriyle birlikte sil</button>
            </div>
          )}
        </form>
      )}
    </dialog>
  )
}
