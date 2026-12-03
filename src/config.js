// Pilot rules from the plan. Values marked [TBD] are assumptions: change them here.
// Store details (name, phone, timings, delivery fee, areas) are edited in Admin → Settings.
export const CONFIG = {
  DELIVERY_CAP: 50, // default orders per evening; the real value is set in Admin → Settings (private)
  NO_SHOW_LIMIT: 2, // after this many no-shows the number cannot pay cash on delivery
  AREAS: ['Dergaon Bazaar', 'Dergaon Town', 'Borpathar', 'Station Road'], // [TBD]
  CANCEL_REASONS: ['Item not available', 'Customer unreachable', 'No-show', 'Customer cancelled', 'Other'],
  ROAD_FACTOR: 1.3, // road distance ≈ straight-line distance × this
  COMPLAINT_TYPES: ['Wrong item', 'Missing item', 'Damaged / expired', 'Late delivery', 'Payment issue', 'Other'],
}

// Demo mode: no Supabase keys in .env, so data is saved in this browser only (localStorage).
export const DEMO_MODE = !(import.meta.env?.VITE_SUPABASE_URL && import.meta.env?.VITE_SUPABASE_ANON_KEY)

// The Food Desk (restaurants and menus, jholzo-food-desk on Netlify). Put its address here to get an
// "open it" link on Admin → Food → Restaurants; empty shows no link.
export const FOOD_DESK_URL = ''

// Opening day: until this moment the customer site shows a full-screen countdown and nobody can order.
// Admin and rider pages are not covered. Open https://jholzo.com/?preview=store to look inside before.
export const LAUNCH_AT = '2026-11-01T10:00:00+05:30'

// Launch offer: the first customers get a chance to win cash. ON: false hides the home banner and the
// /lucky-draw page once the campaign is over.
export const LUCKY_DRAW = {
  ON: false, // off for now: check the lottery / consumer law question before running it
  FIRST: 100, // first this many customers are in the draw
  WINNERS: 5,
  PRIZE: 1000, // ₹ cash for each winner
}

// Business details shown on the policy pages (/policy/...). Fill the [TBD] ones before launch.
// Phone and WhatsApp come from Admin → Settings.
export const LEGAL = {
  BRAND: 'Jholzo',
  COMPANY: 'Malchetra Group', // [TBD] exact registered name (proprietorship / LLP / Pvt Ltd)
  GROUP_LINE: 'Powered by Malchetra Group', // shown in the footer
  ADDRESS: 'Dergaon, Golaghat, Assam 785614',
  EMAIL: 'support@jholzo.com',
  // Grievance officer's name, needed for online stores in India (E-Commerce Rules 2020). Empty: the policy
  // shows "Customer Support" instead; put a founder's name here when you have decided.
  GRIEVANCE_OFFICER: '',
  FSSAI: '20326120001321', // Basic Registration (Retailer), issued 28 Oct 2026, valid to Oct 2027
  INSTAGRAM: 'https://www.instagram.com/jholzo/', // shown in the footer
  COMPLAINT_HOURS: 24, // report damaged / wrong / missing items within this many hours
  LAST_UPDATED: '7 November 2026',
}

// Admin → Settings → "Show Powered by Malchetra Group": on, the group's name shows everywhere on the website (logo
// line, footer, policies, bill, download page); off, nowhere. Hidden until the setting has loaded, so it never flashes.
export const showGroup = (store) => store?.show_powered_by === true
/** Who runs the shop, for the policy pages and the footer: the group when it is shown, else the brand. */
export const companyOf = (store) => (showGroup(store) ? LEGAL.COMPANY : LEGAL.BRAND)

// Hisaab (the company's money book: balance, expenses, Day book, update 090). Off: it is not in the Admin at all
// (the menu and the pages); its data stays in the database. Set to true to bring it back.
export const BOOKS_ON = false

// Shopping on the website (jholzo.com and jholzo.pages.dev). Off since the app launch (3 Dec 2026): every shop
// page (home, products, cart, checkout, login, account, Jholzo Money) shows the "Download Jholzo" page, so orders
// come only from the Android and iPhone apps. Still on the website: order tracking, bills and "report a problem"
// (links in messages for earlier orders), the policy pages, and the team pages (admin, partner, supplier, collect).
export const WEB_SHOP_ON = false
