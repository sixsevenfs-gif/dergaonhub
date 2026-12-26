import { useState } from 'react'
import { Plus, Star, Trash2 } from 'lucide-react'
import { deleteManagerNote, managerNotes, saveManagerNote } from '../../lib/managerBook.js'
import { useData } from '../../lib/useData.js'
import { fmtDateTime } from '../../lib/format.js'
import { ErrorNote, Sheet, Switch, box, green, plain, toast, useRun } from './bits.jsx'

// Anything to remember (update 151): the important notes on top. The owner sees them in Admin → Manager.
export default function Notes() {
  const { data: notes, error, reload } = useData(managerNotes)
  const [open, setOpen] = useState(null)      // a note, or {} for a new one
  return (
    <div className="space-y-4">
      <button type="button" onClick={() => setOpen({})} className={green}><Plus size={19} /> Write a note</button>
      <ErrorNote text={error?.message} />
      {!notes && !error && <div className={`${box} h-32 animate-pulse`} />}
      {notes && !notes.length && <p className={`${box} p-6 text-center text-[15px] text-neutral-700`}>No notes yet. Write anything you must not forget: who owes money, who to call, what a restaurant said.</p>}
      <ul className="space-y-2">
        {(notes ?? []).map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => setOpen(n)} className={`${box} block w-full p-4 text-left ${n.important ? '!bg-[#fff6da]' : ''}`}>
              <span className="flex items-start gap-3">{n.important && <Star size={18} className="mt-0.5 shrink-0 fill-[#e0a100] text-[#e0a100]" aria-label="Important" />}<span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[16px]">{n.body}</span></span>
              <span className="mt-2 block text-[13px] text-neutral-700">{n.by_name && `${n.by_name} · `}{fmtDateTime(n.updated_at)}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && <Edit note={open} onClose={() => setOpen(null)} done={reload} />}
    </div>
  )
}

function Edit({ note, onClose, done }) {
  const [body, setBody] = useState(note.body ?? '')
  const [important, setImportant] = useState(!!note.important)
  const { busy, error, run } = useRun()
  // A new note is not sent twice: there would be two of it.
  const save = async () => { if (await run(() => saveManagerNote({ id: note.id ?? null, body, important }), { once: !note.id })) { await done(); toast('Note saved'); onClose() } }
  const remove = async () => { if (window.confirm('Delete this note?') && await run(() => deleteManagerNote(note.id))) { await done(); toast('Note deleted'); onClose() } }
  return (
    <Sheet title={note.id ? 'Note' : 'New note'} onClose={onClose}>
      <div className="space-y-3">
        <textarea aria-label="Note" rows={6} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write here" className="w-full rounded-2xl border border-black/15 bg-[#fff] p-4 text-[17px] leading-relaxed focus:border-[#1f6b3a] focus:outline-none" />
        <div className="flex items-center justify-between gap-3"><span className="text-[16px] font-semibold">Important: keep it on top</span><Switch on={important} label="Important" onChange={setImportant} /></div>
        <ErrorNote text={error} />
        <button type="button" disabled={busy || !body.trim()} onClick={save} className={green}>{busy ? 'Saving…' : 'Save'}</button>
        {note.id && <button type="button" disabled={busy} onClick={remove} className={`${plain} text-red-700`}><Trash2 size={17} /> Delete</button>}
      </div>
    </Sheet>
  )
}
