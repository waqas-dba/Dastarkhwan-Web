import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch15({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-15" lang={lang} title={title} />;
}
