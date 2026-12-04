export const CITY_SIZE = 12

export const CITY_TYPES = {
  house: { label: 'Ev', color: '#e88863', residents: 4, jobs: 0 },
  shop: { label: 'Dükkân', color: '#e8b460', residents: 0, jobs: 6 },
  tower: { label: 'Apartman', color: '#81a7cd', residents: 16, jobs: 0 },
  office: { label: 'Ofis', color: '#81becb', residents: 0, jobs: 18 },
  headquarters: { label: 'Genel Merkez', color: '#e8be72' },
  campus: { label: 'Kampüs', color: '#82c8ad' },
  complex: { label: 'Yönetim Kompleksi', color: '#b3a1d4' },
  landmark: { label: 'Şehir Kulesi', color: '#90b2e4' },
  park: { label: 'Park', color: '#69a981', residents: 0, jobs: 0 },
  road: { label: 'Yol', color: '#9da6a9', residents: 0, jobs: 0 },
}

export const tileKey = (x, y) => `${x},${y}`

export const CITY_DIRECTIONS = [
  { dx: -1, dy: 0, label: 'Batı', arrow: '↖' },
  { dx: 1, dy: 0, label: 'Doğu', arrow: '↘' },
  { dx: 0, dy: -1, label: 'Kuzey', arrow: '↗' },
  { dx: 0, dy: 1, label: 'Güney', arrow: '↙' },
]

export const chunkAt = (x, y) => tileKey(Math.floor(x / CITY_SIZE), Math.floor(y / CITY_SIZE))

export const canLinkRoom = type => type !== 'road' && type !== 'park'
