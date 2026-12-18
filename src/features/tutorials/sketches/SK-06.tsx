import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch06({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-06" lang={lang} title={title} />;
}
