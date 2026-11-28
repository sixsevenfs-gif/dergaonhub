import { Apple, Globe, Smartphone } from 'lucide-react'

// Where something came from: the website, the Android app or the iPhone app (Admin → Carts and Logins).
const LOOK = {
  web: ['Website', Globe, 'bg-sky-100 text-sky-800'],
  android: ['Android app', Smartphone, 'bg-emerald-100 text-emerald-800'],
  ios: ['iPhone app', Apple, 'bg-neutral-900 text-white'],
}

export default function SourceBadge({ source }) {
  const [label, Icon, cls] = LOOK[source] ?? LOOK.web
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold ${cls}`}>
      <Icon size={11} /> {label}
    </span>
  )
}
