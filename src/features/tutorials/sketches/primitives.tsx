import type { ReactNode } from "react";
import { t, type StringKey, type TutorialLanguage } from "../strings";
import type { SketchId } from "../catalogue";

/** Original whiteboard sketch kit (doc 02 §4): 640x360 viewBox, ink
 * strokes with a slight hand wobble authored in coordinates, brand green
 * #145A46 only for the tap target/tick, saffron #D99A2B only for the
 * attention arrow/star. No stock, no logos, no fake screenshot fields,
 * prices as "Rs. ___". Labels are SVG <text> so EN/UR switch by prop;
 * the SVG itself is never mirrored (Urdu text would break). */
export const INK = "currentColor";
export const GREEN = "#145A46";
export const SAFFRON = "#D99A2B";

export function SketchFrame({
  title,
  children,
}: {
  lang: TutorialLanguage;
  title: string;
  children: ReactNode;
}) {
  return (
    <svg
      viewBox="0 0 640 360"
      className="h-auto w-full text-ink"
      role="img"
      aria-label={title}
      data-sketch-frame
    >
      <title>{title}</title>
      {children}
    </svg>
  );
}

/** One mini-scene panel: wobbly marker rectangle, step number in a green
 * circle (Western digit, LTR), icon scene, label under it. */
export function Panel({
  x,
  n,
  label,
  lang,
  children,
}: {
  x: number;
  n: number;
  label: string;
  lang: TutorialLanguage;
  children: ReactNode;
}) {
  return (
    <g transform={`translate(${x} 18)`}>
      <path
        d="M6 4 L146 2 L148 252 L4 254 L2 120 Z"
        fill="none"
        stroke={INK}
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.85}
      />
      <circle cx={24} cy={26} r={15} fill={GREEN} />
      <text x={24} y={33} textAnchor="middle" fontSize={19} fontWeight={700} fill="#fff">
        {n}
      </text>
      <g transform="translate(75 128)">{children}</g>
      <text
        x={75}
        y={292}
        textAnchor="middle"
        fontSize={label.length > 16 ? 17 : 20}
        fontWeight={600}
        fill={INK}
        direction={lang === "ur" ? "rtl" : "ltr"}
        style={lang === "ur" ? { fontFamily: "'Noto Nastaliq Urdu','Urdu Typesetting',serif" } : undefined}
      >
        {label}
      </text>
    </g>
  );
}

export function Tap({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} data-tap-target>
      <circle r={17} fill="none" stroke={GREEN} strokeWidth={4} />
      <circle r={5} fill={GREEN} />
    </g>
  );
}
export function Tick({ x = 0, y = 0, s = 1 }: { x?: number; y?: number; s?: number }) {
  return (
    <path
      d="M-16 0 L-5 12 L18 -14"
      transform={`translate(${x} ${y}) scale(${s})`}
      fill="none"
      stroke={GREEN}
      strokeWidth={6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}
export function Cross({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} stroke={INK} strokeWidth={5} strokeLinecap="round">
      <path d="M-11 -11 L11 11" />
      <path d="M11 -11 L-11 11" />
    </g>
  );
}
export function Arrow({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M-34 14 Q0 -16 30 -8" fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round" />
      <path d="M18 -18 L32 -7 L16 2 Z" fill={SAFFRON} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
    </g>
  );
}
export function Star({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <path
      d="M0 -16 L5 -5 L17 -5 L7 3 L11 15 L0 7 L-11 15 L-7 3 L-17 -5 L-5 -5 Z"
      transform={`translate(${x} ${y})`}
      fill={SAFFRON}
      stroke={INK}
      strokeWidth={2}
      strokeLinejoin="round"
    />
  );
}
export function Phone({ children }: { children?: ReactNode }) {
  return (
    <g>
      <path d="M-34 -72 L34 -74 L36 72 L-36 74 Z" fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round" />
      <path d="M-10 58 L10 58" stroke={INK} strokeWidth={3} strokeLinecap="round" />
      {children}
    </g>
  );
}
export function Pill({ y = 0, w = 104, green = false }: { y?: number; w?: number; green?: boolean }) {
  return (
    <rect
      x={-w / 2}
      y={y - 15}
      width={w}
      height={30}
      rx={7}
      fill={green ? GREEN : "none"}
      stroke={green ? GREEN : INK}
      strokeWidth={3}
    />
  );
}
export function Lines({ ys = [-30, 0, 30] }: { ys?: number[] }) {
  return (
    <g stroke={INK} strokeWidth={3} strokeLinecap="round" opacity={0.7}>
      {ys.map((y) => (
        <path key={y} d={`M-42 ${y} L${y === 0 ? 22 : 42} ${y + 2}`} />
      ))}
    </g>
  );
}
export function Burger({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round">
      <path d="M-38 2 Q-36 -34 0 -34 Q36 -34 38 2" />
      <path d="M-40 12 Q-20 4 0 12 Q20 20 40 12" />
      <path d="M-36 26 Q0 36 36 26" />
    </g>
  );
}
export function Cup({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round">
      <path d="M-18 -30 L18 -30 L13 34 L-13 34 Z" />
      <path d="M6 -30 L16 -52" strokeLinecap="round" />
    </g>
  );
}
export function Bag({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round">
      <path d="M-30 -18 L30 -20 L36 40 L-36 42 Z" />
      <path d="M-14 -18 Q-12 -42 0 -42 Q13 -42 14 -19" />
    </g>
  );
}
export function Clock({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round">
      <circle r={36} />
      <path d="M0 0 L0 -22 M0 0 L16 8" />
    </g>
  );
}
export function Pin({ x = 0, y = 0, green = false }: { x?: number; y?: number; green?: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path
        d="M0 34 Q-26 6 -24 -14 Q-22 -36 0 -36 Q22 -36 24 -14 Q26 6 0 34 Z"
        fill={green ? GREEN : "none"}
        stroke={green ? GREEN : INK}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <circle cy={-14} r={8} fill={green ? "#fff" : "none"} stroke={green ? "#fff" : INK} strokeWidth={3} />
    </g>
  );
}
export function Shop({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round">
      <path d="M-44 -18 L44 -20 L36 -44 L-36 -42 Z" />
      <path d="M-44 -18 Q-33 -6 -22 -18 Q-11 -6 0 -18 Q11 -6 22 -18 Q33 -6 44 -20" />
      <path d="M-36 -8 L-34 42 L34 42 L36 -10" />
      <path d="M-12 42 L-12 8 L14 8 L14 42" />
    </g>
  );
}
export function Person({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round">
      <circle cy={-26} r={15} />
      <path d="M-26 40 Q-24 2 0 0 Q24 2 26 40" />
    </g>
  );
}
export function Coin({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={30} fill="none" stroke={INK} strokeWidth={3} />
      <text y={7} textAnchor="middle" fontSize={19} fontWeight={700} fill={INK}>
        Rs.
      </text>
    </g>
  );
}
export function QrCard({ x = 0, y = 0 }: { x?: number; y?: number }) {
  const cells: [number, number][] = [
    [-24, -24], [-8, -24], [12, -24], [-24, -6], [0, -8], [20, -4], [-20, 12], [-2, 16], [16, 14],
  ];
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x={-36} y={-36} width={72} height={72} rx={5} fill="none" stroke={INK} strokeWidth={3} />
      {cells.map(([cx, cy], i) => (
        <rect key={i} x={cx} y={cy} width={11} height={11} fill={INK} />
      ))}
    </g>
  );
}
export function Bike({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round">
      <circle cx={-30} cy={26} r={15} />
      <circle cx={34} cy={26} r={15} />
      <path d="M-30 26 L-6 -8 L26 -6 L34 26 M-6 -8 L-14 -26 L-30 -26 M26 -6 L18 -28 L34 -28" />
      <rect x={-38} y={-46} width={30} height={22} rx={4} />
    </g>
  );
}
export function Calendar({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round">
      <rect x={-38} y={-34} width={76} height={72} rx={6} />
      <path d="M-38 -14 L38 -14 M-20 -46 L-20 -26 M20 -46 L20 -26" strokeLinecap="round" />
      <circle cx={14} cy={14} r={13} stroke={GREEN} strokeWidth={4} />
    </g>
  );
}
export function Checklist({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x={-34} y={-44} width={68} height={88} rx={6} fill="none" stroke={INK} strokeWidth={3} />
      <Tick x={-18} y={-22} s={0.55} />
      <Tick x={-18} y={6} s={0.55} />
      <g stroke={INK} strokeWidth={3} strokeLinecap="round" opacity={0.7}>
        <path d="M0 -22 L24 -22 M0 6 L24 6 M-18 32 L24 32" />
      </g>
    </g>
  );
}
export function FileSheet({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round">
      <path d="M-32 -46 L18 -46 L34 -30 L34 46 L-32 46 Z" />
      <path d="M18 -46 L18 -30 L34 -30 M-32 -12 L34 -12 M-32 12 L34 12 M-8 -46 L-8 46" opacity={0.7} />
    </g>
  );
}
export function Chart({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round">
      <path d="M-44 40 L46 40" strokeLinecap="round" />
      <rect x={-36} y={4} width={18} height={36} />
      <rect x={-10} y={-18} width={18} height={58} fill={GREEN} stroke={GREEN} />
      <rect x={16} y={-34} width={18} height={74} />
    </g>
  );
}
export function Shield({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path
        d="M0 -44 L36 -32 L34 6 Q30 34 0 46 Q-30 34 -34 6 L-36 -32 Z"
        fill="none"
        stroke={INK}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <Tick y={0} s={0.9} />
    </g>
  );
}
export function Bell({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round">
      <path d="M-28 24 Q-26 -30 0 -34 Q26 -30 28 24 L36 34 L-36 34 Z" strokeLinejoin="round" />
      <path d="M-8 46 Q0 52 8 46" />
      <Star x={30} y={-34} />
    </g>
  );
}
export function TableSet({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round">
      <path d="M-46 -6 L46 -6 M-36 -6 L-36 40 M36 -6 L36 40" />
      <path d="M-18 -6 Q-16 -24 0 -24 Q16 -24 18 -6" />
    </g>
  );
}

/** Four-panel scene per sketch: icon composition per panel, labels from
 * the strings catalogue (sketch.SK-xx.0..3). */
const SCENES: Record<SketchId, ReactNode[]> = {
  "SK-01": [<Phone key="a"><Pill y={-20} green /><Tap y={-20} /><Lines ys={[24, 48]} /></Phone>, <><Burger /><Lines ys={[52]} /></>, <><Checklist /><Tick x={34} y={-38} /></>, <><Burger x={-22} /><Cup x={30} y={6} /></>],
  "SK-02": [<Phone key="a"><Pill y={-24} green /><Tap y={-24} /></Phone>, <><Burger y={-14} /><Coin y={44} /></>, <><rect x={-40} y={-34} width={80} height={68} rx={6} fill="none" stroke={INK} strokeWidth={3} strokeDasharray="7 6" /><Burger /></>, <><Pill green /><Tick x={44} y={-34} /></>],
  "SK-03": [<><Burger x={-26} /><Pill y={48} w={62} /></>, <><Cup x={-24} /><Star x={30} y={-24} /><Lines ys={[44]} /></>, <><Checklist /></>, <><Burger x={-34} /><Burger x={30} y={-16} /><Arrow y={42} /></>],
  "SK-04": [<FileSheet />, <><Phone><Arrow y={-6} /></Phone></>, <><FileSheet x={-14} /><Cross x={38} y={-30} /><Tick x={38} y={26} /></>, <><Pill green /><Tick x={44} y={-34} /></>],
  "SK-05": [<><TableSet y={16} /><QrCard y={-34} /></>, <Phone><QrCard /></Phone>, <Phone><Lines ys={[-36, -8, 20]} /><Tap y={20} /></Phone>, <><Bag x={-20} /><Coin x={34} y={18} /></>],
  "SK-06": [<><Person x={-26} /><Bell x={34} y={-18} /></>, <Phone><Burger /><Tap y={34} /></Phone>, <><Coin /><Lines ys={[48]} /></>, <><Bag x={-22} /><Coin x={36} y={16} /></>],
  "SK-07": [<><path d="M-46 26 Q-50 -34 6 -42 Q52 -30 44 18 Q30 48 -16 44 Q-40 42 -46 26Z" fill="none" stroke={INK} strokeWidth={3} strokeDasharray="8 6" /><Pin green /></>, <><Pin x={-24} green /><Tick x={34} y={-30} /></>, <Bike />, <><Bag x={-24} /><Coin x={36} y={14} /></>],
  "SK-08": [<Bell />, <><Tick x={-24} /><Cross x={32} /></>, <><Burger /><Clock x={38} y={34} /></>, <><Bag x={-20} /><Tick x={38} y={-28} /></>],
  "SK-09": [<><Shop x={-16} /><Pin x={40} y={-24} green /></>, <><Person x={-28} /><Arrow x={18} y={-6} /></>, <><Person /><Pill y={52} w={76} green /></>, <><Shop x={-18} /><Cross x={38} y={-26} /></>],
  "SK-10": [<Calendar />, <Coin />, <Phone><Lines ys={[-30, 0]} /><Pill y={38} green /></Phone>, <><Checklist /><Tick x={36} y={-40} /></>],
  "SK-11": [<Shop />, <Checklist />, <><Tick s={1.4} /></>, <Phone><Pill y={-18} green /><Pill y={24} /></Phone>],
  "SK-12": [<Clock />, <><Shop /><Star x={40} y={-40} /></>, <><Calendar /><Cross x={30} y={22} /></>, <><Pill green /><Tick x={44} y={-34} /></>],
  "SK-13": [<><Burger x={-28} /><Cup x={30} /></>, <><Bag /><Coin x={40} y={-30} /></>, <><Star x={-30} y={-20} /><Coin x={26} y={14} /></>, <><Burger /><Tick x={42} y={-36} /></>],
  "SK-14": [<Phone><Shop /><Lines ys={[42]} /></Phone>, <><Pin x={-26} green /><Pin x={30} /></>, <><Phone><Arrow /></Phone></>, <><Bell /><Bag x={34} y={30} /></>],
  "SK-15": [<Calendar />, <Chart />, <Coin />, <><Burger /><Star x={38} y={-36} /></>],
  "SK-16": [<><Shop x={-28} /><Shop x={32} y={10} /></>, <Calendar />, <Checklist />, <Shield />],
};

export function SketchScene({ id, lang, title }: { id: SketchId; lang: TutorialLanguage; title: string }) {
  const panels = SCENES[id];
  return (
    <SketchFrame lang={lang} title={title}>
      {panels.map((scene, i) => (
        <Panel
          key={i}
          x={8 + i * 158}
          n={i + 1}
          lang={lang}
          label={t(lang, `sketch.${id}.${i}` as StringKey)}
        >
          {scene}
        </Panel>
      ))}
    </SketchFrame>
  );
}
