import { useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Theme } from '@astryxdesign/core/theme'
import { matchaTheme } from '@astryxdesign/theme-matcha/built'
import '@astryxdesign/theme-matcha/theme.css'

export default function CityMapMenu({ maps, activeMap, busy, loadError, reload, request, onChange, onSelect }) {
  const [dialog, setDialog] = useState(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const deleting = Boolean(dialog?.map)
  const target = dialog?.map

  function openDialog(map) {
    setName('')
    setError('')
    setDialog({ map })
  }

  function closeDialog() {
    if (!pending.current) setDialog(null)
  }

  async function submit(event) {
    event.preventDefault()
    if (pending.current || (!deleting && !name.trim())) return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      if (deleting) {
        await request('/maps/' + encodeURIComponent(target.id), 'DELETE')
        const remaining = maps.filter(map => map.id !== target.id)
        onChange(remaining)
        if (target.id === activeMap?.id) onSelect(remaining[0]?.id)
      } else {
        if (name.trim().length > 60) throw new Error('Harita adı en fazla 60 karakter olabilir.')
        const created = await request('/maps', 'POST', { name: name.trim() })
        onChange([...maps, created])
        onSelect(created.id)
      }
      setDialog(null)
    } catch (failure) {
      setError(failure.message)
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  const items = maps ? [
    { label: 'Yeni harita', icon: 'plus', onClick: () => openDialog() },
    { type: 'divider' },
    ...maps.map(map => ({
      label: map.name,
      description: map.id === activeMap?.id ? 'Açık harita' : undefined,
      onClick: () => onSelect(map.id),
    })),
    { type: 'divider' },
    maps.length > 1 ? {
      label: 'Harita sil',
      items: maps.map(map => ({ label: map.name, variant: 'destructive', onClick: () => openDialog(map) })),
    } : { label: 'Harita sil', description: 'En az bir harita kalmalı', isDisabled: true },
  ] : [{ label: 'Haritaları yeniden yükle', onClick: reload }]

  return (
    <HStack className="city-map-menu" vAlign="center">
      <Theme theme={matchaTheme} mode="dark">
        <DropdownMenu button={{ label: 'Haritalar', size: 'sm', variant: 'secondary', isDisabled: busy || (!maps && !loadError) }}
          items={items} menuWidth="15rem" menuMaxHeight={360} />
        {dialog && (
          <Dialog isOpen onOpenChange={closeDialog} purpose={saving ? 'required' : 'form'} width="24rem">
            <DialogHeader title={deleting ? 'Haritayı sil' : 'Yeni harita'} hasDivider={false} />
            <form onSubmit={submit}>
              <VStack gap={4}>
                {deleting ? (
                  <Text>“{target.name}” haritası, yapıları ve bölge genişletmeleri silinecek. Bağlı odalar Rooms sayfasında kalacak.</Text>
                ) : (
                  <TextInput label="Harita adı" value={name} onChange={setName} hasAutoFocus isDisabled={saving} />
                )}
                {error && <Text role="alert">{error}</Text>}
                <HStack gap={2} hAlign="end">
                  <Button label="Vazgeç" onClick={closeDialog} isDisabled={saving} />
                  <Button label={deleting ? 'Haritayı sil' : 'Haritayı oluştur'} type="submit"
                    variant={deleting ? 'destructive' : 'primary'} isLoading={saving}
                    isDisabled={saving || (!deleting && !name.trim())} />
                </HStack>
              </VStack>
            </form>
          </Dialog>
        )}
      </Theme>
    </HStack>
  )
}
