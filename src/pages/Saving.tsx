import { useState, type FormEvent } from 'react'
import { AmountField, Button, DateField, ErrorText, Segmented, Sheet, TextField } from '../components/ui.tsx'
import { isISODate, monthKey, monthLabel, parseISO, shiftMonth, shortDate, todayISO } from '../lib/dates.ts'
import { amountToInput, mad, madSigned, parseAmount, round2 } from '../lib/format.ts'
import { readKept } from '../lib/keep.ts'
import { useKeptValue } from '../lib/kept-state.ts'

type Kind = 'in' | 'out'

type Move = {
  id: string
  kind: Kind
  amount: number
  date: string
  note: string
}

type Book = {
  goal: number
  endDate: string
  startedOn: string
  moves: Move[]
}

const KEY = 'mm-saving-v1'
const BAND = 200

function monthIndex(isoDate: string) {
  const [year, month] = isoDate.split('-').map(Number)
  return year * 12 + month - 1
}

function monthsBetween(start: string, end: string) {
  return Math.max(1, monthIndex(end) - monthIndex(start))
}

function longDate(isoDate: string) {
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(parseISO(isoDate))
}

function percentOf(saved: number, goal: number) {
  if (goal <= 0 || saved <= 0) return 0
  const raw = Math.round((saved / goal) * 100)
  if (saved + 0.001 >= goal) return raw
  return Math.min(99, raw)
}

function netOf(moves: Move[]) {
  return round2(moves.reduce((sum, move) => sum + (move.kind === 'out' ? -move.amount : move.amount), 0))
}

function hasGoal(book: Book) {
  return book.goal > 0 && isISODate(book.endDate) && isISODate(book.startedOn) && book.endDate > book.startedOn
}

function planOf(book: Book, today: string) {
  const months = monthsBetween(book.startedOn, book.endDate)
  const monthly = round2(book.goal / months)
  const floor = round2(Math.max(0, monthly - BAND))
  const stretch = round2(monthly + BAND)
  const startYm = monthKey(book.startedOn)
  const keys = Array.from({ length: months }, (_, index) => shiftMonth(startYm, index))
  const todayYm = monthKey(today)
  const afterEnd = todayYm > monthKey(book.endDate)
  const rawStep = monthIndex(today) - monthIndex(book.startedOn) + 1
  const step = afterEnd ? months : Math.min(months, Math.max(1, rawStep))
  const expected = round2((book.goal * step) / months)
  const monthsLeft = afterEnd ? 0 : months - step + 1
  return { months, monthly, floor, stretch, keys, step, expected, monthsLeft, afterEnd, todayYm }
}

function normalize(row: Partial<Move>): Move | null {
  if (!row.id || (row.kind !== 'in' && row.kind !== 'out')) return null
  if (typeof row.amount !== 'number' || !Number.isFinite(row.amount) || row.amount <= 0) return null
  if (!row.date || !isISODate(row.date)) return null
  return {
    id: row.id,
    kind: row.kind,
    amount: round2(row.amount),
    date: row.date,
    note: typeof row.note === 'string' ? row.note : '',
  }
}

function load(): { book: Book; protect: boolean } {
  const empty: Book = { goal: 0, endDate: '', startedOn: '', moves: [] }
  try {
    const raw = readKept(KEY)
    if (!raw) return { book: empty, protect: false }
    const data = JSON.parse(raw) as Partial<Book>
    const moves = Array.isArray(data.moves) ? data.moves.flatMap((row) => {
      const move = normalize(row)
      return move ? [move] : []
    }) : []
    const book: Book = {
      goal: typeof data.goal === 'number' && Number.isFinite(data.goal) && data.goal > 0 ? round2(data.goal) : 0,
      endDate: typeof data.endDate === 'string' && isISODate(data.endDate) ? data.endDate : '',
      startedOn: typeof data.startedOn === 'string' && isISODate(data.startedOn) ? data.startedOn : '',
      moves,
    }
    const had = (typeof data.goal === 'number' && data.goal > 0) || (Array.isArray(data.moves) && data.moves.length > 0)
    const blank = book.goal === 0 && book.moves.length === 0
    return { book, protect: had && blank }
  } catch {
    return { book: empty, protect: true }
  }
}

function Track({ value, mark }: { value: number; mark?: number }) {
  const width = Math.max(0, Math.min(100, value))
  const tick = mark == null ? null : Math.max(0, Math.min(100, mark))
  return (
    <div className="relative h-3 overflow-hidden rounded-full bg-soft">
      <div className="h-full rounded-full bg-gold" style={{ width: `${width}%` }} />
      {tick != null && <span className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${tick}%` }} />}
    </div>
  )
}

export function Saving() {
  const [book, setBook] = useKeptValue(KEY, () => {
    const loaded = load()
    return { value: loaded.book, protect: loaded.protect }
  }, (value) => JSON.stringify(value))
  const [goalOpen, setGoalOpen] = useState(false)
  const [goalAmount, setGoalAmount] = useState('')
  const [goalDate, setGoalDate] = useState('')
  const [goalError, setGoalError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [kind, setKind] = useState<Kind>('in')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayISO())
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const today = todayISO()
  const ready = hasGoal(book)
  const plan = ready ? planOf(book, today) : null
  const saved = netOf(book.moves)
  const editing = book.moves.find((move) => move.id === editId) ?? null
  const monthNet = plan ? netOf(book.moves.filter((move) => monthKey(move.date) === plan.todayYm)) : 0
  const pct = plan ? percentOf(saved, book.goal) : 0
  const bar = plan && book.goal > 0 ? Math.max(0, Math.min(100, (Math.max(0, saved) / book.goal) * 100)) : 0
  const monthBar = plan && plan.stretch > 0 ? (Math.max(0, monthNet) / plan.stretch) * 100 : 0
  const floorTick = plan && plan.stretch > 0 ? (plan.floor / plan.stretch) * 100 : 0

  function openGoal() {
    setGoalAmount(book.goal > 0 ? amountToInput(book.goal) : '')
    setGoalDate(isISODate(book.endDate) ? book.endDate : '')
    setGoalError(null)
    setGoalOpen(true)
  }

  function resetMove() {
    setKind('in')
    setAmount('')
    setDate(todayISO())
    setNote('')
    setError(null)
  }

  function readMove() {
    const parsed = parseAmount(amount)
    if (parsed == null) {
      setError('Écris le montant.')
      return null
    }
    if (!isISODate(date)) {
      setError('Choisis une date.')
      return null
    }
    return { kind, amount: parsed, date, note: note.trim() }
  }

  const draftStart = isISODate(book.startedOn) ? book.startedOn : today
  const draftGoal = parseAmount(goalAmount)
  const draftMonths = isISODate(goalDate) && goalDate > draftStart ? monthsBetween(draftStart, goalDate) : null
  const draftMonthly = draftGoal != null && draftMonths != null ? round2(draftGoal / draftMonths) : null

  function saveGoal(event: FormEvent) {
    event.preventDefault()
    const parsed = parseAmount(goalAmount)
    if (parsed == null) {
      setGoalError('Écris le montant à atteindre.')
      return
    }
    if (!isISODate(goalDate)) {
      setGoalError('Choisis la date de fin.')
      return
    }
    const startedOn = isISODate(book.startedOn) ? book.startedOn : todayISO()
    if (goalDate <= startedOn) {
      setGoalError('Choisis une date après le départ.')
      return
    }
    setBook((current) => ({ ...current, goal: parsed, endDate: goalDate, startedOn }))
    setGoalOpen(false)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const next = readMove()
    if (!next) return
    setBook((current) => ({
      ...current,
      moves: [{ id: crypto.randomUUID(), ...next }, ...current.moves],
    }))
    setOpen(false)
    resetMove()
  }

  function openEdit(move: Move) {
    setEditId(move.id)
    setKind(move.kind)
    setAmount(amountToInput(move.amount))
    setDate(move.date)
    setNote(move.note)
    setError(null)
  }

  function saveEdit(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    const next = readMove()
    if (!next) return
    setBook((current) => ({
      ...current,
      moves: current.moves.map((move) => move.id === editing.id ? { ...move, ...next } : move),
    }))
    setEditId(null)
    resetMove()
  }

  function remove(id: string) {
    setBook((current) => ({ ...current, moves: current.moves.filter((move) => move.id !== id) }))
    setEditId(null)
    resetMove()
  }

  const left = plan ? round2(book.goal - saved) : 0
  const pace = plan ? paceLine(saved, book.goal, plan.expected) : ''
  const monthLine = plan ? monthStatus(monthNet, plan.floor, plan.stretch) : ''
  const catchLine = plan ? catchUp(left, plan.monthsLeft, plan.afterEnd) : ''
  const planned = new Set(plan?.keys ?? [])
  const outside = book.moves.filter((move) => !planned.has(monthKey(move.date)))

  return (
    <div className="mx-auto w-full max-w-md px-4 pt-3 pb-28">
      {!ready || !plan ? (
        <section className="rounded-lg bg-elev px-4 py-6 text-center shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
          <p className="text-xl font-bold">Un objectif</p>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            Écris le total à atteindre et la date de fin. Le rythme du mois est ce total divisé par les mois, avec 200 DH en dessous et 200 DH au-dessus.
          </p>
          <Button className="mt-4" onClick={openGoal}>Définir l’objectif</Button>
        </section>
      ) : (
        <>
          <section className="rounded-lg bg-elev px-4 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] text-muted">Mis de côté</p>
                <p className="num mt-1 text-3xl font-bold">{mad(saved)}</p>
              </div>
              <button type="button" className="text-[13px] font-semibold text-gold" onClick={openGoal}>Modifier</button>
            </div>
            <div className="mt-4">
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <p className="text-[13px] text-muted">{mad(Math.max(0, saved))} sur {mad(book.goal)}</p>
                <p className="num text-lg font-bold text-gold">{pct} %</p>
              </div>
              <Track value={bar} />
            </div>
            <p className="mt-3 text-[15px] font-semibold">Mois {plan.step} sur {plan.months}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              À ce stade, tu devrais avoir {mad(plan.expected)}. {pace}
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              Jusqu’au {longDate(book.endDate)}. Rythme {mad(plan.monthly)} · plancher {mad(plan.floor)} · mois fort {mad(plan.stretch)}.
            </p>
          </section>

          <section className="mt-3 rounded-lg bg-elev px-4 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
            <p className="text-[13px] text-muted">Ce mois · <span className="capitalize">{monthLabel(plan.todayYm)}</span></p>
            <p className="num mt-1 text-xl font-bold">{mad(monthNet)}</p>
            <div className="mt-3">
              <Track value={monthBar} mark={floorTick} />
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">{monthLine} Le trait marque le plancher.</p>
            {catchLine && <p className="mt-2 text-[15px] font-semibold">{catchLine}</p>}
          </section>

          <button
            type="button"
            className="mt-3 flex w-full items-center gap-3 rounded-lg bg-elev px-3 py-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.1)]"
            onClick={() => { resetMove(); setOpen(true) }}
          >
            <span className="grid h-10 w-10 place-items-center rounded-full bg-gold text-xl font-semibold text-on">+</span>
            <span className="text-[15px] text-muted">Ajouter le montant du mois</span>
          </button>

          <h2 className="mt-5 mb-2 px-1 text-[15px] font-bold">Les mois</h2>
          <div className="space-y-2">
            {plan.keys.map((ym) => (
              <MonthBlock
                key={ym}
                ym={ym}
                todayYm={plan.todayYm}
                floor={plan.floor}
                stretch={plan.stretch}
                moves={book.moves.filter((move) => monthKey(move.date) === ym)}
                onOpen={openEdit}
              />
            ))}
          </div>

          {outside.length > 0 && (
            <>
              <h2 className="mt-5 mb-2 px-1 text-[15px] font-bold">En dehors du plan</h2>
              <div className="space-y-2">
                {outside
                  .slice()
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((move) => <MoveRow key={move.id} move={move} onOpen={openEdit} />)}
              </div>
            </>
          )}

          <button
            type="button"
            className="fixed right-4 bottom-6 grid h-14 w-14 place-items-center rounded-full bg-gold text-3xl font-semibold text-on shadow-[0_4px_12px_rgba(8,102,255,0.45)]"
            aria-label="Ajouter"
            onClick={() => { resetMove(); setOpen(true) }}
          >
            +
          </button>
        </>
      )}

      <Sheet open={goalOpen} title={ready ? 'Modifier l’objectif' : 'Objectif'} onClose={() => setGoalOpen(false)}>
        <form onSubmit={saveGoal}>
          <p className="mb-3 text-sm leading-relaxed text-muted">
            {isISODate(book.startedOn)
              ? `Le départ reste le ${longDate(book.startedOn)}. Le rythme est l’objectif divisé par les mois. Le plancher est 200 DH en dessous, le mois fort 200 DH au-dessus.`
              : 'Le rythme est l’objectif divisé par les mois. Le plancher est 200 DH en dessous, le mois fort 200 DH au-dessus.'}
          </p>
          <AmountField label="Objectif" value={goalAmount} onChange={setGoalAmount} />
          <DateField label="Date de fin" value={goalDate} onChange={setGoalDate} />
          {draftMonthly != null && draftMonths != null && (
            <p className="mb-3 text-sm leading-relaxed text-muted">
              {draftMonths} mois · {mad(draftMonthly)} par mois · entre {mad(round2(Math.max(0, draftMonthly - BAND)))} et {mad(round2(draftMonthly + BAND))}.
            </p>
          )}
          <ErrorText>{goalError}</ErrorText>
          <Button type="submit" className="w-full">Enregistrer</Button>
        </form>
      </Sheet>

      <Sheet open={open} title="Ajouter" onClose={() => setOpen(false)}>
        <MoveForm
          kind={kind}
          amount={amount}
          date={date}
          note={note}
          error={error}
          onKind={setKind}
          onAmount={setAmount}
          onDate={setDate}
          onNote={setNote}
          onSubmit={submit}
        />
      </Sheet>

      <Sheet open={editing != null} title="Modifier" onClose={() => setEditId(null)}>
        {editing && (
          <>
            <MoveForm
              kind={kind}
              amount={amount}
              date={date}
              note={note}
              error={error}
              onKind={setKind}
              onAmount={setAmount}
              onDate={setDate}
              onNote={setNote}
              onSubmit={saveEdit}
            />
            <Button tone="danger" className="mt-3 w-full" onClick={() => { if (window.confirm('Supprimer ce montant ?')) remove(editing.id) }}>Supprimer</Button>
          </>
        )}
      </Sheet>
    </div>
  )
}

function paceLine(saved: number, goal: number, expected: number) {
  if (saved + 0.001 >= goal) {
    const extra = round2(saved - goal)
    return extra > 0.001 ? `Objectif atteint, avec ${mad(extra)} de plus.` : 'Objectif atteint.'
  }
  const delta = round2(saved - expected)
  if (Math.abs(delta) < 0.01) return 'Tu es dans le rythme.'
  if (delta > 0) return `Tu es en avance de ${mad(delta)}.`
  return `Il te manque ${mad(Math.abs(delta))} par rapport au rythme.`
}

function monthStatus(net: number, floor: number, stretch: number) {
  if (net + 0.001 >= stretch) return 'Mois fort.'
  if (net + 0.001 >= floor) return 'Mois réussi.'
  return `Il te manque ${mad(round2(floor - net))} pour le plancher.`
}

function catchUp(left: number, monthsLeft: number, afterEnd: boolean) {
  if (left <= 0.001) return ''
  if (afterEnd || monthsLeft <= 0) return `La date est passée. Il reste ${mad(left)}.`
  return `Pour finir à temps, il faut ${mad(round2(left / monthsLeft))} par mois.`
}

function monthWord(ym: string, todayYm: string, net: number, floor: number, stretch: number) {
  if (ym > todayYm) return 'À venir'
  if (net + 0.001 >= stretch) return 'Mois fort'
  if (net + 0.001 >= floor) return 'Mois réussi'
  if (ym === todayYm) return 'En cours'
  return 'En dessous'
}

function MonthBlock({
  ym,
  todayYm,
  floor,
  stretch,
  moves,
  onOpen,
}: {
  ym: string
  todayYm: string
  floor: number
  stretch: number
  moves: Move[]
  onOpen: (move: Move) => void
}) {
  const net = netOf(moves)
  const word = monthWord(ym, todayYm, net, floor, stretch)
  const future = ym > todayYm
  const sorted = moves.slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  return (
    <section className={ym === todayYm ? 'rounded-lg border-2 border-gold bg-elev px-3 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.08)]' : 'rounded-lg bg-elev px-3 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.08)]'}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[15px] font-semibold capitalize">{monthLabel(ym)}</p>
        <p className="num text-[15px] font-bold">{future && moves.length === 0 ? '—' : mad(net)}</p>
      </div>
      <p className={word === 'En dessous' ? 'mt-0.5 text-[13px] text-bad' : word === 'Mois fort' || word === 'Mois réussi' ? 'mt-0.5 text-[13px] text-good' : 'mt-0.5 text-[13px] text-muted'}>{word}</p>
      {sorted.length > 0 && (
        <div className="mt-2 space-y-1 border-t border-line pt-2">
          {sorted.map((move) => <MoveRow key={move.id} move={move} onOpen={onOpen} />)}
        </div>
      )}
    </section>
  )
}

function MoveRow({ move, onOpen }: { move: Move; onOpen: (move: Move) => void }) {
  return (
    <button type="button" onClick={() => onOpen(move)} className="flex w-full items-center gap-3 py-1 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-muted">{shortDate(move.date)}{move.note ? ` · ${move.note}` : ''}</span>
      </span>
      <span className={move.kind === 'out' ? 'num text-[15px] font-bold text-bad' : 'num text-[15px] font-bold text-good'}>
        {madSigned(move.amount, move.kind === 'out' ? -1 : 1)}
      </span>
    </button>
  )
}

function MoveForm({
  kind,
  amount,
  date,
  note,
  error,
  onKind,
  onAmount,
  onDate,
  onNote,
  onSubmit,
}: {
  kind: Kind
  amount: string
  date: string
  note: string
  error: string | null
  onKind: (kind: Kind) => void
  onAmount: (value: string) => void
  onDate: (value: string) => void
  onNote: (value: string) => void
  onSubmit: (event: FormEvent) => void
}) {
  return (
    <form onSubmit={onSubmit}>
      <Segmented
        value={kind}
        onChange={onKind}
        options={[
          { id: 'in', label: 'Je mets de côté' },
          { id: 'out', label: 'Je retire' },
        ]}
      />
      <AmountField value={amount} onChange={onAmount} />
      <DateField value={date} onChange={onDate} />
      <TextField label="Note" value={note} onChange={onNote} placeholder="Salaire, côté…" />
      <ErrorText>{error}</ErrorText>
      <Button type="submit" className="w-full">Enregistrer</Button>
    </form>
  )
}
