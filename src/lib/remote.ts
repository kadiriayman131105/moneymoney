import { readKept, watchKept, writeKept } from './keep.ts'

const MOI = 'mm-simple-v1'
const NOURAN = 'mm-nouran-v1'
const SAVING = 'mm-saving-v1'
const DIRTY = 'mm-sync-dirty'
const FORCE = 'mm-sync-force'
const BASE = 'mm-sync-rev'
const SNAP = 'mm-sync-snap'

export type SavingState = {
  goal: number
  endDate: string
  startedOn: string
  moves: unknown[]
}

export type CloudState = {
  moi: unknown[]
  nouran: { opening: number; moves: unknown[] }
  saving: SavingState
}

type RemoteSnapshot = { state: CloudState; rev: number }
type PushResult = { status: 'ok' | 'conflict' | 'fail'; remote: RemoteSnapshot | null }

export function markDirty() {
  localStorage.setItem(DIRTY, '1')
}

function emptySaving(): SavingState {
  return { goal: 0, endDate: '', startedOn: '', moves: [] }
}

function emptyState(): CloudState {
  return { moi: [], nouran: { opening: 0, moves: [] }, saving: emptySaving() }
}

function savingEmpty(saving: SavingState) {
  return saving.goal === 0 && saving.endDate === '' && saving.startedOn === '' && saving.moves.length === 0
}

function isEmpty(state: CloudState) {
  return state.moi.length === 0 && state.nouran.opening === 0 && state.nouran.moves.length === 0 && savingEmpty(state.saving)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (!isRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) out[key] = stable(value[key])
  return out
}

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b))
}

function sameSaving(a: SavingState, b: SavingState) {
  return a.goal === b.goal && a.endDate === b.endDate && a.startedOn === b.startedOn && sameJson(a.moves, b.moves)
}

function sameState(a: CloudState, b: CloudState) {
  return sameJson(a.moi, b.moi) && a.nouran.opening === b.nouran.opening && sameJson(a.nouran.moves, b.nouran.moves) && sameSaving(a.saving, b.saving)
}

function itemId(item: unknown) {
  if (!isRecord(item) || typeof item.id !== 'string' || item.id.length === 0) return null
  return item.id
}

function mergeRecord(base: unknown, local: unknown, remote: unknown): unknown {
  if (sameJson(local, remote) || sameJson(remote, base)) return local
  if (sameJson(local, base)) return remote
  if (!isRecord(local) || !isRecord(remote)) return local
  const ancestor = isRecord(base) ? base : {}
  const out: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (key === 'payments' && Array.isArray(local.payments) && Array.isArray(remote.payments)) {
      out.payments = mergeList(Array.isArray(ancestor.payments) ? ancestor.payments : [], local.payments, remote.payments)
      continue
    }
    const previous = ancestor[key]
    const left = local[key]
    const right = remote[key]
    if (sameJson(left, right) || sameJson(right, previous)) out[key] = left
    else if (sameJson(left, previous)) out[key] = right
    else out[key] = left
  }
  return out
}

function mergeList(base: unknown[], local: unknown[], remote: unknown[]) {
  const baseById = new Map<string, unknown>()
  const localById = new Map<string, unknown>()
  const remoteById = new Map<string, unknown>()
  for (const item of base) {
    const id = itemId(item)
    if (id) baseById.set(id, item)
  }
  for (const item of local) {
    const id = itemId(item)
    if (id) localById.set(id, item)
  }
  for (const item of remote) {
    const id = itemId(item)
    if (id) remoteById.set(id, item)
  }
  const ids: string[] = []
  const seen = new Set<string>()
  for (const item of [...local, ...remote]) {
    const id = itemId(item)
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  const merged: unknown[] = []
  for (const id of ids) {
    const previous = baseById.get(id)
    const left = localById.get(id)
    const right = remoteById.get(id)
    if (left && right) merged.push(mergeRecord(previous, left, right))
    else if (left) {
      if (previous && sameJson(left, previous)) continue
      merged.push(left)
    } else if (right) {
      if (previous && sameJson(right, previous)) continue
      merged.push(right)
    }
  }
  for (const item of local) if (!itemId(item)) merged.push(item)
  for (const item of remote) {
    if (itemId(item)) continue
    if (local.some((other) => sameJson(other, item))) continue
    merged.push(item)
  }
  return merged
}

function mergeOpening(base: number, local: number, remote: number) {
  if (local === remote || remote === base) return local
  if (local === base) return remote
  return local
}

function mergeText(base: string, local: string, remote: string) {
  if (local === remote || remote === base) return local
  if (local === base) return remote
  return local
}

function mergeState(base: CloudState, local: CloudState, remote: CloudState): CloudState {
  return {
    moi: mergeList(base.moi, local.moi, remote.moi),
    nouran: {
      opening: mergeOpening(base.nouran.opening, local.nouran.opening, remote.nouran.opening),
      moves: mergeList(base.nouran.moves, local.nouran.moves, remote.nouran.moves),
    },
    saving: {
      goal: mergeOpening(base.saving.goal, local.saving.goal, remote.saving.goal),
      endDate: mergeText(base.saving.endDate, local.saving.endDate, remote.saving.endDate),
      startedOn: mergeText(base.saving.startedOn, local.saving.startedOn, remote.saving.startedOn),
      moves: mergeList(base.saving.moves, local.saving.moves, remote.saving.moves),
    },
  }
}

function readSaving(value: unknown): SavingState | null {
  if (value == null) return emptySaving()
  if (!isRecord(value) || typeof value.goal !== 'number' || !Number.isFinite(value.goal)) return null
  if (typeof value.endDate !== 'string' || typeof value.startedOn !== 'string' || !Array.isArray(value.moves)) return null
  return { goal: value.goal, endDate: value.endDate, startedOn: value.startedOn, moves: value.moves }
}

export function readLocalState(): CloudState {
  const moiRaw = readKept(MOI)
  const nouranRaw = readKept(NOURAN)
  const savingRaw = readKept(SAVING)
  let moi: unknown[] = []
  let nouran = { opening: 0, moves: [] as unknown[] }
  let saving = emptySaving()
  try {
    if (moiRaw) {
      const parsed = JSON.parse(moiRaw) as unknown
      if (Array.isArray(parsed)) moi = parsed
    }
  } catch {
    moi = []
  }
  try {
    if (nouranRaw) {
      const parsed = JSON.parse(nouranRaw) as { opening?: unknown; moves?: unknown }
      if (typeof parsed.opening === 'number' && Array.isArray(parsed.moves)) {
        nouran = { opening: parsed.opening, moves: parsed.moves }
      }
    }
  } catch {
    nouran = { opening: 0, moves: [] }
  }
  try {
    if (savingRaw) {
      const parsed = readSaving(JSON.parse(savingRaw) as unknown)
      if (parsed) saving = parsed
    }
  } catch {
    saving = emptySaving()
  }
  return { moi, nouran, saving }
}

function writeLocal(state: CloudState) {
  writeKept(MOI, JSON.stringify(state.moi), { silent: true })
  writeKept(NOURAN, JSON.stringify(state.nouran), { silent: true })
  writeKept(SAVING, JSON.stringify(state.saving), { silent: true })
}

function readBase() {
  const raw = localStorage.getItem(BASE)
  if (raw == null) return null
  const value = Number(raw)
  return Number.isInteger(value) ? value : null
}

function readSnap(): CloudState {
  try {
    const raw = localStorage.getItem(SNAP)
    if (!raw) return emptyState()
    const parsed = JSON.parse(raw) as CloudState
    if (!parsed || !Array.isArray(parsed.moi) || !parsed.nouran || typeof parsed.nouran.opening !== 'number' || !Array.isArray(parsed.nouran.moves)) return emptyState()
    return { moi: parsed.moi, nouran: { opening: parsed.nouran.opening, moves: parsed.nouran.moves }, saving: readSaving(parsed.saving) ?? emptySaving() }
  } catch {
    return emptyState()
  }
}

function adopt(rev: number, state: CloudState) {
  localStorage.setItem(BASE, String(rev))
  localStorage.setItem(SNAP, JSON.stringify(state))
  localStorage.removeItem(DIRTY)
  localStorage.removeItem(FORCE)
}

function parseRemote(body: unknown): RemoteSnapshot | null {
  if (!isRecord(body) || !Array.isArray(body.moi) || !isRecord(body.nouran)) return null
  if (typeof body.nouran.opening !== 'number' || !Array.isArray(body.nouran.moves)) return null
  const saving = readSaving(body.saving)
  if (!saving) return null
  const rev = typeof body.rev === 'number' ? body.rev : Number(body.rev)
  if (!Number.isInteger(rev)) return null
  return { state: { moi: body.moi, nouran: { opening: body.nouran.opening, moves: body.nouran.moves }, saving }, rev }
}

async function readBody(response: Response) {
  const type = response.headers.get('content-type') || ''
  if (!type.includes('application/json')) return null
  return response.json() as Promise<unknown>
}

function applyRemote(remote: RemoteSnapshot) {
  if (localStorage.getItem(DIRTY) === '1' || localStorage.getItem(FORCE) === '1') return
  if (!sameState(readLocalState(), remote.state)) writeLocal(remote.state)
  if (localStorage.getItem(DIRTY) === '1' || localStorage.getItem(FORCE) === '1') return
  adopt(remote.rev, remote.state)
}

async function pushState(force: boolean): Promise<PushResult> {
  const payload = readLocalState()
  const baseRev = readBase()
  try {
    const response = await fetch('/api/state', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, baseRev, force }),
    })
    const body = await readBody(response)
    if (response.status === 409) return { status: 'conflict', remote: parseRemote(body) }
    if (!response.ok || !isRecord(body) || typeof body.rev === 'undefined' || body.rev === null || !Number.isInteger(Number(body.rev))) return { status: 'fail', remote: null }
    const rev = Number(body.rev)
    localStorage.setItem(BASE, String(rev))
    localStorage.setItem(SNAP, JSON.stringify(payload))
    if (sameState(readLocalState(), payload)) {
      localStorage.removeItem(DIRTY)
      localStorage.removeItem(FORCE)
    }
    return { status: 'ok', remote: null }
  } catch {
    return { status: 'fail', remote: null }
  }
}

async function fetchRemote() {
  try {
    const response = await fetch('/api/state', { credentials: 'include' })
    if (!response.ok) return null
    return parseRemote(await readBody(response))
  } catch {
    return null
  }
}

async function reconcile(depth: number): Promise<void> {
  if (depth > 2) return
  const remote = await fetchRemote()
  if (!remote) return
  const local = readLocalState()
  const base = readBase()
  const dirty = localStorage.getItem(DIRTY) === '1'
  const force = localStorage.getItem(FORCE) === '1'

  if (!dirty && !force) {
    if (base === remote.rev) return
    if (sameState(local, remote.state)) {
      adopt(remote.rev, local)
      return
    }
    if (base == null && !isEmpty(local) && !isEmpty(remote.state)) {
      const merged = mergeState(emptyState(), local, remote.state)
      if (sameState(merged, remote.state)) {
        applyRemote(remote)
        return
      }
      writeLocal(merged)
      markDirty()
      const pushed = await pushState(false)
      if (pushed.status === 'conflict') await settleConflict(pushed.remote, depth)
      return
    }
    if (isEmpty(remote.state) && !isEmpty(local)) {
      const pushed = await pushState(false)
      if (pushed.status === 'conflict') await settleConflict(pushed.remote, depth)
      return
    }
    applyRemote(remote)
    return
  }

  if (!force && base === null && !isEmpty(remote.state) && !isEmpty(local) && !sameState(local, remote.state)) {
    writeLocal(mergeState(emptyState(), local, remote.state))
    localStorage.setItem(BASE, String(remote.rev))
    localStorage.setItem(SNAP, JSON.stringify(remote.state))
  } else if (!force && base !== null && base !== remote.rev) {
    writeLocal(mergeState(readSnap(), local, remote.state))
    localStorage.setItem(BASE, String(remote.rev))
    localStorage.setItem(SNAP, JSON.stringify(remote.state))
  }

  const pushed = await pushState(force)
  if (pushed.status === 'conflict' && !force) await settleConflict(pushed.remote, depth)
}

async function settleConflict(remote: RemoteSnapshot | null, depth: number) {
  if (!remote) return
  writeLocal(mergeState(readSnap(), readLocalState(), remote.state))
  localStorage.setItem(BASE, String(remote.rev))
  localStorage.setItem(SNAP, JSON.stringify(remote.state))
  await reconcile(depth + 1)
}

let tail: Promise<void> = Promise.resolve()

function enqueue<T>(task: () => Promise<T>) {
  const run = tail.then(task, task)
  tail = run.then(() => undefined, () => undefined)
  return run
}

export async function loginOnline(password: string, remember: boolean) {
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password, remember }),
    })
    const type = response.headers.get('content-type') || ''
    if (!type.includes('application/json')) return 'offline' as const
    if (response.status === 503) return 'offline' as const
    if (!response.ok) return 'bad' as const
    return 'ok' as const
  } catch {
    return 'offline' as const
  }
}

export function syncAfterLogin() {
  return enqueue(() => reconcile(0))
}

let started = false
let timer = 0

export function startSync() {
  if (started) return
  started = true
  watchKept(() => {
    markDirty()
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      enqueue(async () => {
        if (localStorage.getItem(DIRTY) === '1' || localStorage.getItem(FORCE) === '1') await reconcile(0)
      })
    }, 600)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') enqueue(() => reconcile(0))
  })
  window.setInterval(() => {
    if (document.visibilityState !== 'visible') return
    enqueue(() => reconcile(0))
  }, 15000)
}

