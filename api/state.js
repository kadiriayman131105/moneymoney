import { readSession } from './auth.js'
import { db, readyToStore } from './db.js'

function asData(value) {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function clean(body) {
  if (!body || typeof body !== 'object') return null
  const moi = asData(body.moi)
  const nouran = asData(body.nouran)
  if (!Array.isArray(moi)) return null
  if (!nouran || typeof nouran !== 'object' || typeof nouran.opening !== 'number' || !Array.isArray(nouran.moves)) return null
  const next = { moi, nouran: { opening: nouran.opening, moves: nouran.moves } }
  if (JSON.stringify(next).length > 800000) return null
  return next
}

function requestBody(request) {
  if (typeof request.body === 'string') {
    try {
      return JSON.parse(request.body)
    } catch {
      return null
    }
  }
  return request.body
}

export default async function handler(request, response) {
  if (!readyToStore()) {
    response.status(503).json({ error: 'offline' })
    return
  }
  if (!readSession(request)) {
    response.status(401).json({ error: 'locked' })
    return
  }
  const sql = await db()
  if (request.method === 'GET') {
    const rows = await sql`select moi, nouran, rev from app_state where id = 1`
    const row = rows[0]
    const cleaned = clean(row ? { moi: row.moi, nouran: row.nouran } : { moi: [], nouran: { opening: 0, moves: [] } })
    if (!cleaned) {
      response.status(500).json({ error: 'bad' })
      return
    }
    response.status(200).json({ ...cleaned, rev: row ? Number(row.rev) : 0 })
    return
  }
  if (request.method === 'PUT') {
    const body = requestBody(request)
    const next = clean(body)
    if (!next) {
      response.status(400).json({ error: 'bad' })
      return
    }
    const moi = JSON.stringify(next.moi)
    const nouran = JSON.stringify(next.nouran)
    const force = body.force === true
    const hasBase = Number.isInteger(body.baseRev)
    const existing = await sql`select rev from app_state where id = 1`
    if (!existing.length) {
      const inserted = await sql`insert into app_state (id, moi, nouran, updated_at, rev)
        values (1, ${moi}::jsonb, ${nouran}::jsonb, now(), 1)
        on conflict (id) do nothing
        returning rev`
      if (inserted.length) {
        response.status(200).json({ ok: true, rev: Number(inserted[0].rev) })
        return
      }
    }
    const currentRows = await sql`select moi, nouran, rev from app_state where id = 1`
    const current = currentRows[0]
    if (!current) {
      response.status(500).json({ error: 'bad' })
      return
    }
    const currentRev = Number(current.rev)
    const allowed = force || (hasBase && body.baseRev === currentRev) || (!hasBase && currentRev === 0)
    if (!allowed) {
      const cleaned = clean(current)
      response.status(409).json(cleaned ? { error: 'conflict', ...cleaned, rev: currentRev } : { error: 'conflict', rev: currentRev })
      return
    }
    const updated = await sql`update app_state
      set moi = ${moi}::jsonb, nouran = ${nouran}::jsonb, updated_at = now(), rev = rev + 1
      where id = 1 and rev = ${currentRev}
      returning rev`
    if (!updated.length) {
      const again = await sql`select moi, nouran, rev from app_state where id = 1`
      const row = again[0]
      const cleaned = row ? clean(row) : null
      response.status(409).json(cleaned ? { error: 'conflict', ...cleaned, rev: Number(row.rev) } : { error: 'conflict' })
      return
    }
    response.status(200).json({ ok: true, rev: Number(updated[0].rev) })
    return
  }
  response.status(405).json({ error: 'method' })
}
