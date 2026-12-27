/**
 * D4f hours presets: one tap fills the same open/close pair for
 * every day. A preset is only prefilled times feeding the existing
 * full-week replace — per-day hours (Friday break, split hours)
 * stay a branch-settings task, and re-entering with the saved times
 * untouched never flattens per-day hours (OnboardingPage guard).
 * No "open 24 hours" preset: the backend has no 24-hour encoding
 * (equal open/close is invalid), so offering it would be fake UI.
 */
export interface HoursPreset {
  label: string;
  openTime: string;
  closeTime: string;
}

export const HOURS_PRESETS: HoursPreset[] = [
  { label: "11am – 11pm", openTime: "11:00", closeTime: "23:00" },
  { label: "12pm – 12am", openTime: "12:00", closeTime: "00:00" },
  { label: "9am – 10pm", openTime: "09:00", closeTime: "22:00" },
  { label: "9am – 11pm", openTime: "09:00", closeTime: "23:00" },
];

/** The preset the current times match, if any (for aria-pressed). */
export function matchingPreset(openTime: string, closeTime: string): HoursPreset | null {
  return (
    HOURS_PRESETS.find((p) => p.openTime === openTime && p.closeTime === closeTime) ?? null
  );
}
