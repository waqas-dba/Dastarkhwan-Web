import { apiRequest } from "@/lib/api/client";
import type { TutorialLanguage } from "./strings";

/** Per-account tutorial state (BE contract, parallel lane):
 *  GET  /identity/auth/me/tutorials          (tenant)
 *  GET  /platform/auth/me/tutorials          (platform mirror)
 *  PUT  same {language?, welcomeState?, welcomeRemindAfterUtc?}
 *  PUT  same/{tutorialKey} {currentStep, completed?}
 * Auth follows the existing client patterns: tenant default, platform
 * passes auth:"platform". The server is the source of truth; localStorage
 * is only an identity-scoped paint cache (shared shop phones). */
export type WelcomeState = "unseen" | "remind" | "dismissed";
export interface TutorialProgress {
  tutorialKey: string;
  currentStep: number;
  completedAtUtc: string | null;
  lastViewedAtUtc: string | null;
}
export interface TutorialState {
  language: TutorialLanguage;
  welcomeState: WelcomeState;
  welcomeRemindAfterUtc: string | null;
  progress: TutorialProgress[];
}
export const DEFAULT_STATE: TutorialState = {
  language: "en",
  welcomeState: "unseen",
  welcomeRemindAfterUtc: null,
  progress: [],
};

export type TutorialPortal = "tenant" | "platform";
const base = (portal: TutorialPortal) =>
  portal === "platform" ? "/platform/auth/me/tutorials" : "/identity/auth/me/tutorials";
const auth = (portal: TutorialPortal) => (portal === "platform" ? ("platform" as const) : ("tenant" as const));

/** Defensive normalize: unknown/missing fields fall back to defaults so a
 * contract drift degrades to "welcome once", never a white screen. */
export function normalizeState(raw: unknown): TutorialState {
  const r = (raw ?? {}) as Record<string, unknown>;
  const progress = Array.isArray(r.progress) ? r.progress : [];
  return {
    language: r.language === "ur" ? "ur" : "en",
    welcomeState:
      r.welcomeState === "remind" || r.welcomeState === "dismissed" ? r.welcomeState : "unseen",
    welcomeRemindAfterUtc:
      typeof r.welcomeRemindAfterUtc === "string" ? r.welcomeRemindAfterUtc : null,
    progress: progress
      .filter(
        (p): p is Record<string, unknown> =>
          !!p && typeof p === "object" && typeof (p as Record<string, unknown>).tutorialKey === "string",
      )
      .map((p) => ({
        tutorialKey: String(p.tutorialKey),
        currentStep: typeof p.currentStep === "number" && p.currentStep > 0 ? Math.floor(p.currentStep) : 0,
        completedAtUtc: typeof p.completedAtUtc === "string" ? p.completedAtUtc : null,
        lastViewedAtUtc: typeof p.lastViewedAtUtc === "string" ? p.lastViewedAtUtc : null,
      })),
  };
}

export interface TutorialApi {
  get(portal: TutorialPortal): Promise<TutorialState>;
  putState(
    portal: TutorialPortal,
    body: { language?: TutorialLanguage; welcomeState?: WelcomeState; welcomeRemindAfterUtc?: string | null },
  ): Promise<void>;
  putProgress(
    portal: TutorialPortal,
    tutorialKey: string,
    body: { currentStep: number; completed?: boolean },
  ): Promise<void>;
}

export const tutorialApi: TutorialApi = {
  // BE contract (9190799): GET defaults language null (-> en here),
  // welcome unseen, progress []. PUT state is partial; remind requires
  // welcomeRemindAfterUtc in the same request; unseen/dismissed must
  // NOT carry a remind time; language is never clearable. The guard in
  // putState enforces that shape whatever the caller passes.
  async get(portal) {
    return normalizeState(await apiRequest<unknown>(base(portal), { auth: auth(portal) }));
  },
  async putState(portal, body) {
    const clean: typeof body = { ...body };
    if (clean.welcomeState && clean.welcomeState !== "remind") delete clean.welcomeRemindAfterUtc;
    if (!clean.language) delete clean.language;
    await apiRequest(base(portal), { method: "PUT", body: clean, auth: auth(portal) });
  },
  async putProgress(portal, tutorialKey, body) {
    await apiRequest(`${base(portal)}/${encodeURIComponent(tutorialKey)}`, {
      method: "PUT",
      body,
      auth: auth(portal),
    });
  },
};

/** Welcome eligibility: unseen always; remind only once its time passed;
 * dismissed never. Existing accounts have no state row -> unseen -> the
 * welcome shows once (owner default). */
export function welcomeDue(state: TutorialState, now = new Date()): boolean {
  if (state.welcomeState === "dismissed") return false;
  if (state.welcomeState === "unseen") return true;
  if (!state.welcomeRemindAfterUtc) return true;
  const at = new Date(state.welcomeRemindAfterUtc).getTime();
  return Number.isNaN(at) || at <= now.getTime();
}

export function nextDayIso(now = new Date()): string {
  return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
}
