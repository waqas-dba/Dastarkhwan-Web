import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PRINTING_FEATURE_FLAG_KEY,
  PRINTING_FLAG_UNKNOWN_MESSAGE,
  PRINTING_OFF_MESSAGE,
  printingFlagMessage,
  usePrintingFlag,
} from "./printingFlag";

/**
 * First feature-flag consumer pin (P2 key-string skew, in scope as the
 * consumer lands): the FE key must be exactly the backend registry
 * key `printing.enabled`. A typo would evaluate off forever, silently
 * — absence is off by design — so the string and the hook's use of it
 * are pinned here. States: loading/error are never "on", and error is
 * never worded as "turned off".
 */

const state = vi.hoisted(() => ({
  loaded: true,
  isError: false,
  enabledKeys: [] as string[],
  verdicts: {} as Record<string, boolean>,
}));

vi.mock("@/lib/featureFlags", () => ({
  useEvaluatedFeatureFlags: () => ({
    loaded: state.loaded,
    isError: state.isError,
    error: state.isError ? new Error("down") : null,
    flags: state.verdicts,
    isEnabled: (key: string) => {
      state.enabledKeys.push(key);
      return state.verdicts[key] === true;
    },
    refetch: () => undefined,
  }),
}));

function Probe() {
  const flag = usePrintingFlag();
  return (
    <p>
      state:{flag.state} enabled:{String(flag.enabled)}
    </p>
  );
}

beforeEach(() => {
  state.loaded = true;
  state.isError = false;
  state.enabledKeys = [];
  state.verdicts = {};
});

describe("printing flag key pin", () => {
  it("the FE key is exactly the backend registry key", () => {
    expect(PRINTING_FEATURE_FLAG_KEY).toBe("printing.enabled");
  });

  it("the hook asks the evaluated endpoint for that exact key", () => {
    state.verdicts = { "printing.enabled": true };
    render(<Probe />);
    expect(screen.getByText("state:on enabled:true")).toBeInTheDocument();
    expect(state.enabledKeys).toEqual(["printing.enabled"]);
  });
});

describe("printing flag states (fail closed, honestly worded)", () => {
  it("loaded verdict off (born dark / Nobody / kill) is off", () => {
    state.verdicts = { "printing.enabled": false };
    render(<Probe />);
    expect(screen.getByText("state:off enabled:false")).toBeInTheDocument();
    expect(printingFlagMessage("off")).toBe(PRINTING_OFF_MESSAGE);
  });

  it("absent key is off, never on", () => {
    render(<Probe />);
    expect(screen.getByText("state:off enabled:false")).toBeInTheDocument();
  });

  it("still loading is not on and not claimed off", () => {
    state.loaded = false;
    render(<Probe />);
    expect(screen.getByText("state:loading enabled:false")).toBeInTheDocument();
    expect(printingFlagMessage("loading")).not.toBe(PRINTING_OFF_MESSAGE);
  });

  it("a failed read is error, worded as unchecked — not turned off", () => {
    state.loaded = false;
    state.isError = true;
    render(<Probe />);
    expect(screen.getByText("state:error enabled:false")).toBeInTheDocument();
    expect(printingFlagMessage("error")).toBe(PRINTING_FLAG_UNKNOWN_MESSAGE);
    expect(PRINTING_FLAG_UNKNOWN_MESSAGE).not.toContain("turned off for this business");
  });

  it("on has no warning message", () => {
    expect(printingFlagMessage("on")).toBeNull();
  });
});
