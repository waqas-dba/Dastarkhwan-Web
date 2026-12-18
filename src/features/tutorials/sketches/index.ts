import { lazy, type ComponentType } from "react";
import type { SketchId } from "../catalogue";
import type { TutorialLanguage } from "../strings";

/** Each sketch is its own lazy chunk: tutorial art never lands in the
 * storefront/public bundle and loads only when a lesson opens. */
export type SketchComponent = ComponentType<{ lang: TutorialLanguage; title: string }>;
export const SKETCHES: Record<SketchId, SketchComponent> = {
  "SK-01": lazy(() => import("./SK-01")),
  "SK-02": lazy(() => import("./SK-02")),
  "SK-03": lazy(() => import("./SK-03")),
  "SK-04": lazy(() => import("./SK-04")),
  "SK-05": lazy(() => import("./SK-05")),
  "SK-06": lazy(() => import("./SK-06")),
  "SK-07": lazy(() => import("./SK-07")),
  "SK-08": lazy(() => import("./SK-08")),
  "SK-09": lazy(() => import("./SK-09")),
  "SK-10": lazy(() => import("./SK-10")),
  "SK-11": lazy(() => import("./SK-11")),
  "SK-12": lazy(() => import("./SK-12")),
  "SK-13": lazy(() => import("./SK-13")),
  "SK-14": lazy(() => import("./SK-14")),
  "SK-15": lazy(() => import("./SK-15")),
  "SK-16": lazy(() => import("./SK-16")),
};
