import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch13({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-13" lang={lang} title={title} />;
}
