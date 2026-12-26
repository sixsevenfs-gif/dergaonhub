import { useEffect, useState } from 'react'

// A short line above the bottom buttons after something was done.
export default function Toast() {
  const [text, setText] = useState('')
  useEffect(() => {
    let t
    const on = (e) => { setText(e.detail); clearTimeout(t); t = setTimeout(() => setText(''), 3000) }
    window.addEventListener('jz-toast', on)
    return () => { window.removeEventListener('jz-toast', on); clearTimeout(t) }
  }, [])
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(80px+env(safe-area-inset-bottom))] z-[60] flex justify-center px-4" role="status">
      {text && <span className="tsl-in rounded-2xl bg-[#14201a] px-5 py-3 text-[15px] font-semibold text-white shadow-lg">{text}</span>}
    </div>
  )
}
