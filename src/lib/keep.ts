function backupKey(key: string) {
  return `mm-backup:${key}`
}

function canParse(value: string) {
  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

export function readKept(key: string) {
  const main = localStorage.getItem(key)
  if (main != null && canParse(main)) return main
  const backup = localStorage.getItem(backupKey(key))
  if (backup != null && canParse(backup)) return backup
  return null
}

const REV = 'mm-rev'
const pushListeners = new Set<() => void>()
const dataListeners = new Set<() => void>()

export function readRev() {
  const value = Number(localStorage.getItem(REV) || '0')
  return Number.isFinite(value) ? String(value) : '0'
}

export function watchKept(listener: () => void) {
  pushListeners.add(listener)
  return () => { pushListeners.delete(listener) }
}

export function subscribeKept(listener: () => void) {
  dataListeners.add(listener)
  return () => { dataListeners.delete(listener) }
}

function emitData() {
  for (const listener of dataListeners) listener()
}

export function writeKept(key: string, value: string, options?: { silent?: boolean }) {
  const current = localStorage.getItem(key)
  if (current === value) return
  if (current && canParse(current)) localStorage.setItem(backupKey(key), current)
  localStorage.setItem(key, value)
  const rev = Number(localStorage.getItem(REV) || '0')
  localStorage.setItem(REV, String(Number.isFinite(rev) ? rev + 1 : 1))
  emitData()
  if (!options?.silent) {
    for (const listener of pushListeners) listener()
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === 'mm-simple-v1' || event.key === 'mm-nouran-v1' || event.key === 'mm-saving-v1' || (event.key != null && event.key.startsWith('mm-backup:'))) {
      emitData()
    }
  })
}
