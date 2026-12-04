export const MAX_ROAD_STROKE = 256

// Fill gaps between pointer samples with side-adjacent tiles so diagonal strokes stay connected.
export function* roadStrokeSteps(from, to) {
  const dx = Math.abs(to.x - from.x)
  const dy = Math.abs(to.y - from.y)
  const stepX = Math.sign(to.x - from.x)
  const stepY = Math.sign(to.y - from.y)
  let { x, y } = from
  let ix = 0
  let iy = 0
  while (ix < dx || iy < dy) {
    if (iy === dy || (ix < dx && (2 * ix + 1) * dy <= (2 * iy + 1) * dx)) {
      x += stepX
      ix++
    } else {
      y += stepY
      iy++
    }
    yield { x, y }
  }
}
