import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowRight,
  Bell,
  Bike,
  CheckCircle2,
  ChevronDown,
  Circle,
  ClipboardList,
  ExternalLink,
  HelpCircle,
  ImagePlus,
  LayoutGrid,
  ListPlus,
  MapPin,
  Plus,
  QrCode,
  Rocket,
  Sandwich,
  Save,
  Send,
  Store as StoreIcon,
  UserPlus,
  Users,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { ErrorState, PageHeader, problemMessage } from "@/components/shared";
import { OrderStatusBadge } from "@/components/shared/StatusBadge";
import { Skeleton } from "@/components/ui/misc";
import { qk } from "@/lib/api/queryKeys";
import { usePermissions } from "@/lib/auth/useSession";
import { PERM } from "@/lib/permissions";
import { catalogApi } from "@/features/catalog/api";
import { storeApi } from "@/features/store-admin/api";
import { checklistComplete, storeChecklist, type ChecklistItem } from "@/features/store-admin/completeness";
import { shopPath, shopUrl } from "@/features/store-admin/shopAddress";
import { subscriptionApi } from "@/features/subscription/api";
import {
  canAddEmployeeAtBranch,
  employeeActorAccess,
  isTenantEmployeeManager,
} from "@/features/team/model";

/**
 * Store Guide (master UI/UX redesign, Lane D): a mobile, picture-first
 * guide the owner/staff open when they want it — never a forced tour,
 * never shown at sign-in, and closing it changes nothing.
 *
 * Permission-true like the nav: a section appears only when the signed-in
 * person's job includes that part of the shop (same PERM rules as
 * src/app/nav.ts). The Getting started ticks come from the real saved
 * data through the existing completeness logic — the same reads the
 * Store Overview "Before you open" list uses. A checklist fact this
 * person cannot read (no tenant catalog.manage / subscription.view)
 * stays on the list as "could not check yet" with no fix link — omitting
 * it would let the guide claim "everything done" over an unpublished
 * menu or a missing plan (mirrors Store Overview's M1 rule). A step
 * whose state cannot be verified from an existing API is a plain link
 * with no tick; this page never invents completion, deals, savings, or
 * capabilities.
 */

interface GuideStep {
  icon: LucideIcon;
  title: string;
  body?: string;
  link?: { to: string; label: string };
}

function Steps({ steps }: { steps: GuideStep[] }) {
  return (
    <ol className="mt-1">
      {steps.map((step, i) => (
        <li key={step.title}>
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-deep"
            >
              <step.icon className="h-6 w-6" />
            </span>
            <div className="min-w-0 pt-1">
              <p className="text-base font-semibold text-ink">
                <span className="text-muted">{i + 1}. </span>
                {step.title}
              </p>
              {step.body ? <p className="mt-0.5 text-base text-muted">{step.body}</p> : null}
              {step.link ? (
                <Link
                  to={step.link.to}
                  className="inline-flex min-h-touch sm:min-h-[38px] items-center gap-1 font-semibold text-brand"
                >
                  {step.link.label} <ArrowRight className="h-5 w-5" aria-hidden />
                </Link>
              ) : null}
            </div>
          </div>
          {i < steps.length - 1 ? (
            <div aria-hidden className="flex w-12 justify-center py-0.5 text-muted">
              <ArrowDown className="h-5 w-5" />
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function GuideSection({
  icon: Icon,
  title,
  hint,
  open = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open} className="group mb-3 rounded-card border border-line bg-surface shadow-card">
      <summary className="flex min-h-[64px] cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand"
        >
          <Icon className="h-6 w-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-ink">{title}</span>
          <span className="block text-sm text-muted">{hint}</span>
        </span>
        <ChevronDown
          className="h-6 w-6 shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="border-t border-line px-4 pb-4 pt-3">{children}</div>
    </details>
  );
}

function ChecklistRow({ item }: { item: ChecklistItem }) {
  return (
    <li className="flex items-start gap-3 py-2">
      {item.done ? (
        <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-success" aria-hidden />
      ) : item.unknown ? (
        <HelpCircle className="mt-0.5 h-7 w-7 shrink-0 text-muted" aria-hidden />
      ) : (
        <Circle className="mt-0.5 h-7 w-7 shrink-0 text-warning" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className={`text-base ${item.done ? "text-muted" : "font-medium text-ink"}`}>{item.label}</p>
        <p className="text-sm text-muted">
          {item.done ? "Done" : item.unknown ? "Could not check yet" : "Still needed"}
        </p>
      </div>
      {item.fixHref ? (
        <Link
          to={item.fixHref}
          className="inline-flex min-h-touch sm:min-h-[38px] shrink-0 items-center gap-1 font-semibold text-brand"
        >
          {item.done ? "Open" : item.unknown ? "Check it there" : (item.fixLabel ?? "Fix it")}
          <ArrowRight className="h-5 w-5" aria-hidden />
        </Link>
      ) : null}
    </li>
  );
}

/**
 * Getting started: the real "Before you open" facts (storeChecklist over
 * the store / branches / published-menu / plan reads, exactly as Store
 * Overview computes them). Shown only to whole-business store managers —
 * every fix link lands on a store.manage screen, so anyone else would be
 * sent somewhere their job cannot open. Menu and plan steps are always
 * listed: without the permission to read them they are "unknown" (no fix
 * link into a screen this job cannot open) and they block the
 * "everything done" claim, exactly as on Store Overview (M1).
 */
function GettingStarted() {
  const { can, canTenant } = usePermissions();
  const canCatalog = canTenant(PERM.catalogManage);
  const canPlan = canTenant(PERM.subscriptionView);

  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore, retry: false });
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches, retry: false });
  const defaultMenu = useQuery({
    queryKey: qk.defaultMenu,
    queryFn: catalogApi.getDefaultMenu,
    enabled: canCatalog,
    retry: false,
  });
  const menuDetail = useQuery({
    queryKey: qk.menu(defaultMenu.data?.id ?? ""),
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: canCatalog && !!defaultMenu.data?.id,
    retry: false,
  });
  const plan = useQuery({
    queryKey: qk.subscriptionCurrent,
    queryFn: subscriptionApi.current,
    enabled: canPlan,
    retry: false,
  });

  if (store.isLoading) {
    return (
      <div className="space-y-3" role="status" aria-label="Checking your shop setup">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (store.isError || !store.data) {
    return (
      <ErrorState
        message={`We could not check your shop setup just now. ${problemMessage(store.error)}`}
        onRetry={() => void store.refetch()}
      />
    );
  }

  const s = store.data;
  const planStatus = plan.data?.status;
  const items = storeChecklist(s, branches.data?.items ?? [], {
    branchesKnown: branches.isSuccess,
    // M1: unreadable (no permission) is "unknown", never omitted — an
    // omitted menu/plan step would fake a complete checklist.
    menuReady: !canCatalog
      ? ("unknown" as const)
      : defaultMenu.isSuccess && menuDetail.isSuccess
        ? !!defaultMenu.data?.isPublished && (menuDetail.data?.items.length ?? 0) > 0
        : defaultMenu.isError || menuDetail.isError
          ? ("unknown" as const)
          : defaultMenu.isSuccess && !defaultMenu.data
            ? false
            : ("unknown" as const),
    planActive: !canPlan
      ? ("unknown" as const)
      : plan.isSuccess
        ? planStatus === 1 || planStatus === 2 || planStatus === "Trialing" || planStatus === "Active"
        : ("unknown" as const),
  }).map((item) =>
    // No fix link into a screen this job cannot open.
    (item.id === "menu" && !canCatalog) || (item.id === "plan" && !canPlan)
      ? { ...item, fixHref: undefined, fixLabel: undefined }
      : item,
  );
  const doneCount = items.filter((i) => i.done).length;
  const complete = checklistComplete(items);
  const hasUnknown = items.some((i) => i.unknown);
  const next = items.find((i) => !i.done && !i.unknown);

  // Optional extras: real screens, but no saved fact proves them done or
  // not done, so they are plain links with no tick — skip them freely.
  const optional: { icon: LucideIcon; label: string; hint: string; to: string; external?: boolean }[] = [
    ...(can(PERM.tablesManage) || can(PERM.storeManage)
      ? [
          {
            icon: QrCode,
            label: "Tables & QR codes",
            hint: "For customers eating at a table",
            to: "/app/store?tab=tables-qr",
          },
        ]
      : []),
    {
      icon: Bike,
      label: "Delivery setup",
      hint: "Delivery on or off, fee and area for each branch",
      to: "/app/delivery?tab=settings",
    },
    {
      icon: ExternalLink,
      label: "See your shop as customers see it",
      hint: `Customers open your shop at ${shopUrl(window.location.origin, s.slug)}`,
      to: shopPath(s.slug),
      external: true,
    },
  ];

  return (
    <div>
      <p className="text-base text-ink" role="status">
        {complete
          ? "Everything on this list is done."
          : `${doneCount} of ${items.length} done${next ? ` — next: ${next.label}` : ""}.`}
        {hasUnknown && !complete ? " Some things could not be checked yet." : ""}
      </p>
      <div
        className="mt-2 h-3 overflow-hidden rounded-full bg-line/60"
        role="progressbar"
        aria-label="Getting started progress"
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-valuenow={doneCount}
        aria-valuetext={`${doneCount} of ${items.length} done`}
      >
        <div
          className="h-full rounded-full bg-success transition-all"
          style={{ width: `${items.length ? Math.round((doneCount / items.length) * 100) : 0}%` }}
        />
      </div>
      <ul className="mt-2 divide-y divide-line">
        {items.map((item) => (
          <ChecklistRow key={item.id} item={item} />
        ))}
      </ul>

      <h3 className="mb-1 mt-4 text-base font-semibold text-ink">If you want — you can skip these</h3>
      <ul className="divide-y divide-line">
        {optional.map((o) => (
          <li key={o.to}>
            {o.external ? (
              <a
                href={o.to}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-touch items-center gap-3 py-2"
              >
                <o.icon className="h-6 w-6 shrink-0 text-brand" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-ink">{o.label}</span>
                  <span className="block text-sm text-muted">{o.hint}</span>
                </span>
                <ArrowRight className="h-5 w-5 shrink-0 text-muted" aria-hidden />
              </a>
            ) : (
              <Link to={o.to} className="flex min-h-touch items-center gap-3 py-2">
                <o.icon className="h-6 w-6 shrink-0 text-brand" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-ink">{o.label}</span>
                  <span className="block text-sm text-muted">{o.hint}</span>
                </span>
                <ArrowRight className="h-5 w-5 shrink-0 text-muted" aria-hidden />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function StoreGuidePage() {
  const { can, canTenant, access, isLoading } = usePermissions();
  const canStoreManage = canTenant(PERM.storeManage);
  const canCatalog = canTenant(PERM.catalogManage);
  const canOrders = can(PERM.ordersView);
  const canKitchen = can(PERM.kitchenView);
  const canTeam =
    can(PERM.tenantsMembersRead) || can(PERM.accessRolesRead) || can(PERM.accessAssignmentsRead);
  const canBranches = can(PERM.storeView);
  const canOrdersUpdate = can(PERM.ordersUpdate);
  const canKitchenUpdate = can(PERM.kitchenUpdate);
  const canCollectCash = can(PERM.paymentsConfirm);
  // Add-employee is tenant level (members + assignments, whole-business)
  // or branch manager of a branch (assignments.manage in branch scope) —
  // the same gate EmployeesSection uses (team/model.ts). Read-only team
  // access must not be walked through the Add flow.
  const employeeActor = employeeActorAccess(access);
  const canAddEmployee =
    isTenantEmployeeManager(employeeActor) ||
    (access?.branches ?? []).some((b) => canAddEmployeeAtBranch(employeeActor, b.branchId));
  const anySection = canStoreManage || canCatalog || canOrders || canKitchen || canTeam || canBranches;

  return (
    <div>
      <PageHeader
        title="Store guide"
        subtitle="Short picture steps for running your shop. Open only what you need — you can close this guide any time and come back later. Nothing here changes your shop."
      />

      {isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading the guide">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : !anySection ? (
        <section className="rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="text-base text-ink">
            This guide shows only the parts of the shop your job includes, and none of them are
            assigned to you yet. Ask the owner to check your job on the Manage employees page.
          </p>
          <Link
            to="/app"
            className="mt-2 inline-flex min-h-touch sm:min-h-[38px] items-center gap-1 font-semibold text-brand"
          >
            Back to Home <ArrowRight className="h-5 w-5" aria-hidden />
          </Link>
        </section>
      ) : (
        <>
          {canStoreManage ? (
            <GuideSection
              icon={Rocket}
              title="Getting started"
              hint="What is done, and what your shop still needs"
              open
            >
              <GettingStarted />
            </GuideSection>
          ) : null}

          {canCatalog ? (
            <GuideSection
              icon={UtensilsCrossed}
              title="Adding food"
              hint="Put a new food on your menu"
            >
              <Steps
                steps={[
                  {
                    icon: UtensilsCrossed,
                    title: "Open the Menu builder",
                    body: "This is where your menu is made. One menu is shared by all your branches.",
                    link: { to: "/app/menu/builder", label: "Open Menu builder" },
                  },
                  {
                    icon: ListPlus,
                    title: "Add a group, like “Burgers”",
                    body: "Groups help customers find food fast. You can also put food in a group you already have.",
                  },
                  {
                    icon: Plus,
                    title: "Tap “Add food”",
                    body: "Write the food name and its price, and pick its group (like Burgers) or make a new group. A food needs a group. A short line about the food helps customers choose.",
                  },
                  {
                    icon: ImagePlus,
                    title: "Add a photo if you have one",
                    body: "A photo is optional, but food with a photo sells better. You can add it later.",
                  },
                  {
                    icon: Save,
                    title: "Save the food",
                    body: "If your menu is already live, customers see the change straight away. Only a menu that is not live yet (a draft, or taken offline) needs “Put live now” in the Menu builder before customers can see it.",
                  },
                  {
                    icon: Circle,
                    title: "Food finished for today?",
                    body: "Turn its selling switch off at that branch. Do not delete the food — turn the switch back on when it is ready again.",
                  },
                ]}
              />
            </GuideSection>
          ) : null}

          {canCatalog ? (
            <GuideSection
              icon={Sandwich}
              title="Make a deal"
              hint="Foods together for one price"
            >
              <p className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-base text-ink">
                A deal is foods sold together for one price, like a burger, chips and a drink.
                Tap “Add deal” in the Menu builder, or open Deals in the menu. The shop only
                shows “Save Rs. …” when the deal price is really lower than the foods together.
              </p>
              <Steps
                steps={[
                  {
                    icon: Plus,
                    title: "Tap “Add deal”",
                    body: "Write the deal name, like “Family Deal”, and the full price for everything in it. Pick its group, like Deals.",
                    link: { to: "/app/menu/builder", label: "Open Menu builder" },
                  },
                  {
                    icon: UtensilsCrossed,
                    title: "Pick the foods inside",
                    body: "Add each food that is in the deal and how many of it. The foods must already be on your menu.",
                    link: { to: "/app/menu/deals", label: "Open Deals" },
                  },
                  {
                    icon: ListPlus,
                    title: "Check the saving",
                    body: "The screen shows what the foods cost together and what the customer saves. Deals cannot have sizes or add-ons.",
                  },
                  {
                    icon: Sandwich,
                    title: "Turn the deal on or off",
                    body: "A deal that is turned off is hidden from customers until you turn it on again.",
                  },
                  {
                    icon: ListPlus,
                    title: "If a food in the deal finishes",
                    body: "The deal also stops selling until that food is back. You do not need to delete the deal.",
                  },
                  {
                    icon: Send,
                    title: "Save the deal",
                    body: "If the menu is already live, customers can order the deal straight away. If it is not live yet (a draft, or taken offline), tap “Put live now” in the Menu builder when you are ready.",
                  },
                ]}
              />
            </GuideSection>
          ) : null}

          {canOrders || canKitchen ? (
            <GuideSection
              icon={ClipboardList}
              title="Managing orders"
              hint="From a new order to a finished one"
            >
              <p className="mb-2 text-base text-muted">Every order moves through these steps:</p>
              <ol className="mb-4 flex flex-wrap items-center gap-1.5" aria-label="Order steps">
                {["PendingConfirmation", "Confirmed", "Preparing", "Ready", "Completed"].map(
                  (status, i, all) => (
                    <li key={status} className="flex items-center gap-1.5">
                      <OrderStatusBadge status={status} />
                      {i < all.length - 1 ? (
                        <ArrowRight className="h-4 w-4 text-muted" aria-hidden />
                      ) : null}
                    </li>
                  ),
                )}
              </ol>
              {canOrders ? (
                <Steps
                  steps={[
                    {
                      icon: Bell,
                      title: "Turn on the new order sound",
                      body: "In Settings, tap “Sound on” under New order sound, then “Test sound” to hear it. The choice is kept on this phone or computer only, so turn it on on every device used for orders. Sound works only while Dastarkhwan is open and showing: if the tab is hidden, you are in another app, or the phone is locked, there is no sound and no alert until you open Dastarkhwan again — keep the orders screen open during busy hours.",
                      link: { to: "/app/settings", label: "Open Settings" },
                    },
                    {
                      icon: ClipboardList,
                      title: "A new order waits for an answer",
                      body: "Open Orders and tap the order to see what the customer wants.",
                      link: { to: "/app/orders", label: "Open Orders" },
                    },
                    ...(canOrdersUpdate
                      ? [
                          {
                            icon: CheckCircle2,
                            title: "Tap “Accept order” — or “Refuse order”",
                            body: "If you refuse, you must write why. The reason is kept with the order, so write it in plain words.",
                          } satisfies GuideStep,
                        ]
                      : [
                          {
                            icon: ClipboardList,
                            title: "You can see orders, but not answer them",
                            body: "Your job lets you look at orders. Accepting, refusing and finishing an order is done by a team member whose job includes updating orders — tell them when a new order is waiting.",
                          } satisfies GuideStep,
                        ]),
                    ...(canOrdersUpdate || canKitchenUpdate
                      ? [
                          {
                            icon: UtensilsCrossed,
                            title: "Tap “Start preparing” when cooking begins",
                            body: "Then tap “Food is ready” when the food is done.",
                          } satisfies GuideStep,
                        ]
                      : []),
                    ...(canCollectCash
                      ? [
                          {
                            icon: Wallet,
                            title: "Delivery orders: collect the cash",
                            body: "Delivery is cash on delivery. Collect the cash from the customer first — the order cannot be finished until the cash is collected.",
                          } satisfies GuideStep,
                        ]
                      : canOrdersUpdate
                        ? [
                            {
                              icon: Wallet,
                              title: "Delivery orders: the cash must be collected first",
                              body: "Delivery is cash on delivery, and the order cannot be finished until the cash is collected. Collecting it needs the take-payments job — ask a team member who has it.",
                            } satisfies GuideStep,
                          ]
                        : []),
                    ...(canOrdersUpdate
                      ? [
                          {
                            icon: CheckCircle2,
                            title: "Tap “Complete order”",
                            body: "The order is finished and stays in your records and reports.",
                          } satisfies GuideStep,
                        ]
                      : []),
                  ]}
                />
              ) : (
                <Steps
                  steps={[
                    {
                      icon: ClipboardList,
                      title: "Open the Kitchen screen",
                      body: "Accepted orders waiting to be cooked are shown there.",
                      link: { to: "/app/kitchen", label: "Open Kitchen" },
                    },
                    canKitchenUpdate
                      ? {
                          icon: UtensilsCrossed,
                          title: "Start cooking, then mark the food ready",
                          body: "The counter and the customer can see the order moving as you update it.",
                        }
                      : {
                          icon: UtensilsCrossed,
                          title: "You can see what is cooking",
                          body: "Your job lets you look at the kitchen screen. Marking food as cooking or ready is done by a team member whose job includes updating the kitchen.",
                        },
                  ]}
                />
              )}
            </GuideSection>
          ) : null}

          {canTeam ? (
            <GuideSection
              icon={Users}
              title="Managing employees"
              hint={
                canAddEmployee
                  ? "Add a person and give them a job at a branch"
                  : "See who works at each branch"
              }
            >
              {canAddEmployee ? (
                <Steps
                  steps={[
                    {
                      icon: Users,
                      title: "Open Manage employees",
                      link: { to: "/app/team", label: "Open Manage employees" },
                    },
                    {
                      icon: MapPin,
                      title: "Select the branch",
                      body: "Choose which branch this person will work at. One person can work at more than one branch, with a different job at each.",
                    },
                    {
                      icon: UserPlus,
                      title: "Tap “Add employee” and write their details",
                      body: "Their real name, email and mobile number. They will sign in with the email or the mobile.",
                    },
                    {
                      icon: ClipboardList,
                      title: "Choose their job",
                      body: "For example Cashier, Waiter or Kitchen. The job decides what they can see and do at that branch — nothing more.",
                    },
                    {
                      icon: CheckCircle2,
                      title: "Check and create the account",
                      body: "Your plan allows a set number of employees at each branch. If the branch is full, the screen tells you before you start.",
                    },
                    {
                      icon: Send,
                      title: "Send them their activation link",
                      body: "Share the one-time link by WhatsApp or copy it. They set their own password — never ask for it, and never share yours.",
                    },
                  ]}
                />
              ) : (
                <Steps
                  steps={[
                    {
                      icon: Users,
                      title: "Open Manage employees",
                      body: "You can see who works at each branch and what job each person has.",
                      link: { to: "/app/team", label: "Open Manage employees" },
                    },
                    {
                      icon: UserPlus,
                      title: "Adding people is not part of your job",
                      body: "Your job lets you look at the team only. Adding an employee or changing someone's job is done by the owner or a manager — ask them if someone needs to be added.",
                    },
                  ]}
                />
              )}
            </GuideSection>
          ) : null}

          {canBranches ? (
            <GuideSection
              icon={LayoutGrid}
              title="Managing branches"
              hint="Your shops in each place"
            >
              <Steps
                steps={[
                  {
                    icon: LayoutGrid,
                    title: "Open Branches",
                    body: canStoreManage
                      ? "Every branch of your shop is listed here, with whether it is open."
                      : "The branches you work at are listed here.",
                    link: { to: "/app/store/branches", label: "Open Branches" },
                  },
                  ...(canStoreManage
                    ? [
                        {
                          icon: Plus,
                          title: "Tap “Add a branch” for a new place",
                          body: "Write the branch name and a short code. Your plan decides how many branches you may have — the screen shows how many you have used.",
                        } satisfies GuideStep,
                      ]
                    : []),
                  ...(canStoreManage
                    ? [
                        {
                          icon: StoreIcon,
                          title: "Open a branch to finish its setup",
                          body: "Each branch needs its own address and map pin, phone or WhatsApp number, opening hours, ways to order, and ways to pay.",
                        } satisfies GuideStep,
                        {
                          icon: Rocket,
                          title: "Finish the list, then open the branch",
                          body: "The branch page shows a “Before you open” list. When everything on it is done, the branch can open for customers.",
                        } satisfies GuideStep,
                      ]
                    : [
                        {
                          icon: StoreIcon,
                          title: "Open a branch to see it",
                          body: "You can see the branch's address, phone number and opening hours. Changing a branch's setup, or opening a branch for customers, is done by the owner or a shop manager.",
                        } satisfies GuideStep,
                      ]),
                ]}
              />
            </GuideSection>
          ) : null}
        </>
      )}
    </div>
  );
}
