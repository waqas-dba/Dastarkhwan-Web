import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch02({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-02" lang={lang} title={title} />;
}
