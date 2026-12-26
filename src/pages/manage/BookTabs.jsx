import { Link } from 'react-router-dom'
import { bookPath } from '../../lib/manager.js'

// The pages of the manager's Hisaab, in the owner's order (pages/admin/books shows them).
const TABS = [['', 'Home'], ['day', 'Day book'], ['expenses', 'Expenses'], ['balance', 'Balance'], ['people', 'People'], ['notes', 'Notes'], ['deliveries', 'Deliveries'], ['bills', 'Bills']]

/** `at`: the page that is open. `hide`: pages that are not here. */
export default function BookTabs({ at = '', hide = [] }) {
  return (
    <nav aria-label="Hisaab" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
      {TABS.filter(([k]) => !hide.includes(k)).map(([k, label]) => (
        <Link key={k} to={bookPath(k)} replace aria-current={at === k ? 'page' : undefined} ref={at === k ? (el) => el?.parentElement?.scrollTo?.({ left: el.offsetLeft - 120 }) : undefined}
          className={`flex min-h-11 shrink-0 items-center rounded-full px-4 text-[15px] font-semibold ${at === k ? 'bg-[#1f6b3a] text-white' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}>{label}</Link>
      ))}
    </nav>
  )
}
