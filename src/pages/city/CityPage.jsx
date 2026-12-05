import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { HandDrawing } from '../library/notebook/HandIcon.jsx'
import BuildingDialog from './BuildingDialog.jsx'
import CityMap from './CityMap.jsx'
import CityMapMenu from './CityMapMenu.jsx'
import RoadConnectionDialog from './RoadConnectionDialog.jsx'
import RoomPlacementDialog from './RoomPlacementDialog.jsx'
import { CITY_SIZE, CITY_TYPES, canLinkRoom, tileKey } from './model.js'
import './city.css'

const API = `${import.meta.env.VITE_API_URL ?? ''}/api`
const MIN_ZOOM = 0.7
const MAX_ZOOM = 4
const NAV_ITEMS = [
  ['/rooms', 'Rooms'],
  ['/kitaplik', 'Kitaplık'],
  ['/timeline', 'Timeline'],
  ['/canvas', 'Canvas'],
]
const TOOLS = [
  ['select', 'Seç', null],
  ['move', 'Taşı', '✥'],
  ['room', 'Oda ekle', '⊞'],
  ['office', CITY_TYPES.office.label, '▦'],
  ['tower', CITY_TYPES.tower.label, '▥'],
  ['house', CITY_TYPES.house.label, '⌂'],
  ['shop', CITY_TYPES.shop.label, '▤'],
  ['park', CITY_TYPES.park.label, '♧'],
  ['road', CITY_TYPES.road.label, '═'],
]

async function apiRequest(path, method = 'GET', data, signal) {
  const response = await fetch(API + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
    signal,
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const error = new Error(body?.error || 'Şehir sunucusuna ulaşılamadı.')
    error.details = body
    throw error
  }
  return response.status === 204 ? null : response.json()
}

const cityRequest = (path, ...options) => apiRequest('/city' + path, ...options)

export default function CityPage() {
  const [params, setParams] = useSearchParams()
  const [maps, setMaps] = useState(null)
  const [mapError, setMapError] = useState('')
  const [mapLoadVersion, setMapLoadVersion] = useState(0)
  const activeMap = maps?.find(map => map.id === params.get('map')) ?? maps?.[0]

  useEffect(() => {
    const controller = new AbortController()
    cityRequest('/maps', 'GET', undefined, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setMaps(result)
          setMapError('')
        }
      })
      .catch(error => {
        if (!controller.signal.aborted) setMapError(error.message)
      })
    return () => controller.abort()
  }, [mapLoadVersion])

  function selectMap(id) {
    setParams(current => {
      const next = new URLSearchParams(current)
      if (id && id !== 'default') next.set('map', id)
      else next.delete('map')
      return next
    })
  }

  return (
    <CityEditor key={activeMap?.id} map={activeMap} mapError={mapError}
      mapMenu={busy => <CityMapMenu maps={maps} activeMap={activeMap} busy={busy}
        loadError={mapError} reload={() => setMapLoadVersion(value => value + 1)}
        request={cityRequest} onChange={setMaps} onSelect={selectMap} />} />
  )
}

function CityEditor({ map, mapError, mapMenu }) {
  const mapId = map?.id
  const mapRequest = useCallback((path, ...options) =>
    cityRequest(path + '?mapId=' + encodeURIComponent(mapId), ...options), [mapId])
  const navigate = useNavigate()
  const [dialogBuildingId, setDialogBuildingId] = useState(null)
  const [choosingRoom, setChoosingRoom] = useState(false)
  const [roadPrompt, setRoadPrompt] = useState(null)
  const [placementRoom, setPlacementRoom] = useState(null)
  const [buildings, setBuildings] = useState(null)
  const [chunks, setChunks] = useState([])
  const [tool, setTool] = useState('select')
  const [rotationTargetId, setRotationTargetId] = useState(null)
  const [plot, setPlot] = useState([5, 5])
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const changeZoom = useCallback(delta => setZoom(value => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value + delta))), [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadVersion, setLoadVersion] = useState(0)
  const mutation = useRef(false)
  const mutationVersion = useRef(0)

  useEffect(() => {
    if (!mapId) return
    const controller = new AbortController()
    let loading = false
    let initialized = false

    async function refresh() {
      if (loading || mutation.current || document.hidden) return
      loading = true
      const version = mutationVersion.current
      try {
        const [savedBuildings, savedChunks] = await Promise.all(
          ['/buildings', '/chunks'].map(path => mapRequest(path, 'GET', undefined, controller.signal)),
        )
        if (controller.signal.aborted || version !== mutationVersion.current) return
        if (!initialized) setError('')
        initialized = true
        setBuildings(current => JSON.stringify(current) === JSON.stringify(savedBuildings) ? current : savedBuildings)
        setChunks(current => JSON.stringify(current) === JSON.stringify(savedChunks) ? current : savedChunks)
      } catch (failure) {
        if (!controller.signal.aborted && !initialized) setError(failure.message)
      } finally {
        loading = false
      }
    }

    function onVisibilityChange() {
      if (!document.hidden) void refresh()
    }

    void refresh()
    const interval = window.setInterval(refresh, 5000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [loadVersion, mapId, mapRequest])

  const chooseTool = useCallback(value => {
    setRotationTargetId(null)
    if (value === 'room') {
      setChoosingRoom(true)
      return
    }
    setTool(value)
  }, [])

  useEffect(() => {
    if (!buildings || busy || choosingRoom || dialogBuildingId || roadPrompt) return
    function onKeyDown(event) {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        event.target.closest?.('input, textarea, select, dialog, [role="menu"], [contenteditable="true"]')) return
      const entry = TOOLS[Number(event.key) - 1]
      if (!entry) return
      event.preventDefault()
      chooseTool(entry[0])
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [buildings, busy, choosingRoom, dialogBuildingId, roadPrompt, chooseTool])

  const tiles = useMemo(() => new Map((buildings ?? []).map(building => [
    tileKey(building.x, building.y), building,
  ])), [buildings])
  const selectedKey = tileKey(...plot)
  const selected = tiles.get(selectedKey)
  const buildType = CITY_TYPES[tool]
  const moveMode = tool === 'move'
  const roomMode = tool === 'room'
  const roadMode = tool === 'road'
  let mapInstruction = 'İncelemek için bir parsel seç'
  if (moveMode) mapInstruction = 'Bir yapıyı boş parsele sürükle ve bırak'
  if (roomMode) mapInstruction = `“${placementRoom.name}” için boş bir parsel seç`
  if (buildType) mapInstruction = `${buildType.label} inşa etmek için boş bir parsel seç`
  if (roadMode) mapInstruction = 'Yol çizmek için sürükle · Haritayı kaydırmak için Shift tuşunu basılı tut'
  const dialogBuilding = buildings?.find(building => building.id === dialogBuildingId)
  async function save(action) {
    if (!buildings || mutation.current) return
    mutation.current = true
    mutationVersion.current += 1
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err.message)
    } finally {
      mutation.current = false
      setBusy(false)
    }
  }

  async function changeRoad(request, confirmation) {
    try {
      const data = confirmation ? { ...request.data, ...confirmation } : request.data
      const result = await mapRequest(request.path, request.method, data)
      if (result?.buildings) setBuildings(result.buildings)
      else if (request.method === 'POST') setBuildings(current => [...current, result])
      setRoadPrompt(null)
    } catch (error) {
      if (['connect-road', 'cut-road'].includes(error.details?.action)) {
        setRoadPrompt({ ...error.details, request })
      } else if (confirmation) {
        setRoadPrompt(current => ({ ...current, errorMessage: error.message }))
      } else {
        throw error
      }
    }
  }

  function activatePlot(x, y) {
    if (mutation.current) return
    setPlot([x, y])
    const existing = tiles.get(tileKey(x, y))
    if (moveMode) {
      setRotationTargetId(existing && existing.type !== 'road' ? existing.id : null)
      return
    }
    if (roomMode) {
      if (existing) return
      void save(async () => {
        const result = await mapRequest('/buildings/from-room', 'POST', { x, y, roomId: placementRoom.id })
        setBuildings(result.buildings)
        setTool('select')
      })
      return
    }
    if (existing) {
      if (canLinkRoom(existing.type) && existing.roomId) enterRoom({ id: existing.roomId, name: existing.roomName })
      return
    }
    if (!buildType) return
    if (tool === 'road') {
      void save(() => changeRoad({ path: '/buildings', method: 'POST', data: { x, y, type: tool } }))
      return
    }
    void save(async () => {
      const building = await mapRequest('/buildings', 'POST', { x, y, type: tool })
      setBuildings(current => [...current, building])
    })
  }

  function buildRoadStroke(plots) {
    void save(() => changeRoad({ path: '/buildings/roads', method: 'POST', data: { plots } }))
  }

  function choosePlacementRoom(room) {
    setPlacementRoom(room)
    setTool('room')
    setChoosingRoom(false)
    setError('')
  }

  function moveBuilding(building, x, y) {
    void save(async () => {
      const position = await mapRequest('/buildings/' + building.id + '/location', 'PATCH', { x, y })
      setBuildings(position.buildings)
      setPlot([position.x, position.y])
    })
  }

  function rotateBuilding(building, turn) {
    void save(async () => {
      const result = await mapRequest('/buildings/' + building.id + '/rotation', 'PATCH', { turn })
      setBuildings(result.buildings)
    })
  }

  function editBuilding(building) {
    if (mutation.current || !canLinkRoom(building.type)) return
    setPlot([building.x, building.y])
    setDialogBuildingId(building.id)
  }

  function resetView() {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  function expand(x, y) {
    void save(async () => {
      const chunk = await mapRequest('/chunks', 'POST', { x, y })
      setChunks(current => [...current, chunk])
      setPlot([x * CITY_SIZE + 5, y * CITY_SIZE + 5])
      resetView()
    })
  }

  async function commitBuildingChange(action) {
    if (mutation.current) throw new Error('Başka bir şehir işlemi sürüyor.')
    mutation.current = true
    mutationVersion.current += 1
    setBusy(true)
    try {
      await action()
    } finally {
      mutation.current = false
      setBusy(false)
    }
  }

  function saveBuilding(id, settings) {
    return commitBuildingChange(async () => {
      const building = await mapRequest('/buildings/' + id, 'PATCH', settings)
      setBuildings(current => current.map(item => item.id === building.id ? { ...item, ...building } : item))
    })
  }

  function removeBuildingBranch(id) {
    return commitBuildingChange(async () => {
      const result = await mapRequest('/buildings/' + id + '/branch', 'DELETE')
      setBuildings(result.buildings)
    })
  }

  function deleteLinkedRoom(id, cascade) {
    return commitBuildingChange(async () => {
      const result = await apiRequest('/rooms/' + encodeURIComponent(id) + '?cascade=' + cascade, 'DELETE')
      if (result.deletedIds.includes(localStorage.getItem('lastRoomId'))) {
        localStorage.removeItem('lastRoomId')
        localStorage.removeItem('lastRoomName')
      }
      setBuildings(await mapRequest('/buildings'))
    })
  }

  function enterRoom(room) {
    localStorage.setItem('lastRoomId', room.id)
    localStorage.setItem('lastRoomName', room.name)
    navigate('/game')
  }

  function remove() {
    if (selected.type === 'road') {
      void save(() => changeRoad({ path: '/buildings/' + selected.id, method: 'DELETE' }))
      return
    }
    void save(async () => {
      await mapRequest('/buildings/' + selected.id, 'DELETE')
      setBuildings(current => current.filter(item => item.id !== selected.id).map(item =>
        item.diagramParents?.includes(selected.id)
          ? { ...item, diagramParents: item.diagramParents.filter(parentId => parentId !== selected.id) }
          : item))
    })
  }

  return (
    <main className="city-page">
      <header className="city-header">
        <h1><Link to="/" className="city-home" aria-current="page">City</Link></h1>
        <nav className="city-nav" aria-label="Ana menü">
          {mapMenu(busy)}
          {NAV_ITEMS.map(([path, label]) => <Link key={path} to={path}>{label}</Link>)}
        </nav>
        <div className="city-header-actions">
          <span className="city-status" role="status" data-state={error || mapError ? 'error' : buildings ? 'ready' : 'loading'}>
            <span className="city-status-label" title={map?.name}>
              {busy ? 'Kaydediliyor…' : error || mapError ? 'İşlem tamamlanamadı' : buildings ? map.name : 'Şehir yükleniyor…'}
            </span>
          </span>
        </div>
      </header>

      <div className="city-workspace">
        <section className="city-board" aria-label="İzometrik şehir haritası">
          <CityMap buildings={tiles} chunks={chunks} selected={selectedKey} onPlot={activatePlot} onEdit={editBuilding}
            zoom={zoom} pan={pan} onZoom={changeZoom}
            onPan={(dx, dy) => setPan(current => ({ x: current.x + dx, y: current.y + dy }))}
            onExpand={expand} moveMode={moveMode} onMove={moveBuilding} busy={busy || !buildings}
            rotationTarget={moveMode && selected?.id === rotationTargetId ? selected : null} onRotate={rotateBuilding}
            roadMode={roadMode} onBuildRoads={buildRoadStroke} />
          <div className="city-board-bottom">
            {(error || mapError) && (
              <div className="city-error">
                <p role="alert">{error || mapError}</p>
                {error && <button type="button" onClick={() => {
                  setError('')
                  setBuildings(null)
                  setLoadVersion(value => value + 1)
                }}>Şehri yeniden yükle</button>}
              </div>
            )}
            <div className="city-map-controls">
              <div className="city-zoom" aria-label="Harita yakınlaştırma">
                <button type="button" aria-label="Uzaklaştır" disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(-0.15)}>−</button>
                <button type="button" aria-label="Harita görünümünü sıfırla" onClick={resetView}>{Math.round(zoom * 100)}%</button>
                <button type="button" aria-label="Yakınlaştır" disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(0.15)}>+</button>
              </div>
              <span>{mapInstruction}</span>
              {selected && tool === 'select' && (
                <button type="button" className="city-remove" disabled={busy}
                  aria-label={`${selected.name} yapısını kaldır`} onClick={remove}>Kaldır</button>
              )}
              {buildings?.length === 0 && (
                <button className="city-starter" type="button" disabled={busy}
                  onClick={() => void save(async () => setBuildings(await mapRequest('/buildings/starter', 'POST')))}>
                  Başlangıç mahallesi kur
                </button>
              )}
            </div>
          </div>
        </section>

      </div>

      <div className="city-tool-bar" role="group" aria-label="İnşa araçları">
        {TOOLS.map(([value, label, icon], index) => {
          const number = index + 1
          const active = (choosingRoom ? 'room' : tool) === value
          return (
            <button key={value} className="city-tool-slot" type="button" aria-label={label}
              aria-pressed={active} aria-keyshortcuts={String(number)} title={`${label} [${number}]`}
              disabled={!buildings || busy} onClick={() => chooseTool(value)}>
              <span className="city-tool-number" aria-hidden="true">{number}</span>
              <span className="city-tool-icon" aria-hidden="true" style={{ color: CITY_TYPES[value]?.color }}>
                {icon ?? <HandDrawing shape="hand" size={30} color="currentColor" />}
              </span>
              <span className="city-tool-label" aria-hidden="true">{label}</span>
            </button>
          )
        })}
      </div>

      {roadPrompt && <RoadConnectionDialog key={JSON.stringify(roadPrompt.pairs ?? roadPrompt.connections)}
        prompt={roadPrompt} busy={busy} onClose={() => setRoadPrompt(null)}
        onConfirm={confirmation => void save(() => changeRoad(roadPrompt.request, confirmation))} />}
      {choosingRoom && <RoomPlacementDialog selectedRoom={placementRoom}
        onClose={() => setChoosingRoom(false)} onChoose={choosePlacementRoom} />}
      {dialogBuilding && <BuildingDialog key={dialogBuilding.id} building={dialogBuilding} busy={busy}
        onClose={() => setDialogBuildingId(null)} onSave={saveBuilding} onRemove={removeBuildingBranch} onDeleteRoom={deleteLinkedRoom} onEnter={enterRoom} />}
    </main>
  )
}
