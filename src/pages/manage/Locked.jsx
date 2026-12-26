import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { box, plain } from './bits.jsx'

// A page a manager may not change (lib/manager.js; the database refuses it too).
export default function Locked() {
  return (
    <div className={`${box} space-y-3 p-6 text-center`}>
      <Lock size={30} className="mx-auto text-neutral-500" />
      <h2 className="text-[20px] font-bold">This page is locked</h2>
      <p className="text-[15px] text-neutral-700">Delivery charges, banners, notifications and the app itself stay as the owner set them.</p>
      <Link to="/admin" className={plain}>Go to Home</Link>
    </div>
  )
}
