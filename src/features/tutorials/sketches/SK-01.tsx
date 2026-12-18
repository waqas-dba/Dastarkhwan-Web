import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch01({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-01" lang={lang} title={title} />;
}
