import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bike, CheckCircle2, ClipboardList, Mail, MessageCircle, Phone, QrCode, Store, UtensilsCrossed, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { subscriptionApi, type PlanDto } from "@/features/subscription/api";
import { entitlementView, isStartHerePlan, sortPlansStartHereFirst, START_HERE_LINE } from "@/features/subscription/entitlements";
import { SUPPORT_CONTACT } from "@/lib/siteConfig";
import { entitlementIncluded, formatPlanMoney, isBuyable, planCommissionLine, planCta, publicEntitlements } from "./pricing";

export function HomePage() {
  return (
    <div className="marketing-home">
      <section className="marketing-hero">
        <div className="marketing-hero-copy">
          <p className="marketing-eyebrow"><span aria-hidden="true" /> A simpler day for your restaurant</p>
          <h1>Your food brings people together. Your tools should make it easier.</h1>
          <p className="marketing-lede">
            One clear place for your menu, orders and branches. Customers order from your own page or scan a table QR code — no app to install.
          </p>
          <div className="marketing-actions">
            <Link to="/register"><Button size="lg">Set up your restaurant</Button></Link>
            <Link to="/pricing"><Button size="lg" variant="outline">See plans and prices</Button></Link>
          </div>
          <p className="marketing-reassurance"><CheckCircle2 className="h-4 w-4" aria-hidden /> No app for customers to install · One clear plan price</p>
        </div>
        <aside className="marketing-flow-panel" aria-label="A restaurant order journey">
          <p className="section-kicker">A clear path from menu to handoff</p>
          <h2>Every order has a place to go.</h2>
          <ol className="marketing-flow-list">
            <li><span className="marketing-flow-number">01</span><span><strong>Guest chooses</strong><small>Your menu link or a table QR</small></span><QrCode aria-hidden /></li>
            <li><span className="marketing-flow-number">02</span><span><strong>Your team prepares</strong><small>Orders move to the right work queue</small></span><ClipboardList aria-hidden /></li>
            <li><span className="marketing-flow-number">03</span><span><strong>Food gets handed over</strong><small>Pickup, table or your own delivery</small></span><Bike aria-hidden /></li>
          </ol>
          <p className="marketing-flow-note"><CheckCircle2 aria-hidden /> Built around real restaurant work</p>
        </aside>
      </section>
      <section className="marketing-proof-row" aria-label="How Dastarkhwan helps">
        <span><ClipboardList aria-hidden /> Orders in one place</span>
        <span><QrCode aria-hidden /> Your menu, on every table</span>
        <span><Bike aria-hidden /> Delivery on your terms</span>
      </section>
      <section className="marketing-section-heading">
        <p className="marketing-eyebrow">Less time managing screens</p>
        <h2>Keep the day moving.</h2>
        <p>Clear steps for the busy moments, with the details ready when you need them.</p>
      </section>
      <section className="marketing-feature-grid">
        {[
          { icon: QrCode, title: "QR code on every table", body: "Customers scan, see your menu and order. No app to install." },
          { icon: MessageCircle, title: "WhatsApp, the simple way", body: "Customers order on your page, then can send you the order on WhatsApp with one tap — the message is written for them and they press send. Nothing is sent automatically." },
          { icon: Bike, title: "Delivery, your way", body: "Set your own delivery fee and area. Your riders, your rules." },
        ].map((f) => (
          <div key={f.title} className="marketing-feature-card">
            <span className="marketing-feature-icon"><f.icon className="h-5 w-5" aria-hidden /></span>
            <h3 className="mb-1 font-semibold">{f.title}</h3>
            <p className="text-muted">{f.body}</p>
          </div>
        ))}
      </section>
      <section className="marketing-local-note">
        <div><span className="marketing-eyebrow">Phones and payments</span><h2>Works on the phone you have.</h2><p>Everything runs in the phone browser — nothing to install for you or your customers. Pay for your plan by bank transfer, JazzCash, Easypaisa — or cash, confirmed by our team.</p></div>
        <span className="marketing-actions" style={{ marginTop: 0 }}>
          <Link to="/register"><Button size="lg">Set up your restaurant</Button></Link>
          <Link to="/how-it-works"><Button size="lg" variant="outline">See how it works</Button></Link>
        </span>
      </section>
    </div>
  );
}

export function FeaturesPage() {
  const features = [
    { icon: UtensilsCrossed, title: "Your own online menu", body: "Add your food with prices and photos. Change anything any time — put the menu live and customers see it." },
    { icon: ClipboardList, title: "Orders in one place", body: "Website, table QR and counter orders together. A red badge on your screen tells you when a new order comes." },
    { icon: QrCode, title: "Table QR codes", body: "One QR code per table. Guests order from their seat; the bill collects everything they ordered." },
    { icon: Bike, title: "Delivery with your fee and area", body: "Choose your delivery charge and how far you go. Assign orders to your riders." },
    { icon: Store, title: "More than one branch", body: "Run all your branches from one account. One shared menu for every branch — and a branch can have its own price for an item, or not sell it, when you need that. Each branch has its own hours and delivery area." },
    { icon: MessageCircle, title: "Simple for everyone", body: "Big buttons, plain words and pictures of your food on every screen, made for busy hands and small phones." },
  ];
  return (
    <div>
      <div className="marketing-page-head">
        <p className="marketing-eyebrow">Features</p>
        <h1>What Dastarkhwan does</h1>
        <p>Your menu, your orders and your branches in one clear place — on the phone you already have.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {features.map((f) => (
          <div key={f.title} className="marketing-card">
            <span className="marketing-feature-icon"><f.icon className="h-6 w-6" aria-hidden /></span>
            <h2 className="mb-1 text-lg font-semibold">{f.title}</h2>
            <p className="text-muted">{f.body}</p>
          </div>
        ))}
      </div>
      <div className="marketing-actions">
        <Link to="/register"><Button size="lg">Set up your restaurant</Button></Link>
        <Link to="/pricing"><Button size="lg" variant="outline">See plans and prices</Button></Link>
      </div>
    </div>
  );
}

export function HowItWorksPage() {
  const steps = [
    { n: 1, title: "Create your account", body: "Your name, email and mobile number. We email you a link to confirm your email — you can sign in with your email or your mobile number." },
    { n: 2, title: "We set up your plan", body: "Dastarkhwan gives your shop its starting plan — you do not need to choose one. If payment is due, your shop opens after your first payment is confirmed. See Prices for what each plan includes." },
    { n: 3, title: "Add your restaurant and menu", body: "We guide you step by step. Add your food, put the menu live, and make your shop public — then customers can see your menu and order." },
    { n: 4, title: "Share your link and QR codes", body: "Send your menu link on WhatsApp and put QR codes on your tables." },
    { n: 5, title: "Take orders", body: "New orders appear on your phone with a red badge. Accept, cook, hand over — done." },
  ];
  return (
    <div>
      <div className="marketing-page-head">
        <p className="marketing-eyebrow">How it works</p>
        <h1>From sign-up to first order</h1>
        <p>Five steps, in plain words. We guide you through setup one small step at a time, and you can finish later — what you saved stays saved.</p>
      </div>
      <ol className="space-y-4">
        {steps.map((s) => (
          <li key={s.n} className="marketing-card flex gap-4">
            <span className="marketing-step-number" aria-hidden>{s.n}</span>
            <span>
              <h2 className="font-semibold">{s.title}</h2>
              <p className="text-muted">{s.body}</p>
            </span>
          </li>
        ))}
      </ol>
      <div className="marketing-actions">
        <Link to="/register"><Button size="lg">Set up your restaurant</Button></Link>
        <Link to="/pricing"><Button size="lg" variant="outline">See plans and prices</Button></Link>
      </div>
    </div>
  );
}

function PlanCard({ plan }: { plan: PlanDto }) {
  const buyable = isBuyable(plan);
  const entitlements = publicEntitlements(plan);
  return (
    <div className="marketing-card flex flex-col">
      <h2 className="text-xl font-semibold">
        {plan.name}
        {plan.recommended ? (
          <Badge tone="accent" className="ms-2 align-middle">Recommended</Badge>
        ) : null}
      </h2>
      {plan.description ? <p className="mb-3 text-muted">{plan.description}</p> : null}
      {isStartHerePlan(plan.entitlements) ? (
        <p className="mb-3 text-sm font-medium">{START_HERE_LINE}</p>
      ) : null}
      {buyable ? (
        <p className="mb-3">
          <span className="text-2xl font-bold">{formatPlanMoney(plan.monthlyPrice!, plan.currency)}</span> <span className="text-muted">/ month</span>
          {plan.annualPrice != null ? <span className="block text-sm text-muted">or {formatPlanMoney(plan.annualPrice, plan.currency)} / year</span> : null}
        </p>
      ) : (
        <p className="mb-3 text-lg font-semibold text-muted">Coming soon</p>
      )}
      {planCommissionLine(plan.commissionRatePercent) ? (
        <p className="mb-3 text-sm font-medium">{planCommissionLine(plan.commissionRatePercent)}</p>
      ) : null}

      {entitlements.length > 0 ? (
        <ul className="mb-4 space-y-1.5 text-sm">
          {entitlements.map((e) => {
            const view = entitlementView(e);
            const included = entitlementIncluded(e);
            return (
              <li key={e.featureKey} className="flex items-start gap-2">
                {included ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
                )}
                <span className={included ? "text-ink" : "text-muted"}>
                  {view.label}
                  {included && (view.state === "limit" || view.state === "unlimited") ? `: ${view.text.toLowerCase()}` : ""}
                  {!included ? " — not included" : ""}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {buyable ? (
        <Link to="/register" className="mt-auto">
          <Button className="w-full">{planCta(plan)}</Button>
        </Link>
      ) : (
        <Button className="mt-auto w-full" disabled>{planCta(plan)}</Button>
      )}
    </div>
  );
}

/** Prices AND per-plan features come from the live plans API
 *  (GET /subscription/plans carries each plan's entitlements) — never
 *  hard-coded, so the page can never disagree with what tenants are charged
 *  or what their plan actually includes. */
export function PricingPage() {
  const plans = useQuery({ queryKey: ["public", "plans"], queryFn: subscriptionApi.plans });
  return (
    <div>
      <div className="marketing-page-head">
        <p className="marketing-eyebrow">Prices</p>
        <h1>Simple prices</h1>
        <p>Monthly (30 days) or yearly (365 days) price, shown live from our plans — the price here is the price you pay. If a plan also has commission on completed orders, it is written on that plan below in plain words, with an example. Dastarkhwan gives each new shop its starting plan at setup — you do not need to choose one.</p>
      </div>
      {plans.isLoading ? <Skeleton className="h-48 w-full" /> : null}
      {plans.isError ? (
        <div>
          <p className="mb-3 text-muted">Prices could not load right now. Please try again in a little while.</p>
          <Button variant="outline" onClick={() => void plans.refetch()}>Try again</Button>
        </div>
      ) : null}
      {!plans.isLoading && !plans.isError && (plans.data ?? []).length === 0 ? (
        <p className="text-muted">Prices are being updated. Please check again in a little while, or talk to us.</p>
      ) : null}
      <div className="grid gap-4 md:grid-cols-3">
        {sortPlansStartHereFirst(plans.data ?? []).map((p) => (
          <PlanCard key={p.id} plan={p} />
        ))}
      </div>
      <p className="mt-6 max-w-2xl text-muted">
        There is no online card payment. Pay by bank transfer, JazzCash or Easypaisa, tell us the reference from your
        account page, and our team confirms it. Cash payment can be arranged with our team. Your customers pay cash —
        at the counter, or to the rider on delivery.
      </p>
    </div>
  );
}

export function FaqPage() {
  const faqs = [
    ["Do I need a computer?", "No. Everything works on your phone."],
    ["Do customers need an app?", "No. They open your link or scan a QR code in their phone's browser."],
    ["Do you take a percentage of my sales?", "It depends on the plan. Some plans have no commission; a plan with commission says so on the Prices page, in plain words with an example (for example, 3% is Rs 30 on a Rs 1,000 order). Your own rate is always shown in your account under Plan & bills → Commission before you owe anything."],
    ["How do I pay?", "There is no online payment. You pay for your plan by bank transfer, JazzCash, Easypaisa or cash, tell us the reference, and our team checks and confirms it. Your customers pay cash — at the counter, or to the rider on delivery."],
    ["What if I have more than one branch?", "You can run many branches from one account, with one shared menu. A branch can have its own price for an item, and each branch has its own hours and delivery area. How many branches you can add depends on your plan — see the prices above."],
    ["I cannot read English well. Can I still use it?", "The screens use plain, simple English with big buttons and pictures of your food, so most people can use it easily."],
    ["How does my plan start?", "Dastarkhwan gives your shop its starting plan when you set up — you do not need to choose one, and signing up does not start a trial by itself. If payment is due, your plan shows as payment pending: being given the plan is not the same as paying for it. You pay by bank transfer, JazzCash, Easypaisa or cash, tell us, and your shop opens when we confirm it."],
    ["What if Dastarkhwan gives my shop a trial?", "A trial only runs if Dastarkhwan gives one to your shop — it does not start automatically when you sign up, and your account shows its end date. A trial means no plan price during the trial, but if your shop has a commission rate, commission on completed orders is still counted during the trial and billed on the normal statement cycle, so a commission bill can arrive during a long trial or after it ends, even if you do not continue. When the trial ends, a bill for your plan appears in your account, with extra time (a grace period) to pay; if payment is still not confirmed after that, ordering pauses until you pay. Your menu and orders stay saved either way. Cash you collect from customers on delivery is your money, not commission."],
  ];
  return (
    <div className="max-w-3xl">
      <div className="marketing-page-head">
        <p className="marketing-eyebrow">Questions</p>
        <h1>Common questions</h1>
        <p>Tap a question to see the answer. Anything else, talk to us — the contact page says how.</p>
      </div>
      <div className="space-y-3">
        {faqs.map(([q, a]) => (
          <details key={q} className="marketing-faq marketing-card" style={{ paddingTop: "0.5rem", paddingBottom: "0.5rem" }}>
            <summary>{q}</summary>
            <p className="pb-3 text-muted">{a}</p>
          </details>
        ))}
      </div>
      <div className="marketing-actions">
        <Link to="/contact"><Button size="lg" variant="outline">Talk to us</Button></Link>
        <Link to="/register"><Button size="lg">Set up your restaurant</Button></Link>
      </div>
    </div>
  );
}

export function ContactPage() {
  const hasAnyChannel = Boolean(
    SUPPORT_CONTACT.email || SUPPORT_CONTACT.phone || SUPPORT_CONTACT.whatsApp,
  );
  return (
    <div className="max-w-xl">
      <div className="marketing-page-head">
        <p className="marketing-eyebrow">Contact</p>
        <h1>Talk to us</h1>
        <p>
          {hasAnyChannel
            ? "Reach the Dastarkhwan team in whichever way is easiest for you:"
            : "Already have an account? Sign in and use Plan & bills or the Guide inside your account for help."}
        </p>
      </div>
      <ul className="mb-6 space-y-3">
        {SUPPORT_CONTACT.email ? (
          <li>
            <a className="marketing-channel" href={`mailto:${SUPPORT_CONTACT.email}`}>
              <Mail aria-hidden />
              <span>
                <span className="block font-bold">Email</span>
                <bdi className="text-brand">{SUPPORT_CONTACT.email}</bdi>
              </span>
            </a>
          </li>
        ) : null}
        {SUPPORT_CONTACT.phone ? (
          <li>
            <a className="marketing-channel" href={`tel:${SUPPORT_CONTACT.phone.replace(/\s/g, "")}`}>
              <Phone aria-hidden />
              <span>
                <span className="block font-bold">Phone</span>
                <bdi className="text-brand">{SUPPORT_CONTACT.phone}</bdi>
              </span>
            </a>
          </li>
        ) : null}
        {SUPPORT_CONTACT.whatsApp ? (
          <li>
            <a
              className="marketing-channel"
              href={`https://wa.me/${SUPPORT_CONTACT.whatsApp}`}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle aria-hidden />
              <span>
                <span className="block font-bold">WhatsApp</span>
                <span className="text-brand">Message us on WhatsApp</span>
              </span>
            </a>
          </li>
        ) : null}
      </ul>
      <p className="text-muted">
        Already have an account? Sign in and use “Plan &amp; bills” for payment questions, or the Guide inside your
        account for step-by-step help.
      </p>
    </div>
  );
}

/**
 * DRAFT legal text. It describes what the product actually does today
 * (accounts with email + mobile, email verification, manual payments,
 * manual WhatsApp handoff, account-deletion requests) in plain words.
 * It is NOT legal advice — the owner must have it reviewed before launch,
 * and the banner on each page says so until then.
 */
const PRIVACY_SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "Who we are",
    body: [
      "Dastarkhwan is an online ordering service for restaurants and food shops in Pakistan and Azad Jammu & Kashmir. Restaurants use Dastarkhwan to publish a menu and receive orders. Customers order from a restaurant's own page — the restaurant, not Dastarkhwan, makes and delivers the food.",
    ],
  },
  {
    title: "What we collect, and why",
    body: [
      "Restaurant accounts: your name, email address and mobile number when you sign up. We check your email address with a confirmation link. Your email or your mobile number can be used to sign in. We also keep your shop's details — name, address, phone and WhatsApp numbers, menu, prices, opening hours — so customers can see them and order.",
      "Customer orders: when a customer orders, we collect their name, mobile number, the food they ordered, and — for delivery orders — the delivery address, any instructions they write, and their location pin if they choose to share it. The restaurant needs this to prepare and deliver the order. Customers do not need an account to order.",
      "Payments: restaurants pay for Dastarkhwan by bank transfer, JazzCash, Easypaisa or cash, and tell us the transaction reference so we can confirm the payment. We never ask for, receive or store bank card numbers or mobile-wallet passwords.",
      "Technical information: we use one cookie (called dk_refresh) that keeps you signed in. It is only used for signing in, never for advertising. Our servers also keep ordinary logs (for example, when a page was opened) to keep the service working and safe.",
    ],
  },
  {
    title: "WhatsApp",
    body: [
      "Dastarkhwan does not send automated WhatsApp messages and does not send marketing messages. Some buttons open WhatsApp with a message already written — for example a customer sending their order to the restaurant, or a reminder about a payment that is due. A person always presses “send” themselves. If nobody presses send, nothing is sent.",
    ],
  },
  {
    title: "Who sees your information",
    body: [
      "A customer's order details go to the restaurant they ordered from — that is the point of ordering. A restaurant can see its own shop's orders, customers and reports, and nobody else's. The Dastarkhwan team can see information where needed to run the service, confirm payments and fix problems. We do not sell personal information to anyone.",
    ],
  },
  {
    title: "How long we keep it, and deleting it",
    body: [
      "We keep account and order information while the account is in use, and for a reasonable time afterwards for bills, records and disputes. If you have an account, you can ask us to delete it from your account settings; our team then carries out the deletion process. Some records that the law or tax rules require may need to be kept longer.",
    ],
  },
  {
    title: "Keeping information safe",
    body: [
      "Passwords are stored scrambled (hashed), never as plain text. Sign-in sessions use a protected cookie, and each restaurant's data is separated from every other restaurant's. No system is perfect, but we work to keep your information safe and will tell affected users about a serious problem as required.",
    ],
  },
  {
    title: "Your choices",
    body: [
      "You can see and change most of your shop and account details after signing in. If something is wrong and you cannot change it yourself, contact us and we will help. If this policy changes in an important way, we will show the new version on this page before it applies.",
    ],
  },
];

const TERMS_SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "What Dastarkhwan is",
    body: [
      "Dastarkhwan provides software that lets a restaurant publish an online menu and receive orders through its own page and table QR codes. Dastarkhwan is not a restaurant and does not cook, sell or deliver food. A customer's order is an agreement between the customer and the restaurant.",
    ],
  },
  {
    title: "Accounts",
    body: [
      "To use Dastarkhwan for your business you create an account with your name, email address and mobile number, and confirm your email address. Keep your password private — you are responsible for what happens under your account. Tell us at once if you think someone else has used your account.",
    ],
  },
  {
    title: "Plans and payment",
    body: [
      "Dastarkhwan is paid by subscription: a plan price per month or per year, shown on the Prices page and in your account. Some plans also include commission — a percentage of each completed order — and where a plan includes it, the rate is shown on the Prices page and your own rate is shown in your account under Plan & bills → Commission. Commission is billed separately from the plan price, in arrears, and is paid the same way as plan bills. Dastarkhwan gives each new shop its starting plan — you do not choose a starting plan, and there is no free trial; being given the plan is not the same as paying for it. You pay by bank transfer, JazzCash, Easypaisa or cash, and tell us the payment reference in your account; your plan starts or renews once the payment is confirmed. If payment is not confirmed by the end of the extra time (grace period) shown in your account, your shop pauses until payment is confirmed. Upgrading to a bigger plan costs only the difference between the two plan prices for the days left in your current period; your shop keeps working normally on your current plan, the bigger plan starts as soon as we confirm your payment of the difference (if the difference for the days left is zero, there is nothing to pay and the bigger plan starts when Dastarkhwan accepts your request), and your renewal date stays the same — at renewal you pay the bigger plan's full price. If the difference is not paid and confirmed by the renewal date, the upgrade request ends and renewal stays on your current plan. You can cancel an upgrade before we confirm payment; money already confirmed stays as credit on your account. Paying part of the difference leaves the rest to pay and does not start the bigger plan; paying extra is kept as credit for your next bill. Downgrading to a smaller plan starts at the next renewal, with no money returned for time left on the bigger plan; anything above the smaller plan's limits stays and nothing is deleted, but you cannot add more until you are within the smaller plan's limits, and you can cancel the downgrade before the renewal date. Your billing cycle (monthly or yearly) stays the same when you change plan — contact support to change it. You can cancel so that your plan ends when the current paid period ends.",
    ],
  },
  {
    title: "The restaurant's responsibilities",
    body: [
      "The restaurant is responsible for its menu, prices and descriptions being correct; for accepting or refusing orders honestly; for preparing food safely and lawfully; for its own riders and delivery; and for handling customer complaints about food or delivery. Menu prices are the food prices the restaurant sets. Any delivery charge, tax and service charge the restaurant has set are shown separately at checkout, before the customer places the order.",
    ],
  },
  {
    title: "Fair use",
    body: [
      "Do not use Dastarkhwan for anything unlawful, to send spam, to copy another business's identity, or to try to break into accounts or the service itself. We may pause or close an account that breaks these rules, and we will say why.",
    ],
  },
  {
    title: "Availability and changes",
    body: [
      "We work to keep Dastarkhwan running at all times, but we do not promise it will never be interrupted. We may improve or change features; if a change removes something important from a paid plan, we will announce it in advance where we reasonably can. These terms may be updated — the version on this page is the current one, and important changes will be announced before they apply.",
    ],
  },
  {
    title: "Responsibility",
    body: [
      "To the extent the law allows, Dastarkhwan is responsible only for the software service itself — not for a restaurant's food, delivery, or a customer's dispute with a restaurant, which the customer and restaurant should settle between themselves (we will help with order records where we can). Nothing in these terms removes a right that the law gives you and that cannot be removed by agreement.",
    ],
  },
];

export function LegalPage({ kind }: { kind: "privacy" | "terms" }) {
  const sections = kind === "privacy" ? PRIVACY_SECTIONS : TERMS_SECTIONS;
  return (
    <div className="max-w-2xl">
      <div className="marketing-page-head">
        <p className="marketing-eyebrow">Legal</p>
        <h1>{kind === "privacy" ? "Privacy policy" : "Terms of use"}</h1>
      </div>
      <div className="legal-draft-notice mb-6" role="note">
        <AlertTriangle aria-hidden />
        <p>
          <strong>Draft — to be reviewed before launch.</strong>
          <span>
            This text describes how Dastarkhwan works today, in plain words. It has not yet had a final legal
            review, so treat it as a draft, not the final word.
          </span>
        </p>
      </div>
      <div className="space-y-4">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="mb-2 text-lg font-semibold text-ink">{s.title}</h2>
            {s.body.map((p, i) => (
              <p key={i} className="mb-2 text-muted">
                {p}
              </p>
            ))}
          </section>
        ))}
        <section>
          <h2 className="mb-2 text-lg font-semibold text-ink">Contact us</h2>
          <p className="text-muted">
            Questions about {kind === "privacy" ? "your information" : "these terms"}?
            {SUPPORT_CONTACT.email ? (
              <>
                {" "}Email us at{" "}
                <a className="font-semibold text-brand underline" href={`mailto:${SUPPORT_CONTACT.email}`}>
                  <bdi>{SUPPORT_CONTACT.email}</bdi>
                </a>
                .
              </>
            ) : SUPPORT_CONTACT.phone ? (
              <>
                {" "}Call <bdi className="font-semibold text-ink">{SUPPORT_CONTACT.phone}</bdi>.
              </>
            ) : (
              " Sign in to your account and use Plan & bills or the Guide inside your account for help."
            )}
          </p>
        </section>
      </div>
    </div>
  );
}
