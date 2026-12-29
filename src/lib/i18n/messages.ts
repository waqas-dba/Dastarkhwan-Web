import { useCallback } from "react";
import { useLanguage, type AppLanguage } from "./language";

/** Translation resources: one namespace module per area under
 *  src/lib/i18n/ (common, platform, storefront, workflows), each
 *  exporting `en` (the complete, typed key set) and `ur` (a partial
 *  overlay). Keys are stable dotted names — rename the English
 *  words freely, never recycle a key for a different meaning.
 *
 *  Resolution: Urdu value when present, else the English value,
 *  else empty — a raw key NEVER reaches the screen. Interpolation
 *  is `{name}` placeholders only; counts/amounts/dates are passed
 *  in already formatted (money and dates stay in Latin digits with
 *  en-PK grouping, bidi-isolated where rendered — see bidi.tsx).
 *
 *  Glossary (one Urdu word per concept, everywhere):
 *    plan پلان · bill بل · commission کمیشن · branch برانچ ·
 *    shop دکان · menu مینیو · food کھانا · order آرڈر ·
 *    customer گاہک · employee ملازم · team ٹیم · report رپورٹ ·
 *    settings ترتیبات · delivery ڈیلیوری · kitchen باورچی خانہ ·
 *    alerts اطلاعات · save محفوظ کریں · cancel منسوخ کریں ·
 *    search تلاش · sign out سائن آؤٹ · business کاروبار ·
 *    subscription رکنیت · features سہولتیں · payment ادائیگی ·
 *    cash on delivery کیش آن ڈیلیوری · deal ڈیل ·
 *    extra choices اضافی انتخاب · group گروپ · price قیمت.
 *  Familiar business loanwords (پلان، بل، آرڈر) are kept where a
 *  shop owner already uses them daily; the rest is plain Urdu.
 *  Business-entered data (shop names, foods, prices) is never
 *  translated (D-151). */
export interface MessageNamespace<K extends string> {
  en: Record<K, string>;
  ur: Partial<Record<K, string>>;
}

export type MessageParams = Record<string, string | number>;

export function translate<K extends string>(
  lang: AppLanguage,
  ns: MessageNamespace<K>,
  key: K,
  params?: MessageParams,
): string {
  const template = (lang === "ur" ? ns.ur[key] : undefined) ?? ns.en[key] ?? "";
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

/** Bound translator for a namespace: `const t = useT(commonMessages)`. */
export function useT<K extends string>(ns: MessageNamespace<K>) {
  const { lang } = useLanguage();
  return useCallback(
    (key: K, params?: MessageParams) => translate(lang, ns, key, params),
    [lang, ns],
  );
}

/** A short bilingual text pair, for one-off explanations (the help
 *  popover) that live beside the feature instead of in a namespace. */
export interface BilingualText {
  en: string;
  ur: string;
}

export function pickText(lang: AppLanguage, text: BilingualText): string {
  return lang === "ur" ? text.ur : text.en;
}
