import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch09({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-09" lang={lang} title={title} />;
}
