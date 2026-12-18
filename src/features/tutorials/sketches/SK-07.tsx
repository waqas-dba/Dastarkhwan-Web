import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch07({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-07" lang={lang} title={title} />;
}
