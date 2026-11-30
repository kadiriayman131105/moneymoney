import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { readRev, subscribeKept, writeKept } from './keep.ts'
import { markDirty } from './remote.ts'

export function useKeptValue<T>(
  key: string,
  load: () => { value: T; protect: boolean },
  encode: (value: T) => string,
): [T, Dispatch<SetStateAction<T>>] {
  const loadRef = useRef(load)
  const encodeRef = useRef(encode)
  const [loaded] = useState(load)
  const protect = useRef(loaded.protect)
  const [value, setValue] = useState(loaded.value)
  const rev = useRef(readRev())
  const skipWrite = useRef(false)
  const valueRef = useRef(value)

  useEffect(() => {
    loadRef.current = load
    encodeRef.current = encode
    valueRef.current = value
  }, [load, encode, value])

  useEffect(() => {
    if (protect.current) return
    if (skipWrite.current) {
      skipWrite.current = false
      return
    }
    if (readRev() !== rev.current) {
      const next = loadRef.current()
      protect.current = next.protect
      rev.current = readRev()
      if (encodeRef.current(next.value) === encodeRef.current(valueRef.current)) return
      skipWrite.current = true
      setValue(next.value)
      return
    }
    writeKept(key, encodeRef.current(value))
    rev.current = readRev()
  }, [key, value])

  useEffect(() => {
    return subscribeKept(() => {
      const current = readRev()
      if (current === rev.current) return
      const next = loadRef.current()
      protect.current = next.protect
      rev.current = current
      if (encodeRef.current(next.value) === encodeRef.current(valueRef.current)) return
      skipWrite.current = true
      setValue(next.value)
    })
  }, [])

  const setUser = useCallback((action: SetStateAction<T>) => {
    markDirty()
    setValue(action)
  }, [])

  return [value, setUser]
}
