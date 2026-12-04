import { useEffect, useRef, useState } from 'react'

function location(room) {
  return `${room.name} (${room.x + 1}, ${room.y + 1})`
}

export default function RoadConnectionDialog({ prompt, busy, onClose, onConfirm }) {
  const dialog = useRef(null)
  const [pairIndex, setPairIndex] = useState(0)
  const [parentId, setParentId] = useState('')
  const isCut = prompt.action === 'cut-road'
  const pair = prompt.pairs?.[pairIndex]
  const choice = pair?.choices.find(item => item.parentId === parentId)
  const roomName = id => pair.rooms.find(room => room.id === id).name

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  return (
    <dialog className="city-building-dialog" ref={dialog} aria-labelledby="city-road-dialog-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <form onSubmit={event => {
        event.preventDefault()
        if (isCut) onConfirm({ connectionToken: prompt.token })
        else if (choice) onConfirm({ connection: choice })
      }}>
        <header>
          <h2 id="city-road-dialog-title">{isCut ? 'Yolu kaldırmak istediğine emin misin?' : 'Üst odayı seç'}</h2>
          <button type="button" aria-label="Kapat" disabled={busy} onClick={onClose}>✕</button>
        </header>

        {isCut ? (
          <>
            <p className="city-placement-note">Bu işlem {prompt.roadCount} yol parçasını kaldıracak. Aşağıdaki bağlantılar Focus Room genelinde kesilecek. Varsa bağlantı kapıları da kaldırılacak.</p>
            <ul className="city-road-connections">
              {prompt.connections.map(({ parent, child }) => (
                <li key={parent.id + ':' + child.id}>{parent.name} → {child.name}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p className="city-placement-note">Üst oda seçimi Focus Room’daki oda hiyerarşisini de güncelleyecek.</p>
            {prompt.pairs.length > 1 && (
              <label>Bağlanacak odalar
                <select value={pairIndex} disabled={busy} onChange={event => {
                  setPairIndex(Number(event.target.value))
                  setParentId('')
                }}>
                  {prompt.pairs.map(({ rooms }, index) => (
                    <option value={index} key={rooms[0].id + ':' + rooms[1].id}>
                      {location(rooms[0])} ve {location(rooms[1])}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <fieldset className="city-road-choices" disabled={busy}>
              <legend>{pair.rooms.map(room => room.name).join(' ve ')}</legend>
              {pair.choices.map(item => (
                <label key={item.parentId}>
                  <input type="radio" name="parent-room" value={item.parentId} checked={parentId === item.parentId}
                    onChange={event => setParentId(event.target.value)} />
                  <span>{roomName(item.parentId)} üst oda olsun</span>
                </label>
              ))}
              {choice?.replacingParent && (
                <p className="city-placement-note">{roomName(choice.childId)} odasının üst odası değişecek.</p>
              )}
            </fieldset>
          </>
        )}
        {prompt.errorMessage && <p className="city-dialog-error" role="alert">{prompt.errorMessage}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>Vazgeç</button>
          <button type="submit" disabled={busy || (!isCut && !choice)}>{isCut ? 'Yolu kaldır' : 'Bağlantıyı kur'}</button>
        </footer>
      </form>
    </dialog>
  )
}
