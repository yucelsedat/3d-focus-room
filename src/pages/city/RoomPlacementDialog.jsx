import { Button } from '@astryxdesign/core/Button'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Theme } from '@astryxdesign/core/theme'
import { matchaTheme } from '@astryxdesign/theme-matcha/built'
import { useEffect, useRef, useState } from 'react'
import { useCityRooms } from './useCityRooms.js'

export default function RoomPlacementDialog({ selectedRoom, onClose, onChoose }) {
  const dialog = useRef(null)
  const { rooms, error } = useCityRooms()
  const draft = selectedRoom && !selectedRoom.id ? selectedRoom : null
  const [creating, setCreating] = useState(Boolean(draft))
  const [name, setName] = useState(draft?.name ?? '')
  const [roomId, setRoomId] = useState(selectedRoom?.id ?? '')
  const room = rooms?.find(item => item.id === roomId)
  const trimmedName = name.trim()
  const nameTooLong = trimmedName.length > 60
  const canChoose = creating ? Boolean(trimmedName) && !nameTooLong : Boolean(room)

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  function submit(event) {
    event.preventDefault()
    if (canChoose) onChoose(creating ? { name: trimmedName } : room)
  }

  return (
    <dialog className="city-building-dialog" ref={dialog} aria-labelledby="city-placement-title"
      onCancel={event => { event.preventDefault(); onClose() }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
      <form onSubmit={submit}>
        <header>
          <h2 id="city-placement-title">Oda ekle</h2>
          <button type="button" aria-label="Oda seçimini kapat" onClick={onClose}>✕</button>
        </header>
        <VStack className="city-map-menu" gap={2}>
          <Theme theme={matchaTheme} mode="dark">
            <HStack gap={1} wrap="wrap">
              <Button size="sm" label="Kayıtlı oda" variant={creating ? 'ghost' : 'secondary'}
                aria-pressed={!creating} onClick={() => setCreating(false)} />
              <Button size="sm" label="Yeni oda" variant={creating ? 'secondary' : 'ghost'}
                aria-pressed={creating} onClick={() => setCreating(true)} />
            </HStack>
            {creating && (
              <VStack gap={2} paddingBlockStart={2}>
                <TextInput label="Oda adı" value={name} onChange={setName} hasAutoFocus
                  status={nameTooLong ? { type: 'error', message: 'Oda adı en fazla 60 karakter olabilir.' } : undefined} />
                <Text className="city-placement-note">Oda, boş parseli seçtiğinde bu haritada oluşturulur.</Text>
              </VStack>
            )}
          </Theme>
        </VStack>
        {!creating && (
          <label>Oda
            <select value={room?.id ?? ''} disabled={!rooms?.length} onChange={event => setRoomId(event.target.value)}>
              <option value="">{error || (rooms ? rooms.length ? 'Bir oda seç' : 'Kayıtlı oda yok' : 'Odalar yükleniyor…')}</option>
              {rooms?.map(item => (
                <option value={item.id} key={item.id}>{item.parent ? `${item.parent.name} / ` : ''}{item.name}</option>
              ))}
            </select>
          </label>
        )}
        {!creating && room?.children?.length > 0 && <p className="city-placement-note">Alt odaları ve yolları da yerleştirilecek.</p>}
        <footer className="city-map-menu">
          <Theme theme={matchaTheme} mode="dark">
            <Button type="submit" variant="primary" label="Haritada yer seç" isDisabled={!canChoose} />
          </Theme>
        </footer>
      </form>
    </dialog>
  )
}
