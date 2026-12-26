import { createContext, useContext } from 'react'

// The live orders of the phone panel, loaded once by the shell for the Home page, the Orders page and the ringing.
export const ManageContext = createContext({ orders: undefined, error: null, refresh: () => {} })
export const useManage = () => useContext(ManageContext)
