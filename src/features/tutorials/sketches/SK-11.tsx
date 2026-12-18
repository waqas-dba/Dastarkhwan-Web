import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch11({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-11" lang={lang} title={title} />;
}
