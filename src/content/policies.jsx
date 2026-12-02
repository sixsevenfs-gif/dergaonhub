// Policy page text. Business details come from LEGAL in src/config.js; timings and fees from
// Admin → Settings, so the pages always match how the store actually works.
// Plain-language starting point: have it checked by someone qualified before launch.
import { CONFIG, LEGAL, companyOf, showGroup } from '../config.js'
import { fmtTime, rupee } from '../lib/format.js'
import { deliveryRules, expressTimeText } from '../lib/delivery.js'

// "₹40 below ₹99, ₹11 up to ₹298, FREE from ₹299"
const eveningCharges = (store) => {
  const r = deliveryRules(store)
  return `${rupee(r.smallFee)} for orders below ${rupee(r.smallBelow)}, ${store.free_delivery ? 'FREE' : rupee(r.midFee)} up to ${rupee(r.freeAbove - 1)}, and FREE from ${rupee(r.freeAbove)} (items total)`
}
const expressLine = (store) => {
  const r = deliveryRules(store)
  return `Express delivery (when available, ${fmtTime(r.expressFrom)} – ${fmtTime(r.expressUntil)}): for ${rupee(r.expressFee)} extra, our rider leaves our store within ${expressTimeText(r.expressMinutes)} of your order and comes straight to you. If the rider leaves later than that, you don't pay the Express charge. Orders at other times come in the evening slot.`
}
import { H, P, UL } from '../components/Prose.jsx'

// Free-licence photos used for products (the licence asks for this credit line).
const PHOTO_CREDITS = [
  ['Masoor Dal', 'Fumikas Sagisavas', 'CC0'],
  ['Urad Dal', 'Thamizhpparithi Maari', 'CC BY-SA 4.0'],
  ['Red Bull', 'DYVER', 'CC BY-SA 4.0'],
]

const contactLine = (store) => `phone/WhatsApp +91 ${store.phone}, email ${LEGAL.EMAIL}`

export const POLICIES = {
  about: {
    title: 'About us',
    body: (store) => (
      <>
        <P>
          {LEGAL.BRAND} is Dergaon's own online grocery store. We launched on 1 November 2026 at 10 AM, and right
          now we serve Dergaon: you order daily essentials on our website, and we bring them to your door.
        </P>
        <H>Our story</H>
        <P>
          Summers in Dergaon are hard, and they get hotter every year. Even on the hottest days, people still have
          to step out to buy everyday things. And when they do, they often pay more than they should. Take a Monster energy drink: its MRP is ₹125, but many shops charge ₹130 and
          call the extra ₹5 a "cooling charge". That is not fair to the customer.
        </P>
        <P>
          So we asked ourselves: why not bring things to people's homes instead, and charge MRP or less, never a
          rupee above it? That is why we built {LEGAL.BRAND}: honest prices, delivered to your door, with FREE
          delivery on orders of {rupee(deliveryRules(store).freeAbove)} and above.
        </P>
        <H>Why order from us</H>
        <UL items={[
          'Lower prices than the local market on everyday items like atta, daal, oil, milk and fruits.',
          `FREE delivery on orders of ${rupee(deliveryRules(store).freeAbove)} and above.`,
          'Fresh stock, packed at our store in Dergaon and delivered by our own team.',
          'Cash on delivery or UPI, whichever is easier for you.',
        ]} />
        <H>Who we are</H>
        <P>
          {showGroup(store)
            ? <>{LEGAL.BRAND} is part of {LEGAL.COMPANY}, founded by co-founders Pinku Chetry and Dijendra Mallah.</>
            : <>{LEGAL.BRAND} was started by Pinku Chetry, and today a small team right here in Dergaon picks, packs and delivers every order.</>}
        </P>
        <H>Our vision</H>
        <P>
          Dergaon is home for one of us. We want to do our part, in whatever way we can, to help Dergaon grow
          and upgrade: everyday shopping that is simple, fair on price and easy on your time, and work for
          people right here in our town.
        </P>
        <H>How it works</H>
        <UL items={[
          `We deliver every evening between ${fmtTime(store.slot_start)} and ${fmtTime(store.slot_end)}. Orders placed after ${fmtTime(store.cutoff_time)} are delivered the next day.`,
          'We call you to confirm your order.',
          'Once confirmed, we pack your order fresh at our store and send it out for delivery.',
          'You pay on delivery, by cash or UPI.',
        ]} />
        <H>Where we deliver</H>
        <P>Right now we deliver within Dergaon, up to {store.max_delivery_km} km from our store. We will keep growing this area, so more of Dergaon can order soon.</P>
        <H>Photo credits</H>
        <P>Some product photos are from Wikimedia Commons, cropped by us:</P>
        <UL items={PHOTO_CREDITS.map(([item, author, license]) => `${item}: ${author}, ${license}`)} />
      </>
    ),
  },

  contact: {
    title: 'Contact us',
    body: (store) => (
      <>
        <P>We are happy to help with orders, delivery, payments or anything else.</P>
        <UL items={[
          `Phone: +91 ${store.phone} (${fmtTime(store.open_time)} – ${fmtTime(store.close_time)})`,
          `WhatsApp: +91 ${store.whatsapp.slice(-10)}`,
          `Email: ${LEGAL.EMAIL}`,
          `Address: ${LEGAL.ADDRESS}`,
        ]} />
        <H>Problem with an order?</H>
        <P>
          Open the order from "My orders" and tap "Report a problem". We reply on the same order page and usually
          sort it out within a day.
        </P>
        <H>Grievance officer</H>
        <P>
          {LEGAL.GRIEVANCE_OFFICER || `Customer Support, ${LEGAL.BRAND}`}{showGroup(store) ? `, ${LEGAL.COMPANY}` : ''}, {LEGAL.ADDRESS}. Contact: {contactLine(store)}. We acknowledge
          complaints within 48 hours and aim to resolve them within one month.
        </P>
      </>
    ),
  },

  privacy: {
    title: 'Privacy policy',
    body: (store) => (
      <>
        <P>This policy explains what information {LEGAL.BRAND}{showGroup(store) ? ` (${LEGAL.COMPANY})` : ''} collects and how we use it.</P>
        <H>What we collect</H>
        <UL items={[
          'Your name, phone number, delivery address and area, which you enter at checkout.',
          'The delivery pin on the map. If you tap "Use current location", your phone\'s location is read once to place the pin.',
          'Your orders: items, amounts, payment method (cash or UPI), delivery status and any notes.',
          'For a UPI payment, the transaction reference (UTR) you give us, to match the payment.',
          'Complaints you report and our replies.',
          'Your phone number when you log in to see your orders.',
        ]} />
        <P>We do not collect card or bank details. You pay cash or UPI on delivery, or by UPI straight to our account.</P>
        <H>How we use it</H>
        <UL items={[
          'To confirm, prepare and deliver your order, and to call or WhatsApp you about it.',
          'To send your bill on WhatsApp after delivery.',
          'To show your order history and handle complaints.',
          'To prevent fake orders, for example limits on first orders and blocking numbers after repeated no-shows.',
        ]} />
        <H>Who we share it with</H>
        <P>
          We do not sell your information, and we do not use it for ads or tracking. The person delivering your order
          sees your name, phone and address. Companies that run parts of the service for us handle it only for that:
          our database and hosting provider, the SMS service that sends login codes, and WhatsApp (Meta) for order
          messages. We may share information if the law requires it.
        </P>
        <H>WhatsApp and phone</H>
        <P>
          When you tap a WhatsApp button, the message is sent through WhatsApp, which has its own privacy policy. We
          message you about your orders. If you are logged in and leave items in your cart without ordering, we may send
          you one reminder about them.
        </P>
        <H>Stored on your phone</H>
        <P>
          The website and the Jholzo app remember your cart, your login and your last delivery details on your phone
          so you don't have to type them again. You can clear them by logging out, or by clearing your browser data or
          deleting the app.
        </P>
        <H>How long we keep it</H>
        <P>We keep order records for as long as needed for accounts and legal reasons, then delete them.</P>
        <H>Deleting your account</H>
        <P>
          In the Jholzo app, go to Account → Delete my account. We then remove your name, phone number, addresses,
          notes and UPI references from your past orders and complaints, and delete your login records. Order amounts
          stay, without your details, for our accounts. Any Jholzo Money on the account is lost. If cash orders on
          your number were cancelled or not taken, we keep the number and that count, so our cash-on-delivery rule
          still applies. You can also ask us to delete your account at {contactLine(store)}. All the ways to delete it are on
          jholzo.com/policy/delete-account.
        </P>
        <H>Your choices</H>
        <P>
          You can ask us to show, correct or delete your information at {contactLine(store)}. Some order records may
          need to be kept for accounts.
        </P>
        <H>Changes</H>
        <P>If we change this policy, we will update this page and the date below.</P>
      </>
    ),
  },

  terms: {
    title: 'Terms & conditions',
    body: (store) => (
      <>
        <P>
          By ordering on {LEGAL.BRAND}{showGroup(store) ? `, run by ${companyOf(store)},` : ''} you agree to these terms. Please read them along with
          our Refund & cancellation and Delivery policies.
        </P>
        <H>Orders</H>
        <UL items={[
          'Placing an order is a request. It is final only after we call you and confirm it.',
          `A delivery charge (evening: ${eveningCharges(store)}) and a packaging charge (${rupee(store.pack_fee_low)} to ${rupee(store.pack_fee_high)} by order value) are added and shown before you place the order.`,
          expressLine(store),
          'We may refuse or cancel an order, for example if an item is not available, the address is outside our delivery area, or details look fake.',
        ]} />
        <H>Prices and items</H>
        <UL items={[
          'Prices on the website are in Indian Rupees and can change. You pay the price shown when you placed the order.',
          'Photos are for reference only. The packaging of some products may look slightly different from the photo (for example a new pack design), but you always get the same brand and flavour you chose.',
          'If your chosen brand is not available and you allowed a similar brand, we may send one of the same type and size at about the same price. Otherwise we remove the item and tell you the new total.',
        ]} />
        <H>Jholzo Food (restaurant orders)</H>
        <UL items={[
          'Dishes are cooked and packed by the restaurant. Prices on Jholzo can differ from the restaurant\'s own menu.',
          'Some dish photos are for illustration only. You get the dish you ordered, but it may look different from the photo.',
          'Each restaurant\'s FSSAI licence number is shown at the end of its menu.',
        ]} />
        <H>Payment</H>
        <P>You pay on delivery by cash or UPI. Please check the amount before paying. We do not give credit (udhaar).</P>
        <H>No-shows</H>
        <P>
          If you are not available or refuse a confirmed order without a valid reason, it counts as a no-show. If our
          rider calls 4–5 times at your door and you don't answer, the order is cancelled as a no-show. A number whose
          Cash on Delivery orders are cancelled or not taken {CONFIG.NO_SHOW_LIMIT} times in all is permanently blocked
          from ordering on Jholzo.
        </P>
        <H>Use of the website</H>
        <P>
          Please don't place fake orders or misuse the website. If we find misuse or fraud, we may block the number,
          cancel its orders and, if needed, file a complaint with the police.
        </P>
        <H>Our responsibility</H>
        <P>
          We take care to deliver the right items in good condition. If something goes wrong, we will replace or
          refund as described in our Refund & cancellation policy. Our responsibility is limited to the value of the
          order.
        </P>
        <H>Disputes</H>
        <P>These terms follow the laws of India. Courts in Golaghat, Assam have jurisdiction.</P>
        <H>Contact</H>
        <P>{contactLine(store)}.</P>
      </>
    ),
  },

  refund: {
    title: 'Refund & cancellation',
    body: () => (
      <>
        <H>Cancelling an order</H>
        <UL items={[
          'You can cancel your order for free until our rider is on the way: open the order ("Track order" or "My orders") and tap "Cancel order".',
          `If Cash on Delivery orders from a number are cancelled or not taken ${CONFIG.NO_SHOW_LIMIT} times in all, that number is permanently blocked from ordering.`,
          'Once the rider is on the way or arriving, the order can no longer be cancelled. Please be available at delivery time.',
          'We may cancel an order if items are not available. You pay nothing for cancelled orders.',
        ]} />
        <H>Check at the door</H>
        <P>Please check your items when you receive them, before paying. You can refuse a damaged or wrong item right there and you will not be charged for it.</P>
        <H>Problems after delivery</H>
        <P>
          If an item is damaged, expired, wrong or missing, report it within {LEGAL.COMPLAINT_HOURS} hours from "My
          orders" → "Report a problem". If you can, send a photo on WhatsApp too. After checking, we will:
        </P>
        <UL items={[
          'replace the item in your next delivery slot, or',
          'refund the item amount by UPI or cash within 3 working days.',
        ]} />
        <H>What we can't take back</H>
        <UL items={[
          'Opened or used items, unless they were damaged or expired when delivered.',
          'Items reported after the time above.',
        ]} />
        <H>Refund method</H>
        <P>Refunds go back the way you paid: UPI to the same number, cash with your next order or at your door.</P>
      </>
    ),
  },

  delivery: {
    title: 'Delivery policy',
    body: (store) => (
      <>
        <H>Delivery area</H>
        <P>We currently deliver within Dergaon, up to {store.max_delivery_km} km from our store (the website checks your map pin). We will expand to more areas later.</P>
        <H>Delivery time</H>
        <UL items={[
          `We deliver every evening between ${fmtTime(store.slot_start)} and ${fmtTime(store.slot_end)}.`,
          `Orders placed after ${fmtTime(store.cutoff_time)} are delivered the next day in the same slot.`,
          'On very busy days your order may go to the next day; the website shows the delivery day before you order.',
          expressLine(store),
          'Heavy rain, floods or other problems can delay delivery. We will call or WhatsApp you if that happens, and we may pause new orders for the day.',
        ]} />
        <H>Charges</H>
        <P>
          Minimum order {rupee(store.min_order)}. Evening delivery charge: {eveningCharges(store)}. Express delivery
          costs {rupee(deliveryRules(store).expressFee)} extra. A packaging charge of{' '}
          {rupee(store.pack_fee_low)} (orders below {rupee(store.pack_mid_from)}), {rupee(store.pack_fee_mid)} (below{' '}
          {rupee(store.pack_high_from)}) or {rupee(store.pack_fee_high)} (larger orders) is added. Both are shown before you place the order.
        </P>
        <H>At delivery</H>
        <UL items={[
          'Please keep your phone on. We call when we are near.',
          'If we can\'t reach you after trying, the order may be cancelled as a no-show.',
          'You get your bill on WhatsApp after delivery.',
        ]} />
        <H>Track your order</H>
        <P>See the status any time on the order page, or from "My orders".</P>
      </>
    ),
  },

  // The account deletion page Google Play asks for (a web link where anyone can ask for deletion, no app needed).
  'delete-account': {
    title: 'Delete your Jholzo account',
    body: (store) => {
      const wa = `https://wa.me/${store.whatsapp}?text=${encodeURIComponent('Please delete my Jholzo account. My phone number is: ')}`
      return (
        <>
          <P>You can delete your Jholzo account and its data at any time, in the app or by asking us.</P>
          <H>In the Jholzo app</H>
          <UL items={[
            'Open the Jholzo app and log in with your phone number.',
            'Go to Account → Delete my account, and confirm.',
            'Your account is deleted at once.',
          ]} />
          <H>Without the app</H>
          <P>
            Send us your request with the phone number of the account. We may call that number to check it is you, and we
            delete the account within 7 days.
          </P>
          <UL items={[
            <a key="wa" href={wa} className="font-semibold text-brand underline">Ask on WhatsApp (+91 {store.phone})</a>,
            <a key="mail" href={`mailto:${LEGAL.EMAIL}?subject=${encodeURIComponent('Delete my Jholzo account')}`} className="font-semibold text-brand underline">Email {LEGAL.EMAIL}</a>,
          ]} />
          <H>What is deleted</H>
          <UL items={[
            'Your name, phone number and saved addresses.',
            'Names, addresses, notes and UPI references on your past orders and complaints.',
            'Your login records and app notification settings.',
            'Any Jholzo Money on the account.',
          ]} />
          <H>What we keep</H>
          <UL items={[
            'Order amounts and dates, without your details, for our accounts and tax records.',
            'If cash orders on your number were cancelled or not taken, we keep the number and that count, so our cash-on-delivery rule still applies.',
          ]} />
          <P>An order that is not delivered yet has to be delivered or cancelled first.</P>
        </>
      )
    },
  },
}
