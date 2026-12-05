import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import { CityInstances, Instances } from './CityInstances.jsx'
import { LABEL_HEIGHT, box, buildingParts, placeParts, roadTintParts, tree } from './cityGeometry.js'
import { areaBetween, planAreaMove } from './areaSelection.js'
import { planParentRoads } from './parentRoads.js'
import { MAX_ROAD_STROKE, roadStrokeSteps } from './roadStroke.js'
import { labelsWithoutOverlap, roomLabelHierarchy, visibleRoomLabelDepth } from './roomLabels.js'
import { CITY_DIRECTIONS, CITY_SIZE, CITY_TYPES, canLinkRoom, chunkAt, tileKey } from './model.js'

const CENTER = (CITY_SIZE - 1) / 2
const PLOTS = Array.from({ length: CITY_SIZE ** 2 }, (_, i) => [i % CITY_SIZE, Math.floor(i / CITY_SIZE)])
const GRASS = ['#80ae54', '#85b357', '#87b65a', '#80ac52']

function moveMembers(building, buildings) {
  const children = new Map()
  for (const tile of buildings.values()) {
    for (const parentId of tile.diagramParents ?? []) {
      const siblings = children.get(parentId) ?? []
      siblings.push(tile)
      children.set(parentId, siblings)
    }
  }

  const members = new Map([[building.id, building]])
  const pending = [building]
  while (pending.length) {
    for (const tile of children.get(pending.pop().id) ?? []) {
      if (members.has(tile.id)) continue
      members.set(tile.id, tile)
      pending.push(tile)
    }
  }
  return members
}

function canReplaceIncomingRoad(tile, moving) {
  return tile.type === 'road' && !tile.diagramShared && tile.diagramParents?.length === 1 &&
    moving.diagramParents?.includes(tile.diagramParents[0]) && moving.type !== 'road'
}

function previewMove(buildings, open, moving, members, hovered) {
  const destinations = new Set()
  const route = new Map()
  if (!moving || !hovered) return { destinations, route, blocked: false }

  const [destX, destY] = hovered.split(',').map(Number)
  const dx = destX - moving.x
  const dy = destY - moving.y
  const translated = new Map()
  let blocked = false
  for (const member of members.values()) {
    const x = member.x + dx
    const y = member.y + dy
    const key = tileKey(x, y)
    const existing = buildings.get(key)
    destinations.add(key)
    translated.set(member.id, { ...member, x, y })
    if (!open.has(chunkAt(x, y)) ||
      (existing && !members.has(existing.id) && !canReplaceIncomingRoad(existing, moving))) blocked = true
  }

  const parentIds = moving.type === 'road' ? [] : (moving.diagramParents ?? [])
  if (blocked || !parentIds.length || (!dx && !dy)) return { destinations, route, blocked }

  const board = new Map(buildings)
  const byId = new Map()
  for (const tile of buildings.values()) {
    byId.set(tile.id, tile)
    if (members.has(tile.id) && (tile.type !== 'road' || !tile.diagramShared)) board.delete(tileKey(tile.x, tile.y))
  }
  for (const tile of translated.values()) board.set(tileKey(tile.x, tile.y), tile)
  for (const parentId of parentIds) {
    const parent = byId.get(parentId)
    if (!parent) continue
    const children = [...buildings.values()].filter(tile => tile.type !== 'road' && tile.diagramParents?.includes(parentId))
      .map(tile => translated.get(tile.id) ?? tile)
    const path = planParentRoads(parent, children, open, board)
    if (!path) return { destinations, route: new Map(), blocked: true }
    for (const tile of path) {
      const key = tileKey(tile.x, tile.y)
      route.set(key, tile)
      if (!board.has(key)) board.set(key, { ...tile, type: 'road' })
    }
  }
  return { destinations, route, blocked }
}

function cityParts(chunks, buildings, originX, originY) {
  const parts = []
  const structures = []
  const hits = []
  for (const chunk of chunks) {
    const startX = chunk.x * CITY_SIZE
    const startY = chunk.y * CITY_SIZE
    parts.push(
      box([startX + CENTER - originX, -0.54, startY + CENTER - originY], [12, 0.3, 12], '#627963'),
      box([startX + CENTER - originX, -0.22, startY + CENTER - originY], [12, 0.4, 12], '#9e8e66'),
    )
    for (const [localX, localY] of PLOTS) {
      const x = startX + localX
      const y = startY + localY
      const left = x - originX
      const top = y - originY
      const building = buildings.get(tileKey(x, y))
      parts.push(box([left, -0.018, top], [0.979, 0.04, 0.979],
        GRASS[(localX * 7 + localY * 13 + localX * localY) % GRASS.length]))
      if (building) {
        parts.push(...placeParts(buildingParts(building, buildings), left, top))
        if (building.type !== 'road') {
          structures.push(building)
          const height = LABEL_HEIGHT[building.type] - 0.16
          hits.push(box([left, height / 2, top], [0.75, height, 0.75]))
        }
      } else if ((localX * 11 + localY * 7) % 13 < 2) {
        parts.push(...tree(left + 0.16, top - 0.13, 0.78, '#629047'))
      }
    }
  }
  return { parts, structures, hits }
}

const MapLabels = memo(function MapLabels({ buildings, chunks, open, originX, originY, selected, moveMode, busy, onEdit, onExpand, labelDepth, labelScale, rotationTarget, onRotate, mapScale, areaMode }) {
  const hierarchy = useMemo(() => roomLabelHierarchy(buildings), [buildings])
  const labels = useMemo(() => {
    const context = document.createElement('canvas').getContext('2d')
    const font = getComputedStyle(document.body).fontFamily
    const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize)
    return [...buildings.values()].flatMap(building => {
      const editable = canLinkRoom(building.type)
      const roomLabel = hierarchy.get(building.id)
      if ((roomLabel && roomLabel.leafDepth > labelDepth) ||
        (!editable && building.name === CITY_TYPES[building.type].label)) return []

      const fontSize = Math.max(8, (roomLabel?.fontSize ?? 0.68 * rootSize) * labelScale)
      if (context) context.font = `${fontSize}px ${font}`
      const textWidth = context?.measureText(building.name).width ?? building.name.length * fontSize
      return [{
        building, editable, roomLabel, fontSize, key: tileKey(building.x, building.y),
        x: building.x - originX, z: building.y - originY, height: LABEL_HEIGHT[building.type],
        depth: roomLabel?.depth ?? Infinity, width: Math.min(130 * labelScale, textWidth + 10 * labelScale + 2),
        lineHeight: fontSize * 1.2 + 4 * labelScale + 2,
      }]
    })
  }, [buildings, hierarchy, labelDepth, labelScale, originX, originY])
  const visible = useMemo(() => labelsWithoutOverlap(labels, mapScale, selected), [labels, mapScale, selected])

  return (
    <>
      {!areaMode && chunks.flatMap(({ x: column, y: row }) => CITY_DIRECTIONS.map(({ dx, dy, arrow, label }) => {
        const x = column + dx
        const y = row + dy
        if (open.has(tileKey(x, y))) return null
        const left = column * CITY_SIZE + CENTER - originX + dx * 6.6
        const top = row * CITY_SIZE + CENTER - originY + dy * 6.6
        return (
          <Html key={tileKey(column, row) + label} center position={[left, 0, top]} zIndexRange={[2, 1]}>
            <button type="button" className="city-expand" disabled={busy}
              aria-label={`${label} yönüne 12 × 12 genişlet (${column}, ${row})`}
              title={`${label} yönüne 12 × 12 genişlet`}
              onClick={event => { event.stopPropagation(); onExpand(x, y) }}>{arrow}</button>
          </Html>
        )
      }))}
      {rotationTarget && (
        <Html center position={[rotationTarget.x - originX, LABEL_HEIGHT[rotationTarget.type] + 0.24, rotationTarget.y - originY]}
          zIndexRange={[3, 3]} style={{ pointerEvents: 'none' }}>
          <div className="city-rotate-controls" role="group" aria-label="Yapıyı döndür">
            {[
              [-1, '↶', 'Sola 90° döndür'],
              [1, '↷', 'Sağa 90° döndür'],
            ].map(([turn, icon, label]) => (
              <button key={turn} type="button" disabled={busy} aria-label={label} title={label}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => { event.stopPropagation(); onRotate(rotationTarget, turn) }}>{icon}</button>
            ))}
          </div>
        </Html>
      )}
      {visible.map(({ building, editable, roomLabel, key, x, height, z }) => {
        const active = selected === key
        const size = {
          '--city-label-scale': labelScale,
          '--city-label-font': roomLabel ? `${roomLabel.fontSize}px` : undefined,
        }
        return (
          <Html key={building.id} center
            position={[x, height, z]} zIndexRange={[1, 1]} style={areaMode ? { pointerEvents: 'none' } : undefined}>
            {moveMode || !editable ? (
              <span className="city-building-name" data-active={active} style={size}>{building.name}</span>
            ) : (
              <button type="button" className="city-building-name" data-active={active} style={size}
                title={building.name} aria-label={`${building.name} yapısını düzenle`}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => { event.stopPropagation(); onEdit(building) }}>{building.name}</button>
            )}
          </Html>
        )
      })}
    </>
  )
})

function PlotPicking({ width, depth, originX, originY, hits, structures, buildings, open, busy, moveMode, roadMode, onPlot, onGrab, onDrop, onHover, onRoadStart, onRoadStep, onRoadEnd, areaMode, areaGesture }) {
  function events(position) {
    return {
      onPointerMove: event => {
        event.stopPropagation()
        const tile = position(event)
        onHover(tile ? tileKey(tile.x, tile.y) : null)
        if (roadMode && tile) onRoadStep(event.pointerId, tile)
        if (areaGesture && tile) areaGesture.step(event.pointerId, tile)
      },
      onPointerOut: () => onHover(null),
      onClick: event => {
        const tile = position(event)
        if (!tile) return
        event.stopPropagation()
        onPlot(tile.x, tile.y)
      },
      onPointerDown: (moveMode || roadMode || areaGesture) && !busy ? event => {
        if (event.button !== 0) return
        const tile = position(event)
        if (!tile) return
        if (areaGesture && !event.shiftKey) {
          event.stopPropagation()
          areaGesture.start(event.pointerId, tile)
          return
        }
        const building = buildings.get(tileKey(tile.x, tile.y))
        if (roadMode && !event.shiftKey && (!building || building.type === 'road')) {
          event.stopPropagation()
          onRoadStart(event.pointerId, tile)
          return
        }
        if (!moveMode || !building) return
        event.stopPropagation()
        onGrab(event.pointerId, building)
      } : undefined,
      onPointerUp: moveMode || roadMode || areaGesture ? event => {
        const tile = position(event)
        if (!tile) return
        event.stopPropagation()
        if (areaGesture) areaGesture.finish(event, tile)
        else if (roadMode) onRoadEnd(event, tile)
        else onDrop(event, tile.x, tile.y)
      } : undefined,
    }
  }
  const groundEvents = events(event => {
    const local = event.object.worldToLocal(event.point.clone())
    const x = Math.floor(local.x + originX + 0.5)
    const y = Math.floor(-local.y + originY + 0.5)
    return open.has(chunkAt(x, y)) ? { x, y } : null
  })

  return (
    <>
      <mesh position={[0, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]} {...groundEvents}>
        <planeGeometry args={[width, depth]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      {!areaMode && <Instances parts={hits} kind="box" events={events(event => structures[event.instanceId])} />}
    </>
  )
}

function AreaOutline({ bounds, originX, originY, color }) {
  const width = bounds.maxX - bounds.minX + 1
  const height = bounds.maxY - bounds.minY + 1
  const x = (bounds.minX + bounds.maxX) / 2 - originX
  const y = (bounds.minY + bounds.maxY) / 2 - originY
  const border = 0.055
  return (
    <>
      <mesh position={[x, 0.082, y]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial color={color} transparent opacity={0.2} depthWrite={false} />
      </mesh>
      <CityInstances parts={[
        box([x, 0.09, y - height / 2], [width, 0.01, border], color),
        box([x, 0.09, y + height / 2], [width, 0.01, border], color),
        box([x - width / 2, 0.09, y], [border, 0.01, height], color),
        box([x + width / 2, 0.09, y], [border, 0.01, height], color),
      ]} />
    </>
  )
}

function Scene({ buildings, chunks, selected, onPlot, onEdit, zoom, onHover, onExpand, busy, pan, moveMode, preview, onGrab, onDrop, rotationTarget, onRotate, roadMode, roadDraft, onRoadStart, onRoadStep, onRoadEnd, areaMode, area, areaAnchor, areaMoving, areaTiles, areaDraft, areaGesture }) {
  const { size } = useThree()
  const extents = useMemo(() => chunks.reduce(({ minX, maxX, minY, maxY }, { x, y }) => ({
    minX: Math.min(minX, x), maxX: Math.max(maxX, x),
    minY: Math.min(minY, y), maxY: Math.max(maxY, y),
  }), { minX: 0, maxX: 0, minY: 0, maxY: 0 }), [chunks])
  const width = (extents.maxX - extents.minX + 1) * CITY_SIZE
  const depth = (extents.maxY - extents.minY + 1) * CITY_SIZE
  const span = width + depth
  const scale = Math.min(size.width / (span / Math.SQRT2 + 6), size.height / (span / Math.sqrt(6) + 6)) * zoom
  const originX = (extents.minX + extents.maxX) * CITY_SIZE / 2 + CENTER
  const originY = (extents.minY + extents.maxY) * CITY_SIZE / 2 + CENTER
  const open = useMemo(() => new Set(chunks.map(({ x, y }) => tileKey(x, y))), [chunks])
  const { parts, structures, hits } = useMemo(
    () => cityParts(chunks, buildings, originX, originY), [chunks, buildings, originX, originY],
  )
  const [hovered, setHovered] = useState(null)
  const updateHover = useCallback(key => {
    setHovered(key)
    onHover(key)
  }, [onHover])
  const [hoverX, hoverY] = hovered ? hovered.split(',').map(Number) : []
  const hoverPoint = hovered ? { x: hoverX, y: hoverY } : null
  const drawnArea = areaDraft ?? (areaAnchor && hoverPoint ? areaBetween(areaAnchor, hoverPoint) : area)
  const areaDestination = Boolean(areaMoving && area && hoverPoint)
  const areaDx = areaDestination ? hoverPoint.x - area.minX : 0
  const areaDy = areaDestination ? hoverPoint.y - area.minY : 0
  const areaMove = useMemo(() => {
    if (!areaDestination || (!areaDx && !areaDy)) return null
    const { destinations, blocked } = planAreaMove(buildings, areaTiles, open, areaDx, areaDy)
    const layout = new Map(buildings)
    for (const tile of areaTiles) layout.delete(tileKey(tile.x, tile.y))
    for (const tile of destinations) layout.set(tileKey(tile.x, tile.y), tile)
    const parts = destinations.flatMap(tile =>
      placeParts(buildingParts(tile, layout), tile.x - originX, tile.y - originY))
    return { blocked, parts }
  }, [areaDestination, buildings, areaTiles, open, areaDx, areaDy, originX, originY])
  // Project screen displacement onto the fixed isometric camera's right and up axes.
  const right = pan.x / Math.SQRT2
  const up = -pan.y / Math.sqrt(6)
  const moving = preview?.building
  const members = preview?.members
  const { destinations, route, blocked } = useMemo(
    () => previewMove(buildings, open, moving, members, hovered),
    [buildings, open, moving, members, hovered],
  )
  const indicators = useMemo(() => {
    const highlights = new Map()
    if (hovered) highlights.set(hovered, buildings.get(hovered)?.type === 'road' ? '#e9d8a1' : '#d4cc83')
    if (selected) highlights.set(selected, buildings.get(selected)?.type === 'road' ? '#ffd47c' : '#d4cc83')
    if (moving) highlights.set(tileKey(moving.x, moving.y), '#e6bd73')
    for (const key of destinations) highlights.set(key, blocked ? '#d77763' : '#a9d780')
    const ground = [...highlights].flatMap(([key, color]) => {
      const [x, y] = key.split(',').map(Number)
      if (!open.has(chunkAt(x, y))) return []
      const left = x - originX
      const top = y - originY
      const building = buildings.get(key)
      if (building?.type === 'road') {
        const tint = key === selected ? '#323a38' : key === hovered ? '#46504c' : null
        const asphalt = tint ? placeParts(roadTintParts(building, buildings, tint), left, top) : []
        return [...asphalt, ...[-0.46, 0.46].flatMap(offset => [
          box([left + offset, 0.066, top], [0.047, 0.008, 0.96], color),
          box([left, 0.066, top + offset], [0.91, 0.008, 0.047], color),
        ])]
      }
      return [box([left, 0.004, top], [0.979, 0.002, 0.979], color)]
    })
    return [...ground, ...[...route.values()].map(tile =>
      box([tile.x - originX, 0.076, tile.y - originY], [0.78, 0.012, 0.78], '#59cbb4'))]
  }, [selected, hovered, moving, destinations, blocked, open, originX, originY, route, buildings])
  const draftedRoads = useMemo(() => roadDraft.map(({ x, y }) =>
    box([x - originX, 0.03, y - originY], [0.91, 0.054, 0.91], '#68b4a6')),
  [roadDraft, originX, originY])
  const ghostParts = useMemo(() => moving ? [...members.values()].flatMap(member =>
    placeParts(buildingParts(member, buildings), member.x - moving.x, member.y - moving.y)) : [], [moving, members, buildings])
  const ghostX = preview && scale > 0 ? (preview.left - size.width / 2 - pan.x) * Math.SQRT2 / scale : 0
  const ghostY = preview && scale > 0 ? (preview.top - size.height / 2 - pan.y) * Math.sqrt(6) / scale : 0

  return (
    <>
      <ambientLight intensity={1.45} />
      <directionalLight position={[-6, 12, 3]} intensity={2.4} color="#fff0ce" />
      <group scale={scale} position={[right - up, 2 * up, -right - up]}>
        <CityInstances parts={parts} />
        <CityInstances parts={indicators} />
        <CityInstances parts={draftedRoads} />
        {areaMode && drawnArea && <AreaOutline bounds={drawnArea} originX={originX} originY={originY} color="#f4ce89" />}
        {areaMove && (
          <>
            <AreaOutline bounds={{
              minX: area.minX + areaDx, maxX: area.maxX + areaDx,
              minY: area.minY + areaDy, maxY: area.maxY + areaDy,
            }} originX={originX} originY={originY} color={areaMove.blocked ? '#ee897a' : '#9fda9b'} />
            <CityInstances glass parts={areaMove.parts} />
          </>
        )}
        <PlotPicking width={width} depth={depth} originX={originX} originY={originY} hits={hits}
          structures={structures} buildings={buildings} open={open} busy={busy} moveMode={moveMode}
          onPlot={onPlot} onGrab={onGrab} onDrop={onDrop} onHover={updateHover} roadMode={roadMode}
          onRoadStart={onRoadStart} onRoadStep={onRoadStep} onRoadEnd={onRoadEnd}
          areaMode={areaMode} areaGesture={areaGesture} />
        <MapLabels buildings={buildings} chunks={chunks} open={open} originX={originX} originY={originY}
          selected={selected} moveMode={moveMode || areaMode} busy={busy} areaMode={areaMode} onEdit={onEdit} onExpand={onExpand}
          mapScale={scale} labelDepth={visibleRoomLabelDepth(zoom)} labelScale={Math.round(Math.min(zoom, 1) * 20) / 20}
          rotationTarget={rotationTarget} onRotate={onRotate} />
        {moving && scale > 0 && (
          <group position={[(ghostY + ghostX) / 2, 0.08, (ghostY - ghostX) / 2]}>
            <CityInstances parts={ghostParts} glass />
          </group>
        )}
      </group>
    </>
  )
}

export default function CityMap({ buildings, chunks, selected, onPlot, onEdit, zoom, pan, onPan, onZoom, onExpand, busy, moveMode, onMove, rotationTarget, onRotate, roadMode, onBuildRoads, areaMode, area, areaAnchor, areaMoving, areaTiles, onAreaSelect }) {
  const [hovered, setHovered] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState(null)
  const [roadDraft, setRoadDraft] = useState([])
  const stroke = useRef(null)
  const areaStroke = useRef(null)
  const [areaDraft, setAreaDraft] = useState(null)
  const openRegions = useMemo(() => new Set(chunks.map(({ x, y }) => tileKey(x, y))), [chunks])
  const moveSource = useRef(null)
  const container = useRef(null)
  const pointers = useRef(new Map())
  const suppressClick = useRef(false)
  const labelActions = useRef({ onEdit, onExpand, onRotate })
  useLayoutEffect(() => {
    labelActions.current = { onEdit, onExpand, onRotate }
  }, [onEdit, onExpand, onRotate])
  const edit = useCallback(building => labelActions.current.onEdit(building), [])
  const expand = useCallback((x, y) => labelActions.current.onExpand(x, y), [])
  const rotate = useCallback((building, turn) => labelActions.current.onRotate(building, turn), [])
  const updateHover = useCallback(key => setHovered(Boolean(key)), [])

  useEffect(() => {
    const element = container.current
    function wheel(event) {
      if (event.deltaY === 0) return
      event.preventDefault()
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1)
      onZoom(-pixels / 420)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [onZoom])

  function start(event) {
    if (event.button !== 0 || event.target.closest('button')) return
    const active = pointers.current
    if (active.size === 0) suppressClick.current = false
    active.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (active.size > 1) {
      suppressClick.current = true
      moveSource.current = null
      setPreview(null)
      stroke.current = null
      setRoadDraft([])
      areaStroke.current = null
      setAreaDraft(null)
    }
  }

  function move(event) {
    const active = pointers.current
    const last = active.get(event.pointerId)
    if (!last) return
    const dx = event.clientX - last.x
    const dy = event.clientY - last.y

    if (active.size > 1) {
      active.set(event.pointerId, { x: event.clientX, y: event.clientY })
      onZoom(-dy / (active.size * 250))
      return
    }

    if (!suppressClick.current && Math.hypot(dx, dy) < 5) return
    active.set(event.pointerId, { x: event.clientX, y: event.clientY })
    suppressClick.current = true
    if (stroke.current?.pointerId === event.pointerId || areaStroke.current?.pointerId === event.pointerId) {
      const canvas = event.currentTarget.querySelector('canvas')
      if (canvas && !canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId)
      return
    }
    const source = moveSource.current
    if (source?.pointerId === event.pointerId) {
      const bounds = event.currentTarget.getBoundingClientRect()
      if (!source.dragged) {
        event.currentTarget.querySelector('canvas')?.setPointerCapture(event.pointerId)
        source.dragged = true
      }
      setPreview({
        building: source.building, members: source.members,
        left: event.clientX - bounds.left, top: event.clientY - bounds.top,
      })
      return
    }
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId)
      setDragging(true)
    }
    onPan(dx, dy)
  }

  function end(event) {
    pointers.current.delete(event.pointerId)
    if (areaStroke.current?.pointerId === event.pointerId) {
      areaStroke.current = null
      setAreaDraft(null)
    }
    if (stroke.current?.pointerId === event.pointerId) {
      stroke.current = null
      setRoadDraft([])
    }
    if (moveSource.current?.pointerId === event.pointerId) {
      moveSource.current = null
      setPreview(null)
    }
    if (pointers.current.size === 0) setDragging(false)
  }

  function grab(pointerId, building) {
    if (moveSource.current || pointers.current.size > 0) return
    moveSource.current = { pointerId, building, members: moveMembers(building, buildings), dragged: false }
  }

  function drop(event, x, y) {
    const source = moveSource.current
    if (!source || source.pointerId !== event.pointerId || !source.dragged) return
    if (source.building.x === x && source.building.y === y) return
    const existing = buildings.get(tileKey(x, y))
    if (existing && !source.members.has(existing.id) && !canReplaceIncomingRoad(existing, source.building)) return
    const target = document.elementFromPoint(event.clientX, event.clientY)
    if (target?.tagName !== 'CANVAS' || !container.current.contains(target)) return
    onMove(source.building, x, y)
  }

  function startRoad(pointerId, tile) {
    if (pointers.current.size || stroke.current) return
    const plots = new Map()
    const key = tileKey(tile.x, tile.y)
    if (!buildings.has(key)) plots.set(key, tile)
    stroke.current = { pointerId, last: tile, plots, drawn: false }
  }

  function extendRoad(pointerId, tile) {
    const drawing = stroke.current
    if (!drawing || drawing.pointerId !== pointerId) return
    let changed = false
    for (const next of roadStrokeSteps(drawing.last, tile)) {
      const key = tileKey(next.x, next.y)
      const existing = buildings.get(key)
      if (!openRegions.has(chunkAt(next.x, next.y)) || (existing && existing.type !== 'road')) break
      if (!existing && !drawing.plots.has(key)) {
        if (drawing.plots.size >= MAX_ROAD_STROKE) break
        drawing.plots.set(key, next)
      }
      drawing.last = next
      changed = true
    }
    if (!changed) return
    suppressClick.current = true
    drawing.drawn = true
    setRoadDraft([...drawing.plots.values()])
  }

  function finishRoad(event, tile) {
    const drawing = stroke.current
    if (!drawing || drawing.pointerId !== event.pointerId) return
    const target = document.elementFromPoint(event.clientX, event.clientY)
    if (target?.tagName !== 'CANVAS' || !container.current.contains(target)) return
    extendRoad(event.pointerId, tile)
    if (drawing.drawn && drawing.plots.size) onBuildRoads([...drawing.plots.values()])
  }

  const areaGesture = areaMode && !areaMoving ? {
    start(pointerId, tile) {
      if (!pointers.current.size && !areaStroke.current) {
        areaStroke.current = { pointerId, start: tile, dragged: false }
      }
    },
    step(pointerId, tile) {
      const drag = areaStroke.current
      if (drag?.pointerId !== pointerId || (!drag.dragged && drag.start.x === tile.x && drag.start.y === tile.y)) return
      drag.dragged = true
      suppressClick.current = true
      setAreaDraft(areaBetween(drag.start, tile))
    },
    finish(event, tile) {
      const drag = areaStroke.current
      if (drag?.pointerId !== event.pointerId || !drag.dragged) return
      const target = document.elementFromPoint(event.clientX, event.clientY)
      if (target?.tagName === 'CANVAS' && container.current.contains(target)) onAreaSelect(areaBetween(drag.start, tile))
    },
  } : null

  return (
    <div className="city-canvas" ref={container}
      style={{ cursor: dragging || preview ? 'grabbing' : areaMode ? 'crosshair' : roadMode && hovered ? 'crosshair' : hovered && !moveMode ? 'pointer' : 'grab' }}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onLostPointerCapture={event => {
        if (event.target === event.currentTarget || stroke.current?.pointerId === event.pointerId ||
          areaStroke.current?.pointerId === event.pointerId) end(event)
      }}
      onPointerLeave={event => {
        if (!moveSource.current?.dragged && !stroke.current?.drawn && !areaStroke.current?.dragged && !event.currentTarget.hasPointerCapture(event.pointerId)) end(event)
      }}
      onClickCapture={event => {
        if (!suppressClick.current || event.target.closest('button')) return
        suppressClick.current = false
        event.stopPropagation()
      }}>
      <Canvas orthographic frameloop="demand" dpr={[1, 1.25]} camera={{ position: [800, 800, 800], near: 0.1, far: 3000, zoom: 1 }}
        fallback={<p className="city-map-fallback">3B harita için WebGL gerekli. Parsel alanını kullanarak şehir kurabilirsin.</p>}>
        <Scene buildings={buildings} chunks={chunks} selected={selected} onPlot={onPlot} onEdit={edit} zoom={zoom}
          pan={pan} onHover={updateHover} onExpand={expand} busy={busy} moveMode={moveMode}
          preview={preview} onGrab={grab} onDrop={drop} rotationTarget={rotationTarget} onRotate={rotate}
          roadMode={roadMode} roadDraft={roadDraft} onRoadStart={startRoad} onRoadStep={extendRoad} onRoadEnd={finishRoad}
          areaMode={areaMode} area={area} areaAnchor={areaAnchor} areaMoving={areaMoving} areaTiles={areaTiles}
          areaDraft={areaDraft} areaGesture={areaGesture} />
      </Canvas>
    </div>
  )
}
