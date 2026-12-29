import { useCallback } from "react";

/** English interface strings (owner ruling 2026-12-29: English
 *  only, no bilingual interface). One namespace module per area
 *  under src/lib/messages/ (common, platform, workflows), each a
 *  plain key -> English text map with stable dotted keys — rename
 *  the words freely, never recycle a key for a different meaning.
 *  Dictionaries live in the lazy chunks that render them so the
 *  customer first load does not carry them. Interpolation is
 *  `{name}` placeholders only; counts/amounts/dates are passed in
 *  already formatted. A missing key renders empty — a raw key
 *  NEVER reaches the screen. Business-entered data (shop names,
 *  foods, prices) is never rewritten here. */
export type MessageNamespace<K extends string> = Readonly<Record<K, string>>;

export type MessageParams = Record<string, string | number>;

export function translate<K extends string>(
  ns: MessageNamespace<K>,
  key: K,
  params?: MessageParams,
): string {
  const template = ns[key] ?? "";
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

/** Bound lookup for a namespace: `const t = useT(commonMessages)`. */
export function useT<K extends string>(ns: MessageNamespace<K>) {
  return useCallback(
    (key: K, params?: MessageParams) => translate(ns, key, params),
    [ns],
  );
}
