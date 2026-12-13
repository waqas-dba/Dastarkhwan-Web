import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bike, CheckCircle2, ClipboardList, MessageCircle, QrCode, Store, UtensilsCrossed, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { subscriptionApi, type PlanDto } from "@/features/subscription/api";
import { entitlementView } from "@/features/subscription/entitlements";
import { SUPPORT_CONTACT } from "@/lib/siteConfig";
import { entitlementIncluded, formatPlanMoney, isBuyable, planCta, publicEntitlements } from "./pricing";

export function HomePage() {
  return (
    <div className="marketing-home">
      <section className="marketing-hero">
        <div className="marketing-hero-copy">
          <p className="marketing-eyebrow"><span aria-hidden="true" /> A simpler day for your restaurant</p>
          <h1>Your food brings people together. Your tools should make it easier.</h1>
          <p className="marketing-lede">
            One clear place for your menu, orders and branches. Customers order from your own page or scan a table QR code — no app to install and no commission on your sales.
          </p>
          <div className="marketing-actions">
            <Link to="/register"><Button size="lg">Set up your restaurant</Button></Link>
            <Link to="/pricing"><Button size="lg" variant="outline">See plans and prices</Button></Link>
          </div>
          <p className="marketing-reassurance"><CheckCircle2 className="h-4 w-4" aria-hidden /> Works on your phone · Pay a clear monthly price</p>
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
            <h2 className="mb-1 font-semibold">{f.title}</h2>
            <p className="text-muted">{f.body}</p>
          </div>
        ))}
      </section>
      <section className="marketing-local-note">
        <div><span className="marketing-eyebrow">Phones and payments</span><h2>Works on the phone you have.</h2><p>Works on any phone, even on a slow connection. Pay by bank transfer, JazzCash, Easypaisa — or cash.</p></div>
        <Link to="/how-it-works"><Button variant="outline">See how it works</Button></Link>
      </section>
    </div>
  );
}

export function FeaturesPage() {
  const features = [
    { icon: UtensilsCrossed, title: "Your own online menu", body: "Add your food with prices and photos. Change anything any time — press Publish and customers see the new menu." },
    { icon: ClipboardList, title: "Orders in one place", body: "Website, table QR and counter orders together. A red badge on your screen tells you when a new order comes." },
    { icon: QrCode, title: "Table QR codes", body: "One QR code per table. Guests order from their seat; the bill collects everything they ordered." },
    { icon: Bike, title: "Delivery with your fee and area", body: "Choose your delivery charge and how far you go. Assign orders to your riders." },
    { icon: Store, title: "More than one branch", body: "Run all your branches from one account. One shared menu for every branch — and a branch can have its own price for an item, or not sell it, when you need that. Each branch has its own hours and delivery area." },
    { icon: MessageCircle, title: "Simple for everyone", body: "Big buttons and plain words. If you can use WhatsApp, you can use Dastarkhwan." },
  ];
  return (
    <div>
      <h1 className="mb-6 text-3xl font-bold text-brand-deep">What Dastarkhwan does</h1>
      <div className="grid gap-4 md:grid-cols-2">
        {features.map((f) => (
          <div key={f.title} className="rounded-xl border border-line bg-surface p-5">
            <f.icon className="mb-2 h-8 w-8 text-brand" aria-hidden />
            <h2 className="mb-1 font-semibold">{f.title}</h2>
            <p className="text-muted">{f.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HowItWorksPage() {
  const steps = [
    { n: 1, title: "Create your account", body: "Your name, email and mobile number. It takes two minutes." },
    { n: 2, title: "Choose your plan", body: "You choose a plan when you set up your shop. Some plans start with a free trial; on other plans your shop opens after your first payment is confirmed. See Prices for what each plan includes." },
    { n: 3, title: "Add your restaurant and menu", body: "We guide you step by step. Add your food, press Publish, and make your shop public — then customers can see your menu and order." },
    { n: 4, title: "Share your link and QR codes", body: "Send your menu link on WhatsApp and put QR codes on your tables." },
    { n: 5, title: "Take orders", body: "New orders appear on your phone with a red badge. Accept, cook, hand over — done." },
  ];
  return (
    <div>
      <h1 className="mb-6 text-3xl font-bold text-brand-deep">How it works</h1>
      <ol className="space-y-4">
        {steps.map((s) => (
          <li key={s.n} className="flex gap-4 rounded-xl border border-line bg-surface p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-lg font-bold text-white">{s.n}</span>
            <span>
              <h2 className="font-semibold">{s.title}</h2>
              <p className="text-muted">{s.body}</p>
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-6">
        <Link to="/register">
          <Button size="lg">Choose your plan and start</Button>
        </Link>
      </div>
    </div>
  );
}

function PlanCard({ plan }: { plan: PlanDto }) {
  const buyable = isBuyable(plan);
  const entitlements = publicEntitlements(plan);
  return (
    <div className="flex flex-col rounded-xl border border-line bg-surface p-5">
      <h2 className="text-xl font-semibold">
        {plan.name}
        {plan.recommended ? (
          <span className="ms-2 rounded-full bg-brand-soft px-2 py-0.5 align-middle text-xs font-semibold text-brand-deep">Recommended</span>
        ) : null}
      </h2>
      {plan.description ? <p className="mb-3 text-muted">{plan.description}</p> : null}
      {buyable ? (
        <p className="mb-3">
          <span className="text-2xl font-bold">{formatPlanMoney(plan.monthlyPrice!, plan.currency)}</span> <span className="text-muted">/ month</span>
          {plan.annualPrice != null ? <span className="block text-sm text-muted">or {formatPlanMoney(plan.annualPrice, plan.currency)} / year</span> : null}
        </p>
      ) : (
        <p className="mb-3 text-lg font-semibold text-muted">Coming soon</p>
      )}
      {buyable && plan.trialDays ? <p className="mb-3 text-sm text-muted">Free trial: {plan.trialDays} days (once per shop)</p> : null}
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
      <h1 className="mb-2 text-3xl font-bold text-brand-deep">Simple prices</h1>
      <p className="mb-6 text-muted">Monthly (30 days) or yearly (365 days) price. No commission on your orders, ever. Free trial on eligible plans, once per shop.</p>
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
        {(plans.data ?? []).map((p) => (
          <PlanCard key={p.id} plan={p} />
        ))}
      </div>
      <p className="mt-6 text-sm text-muted">
        Pay by bank transfer, JazzCash or Easypaisa — send the payment from your account page and we confirm it. Cash payment can be
        arranged with our team.
      </p>
    </div>
  );
}

export function FaqPage() {
  const faqs = [
    ["Do I need a computer?", "No. Everything works on your phone."],
    ["Do customers need an app?", "No. They open your link or scan a QR code in their phone's browser."],
    ["Do you take a percentage of my sales?", "Never. You pay one monthly price only."],
    ["How do I pay?", "There is no online payment. You pay for your plan by bank transfer, JazzCash, Easypaisa or cash, tell us the reference, and our team checks and confirms it. Your customers pay cash — at the counter, or to the rider on delivery."],
    ["What if I have more than one branch?", "You can run many branches from one account, with one shared menu. A branch can have its own price for an item, and each branch has its own hours and delivery area. How many branches you can add depends on your plan — see the prices above."],
    ["I cannot read English well. Can I still use it?", "The screens use plain, simple English with big buttons and pictures of your food, so most people can use it easily."],
    ["What happens when my free trial ends?", "We send you a bill for your plan and give you extra time (a grace period) to pay. If payment is still not confirmed after that, online ordering pauses until you pay. Your menu and data stay safe either way."],
  ];
  return (
    <div>
      <h1 className="mb-6 text-3xl font-bold text-brand-deep">Common questions</h1>
      <div className="space-y-3">
        {faqs.map(([q, a]) => (
          <details key={q} className="rounded-xl border border-line bg-surface p-4">
            <summary className="cursor-pointer font-semibold">{q}</summary>
            <p className="mt-2 text-muted">{a}</p>
          </details>
        ))}
      </div>
    </div>
  );
}

export function ContactPage() {
  return (
    <div className="max-w-xl">
      <h1 className="mb-4 text-3xl font-bold text-brand-deep">Talk to us</h1>
      {SUPPORT_CONTACT.phone || SUPPORT_CONTACT.whatsApp ? (
        <p className="mb-4 text-muted">The fastest way to reach the Dastarkhwan team is WhatsApp or a phone call during working hours.</p>
      ) : (
        <p className="mb-4 text-muted">Email us and we will reply as soon as we can during working hours.</p>
      )}
      <ul className="mb-4 space-y-2 text-base">
        <li>
          Email:{" "}
          <a className="font-semibold text-brand underline" href={`mailto:${SUPPORT_CONTACT.email}`}>
            <bdi>{SUPPORT_CONTACT.email}</bdi>
          </a>
        </li>
        {SUPPORT_CONTACT.phone ? (
          <li>
            Phone:{" "}
            <a className="font-semibold text-brand underline" href={`tel:${SUPPORT_CONTACT.phone.replace(/\s/g, "")}`}>
              <bdi>{SUPPORT_CONTACT.phone}</bdi>
            </a>
          </li>
        ) : null}
        {SUPPORT_CONTACT.whatsApp ? (
          <li>
            WhatsApp:{" "}
            <a className="font-semibold text-brand underline" href={`https://wa.me/${SUPPORT_CONTACT.whatsApp}`} target="_blank" rel="noreferrer">
              Message us on WhatsApp
            </a>
          </li>
        ) : null}
      </ul>
      <p className="text-muted">If you already have an account, sign in and use “Plan &amp; bills” for payment questions.</p>
    </div>
  );
}

/** Design-system showcase (planning package Phase 1): every shared component
 *  on one page so visual regressions are obvious. Not linked from nav. */
export function DesignSystemPage() {
  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-bold text-brand-deep">Design system</h1>
      <section>
        <h2 className="mb-3 font-semibold">Buttons (min 44px touch target)</h2>
        <div className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="deep">Deep</Button>
          <Button variant="accent">Accent (dark on saffron)</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Delete</Button>
          <Button size="lg">Large primary</Button>
        </div>
      </section>
      <section>
        <h2 className="mb-3 font-semibold">Colours</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="rounded-lg bg-brand px-3 py-2 text-on-brand">Brand #145A46</span>
          <span className="rounded-lg bg-brand-deep px-3 py-2 text-on-brand-deep">Deep #0F4435</span>
          <span className="rounded-lg bg-accent px-3 py-2 text-accent-foreground">Saffron #D99A2B</span>
          <span className="rounded-lg bg-brand-soft px-3 py-2">Brand soft</span>
          <span className="rounded-lg bg-warm px-3 py-2">Warm background</span>
        </div>
        <p className="mt-2 text-sm text-muted">
          Saffron is never small text on white (2.44:1 fails AA) — decoration, large shapes, or dark text on saffron only.
          Input borders use the strong border token (≥3:1), not the hairline divider colour.
        </p>
      </section>
      <section>
        <h2 className="mb-3 font-semibold">Type</h2>
        <p className="text-2xl font-semibold">Heading — Inter</p>
        <p>Body text is 16px minimum so it stays readable on small phones.</p>
      </section>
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
      "Dastarkhwan is paid by subscription: a plan price per month or per year, shown on the Prices page and in your account. There is no commission on your orders. Eligible plans may start with a free trial, once per shop. You pay by bank transfer, JazzCash, Easypaisa or cash, and tell us the payment reference in your account; your plan starts or renews once the payment is confirmed. If payment is not confirmed by the end of the extra time (grace period) shown in your account, your shop pauses until payment is confirmed. Plan changes take effect at the next renewal, never in the middle of a paid period. You can cancel so that your plan ends when the current paid period ends.",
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
      <h1 className="mb-4 text-3xl font-bold text-brand-deep">{kind === "privacy" ? "Privacy policy" : "Terms of use"}</h1>
      <p className="mb-6 rounded-lg bg-warning/10 px-3 py-2 text-base font-medium text-warning" role="note">
        Draft — to be reviewed before launch.
      </p>
      <div className="space-y-6">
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
            Questions about {kind === "privacy" ? "your information" : "these terms"}? Email us at{" "}
            <a className="font-semibold text-brand underline" href={`mailto:${SUPPORT_CONTACT.email}`}>
              <bdi>{SUPPORT_CONTACT.email}</bdi>
            </a>
            {SUPPORT_CONTACT.phone ? (
              <>
                {" "}
                or call <bdi className="font-semibold text-ink">{SUPPORT_CONTACT.phone}</bdi>
              </>
            ) : null}
            .
          </p>
        </section>
      </div>
    </div>
  );
}
