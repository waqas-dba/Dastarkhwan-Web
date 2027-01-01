import type { MessageNamespace } from "./messages";

/** Platform tenant-detail / subscription words (English only).
 *  The HELP catalogue below is the contextual-explanation set for
 *  the subscription concepts — 1–2 short sentences each, guidance
 *  only (warnings and money consequences stay on screen). */
const en = {
  "tab.overview": "Overview",
  "tab.storeBranches": "Store & branches",
  "tab.subscription": "Subscription",
  "tab.ordersSupport": "Orders (support)",
  "tab.activityAudit": "Activity & Audit",
  "tab.tenantDetail": "Tenant detail",
  "tab.itemsNeedAttention": "{label}, {count} item(s) need attention",
  "section.plan": "Plan",
  "section.billing": "Billing",
  "section.commission": "Commission",
  "section.features": "Features",
  "section.subscriptionSections": "Subscription sections",
  "card.atGlance": "At a glance",
  "card.needsAttention": "Needs attention",
  "card.businessLifecycle": "Business lifecycle",
  "card.businessDetails": "Business details",
  "card.storeBranches": "Store and branches",
  "card.customDomains": "Custom domains",
  "card.ordersSupport": "Orders (support view)",
  "card.subscriptionActivity": "Subscription activity for this business",
  "card.invoices": "Invoices",
  "card.paymentHistory": "Payment history",
  "card.commission": "Commission",
  "fact.business": "Business",
  "fact.businessStatus": "Business status",
  "fact.subscription": "Subscription",
  "fact.store": "Store",
  "fact.joined": "Joined",
  "fact.statusChanged": "Status changed",
  "fact.name": "Name",
  "fact.status": "Status",
  "fact.tenantId": "Tenant ID",
  "fact.currentPlan": "Current plan",
  "fact.billingCycle": "Billing cycle",
  "fact.agreedPrice": "Agreed price",
  "fact.started": "Started",
  "fact.periodEnds": "Period ends",
  "fact.trialEnds": "Trial ends",
  "fact.graceDeadline": "Grace deadline",
  "fact.cancelsAt": "Cancels at",
  "fact.pendingPlanChange": "Pending plan change",
  "fact.outstandingBalance": "Outstanding balance",
  "fact.unpaidInvoices": "Unpaid invoices",
  "fact.recentlyPaid": "Recently paid",
  "fact.nothingOwed": "Nothing owed",
  "fact.noneYet": "None yet",
  "action.assignPlan": "Assign a plan",
  "action.manageSubscription": "Manage subscription",
  "action.extendGraceRevive": "Extend grace to revive",
  "action.reactivateSubscription": "Reactivate subscription",
  "action.seeOutstanding": "See outstanding invoices",
  "action.recordCash": "Record cash payment",
  "action.allTenants": "All tenants",
  "action.openTab": "Open {label}",
  "scope.oneBusiness": "Platform · one business: {name}",
  "scope.oneBusinessCommission": "Platform · one business: commission",
  // Financial consequences stay VISIBLE on screen (never only in
  // the help popover); help text below is conceptual only.
  "note.planPublish": "Publishing a new plan version does not move existing shops to it until renewal.",
  "note.agreedPriceRenewal": "Later plan price changes do not change this agreed price until renewal.",
  "note.trialCommission": "Commission still applies to orders completed during the trial.",
  "note.graceInside": "Grace days count inside the period — they do not extend it for free.",
  "note.billingManual": "No online payment — payment is cash or manual transfer only.",
  "note.outstandingPartCredit": "Part payments leave the rest owed; extra money is held as credit for the next bill.",
  "note.featuresOverrideImmediate": "A custom value takes effect immediately and replaces the plan value.",
  "title.shopCommission": "Shop commission",
  "title.commissionFor": "Commission — {name}",
} as const;

export type PlatformKey = keyof typeof en;

export const platformMessages: MessageNamespace<PlatformKey> = en;

/** Contextual explanations for the tenant workspace. Each entry is
 *  guidance that used to sit as a long description; anything that
 *  warns, validates, or states a money consequence stays visible
 *  on the screen and is NOT repeated here as its only home. */
export const PLATFORM_HELP = {
  businessWorkspace: "Everything about this one business: its details, subscription, store and orders, plus the platform actions your role allows.",
  commissionOnly: "Commission for this shop only: its rates, statements and commission bills.",
  atGlance: "The headline facts about this business, its subscription and its store.",
  needsAttention: "Things that need a platform action, each linking to the tab where it is fixed. Some checks only run once their tab has been opened.",
  lifecycle: "Activate, suspend, archive or restore the whole business. This is separate from the subscription, which only controls paid plan access.",
  customDomains: "The shop's own web addresses. Read-only here — the business manages its domains; platform oversight is under Domains.",
  subscriptionActivity: "Who changed this business's subscription, and when. Newest first; this record cannot be edited.",
  plan: "The plan this business is on, what was agreed, and when the current period ends.",
  billing: "What this business still owes and what it has paid.",
  commission: "Commission is a percentage of each completed order's final total, billed with the subscription cycle. Rates can be set per branch, business, plan or platform, in that order.",
  features: "What this business's plan includes, and any custom values set just for it.",
  grace: "Extra days after the period ends before paid access stops.",
  trial: "The free trial period on this plan.",
  agreedPrice: "The price agreed for this business when the plan was assigned.",
  pendingPlanChange: "A plan change that is waiting. Upgrade: only the difference for the days left is due, the current plan keeps working normally, and the new plan starts when the full difference is confirmed — or, when nothing is left to pay, when an admin accepts the plan change. Downgrade: starts at renewal, no money returned, nothing deleted; anything above the new limits stays, but adding more is refused until within the limit. Only one plan change can wait at a time; it can be cancelled before it takes effect.",
  outstandingBalance: "The total still owed across unpaid invoices.",
  customValue: "A value set only for this business, replacing the plan value. Removing it returns the feature to the plan value.",
} as const;
