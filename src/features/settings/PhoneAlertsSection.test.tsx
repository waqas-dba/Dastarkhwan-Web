import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneAlertsSection } from "./PhoneAlertsSection";
import type { PushEnvironment, PushStatus } from "@/lib/push/pushClient";

/** Honest state machine journeys for "Alerts on this phone" (mock
 *  status — browser/FCM evidence is the e2e spec, labelled mock). */

const state = vi.hoisted(() => ({
  env: {
    supported: true, permission: "default", isIos: false, installed: false,
  } as PushEnvironment,
  status: null as PushStatus | null,
  testResult: { status: "accepted" } as { status: string; reason?: string },
  enableCalls: 0,
  binding: null as unknown,
}));

const firebase = {
  apiKey: "k", authDomain: "a", projectId: "p",
  messagingSenderId: "1", appId: "app", vapidKey: "v",
};

function baseStatus(over: Partial<PushStatus> = {}): PushStatus {
  return {
    configured: true, flagEnabled: true, entitled: true,
    thisDeviceRegistered: false, deviceCount: 0,
    preferences: [
      { category: "orders", enabled: true, mandatory: false },
      { category: "billing", enabled: false, mandatory: false },
      { category: "security", enabled: true, mandatory: true },
    ],
    eligibleCategories: ["orders", "billing", "security"],
    firebase,
    ...over,
  };
}

vi.mock("@/lib/push/pushClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/push/pushClient")>();
  return {
    ...original,
    detectPushEnvironment: () => state.env,
    fetchPushStatus: vi.fn(async () => state.status),
    enablePushOnThisDevice: vi.fn(async () => {
      state.enableCalls += 1;
      if (state.status) state.status = { ...state.status, thisDeviceRegistered: true, deviceCount: 1 };
      return { identifier: "tok" };
    }),
    disablePushOnThisDevice: vi.fn(async () => {
      if (state.status) state.status = { ...state.status, thisDeviceRegistered: false, deviceCount: 0 };
    }),
    sendPushTest: vi.fn(async () => state.testResult),
    updatePushPreference: vi.fn(async (_plane: string, category: string, enabled: boolean) =>
      (state.status?.preferences ?? []).map((p) =>
        p.category === category ? { ...p, enabled } : p,
      ),
    ),
    storedIdentifier: () => "tok",
    storedBinding: () => state.binding,
  };
});

function renderCard(plane: "tenant" | "platform" = "tenant", attempt = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PhoneAlertsSection plane={plane} userId="u1" tenantId="t1" businessName="Test Shop" attempt={attempt} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.env = { supported: true, permission: "default", isIos: false, installed: false };
  state.status = baseStatus();
  state.testResult = { status: "accepted" };
  state.enableCalls = 0;
  state.binding = null;
});

describe("PhoneAlertsSection states", () => {
  it("iOS not installed: Home Screen guidance, no turn-on button", async () => {
    state.env = { supported: false, permission: "unsupported", isIos: true, installed: false };
    renderCard();
    expect(await screen.findByText(/Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Turn on alerts/ })).not.toBeInTheDocument();
  });

  it("unsupported browser: plain words, in-app alerts still work", async () => {
    state.env = { supported: false, permission: "unsupported", isIos: false, installed: false };
    renderCard();
    expect(await screen.findByText(/cannot show phone alerts/)).toBeInTheDocument();
  });

  it("provider not configured: absent ordinary, attempt explains, no fake switch", async () => {
    state.status = baseStatus({ configured: false, firebase: null });
    const { unmount } = renderCard();
    await waitFor(() =>
      expect(screen.queryByText("Alerts on this phone")).not.toBeInTheDocument(),
    );
    unmount();
    renderCard("tenant", true);
    expect(await screen.findByText(/not switched on for businesses yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Turn on alerts/ })).not.toBeInTheDocument();
  });

  it("flag off (born dark): absent ordinary, attempt explains with no turn-on", async () => {
    state.status = baseStatus({ flagEnabled: false });
    const { unmount } = renderCard();
    await waitFor(() =>
      expect(screen.queryByText("Alerts on this phone")).not.toBeInTheDocument(),
    );
    unmount();
    renderCard("tenant", true);
    expect(await screen.findByText(/not switched on for businesses yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Turn on alerts/ })).not.toBeInTheDocument();
  });

  it("not in plan: absent ordinary; attempt explains, no registration offered", async () => {
    state.status = baseStatus({ entitled: false });
    const { unmount } = renderCard();
    await waitFor(() =>
      expect(screen.queryByText("Alerts on this phone")).not.toBeInTheDocument(),
    );
    unmount();
    renderCard("tenant", true);
    expect(await screen.findByText(/Your plan does not include phone alerts/)).toBeInTheDocument();
    expect(screen.getByText(/Alerts inside Dastarkhwan still work/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Turn on alerts/ })).not.toBeInTheDocument();
    expect(state.enableCalls).toBe(0);
  });

  it("not in plan but this phone registered: section stays so it can be turned off", async () => {
    state.status = baseStatus({ entitled: false, thisDeviceRegistered: true, deviceCount: 1 });
    renderCard();
    expect(await screen.findByRole("button", { name: /Turn off on this phone/ })).toBeInTheDocument();
  });

  it("permission denied: browser-settings guidance, no prompt button", async () => {
    state.env = { supported: true, permission: "denied", isIos: false, installed: false };
    renderCard();
    expect(await screen.findByText(/blocking alerts for Dastarkhwan/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Turn on alerts/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Check again/ })).toBeInTheDocument();
  });

  it("permission denied but registered: honest blocked state, not 'on'", async () => {
    state.env = { supported: true, permission: "denied", isIos: false, installed: false };
    state.status = baseStatus({ thisDeviceRegistered: true, deviceCount: 1 });
    renderCard();
    expect(
      await screen.findByText(/set up for this phone, but this phone is blocking them/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Alerts are on for this phone/)).not.toBeInTheDocument();
    expect(screen.getByText(/nothing will buzz here/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Send a test alert/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Turn off on this phone/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Check again/ })).toBeInTheDocument();
  });

  it("permission default: prompt only on the Turn on tap", async () => {
    renderCard();
    const button = await screen.findByRole("button", { name: /Turn on alerts on this phone/ });
    expect(state.enableCalls).toBe(0);
    fireEvent.click(button);
    await waitFor(() => expect(state.enableCalls).toBe(1));
    expect(await screen.findByRole("button", { name: /Turn off on this phone/ })).toBeInTheDocument();
  });

  it("on this device: count, business line, eligible toggles, security always-on", async () => {
    state.status = baseStatus({ thisDeviceRegistered: true, deviceCount: 2 });
    renderCard();
    expect(await screen.findByText(/Alerts are on for this phone/)).toBeInTheDocument();
    expect(screen.getByText(/gets alerts for Test Shop/)).toBeInTheDocument();
    expect(screen.getByText(/You have 2 phones set up/)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Orders alerts/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: /Plan and bills alerts/ })).toHaveAttribute("aria-checked", "false");
    // Security is a row, not a switch, and states the plan/flag gates.
    expect(screen.queryByRole("switch", { name: /Safety alerts/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Safety alerts cannot be turned off/)).toBeInTheDocument();
    expect(screen.getByText(/only buzz this phone when your plan includes phone alerts/)).toBeInTheDocument();
  });

  it("ineligible categories get no toggle", async () => {
    state.status = baseStatus({
      thisDeviceRegistered: true, deviceCount: 1,
      eligibleCategories: ["orders", "security"],
    });
    renderCard();
    expect(await screen.findByRole("switch", { name: /Orders alerts/ })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: /Plan and bills/ })).not.toBeInTheDocument();
  });

  it("test alert accepted vs suppressed reasons in plain words", async () => {
    state.status = baseStatus({ thisDeviceRegistered: true, deviceCount: 1 });
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Send a test alert/ }));
    expect(await screen.findByText(/Test alert sent to this phone/)).toBeInTheDocument();

    state.testResult = { status: "suppressed", reason: "flag_off" };
    fireEvent.click(screen.getByRole("button", { name: /Send a test alert/ }));
    expect(await screen.findByText(/not switched on for businesses yet/)).toBeInTheDocument();
  });

  it("turn off on this phone returns to the off state", async () => {
    state.status = baseStatus({ thisDeviceRegistered: true, deviceCount: 1 });
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Turn off on this phone/ }));
    expect(await screen.findByRole("button", { name: /Turn on alerts on this phone/ })).toBeInTheDocument();
  });

  it("shared device: last-enabled plane stated generically, no prior name", async () => {
    state.binding = { plane: "platform", userId: "admin1", tenantId: null };
    renderCard();
    expect(await screen.findByText(/last set up for platform team alerts/)).toBeInTheDocument();
    expect(screen.getByText(/one place at a time/)).toBeInTheDocument();
  });

  it("off here but set up on other phones: says so, turning on adds this phone", async () => {
    state.status = baseStatus({ thisDeviceRegistered: false, deviceCount: 2 });
    renderCard();
    expect(
      await screen.findByText(/already have 2 other phones set up for alerts/),
    ).toBeInTheDocument();
    expect(screen.getByText(/does not change those other phones/)).toBeInTheDocument();
    expect(screen.getByText(/Alerts are off for this phone/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Turn on alerts on this phone/ }),
    ).toBeInTheDocument();
  });

  it("gated off with another phone set up: attempt says that phone will not buzz either", async () => {
    state.status = baseStatus({
      entitled: false, thisDeviceRegistered: false, deviceCount: 1,
    });
    renderCard("tenant", true);
    expect(
      await screen.findByText(/already have 1 other phone set up for alerts/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/no alert will buzz it while your plan does not include phone alerts/),
    ).toBeInTheDocument();
  });

  it("platform plane: no plan copy, platform line when on", async () => {
    state.status = baseStatus({
      entitled: false, thisDeviceRegistered: true, deviceCount: 1,
      eligibleCategories: ["platform_ops", "security"],
      preferences: [
        { category: "platform_ops", enabled: true, mandatory: false },
        { category: "security", enabled: true, mandatory: true },
      ],
    });
    renderCard("platform");
    expect(await screen.findByText(/platform team/)).toBeInTheDocument();
    expect(screen.queryByText(/Your plan does not include/)).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Platform alerts/ })).toBeInTheDocument();
  });
});
