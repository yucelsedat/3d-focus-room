import { CITY_TYPES, tileKey } from './model.js'

const ASPHALT = '#626765'
const DIRECTIONS = [[-1, 0], [1, 0], [0, -1], [0, 1]]
export const LABEL_HEIGHT = {
  house: 1.15, shop: 1, tower: 1.84, office: 2.35,
  headquarters: 2.8, campus: 3.28, complex: 3.78, landmark: 4.45,
  park: 0.85, road: 0.2,
}

export const box = (at, size, color, rotation = 0) => ({ kind: 'box', at, size, color, rotation })

export function tree(x, z, size = 1, color = '#4c8659') {
  return [
    box([x, 0.16 * size, z], [0.08 * size, 0.32 * size, 0.08 * size], '#805f47'),
    { kind: 'crown', at: [x, 0.43 * size, z], size: [size, size, size], color },
  ]
}

export function placeParts(parts, x, z) {
  if (!parts.length) return []
  return parts.map(part => ({ ...part, at: [part.at[0] + x, part.at[1], part.at[2] + z] }))
}

function road(links) {
  const count = links.filter(Boolean).length
  const parts = [
    box([0, 0.017, 0], [0.99, 0.03, 0.99], '#d5c8aa'),
    box([0, 0.027, 0], [0.62, 0.025, 0.62], ASPHALT),
  ]
  DIRECTIONS.forEach(([dx, dz], index) => {
    if (count ? !links[index] : dz !== 0) return
    parts.push(box([dx * 0.34, 0.027, dz * 0.34], dx ? [0.32, 0.025, 0.62] : [0.62, 0.025, 0.32], ASPHALT))
    if (count >= 3) {
      for (const lane of [-0.21, -0.07, 0.07, 0.21]) {
        parts.push(box([dx * 0.39 + dz * lane, 0.043, dz * 0.39 + dx * lane],
          dx ? [0.13, 0.01, 0.07] : [0.07, 0.01, 0.13], '#eee5d1'))
      }
    } else {
      parts.push(box([dx * 0.32, 0.043, dz * 0.32], dx ? [0.18, 0.01, 0.035] : [0.035, 0.01, 0.18], '#e1c98f'))
    }
  })
  return parts
}

function upperFloor(y, width, depth, color) {
  return box([0, y, 0], [width, 0.045, depth], color)
}

const UPPER_STRUCTURES = {
  headquarters: [
    box([0, 0.07, 0], [0.96, 0.14, 0.94], '#d9ccb1'),
    box([0, 0.36, 0], [0.84, 0.45, 0.79], '#a47a53'),
    box([0, 1.4, 0], [0.65, 1.72, 0.62], '#c89859'),
    box([0, 2.36, 0], [0.43, 0.24, 0.4], '#e8be72'),
    box([0, 2.52, 0], [0.54, 0.08, 0.52], '#fff0aa'),
    box([0, 1.35, 0.318], [0.25, 1.78, 0.032], '#588b95'),
    box([0.333, 1.35, 0], [0.032, 1.78, 0.23], '#588b95'),
    ...[0.59, 0.91, 1.23, 1.55, 1.87, 2.21].map(y => upperFloor(y, 0.71, 0.69, '#e8be72')),
  ],
  campus: [
    box([0, 0.11, 0], [0.96, 0.22, 0.94], '#dddbc3'),
    box([-0.22, 1.62, 0], [0.36, 2.79, 0.65], '#528b7d'),
    box([0.23, 1.34, 0], [0.33, 2.24, 0.57], '#75ab9a'),
    box([0, 1.89, 0], [0.86, 0.19, 0.45], '#d2d4a2'),
    box([-0.22, 3.04, 0], [0.43, 0.08, 0.72], '#c6d9b1'),
    box([0.23, 2.49, 0], [0.4, 0.08, 0.65], '#c6d9b1'),
    ...[0.62, 1.05, 1.48, 2.2, 2.64].map(y =>
      box([-0.22, y, 0.33], [0.29, 0.12, 0.028], '#c0e5d4')),
    ...[0.6, 1.05, 1.49, 2.21].map(y =>
      box([0.23, y, 0.29], [0.24, 0.12, 0.028], '#d9edcd')),
  ],
  complex: [
    box([0, 0.08, 0], [0.97, 0.16, 0.95], '#dbd1bd'),
    box([0, 0.52, 0], [0.89, 0.72, 0.85], '#786d9a'),
    box([-0.07, 1.33, 0.02], [0.72, 0.95, 0.71], '#9788b6'),
    box([0.07, 2.19, -0.08], [0.62, 0.84, 0.55], '#b2a0cc'),
    box([-0.06, 2.92, -0.11], [0.4, 0.69, 0.4], '#8071ae'),
    box([-0.06, 3.4, -0.11], [0.21, 0.29, 0.21], '#dbceec'),
    ...[[0.88, 0.93, 0.9], [1.78, 0.69, 0.68], [2.59, 0.6, 0.61], [3.25, 0.44, 0.48]]
      .map(([y, width, depth]) => upperFloor(y, width, depth, '#dfcaeb')),
    box([0, 0.45, 0.434], [0.53, 0.16, 0.03], '#acd9de'),
    box([-0.07, 1.28, 0.385], [0.49, 0.14, 0.03], '#b4d9e6'),
    box([0.07, 2.21, 0.206], [0.35, 0.14, 0.03], '#b4d9e6'),
  ],
  landmark: [
    box([0, 0.1, 0], [0.98, 0.2, 0.96], '#cbd2db'),
    box([0, 0.61, 0], [0.86, 0.94, 0.84], '#52617e'),
    box([0, 2.26, 0], [0.56, 2.46, 0.56], '#6189b5'),
    box([0, 3.59, 0], [0.4, 0.27, 0.4], '#9ac2e1'),
    box([0, 3.83, 0], [0.25, 0.22, 0.25], '#ceba84'),
    box([0, 4.05, 0], [0.07, 0.32, 0.07], '#f5d88e'),
    box([0, 2.2, 0.287], [0.12, 2.35, 0.02], '#b0deef'),
    box([0.287, 2.2, 0], [0.02, 2.35, 0.12], '#b0deef'),
    ...[1.06, 1.45, 1.82, 2.2, 2.58, 2.96, 3.44].map(y => upperFloor(y, 0.64, 0.64, '#d8c394')),
  ],
}

function structure(type) {
  if (UPPER_STRUCTURES[type]) return UPPER_STRUCTURES[type]
  if (type === 'park') return [
    box([0, 0.02, 0], [0.91, 0.04, 0.91], '#70a261'),
    box([0, 0.047, 0], [0.88, 0.02, 0.18], '#e5cb9b'),
    ...tree(-0.23, -0.25),
    ...tree(0.26, 0.25, 0.84, '#356e52'),
    box([-0.22, 0.1, 0.18], [0.24, 0.12, 0.07], '#9c6746'),
  ]
  if (type === 'office') return [
    box([0, 0.025, 0], [0.94, 0.05, 0.94], '#d5c8aa'),
    box([0, 1.03, 0], [0.67, 1.96, 0.66], '#5fadb9'),
    ...[0.09, 0.42, 0.75, 1.08, 1.41, 1.74, 2.04].map(y =>
      box([0, y, 0], [0.71, 0.048, 0.7], '#77634e')),
    ...[-0.29, 0, 0.29].flatMap(x => [
      box([x, 1.05, 0.335], [0.035, 1.96, 0.025], '#77634e'),
      box([0.34, 1.05, x], [0.025, 1.96, 0.035], '#77634e'),
    ]),
    box([0, 2.04, 0], [0.75, 0.09, 0.74], '#77634e'),
    box([-0.11, 2.1, 0.08], [0.26, 0.08, 0.18], '#a7ad9e'),
  ]

  const house = type === 'house'
  const tower = type === 'tower'
  const height = tower ? 1.5 : house ? 0.52 : 0.66
  const floors = tower ? [0.38, 0.68, 0.98, 1.28] : [0.34]
  const parts = [
    box([0, 0.025, 0], [0.87, 0.05, 0.87], '#cfc6ac'),
    box([0, height / 2 + 0.05, 0], [0.67, height, 0.62], house ? '#f4d4a5' : CITY_TYPES[type].color),
    house
      ? box([0, height + 0.19, 0], [0.48, 0.48, 0.73], '#c66950', Math.PI / 4)
      : box([0, height + 0.08, 0], [0.76, 0.08, 0.72], tower ? '#dadecf' : '#bd7548'),
    ...floors.flatMap(y => [
      box([-0.17, y, 0.315], [0.12, 0.14, 0.025], '#45697a'),
      box([0.17, y, 0.315], [0.12, 0.14, 0.025], '#45697a'),
      box([0.34, y, 0], [0.025, 0.14, 0.28], '#45697a'),
    ]),
    box([0, 0.16, 0.32], [0.12, 0.23, 0.035], '#6f5949'),
  ]
  if (type === 'shop') parts.push(box([0, 0.47, 0.37], [0.69, 0.065, 0.22], '#af5442'))
  return parts
}

const STRUCTURES = Object.fromEntries(Object.keys(CITY_TYPES)
  .filter(type => type !== 'road').map(type => [type, structure(type)]))
const ROADS = Array.from({ length: 16 }, (_, mask) => road(DIRECTIONS.map((_, index) => Boolean(mask & (1 << index)))))

export function buildingParts(building, buildings) {
  if (building.type !== 'road') return STRUCTURES[building.type]
  const mask = DIRECTIONS.reduce((bits, [dx, dy], index) => {
    const neighbor = buildings.get(tileKey(building.x + dx, building.y + dy))
    return neighbor?.type === 'road' || neighbor?.roomId ? bits | (1 << index) : bits
  }, 0)
  return ROADS[mask]
}

export function roadTintParts(building, buildings, color) {
  return buildingParts(building, buildings).filter(part => part.color === ASPHALT).map(part => ({
    ...part, color, at: [part.at[0], part.at[1] + 0.002, part.at[2]],
  }))
}
