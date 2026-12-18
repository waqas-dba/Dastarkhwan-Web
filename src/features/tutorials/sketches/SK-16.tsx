import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch16({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-16" lang={lang} title={title} />;
}
