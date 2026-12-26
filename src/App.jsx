import { useEffect } from 'react'
import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { openFullAdmin } from './lib/adminMode.js'
import { setPhoneView } from './lib/manager.js'
import OwnerView from './pages/manage/OwnerView.jsx'
import { recordVisit } from './lib/store.js'
import CartProvider from './lib/CartProvider.jsx'

import Home from './pages/customer/Home.jsx'
import Landing from './pages/customer/Landing.jsx'
import { useShowLanding } from './lib/landing.js'
import Cart from './pages/customer/Cart.jsx'
import Checkout from './pages/customer/Checkout.jsx'
import Bill from './pages/customer/Bill.jsx'
import RequireLogin from './components/RequireLogin.jsx'
import LaunchCountdown from './components/LaunchCountdown.jsx'
import OrderPlaced from './pages/customer/OrderPlaced.jsx'
import Track from './pages/customer/Track.jsx'
import Login from './pages/customer/Login.jsx'
import Account from './pages/customer/Account.jsx'
import Wallet from './pages/customer/Wallet.jsx'
import Report from './pages/customer/Report.jsx'
import Policy from './pages/customer/Policy.jsx'
import LuckyDraw from './pages/customer/LuckyDraw.jsx'

import AdminArea, { OwnerOnly } from './pages/admin/AdminArea.jsx'
import AdminHome from './pages/admin/AdminHome.jsx'
import AdminOrders from './pages/admin/AdminOrders.jsx'
import AdminOrderDetail from './pages/admin/AdminOrderDetail.jsx'
import DeliverySheet from './pages/admin/DeliverySheet.jsx'
import DailySummary from './pages/admin/DailySummary.jsx'
import AdminProducts from './pages/admin/AdminProducts.jsx'
import TopItems from './pages/admin/TopItems.jsx'
import AdminComplaints from './pages/admin/AdminComplaints.jsx'
import AdminCustomers from './pages/admin/AdminCustomers.jsx'
import AdminCustomer from './pages/admin/AdminCustomer.jsx'
import AdminActivity from './pages/admin/AdminActivity.jsx'
import AdminSettings from './pages/admin/AdminSettings.jsx'
import AdminWaitlist from './pages/admin/AdminWaitlist.jsx'
import AdminLogins from './pages/admin/AdminLogins.jsx'
import AdminDeleteOrders from './pages/admin/AdminDeleteOrders.jsx'
import AdminWallet from './pages/admin/AdminWallet.jsx'
import AdminDeal from './pages/admin/AdminDeal.jsx'
import AdminCarts from './pages/admin/AdminCarts.jsx'
import AdminSurvey from './pages/admin/AdminSurvey.jsx'
import AdminSupplier from './pages/admin/AdminSupplier.jsx'
import AdminShop from './pages/admin/AdminShop.jsx'
import Seller from './pages/seller/Seller.jsx'
import AdminApprovals from './pages/admin/AdminApprovals.jsx'
import FoodHome from './pages/admin/food/FoodHome.jsx'
import FoodOrders from './pages/admin/food/FoodOrders.jsx'
import FoodOrderDetail from './pages/admin/food/FoodOrderDetail.jsx'
import FoodRestaurants from './pages/admin/food/FoodRestaurants.jsx'
import FoodRestaurant from './pages/admin/food/FoodRestaurant.jsx'
import FoodPayouts from './pages/admin/food/FoodPayouts.jsx'
import FoodSettings from './pages/admin/food/FoodSettings.jsx'
import FoodCoupons from './pages/admin/food/FoodCoupons.jsx'
import FoodRequests from './pages/admin/food/FoodRequests.jsx'
import FoodApplications from './pages/admin/food/FoodApplications.jsx'
import FoodDeleteOrders from './pages/admin/food/FoodDeleteOrders.jsx'
import AdminNotifications from './pages/admin/app/AdminNotifications.jsx'
import AdminWhatsApp from './pages/admin/app/AdminWhatsApp.jsx'
import AdminBanners from './pages/admin/app/AdminBanners.jsx'
import AdminAppUpdates from './pages/admin/app/AdminAppUpdates.jsx'
import AdminAppHome from './pages/admin/app/AdminAppHome.jsx'
import AdminAppStatus from './pages/admin/app/AdminAppStatus.jsx'
import AdminAppUsers from './pages/admin/app/AdminAppUsers.jsx'
import SupportInbox from './pages/admin/support/SupportInbox.jsx'
import SupportTicket from './pages/admin/support/SupportTicket.jsx'
import SupportReplies from './pages/admin/support/SupportReplies.jsx'
import SupportReport from './pages/admin/support/SupportReport.jsx'
import RiderIssues from './pages/admin/support/RiderIssues.jsx'
import RidersBoard from './pages/admin/delivery/RidersBoard.jsx'
import DeliveryTimes from './pages/admin/delivery/DeliveryTimes.jsx'
import RiderPay from './pages/admin/delivery/RiderPay.jsx'
import JoinRequests from './pages/admin/delivery/JoinRequests.jsx'
import BooksHome from './pages/admin/books/BooksHome.jsx'
import BooksDay from './pages/admin/books/BooksDay.jsx'
import BooksExpenses from './pages/admin/books/BooksExpenses.jsx'
import BooksBalance from './pages/admin/books/BooksBalance.jsx'
import BooksPeople from './pages/admin/books/BooksPeople.jsx'
import BooksNotes from './pages/admin/books/BooksNotes.jsx'
import BooksBills from './pages/admin/books/BooksBills.jsx'
import DeliveryLog from './pages/admin/delivery/DeliveryLog.jsx'
import Collect from './pages/collect/Collect.jsx'
import Supplier from './pages/supplier/Supplier.jsx'
import RestaurantPage from './pages/restaurant/StockHome.jsx'
import Partner from './pages/partner/Partner.jsx'

import NotFound from './pages/NotFound.jsx'
import { BOOKS_ON, WEB_SHOP_ON } from './config.js'

// A shared product link (/product/<id>) opens that product over the home page.
function ProductLink() {
  return <Navigate to={`/?p=${encodeURIComponent(useParams().id)}`} replace />
}

// jholzo.com/ opened or reloaded is the "Download Jholzo" page (posters' QR code); inside the shop "/" is the shop.
function HomeOrLanding() {
  const landing = useShowLanding()
  if (!WEB_SHOP_ON) return <Landing />
  return landing ? <Landing /> : <Home />
}

// Shop pages while website shopping is off (WEB_SHOP_ON, config.js): the download page instead.
const shop = (page) => (WEB_SHOP_ON ? page : <Landing />)

// jholzo.com/shop (and jholzo.pages.dev/shop): straight to the shop, never the download page.
function ShopLink() {
  return <Navigate to="/" replace />
}

// One grocery store: the customer site, /admin for the founder and /partner for the delivery riders.
export default function App() {
  // A customer already logged in on this phone is added to Admin → Logins once.
  useEffect(() => {
    recordVisit().catch(() => {})
  }, [])
  return (
    <CartProvider>
      {/* Opening day: covers the customer site until LAUNCH_AT (config.js). */}
      <LaunchCountdown />
      {/* Test copy of the site (built with VITE_STAGING=1, test database): a strip on every page so nobody mixes it up. */}
      {import.meta.env.VITE_STAGING && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] bg-red-600 py-0.5 text-center text-[11px] font-bold uppercase tracking-wider text-white">Test site · test database · not real orders</div>
      )}
      <Routes>
        <Route path="/" element={<HomeOrLanding />} />
        <Route path="/product/:id" element={shop(<ProductLink />)} />
        <Route path="/cart" element={shop(<RequireLogin><Cart /></RequireLogin>)} />
        <Route path="/checkout" element={shop(<RequireLogin><Checkout /></RequireLogin>)} />
        <Route path="/order/:orderNumber" element={shop(<RequireLogin><OrderPlaced /></RequireLogin>)} />
        <Route path="/bill/:orderNumber" element={<Bill />} />
        <Route path="/track" element={<RequireLogin><Track /></RequireLogin>} />
        <Route path="/track/:orderNumber" element={<RequireLogin><Track /></RequireLogin>} />
        <Route path="/login" element={shop(<Login />)} />
        <Route path="/account" element={shop(<RequireLogin><Account /></RequireLogin>)} />
        <Route path="/wallet" element={shop(<RequireLogin><Wallet /></RequireLogin>)} />
        <Route path="/report/:orderNumber" element={<RequireLogin><Report /></RequireLogin>} />
        <Route path="/policy/:slug" element={<Policy />} />
        <Route path="/lucky-draw" element={shop(<LuckyDraw />)} />

        <Route path="/partner" element={<Partner />} />
        {/* A restaurant on its phone: shop open / closed, dishes finished (update 141). */}
        <Route path="/restaurant" element={<RestaurantPage />} />
        <Route path="/collect" element={<Collect />} />
        <Route path="/supplier" element={<Supplier />} />
        {/* A grocery shop that supplies Jholzo (update 142). */}
        <Route path="/seller" element={<Seller />} />
        {/* The executive's link: the same dashboard, it shows only what an executive may use. */}
        <Route path="/executive" element={<Navigate to="/admin" replace />} />

        {/* The full admin: everything, in this tab (lib/adminMode.js). /admin alone leaves some pages out. */}
        <Route path="/admintc/*" element={<FullAdmin />} />

        {/* The same admin made for a phone (update 149): the manager's, and the owner's when opened from here. */}
        <Route path="/manage/*" element={<PhoneAdmin />} />

        <Route path="/admin" element={<AdminArea />}>
          {/* The phone panel's own pages (pages/manage/ManageShell.jsx shows them; elsewhere they open the Admin). */}
          {['board', 'shops', 'more', 'guide', 'hisaab', 'history', 'notes'].map((p) => <Route key={p} path={p} element={<Navigate to="/admin" replace />} />)}
          <Route path="dashboard" element={<AdminHome />} />
          <Route path="products-full" element={<AdminProducts />} />
          {/* What the manager does and earns, for the owner (update 150). */}
          <Route path="manager" element={<OwnerOnly><OwnerView /></OwnerOnly>} />
          <Route index element={<AdminHome />} />
          <Route path="orders" element={<AdminOrders />} />
          <Route path="orders/:orderId" element={<AdminOrderDetail />} />
          <Route path="delivery" element={<DeliverySheet />} />
          <Route path="summary" element={<DailySummary />} />
          <Route path="products" element={<AdminProducts />} />
          <Route path="top-items" element={<TopItems />} />
          <Route path="complaints" element={<AdminComplaints />} />
          <Route path="customers" element={<AdminCustomers />} />
          <Route path="customers/:customerId" element={<AdminCustomer />} />
          <Route path="carts" element={<AdminCarts />} />
          <Route path="money" element={<AdminWallet />} />
          <Route path="deal" element={<OwnerOnly><AdminDeal /></OwnerOnly>} />
          <Route path="logins" element={<AdminLogins />} />
          <Route path="waitlist" element={<AdminWaitlist />} />
          <Route path="settings" element={<OwnerOnly><AdminSettings /></OwnerOnly>} />
          <Route path="activity" element={<OwnerOnly><AdminActivity /></OwnerOnly>} />
          <Route path="delete-orders" element={<OwnerOnly><AdminDeleteOrders /></OwnerOnly>} />
          <Route path="survey" element={<OwnerOnly><AdminSurvey /></OwnerOnly>} />
          <Route path="sabzi" element={<OwnerOnly><AdminSupplier /></OwnerOnly>} />
          <Route path="shop/:id" element={<OwnerOnly><AdminShop /></OwnerOnly>} />
          <Route path="approvals" element={<OwnerOnly><AdminApprovals /></OwnerOnly>} />
          <Route path="food" element={<FoodHome />} />
          <Route path="food/orders" element={<FoodOrders />} />
          <Route path="food/orders/:id" element={<FoodOrderDetail />} />
          <Route path="food/delete-orders" element={<OwnerOnly><FoodDeleteOrders /></OwnerOnly>} />
          <Route path="food/restaurants" element={<FoodRestaurants />} />
          <Route path="food/restaurants/:id" element={<FoodRestaurant />} />
          <Route path="food/restaurants/:id/:tab" element={<FoodRestaurant />} />
          <Route path="food/payouts" element={<OwnerOnly><FoodPayouts /></OwnerOnly>} />
          <Route path="food/settings" element={<OwnerOnly><FoodSettings /></OwnerOnly>} />
          <Route path="food/coupons" element={<FoodCoupons />} />
          <Route path="food/requests" element={<FoodRequests />} />
          <Route path="food/applications" element={<FoodApplications />} />
          <Route path="app" element={<OwnerOnly><AdminAppHome /></OwnerOnly>} />
          <Route path="app/notifications" element={<OwnerOnly><AdminNotifications /></OwnerOnly>} />
          <Route path="app/whatsapp" element={<OwnerOnly><AdminWhatsApp /></OwnerOnly>} />
          <Route path="app/banners" element={<OwnerOnly><AdminBanners /></OwnerOnly>} />
          <Route path="app/updates" element={<OwnerOnly><AdminAppUpdates /></OwnerOnly>} />
          <Route path="app/status" element={<OwnerOnly><AdminAppStatus /></OwnerOnly>} />
          <Route path="app/users" element={<OwnerOnly><AdminAppUsers /></OwnerOnly>} />
          <Route path="support" element={<SupportInbox />} />
          <Route path="support/:id" element={<SupportTicket />} />
          <Route path="support-replies" element={<SupportReplies />} />
          <Route path="support-report" element={<OwnerOnly><SupportReport /></OwnerOnly>} />
          <Route path="rider-issues" element={<RiderIssues />} />
          <Route path="riders" element={<RidersBoard />} />
          <Route path="riders/signups" element={<Navigate to="/admin/join" replace />} />
          <Route path="join" element={<OwnerOnly><JoinRequests kind="riders" /></OwnerOnly>} />
          <Route path="join/restaurants" element={<OwnerOnly><JoinRequests kind="restaurants" /></OwnerOnly>} />
          <Route path="riders/log" element={<OwnerOnly><DeliveryLog /></OwnerOnly>} />
          <Route path="riders/times" element={<DeliveryTimes />} />
          <Route path="riders/pay" element={<OwnerOnly><RiderPay /></OwnerOnly>} />
          {/* Hisaab (update 090): only while BOOKS_ON (config.js). */}
          {BOOKS_ON && (
            <>
              <Route path="books" element={<OwnerOnly><BooksHome /></OwnerOnly>} />
              <Route path="books/day" element={<OwnerOnly><BooksDay /></OwnerOnly>} />
              <Route path="books/expenses" element={<OwnerOnly><BooksExpenses /></OwnerOnly>} />
              <Route path="books/balance" element={<OwnerOnly><BooksBalance /></OwnerOnly>} />
              <Route path="books/people" element={<OwnerOnly><BooksPeople /></OwnerOnly>} />
              <Route path="books/notes" element={<OwnerOnly><BooksNotes /></OwnerOnly>} />
              <Route path="books/bills" element={<OwnerOnly><BooksBills /></OwnerOnly>} />
              <Route path="books/deliveries" element={<OwnerOnly><DeliveryLog /></OwnerOnly>} />
            </>
          )}
        </Route>

        {/* Old links from the multi-shop version go to the store home. */}
        <Route path="/s/*" element={<Navigate to="/" replace />} />
        <Route path="/shop/*" element={shop(<ShopLink />)} />
        <Route path="/directory/*" element={<Navigate to="/" replace />} />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </CartProvider>
  )
}

// /manage and /manage/<page>: mark this tab for the phone panel, then open that admin page.
function PhoneAdmin() {
  const { '*': rest } = useParams()
  setPhoneView(true)
  return <Navigate to={`/admin${rest ? `/${rest}` : ''}`} replace />
}

// /admintc and /admintc/<page>: mark this tab for the full admin, then open that admin page.
function FullAdmin() {
  const { '*': rest } = useParams()
  openFullAdmin()
  return <Navigate to={`/admin${rest ? `/${rest}` : ''}`} replace />
}
