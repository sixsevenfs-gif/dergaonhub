import { Check, X } from 'lucide-react'

// "Confirm delivery?": the order is marked delivered only after Yes (no undo needed afterwards).
export default function ConfirmDelivery({ number, name, money, busy, onYes, onNo }) {
  return (
    <div className="space-y-3 rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-3">
      <p className="text-center text-[15px] font-bold text-emerald-900">Confirm delivery?</p>
      <p className="text-center text-sm text-emerald-900">
        #{number}{name ? ` to ${name}` : ''}<br /><b>{money}</b>
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={onNo} className="flex h-12 items-center justify-center gap-1.5 rounded-xl border border-line bg-white text-sm font-bold text-ink">
          <X size={16} /> No
        </button>
        <button type="button" disabled={busy} onClick={onYes} className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-sm font-bold text-white disabled:opacity-60">
          <Check size={16} /> {busy ? 'Saving…' : 'Yes, delivered'}
        </button>
      </div>
    </div>
  )
}
