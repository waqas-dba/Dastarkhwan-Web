import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch12({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-12" lang={lang} title={title} />;
}
