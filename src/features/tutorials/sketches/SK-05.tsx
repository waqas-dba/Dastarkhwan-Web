import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch05({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-05" lang={lang} title={title} />;
}
