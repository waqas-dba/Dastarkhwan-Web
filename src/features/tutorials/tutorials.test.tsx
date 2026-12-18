import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SECTION_TUTORIALS, TUTORIALS, dedupeTutorials, tutorialVisible } from "./catalogue";
import { en, ur } from "./strings";
import { DEFAULT_STATE, welcomeDue, type TutorialApi, type TutorialState } from "./api";
import { ShowMeHow, TutorialProvider } from "./Tutorials";
import { TutorialGuide } from "./GuidePage";

const ALL_TENANT = [
  "store.view", "store.manage", "catalog.view", "catalog.manage", "orders.view", "orders.create",
  "orders.update", "orders.discount", "kitchen.view", "kitchen.update", "tables.view",
  "tables.manage", "payments.confirm", "billing.view", "subscription.view",
  "tenants.members.manage", "access.roles.manage", "access.assignments.manage",
];
const canFrom = (perms: string[]) => (p: string) => perms.includes(p);

function fakeApi(initial: Partial<TutorialState> = {}) {
  const calls: { putState: unknown[]; putProgress: unknown[] } = { putState: [], putProgress: [] };
  const api: TutorialApi = {
    get: vi.fn(async () => ({ ...DEFAULT_STATE, ...initial })),
    putState: vi.fn(async (_portal, body) => {
      calls.putState.push(body);
    }),
    putProgress: vi.fn(async (_portal, key, body) => {
      calls.putProgress.push([key, body]);
    }),
  };
  return { api, calls };
}

function renderProvider(
  api: TutorialApi,
  opts: { perms?: string[]; tenantPerms?: string[]; welcome?: boolean; children?: React.ReactNode; portal?: "tenant" | "platform" } = {},
) {
  const perms = opts.perms ?? ALL_TENANT;
  return render(
    <MemoryRouter>
      <TutorialProvider
        portal={opts.portal ?? "tenant"}
        identityKey="u1:t1"
        can={canFrom(perms)}
        canTenant={canFrom(opts.tenantPerms ?? perms)}
        welcomeEnabled={opts.welcome ?? false}
        api={api}
      >
        {opts.children ?? <ShowMeHow section="menu-builder" />}
      </TutorialProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("catalogue", () => {
  it("has all 44 tutorials (42 Phase-A + 2 review-fix) with stable versioned keys and 16 sketches", () => {
    expect(TUTORIALS).toHaveLength(44);
    expect(new Set(TUTORIALS.map((x) => x.key)).size).toBe(44);
    for (const def of TUTORIALS) {
      expect(def.key).toMatch(/^(owner|manager|employee|platform)\.[a-z-]+\.v1$/);
      expect(def.stepKeys.length).toBeGreaterThanOrEqual(3);
      expect(def.entries.length).toBeGreaterThan(0);
    }
    expect(new Set(TUTORIALS.map((x) => x.sketchId)).size).toBe(16);
    const byAudience = (a: string) => TUTORIALS.filter((x) => x.audience === a).length;
    expect([byAudience("owner"), byAudience("manager"), byAudience("employee"), byAudience("platform")]).toEqual([19, 10, 9, 6]);
  });

  it("EN/UR string parity: same keys, none empty, Western digits only", () => {
    expect(Object.keys(ur).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), key).not.toBe("");
      expect(ur[key as keyof typeof en].trim(), key).not.toBe("");
      // No Urdu/Arabic-Indic numerals anywhere.
      expect(value).not.toMatch(/[۰-۹٠-٩]/);
      expect(ur[key as keyof typeof en]).not.toMatch(/[۰-۹٠-٩]/);
    }
  });

  it("gates are permission-true and portal-separated", () => {
    const owner = { can: canFrom(ALL_TENANT), canTenant: canFrom(ALL_TENANT) };
    const kitchen = { can: canFrom(["kitchen.view", "kitchen.update"]), canTenant: canFrom([]) };
    const deals = TUTORIALS.find((x) => x.key === "owner.deals.v1")!;
    const kitchenTut = TUTORIALS.find((x) => x.key === "employee.kitchen.v1")!;
    const platformTut = TUTORIALS.find((x) => x.key === "platform.home-tenants.v1")!;
    expect(tutorialVisible(deals, "tenant", owner)).toBe(true);
    expect(tutorialVisible(deals, "tenant", kitchen)).toBe(false);
    expect(tutorialVisible(kitchenTut, "tenant", kitchen)).toBe(true);
    expect(tutorialVisible(platformTut, "tenant", owner)).toBe(false);
    expect(tutorialVisible(deals, "platform", owner)).toBe(false);
    expect(tutorialVisible(platformTut, "platform", kitchen)).toBe(true);
    // tenantOnly: branch-held catalog.manage does not open menu building.
    const branchOnly = { can: canFrom(["catalog.manage"]), canTenant: canFrom([]) };
    expect(tutorialVisible(deals, "tenant", branchOnly)).toBe(false);
  });

  it("every mapped section points at a real tutorial with a valid start step", () => {
    for (const [section, mapped] of Object.entries(SECTION_TUTORIALS)) {
      for (const cand of [mapped, ...(mapped.fallbacks ?? [])]) {
        const def = TUTORIALS.find((x) => x.key === cand.tutorialKey);
        expect(def, section).toBeTruthy();
        expect(cand.startStep ?? 0).toBeLessThan(def!.stepKeys.length);
      }
    }
    // Onboarding steps 1-9 all mapped (doc 03 §11).
    for (let step = 1; step <= 9; step++) expect(SECTION_TUTORIALS[`onboarding-${step}`]).toBeTruthy();
    // Doc 03 primary sections are all mapped.
    for (const section of [
      "menu-builder", "all-foods", "product-form", "addon-groups", "deals", "import-export",
      "branches", "hours", "employees", "table-setup", "orders", "kitchen", "delivery",
      "plan-bills", "storefront-settings", "reports", "settings",
      "platform-tenants", "platform-plans", "platform-payments", "platform-domains",
      "platform-members", "platform-operations", "platform-erasure",
    ]) {
      expect(SECTION_TUTORIALS[section], section).toBeTruthy();
    }
  });
});

describe("viewer", () => {
  it("contextual entry opens the correct tutorial, steps, completes and persists progress", async () => {
    const { api, calls } = fakeApi({ welcomeState: "dismissed" });
    renderProvider(api);
    fireEvent.click(await screen.findByRole("button", { name: /Show me how/ }));
    expect(await screen.findByText("Add a food group (category)")).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 4/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/Step 2 of 4/)).toBeInTheDocument();
    expect(calls.putProgress).toContainEqual(["owner.food-group.v1", { currentStep: 1 }]);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(await screen.findByRole("button", { name: /Finish/ }));
    await waitFor(() =>
      expect(calls.putProgress).toContainEqual([
        "owner.food-group.v1",
        { currentStep: 3, completed: true },
      ]),
    );
    await waitFor(() => expect(screen.queryByText("Add a food group (category)")).toBeNull());
  });

  it("resumes at the saved step", async () => {
    const { api } = fakeApi({
      welcomeState: "dismissed",
      progress: [
        { tutorialKey: "owner.food-group.v1", currentStep: 2, completedAtUtc: null, lastViewedAtUtc: null },
      ],
    });
    renderProvider(api);
    fireEvent.click(await screen.findByRole("button", { name: /Show me how/ }));
    expect(await screen.findByText(/Step 3 of 4/)).toBeInTheDocument();
  });

  it("entry is hidden without the section permission", async () => {
    const { api } = fakeApi({ welcomeState: "dismissed" });
    renderProvider(api, { perms: ["kitchen.view"] });
    await waitFor(() => expect(screen.queryByRole("button", { name: /Show me how/ })).toBeNull());
  });

  it("Urdu is scoped to the tutorial surface with rtl and persisted language", async () => {
    const { api, calls } = fakeApi({ welcomeState: "dismissed", language: "ur" });
    renderProvider(api);
    fireEvent.click(await screen.findByRole("button", { name: /مجھے دکھائیں/ }));
    const surface = await screen.findByText(/قدم/).then(() => document.querySelector("[data-tutorial-surface]"));
    expect(surface).toHaveAttribute("lang", "ur");
    expect(surface).toHaveAttribute("dir", "rtl");
    expect(document.documentElement.getAttribute("dir")).not.toBe("rtl");
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    await waitFor(() => expect(calls.putState).toContainEqual({ language: "en" }));
    expect(document.querySelector("[data-tutorial-surface]")).toHaveAttribute("dir", "ltr");
  });
});

describe("welcome semantics", () => {
  it("unseen shows once; Remind me later snoozes to next day", async () => {
    const { api, calls } = fakeApi({ welcomeState: "unseen" });
    renderProvider(api, { welcome: true, children: <p>home</p> });
    expect(await screen.findByText("Welcome to Dastarkhwan")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remind me later" }));
    await waitFor(() => expect(screen.queryByText("Welcome to Dastarkhwan")).toBeNull());
    const body = calls.putState[0] as { welcomeState: string; welcomeRemindAfterUtc: string };
    expect(body.welcomeState).toBe("remind");
    const delta = new Date(body.welcomeRemindAfterUtc).getTime() - Date.now();
    expect(delta).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(delta).toBeLessThan(25 * 60 * 60 * 1000);
  });

  it("X means remind, never dismissed", async () => {
    const { api, calls } = fakeApi({ welcomeState: "unseen" });
    renderProvider(api, { welcome: true, children: <p>home</p> });
    await screen.findByText("Welcome to Dastarkhwan");
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    await waitFor(() => expect(calls.putState).toHaveLength(1));
    expect((calls.putState[0] as { welcomeState: string }).welcomeState).toBe("remind");
  });

  it("Don't show again persists dismissed; dismissed never auto-opens", async () => {
    const first = fakeApi({ welcomeState: "unseen" });
    const { unmount } = renderProvider(first.api, { welcome: true, children: <p>home</p> });
    await screen.findByText("Welcome to Dastarkhwan");
    fireEvent.click(screen.getByRole("button", { name: "Don't show again" }));
    await waitFor(() =>
      expect(first.calls.putState).toContainEqual({ welcomeState: "dismissed" }),
    );
    unmount();
    window.sessionStorage.clear();
    const second = fakeApi({ welcomeState: "dismissed" });
    renderProvider(second.api, { welcome: true, children: <p>home</p> });
    await screen.findByText("home");
    await waitFor(() => expect(screen.queryByText("Welcome to Dastarkhwan")).toBeNull());
  });

  it("a failed state GET never auto-opens the welcome (unknown server state)", async () => {
    const { api } = fakeApi({ welcomeState: "unseen" });
    api.get = vi.fn(async () => {
      throw new Error("state read failed");
    });
    renderProvider(api, { welcome: true, children: <p>home</p> });
    expect(await screen.findByText("home")).toBeInTheDocument();
    // Give the failed read + welcome effect every chance to fire.
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText("Welcome to Dastarkhwan")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("remind in the future does not show; remind due shows; Start learning opens first relevant", async () => {
    expect(welcomeDue({ ...DEFAULT_STATE, welcomeState: "remind", welcomeRemindAfterUtc: new Date(Date.now() + 86400000).toISOString() })).toBe(false);
    expect(welcomeDue({ ...DEFAULT_STATE, welcomeState: "remind", welcomeRemindAfterUtc: new Date(Date.now() - 1000).toISOString() })).toBe(true);
    const { api } = fakeApi({
      welcomeState: "remind",
      welcomeRemindAfterUtc: new Date(Date.now() - 1000).toISOString(),
    });
    renderProvider(api, { welcome: true, children: <p>home</p> });
    await screen.findByText("Welcome to Dastarkhwan");
    fireEvent.click(screen.getByRole("button", { name: "Start learning" }));
    expect(await screen.findByText("Getting started: your first day")).toBeInTheDocument();
  });
});

describe("entry gates match page gates (review fix)", () => {
  const cases: [string, string[], string][] = [
    // section, perms (page gate only), lesson title opened
    ["orders", ["orders.view"], "New order alert"],
    ["delivery", ["orders.view"], "Delivery board: orders going out"],
    ["delivery", ["orders.view", "orders.update"], "Delivery handover"],
    ["all-foods", ["catalog.view"], "Sold out: tell the counter"],
    ["employees", ["tenants.members.read"], "See your team"],
    ["employees", ["access.assignments.read"], "See your team"],
    ["roles", ["access.roles.read"], "See your team"],
  ];
  for (const [section, perms, title] of cases) {
    it(`${section} entry opens "${title}" for ${perms.join("+")}`, async () => {
      const { api } = fakeApi({ welcomeState: "dismissed" });
      renderProvider(api, { perms, tenantPerms: [], children: <ShowMeHow section={section} /> });
      fireEvent.click(await screen.findByRole("button", { name: /Show me how/ }));
      expect(await screen.findByRole("dialog", { name: title })).toBeInTheDocument();
    });
  }

  it("customers/reports/online-shop entries are not wider than their pages", async () => {
    // billing.view alone (no orders.view) cannot open Reports/Customers.
    const a = fakeApi({ welcomeState: "dismissed" });
    const first = renderProvider(a.api, {
      perms: ["billing.view"], tenantPerms: ["billing.view"],
      children: <><ShowMeHow section="reports" /><ShowMeHow section="customers" /></>,
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: /Show me how/ })).toBeNull());
    first.unmount();
    // orders.view + members.read is exactly the page gate: entry shows.
    const b = fakeApi({ welcomeState: "dismissed" });
    const second = renderProvider(b.api, {
      perms: ["orders.view", "tenants.members.read"], tenantPerms: [],
      children: <ShowMeHow section="reports" />,
    });
    fireEvent.click(await screen.findByRole("button", { name: /Show me how/ }));
    expect(await screen.findByRole("dialog", { name: "Reports and customers" })).toBeInTheDocument();
    second.unmount();
    // store.view alone cannot open Online shop (store.manage tenant).
    const c = fakeApi({ welcomeState: "dismissed" });
    renderProvider(c.api, {
      perms: ["store.view"], tenantPerms: ["store.view"],
      children: <ShowMeHow section="storefront-settings" />,
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: /Show me how/ })).toBeNull());
  });

  it("onboarding entry shows before access permissions exist, welcome stays off", async () => {
    const { api } = fakeApi({ welcomeState: "unseen" });
    renderProvider(api, { perms: [], tenantPerms: [], welcome: false, children: <ShowMeHow section="onboarding-4" /> });
    fireEvent.click(await screen.findByRole("button", { name: /Show me how/ }));
    expect(await screen.findByRole("dialog", { name: "Plan & bills" })).toBeInTheDocument();
    expect(screen.getByText(/Step 2 of 5/)).toBeInTheDocument();
    expect(screen.queryByText("Welcome to Dastarkhwan")).toBeNull();
  });
});

describe("progress reopen + welcome over dialog (review fix)", () => {
  it("stepping a completed lesson re-sends completed:true (tick matches server)", async () => {
    const { api, calls } = fakeApi({
      welcomeState: "dismissed",
      progress: [
        { tutorialKey: "owner.food-group.v1", currentStep: 3, completedAtUtc: "2026-12-18T00:00:00Z", lastViewedAtUtc: null },
      ],
    });
    renderProvider(api);
    fireEvent.click(await screen.findByRole("button", { name: /Show me how/ }));
    expect(await screen.findByText(/Step 1 of 4/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(calls.putProgress).toContainEqual(["owner.food-group.v1", { currentStep: 1, completed: true }]),
    );
  });

  it("welcome does not auto-open over an open dialog; opens after it closes", async () => {
    const { api } = fakeApi({ welcomeState: "unseen" });
    const tree = (dialog: boolean) => (
      <MemoryRouter>
        <TutorialProvider portal="tenant" identityKey="u1:t1" can={canFrom(ALL_TENANT)} canTenant={canFrom(ALL_TENANT)} welcomeEnabled api={api}>
          {dialog ? <div role="dialog" aria-modal="true">form</div> : <p>home</p>}
        </TutorialProvider>
      </MemoryRouter>
    );
    const { rerender } = render(tree(true));
    await screen.findByText("form");
    await new Promise((r) => setTimeout(r, 700));
    expect(screen.queryByText("Welcome to Dastarkhwan")).toBeNull();
    rerender(tree(false));
    expect(await screen.findByText("Welcome to Dastarkhwan", {}, { timeout: 3000 })).toBeInTheDocument();
  });
});

describe("guide audience dedupe (review fix)", () => {
  it("owner sees only the broadest variant of each task in the Guide", async () => {
    const { api } = fakeApi({ welcomeState: "dismissed" });
    renderProvider(api, { children: <TutorialGuide /> });
    expect(await screen.findByText("Answer and finish orders")).toBeInTheDocument();
    expect(screen.queryByText("Answer orders for your branch")).toBeNull();
    expect(screen.getByText("Opening hours")).toBeInTheDocument();
    expect(screen.queryByText("Hours and open/closed today")).toBeNull();
    expect(screen.getByText("Add employees")).toBeInTheDocument();
    expect(screen.queryByText("Your branch staff")).toBeNull();
    expect(screen.queryByText("See your team")).toBeNull();
    expect(screen.queryByText(/Kitchen: cook in order/)).toBeNull();
    expect(screen.queryByText("Sold out: tell the counter")).toBeNull();
    expect(screen.queryByText("Delivery handover")).toBeNull();
  });

  it("dedupeTutorials prefers a completed variant so its tick survives", () => {
    const kitchen = TUTORIALS.filter((x) => x.task === "kitchen");
    expect(dedupeTutorials(kitchen).map((x) => x.key)).toEqual(["manager.kitchen.v1"]);
    // Kitchen-only breadth keeps the employee wording.
    expect(dedupeTutorials(kitchen, new Set(), "employee").map((x) => x.key)).toEqual([
      "employee.kitchen.v1",
    ]);
    expect(dedupeTutorials(kitchen, new Set(["employee.kitchen.v1"])).map((x) => x.key)).toEqual([
      "employee.kitchen.v1",
    ]);
  });
});

describe("guide listing", () => {
  it("lists only permission-true lessons grouped, with done ticks and resume", async () => {
    const { api } = fakeApi({
      welcomeState: "dismissed",
      progress: [
        { tutorialKey: "employee.kitchen.v1", currentStep: 3, completedAtUtc: "2026-12-18T00:00:00Z", lastViewedAtUtc: null },
        { tutorialKey: "employee.new-order-alert.v1", currentStep: 1, completedAtUtc: null, lastViewedAtUtc: null },
      ],
    });
    renderProvider(api, {
      perms: ["kitchen.view", "kitchen.update", "orders.view"],
      children: <TutorialGuide />,
    });
    expect(await screen.findByText("Help & Guides")).toBeInTheDocument();
    expect(screen.getByText(/Kitchen: cook in order/)).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    // Owner-only lessons are absent for a kitchen job.
    expect(screen.queryByText("Make a deal")).toBeNull();
    expect(screen.queryByText("Plan & bills")).toBeNull();
  });
});
