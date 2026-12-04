import { useEffect, useRef, useState } from 'react'
import { useCityRooms } from './useCityRooms.js'

export default function RoomPlacementDialog({ selectedRoom, onClose, onChoose }) {
  const dialog = useRef(null)
  const { rooms, error } = useCityRooms()
  const [roomId, setRoomId] = useState(selectedRoom?.id ?? '')
  const room = rooms?.find(item => item.id === roomId)

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  return (
    <dialog className="city-building-dialog" ref={dialog} aria-labelledby="city-placement-title"
      onCancel={event => { event.preventDefault(); onClose() }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
      <form onSubmit={event => {
        event.preventDefault()
        if (room) onChoose(room)
      }}>
        <header>
          <h2 id="city-placement-title">Oda ekle</h2>
          <button type="button" aria-label="Oda seçimini kapat" onClick={onClose}>✕</button>
        </header>
        <label>Oda
          <select value={room?.id ?? ''} disabled={!rooms?.length} onChange={event => setRoomId(event.target.value)}>
            <option value="">{error || (rooms ? rooms.length ? 'Bir oda seç' : 'Kayıtlı oda yok' : 'Odalar yükleniyor…')}</option>
            {rooms?.map(item => (
              <option value={item.id} key={item.id}>{item.parent ? `${item.parent.name} / ` : ''}{item.name}</option>
            ))}
          </select>
        </label>
        {room?.children?.length > 0 && <p className="city-placement-note">Alt odaları ve yolları da yerleştirilecek.</p>}
        <footer>
          <button type="submit" disabled={!room}>Haritada yer seç</button>
        </footer>
      </form>
    </dialog>
  )
}
