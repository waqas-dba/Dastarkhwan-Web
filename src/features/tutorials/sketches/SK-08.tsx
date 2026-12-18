import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch08({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-08" lang={lang} title={title} />;
}
