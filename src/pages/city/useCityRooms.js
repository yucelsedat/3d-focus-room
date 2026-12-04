import { useEffect, useState } from 'react'

const ROOMS_API = `${import.meta.env.VITE_API_URL ?? ''}/api/rooms`

export function useCityRooms() {
  const [rooms, setRooms] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    async function loadRooms() {
      try {
        const response = await fetch(ROOMS_API, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const available = await response.json()
        if (!controller.signal.aborted) setRooms(available)
      } catch {
        if (!controller.signal.aborted) setError('Oda listesi yüklenemedi.')
      }
    }
    void loadRooms()
    return () => controller.abort()
  }, [])

  return { rooms, error }
}
