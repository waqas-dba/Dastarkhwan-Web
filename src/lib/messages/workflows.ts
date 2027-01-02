import type { MessageNamespace } from "./messages";

/** Major-workflow headings and common labels (English only):
 *  store-admin dashboard, orders, catalog/menu, reports, settings,
 *  owner Plan & bills, storefront chrome and the public/auth
 *  shells. */
const en = {
  // Dashboard (Today)
  "dash.title": "Today",
  "dash.finishSetup": "Finish setting up your restaurant",
  "dash.needsYouNow": "Needs you now",
  "dash.workingOrders": "Working orders",
  "dash.todaysMoney": "Today's money",
  "dash.wholeShop": "Whole shop",
  "dash.wholeShopNamed": "Whole shop: {name}",
  // Orders
  "orders.title": "Orders — one page for every role and stage",
  "orders.subtitle": "No page-hopping. Queue, journey and next step on one page. You only tap stages your role owns; other stages say who is doing them. Dashboard / Kitchen / Delivery / Tables open this same page filtered — processing never moves.",
  "orders.saveCopyCsv": "Save a copy (CSV)",
  "orders.status": "Order status",
  "orders.all": "All orders",
  "orders.find": "Find orders",
  // Catalog / menu
  "catalog.menuTitle": "Your menu",
  "catalog.scope": "Whole shop — one menu, branch prices can differ",
  "catalog.foodsSubtitle": "Everything you sell. Open a food to change its price and photo.",
  "catalog.saveMenuCopy": "Save a copy of this menu",
  "catalog.liveForCustomers": "Live for customers.",
  "catalog.notLiveYet": "Not live yet — tap “Put live now” when ready.",
  // Reports
  "reports.title": "Reports",
  "reports.ordersInPeriod": "Orders in this period",
  "reports.advanced": "Advanced reports",
  "reports.salesEachDay": "Sales each day",
  "reports.bestSelling": "Best-selling food (top 10)",
  "reports.howPaid": "How customers paid",
  "reports.branchesCompared": "Branches compared",
  "reports.teamActivity": "Team activity",
  // Settings / appearance
  "settings.title": "Settings",
  "settings.subtitle": "Your personal account, password, screen appearance and this device's settings.",
  "settings.scope": "My account",
  "settings.yourAccount": "Your account",
  "settings.yourDisplay": "Your display",
  "settings.chooseLook": "Choose how Dastarkhwan looks",
  "settings.lookNote": "This choice stays on this phone or computer. Your shop’s own colours are separate.",
  "settings.appearance": "Appearance",
  "settings.appearanceMode": "Appearance mode",
  "settings.light": "Light",
  "settings.dark": "Dark",
  // Owner Plan & bills
  "sub.title": "Plan & bills",
  "sub.subtitle": "Your Dastarkhwan plan, what it includes, and your bills.",
  "sub.scope": "Whole business",
  "sub.yourPlan": "Your plan",
  "sub.yourPlanNamed": "Your plan: {name}",
  "sub.changePlan": "Change your plan",
  "sub.howToPay": "How to pay your bill",
  "sub.commission": "Commission",
  "sub.bills": "Bills",
  // Team
  "team.noEmployeesYet": "No employees yet",
  // Storefront chrome (interface words only; shop data untouched)
  "shop.menu": "Menu",
  "shop.contactUs": "Contact us",
  "shop.contact": "Contact",
  "shop.branches": "Branches",
  "shop.pages": "Shop pages",
  "shop.openPagesMenu": "Open shop pages menu",
  "shop.cart": "Cart",
  "shop.cartItems": "Cart {count} item(s)",
  "shop.change": "Change",
  "shop.primary": "Primary",
  // Public / auth shells
  "public.features": "Features",
  "public.howItWorks": "How it works",
  "public.prices": "Prices",
  "public.questions": "Questions",
  "public.contact": "Contact",
  "public.signIn": "Sign in",
  "public.getStarted": "Get started",
  "public.privacy": "Privacy",
  "public.terms": "Terms",
  "public.main": "Main",
  "public.footer": "Footer",
  "public.openMenu": "Open menu",
  "public.closeMenu": "Close menu",
  "auth.backHome": "← Back to home",
} as const;

export type WorkflowKey = keyof typeof en;

export const workflowMessages: MessageNamespace<WorkflowKey> = en;
