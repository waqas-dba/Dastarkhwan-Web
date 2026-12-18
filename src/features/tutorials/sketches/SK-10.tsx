import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch10({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-10" lang={lang} title={title} />;
}
