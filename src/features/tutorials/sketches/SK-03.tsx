import type { TutorialLanguage } from "../strings";
import { SketchScene } from "./primitives";
export default function Sketch03({ lang, title }: { lang: TutorialLanguage; title: string }) {
  return <SketchScene id="SK-03" lang={lang} title={title} />;
}
