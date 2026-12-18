import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch04({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-04" lang={lang} title={title} />;
}
