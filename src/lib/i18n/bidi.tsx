import { Fragment, type ReactNode } from "react";

/** Bidi isolation for values that must keep their own direction
 *  inside Urdu (RTL) interface text: emails, URLs, phone numbers,
 *  invoice/order references, IDs, currency amounts and dates.
 *  Without isolation the Unicode bidi algorithm can reorder
 *  punctuation and digit groups around them ("Rs 1,250" drifting to
 *  the wrong side of a sentence, a trailing "." jumping ends).
 *  `<bdi>` + dir="ltr" pins the value; in English it is a no-op.
 *  Business-entered names use plain <bdi> (dir="auto") instead —
 *  they keep whichever direction they were typed in. */
export function Ltr({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={className} style={{ unicodeBidi: "isolate" }}>
      {children}
    </bdi>
  );
}

/** Render a translated template with interpolated values as nodes,
 *  so a business-entered name / typed query inside the sentence can
 *  be wrapped in <Bidi> instead of being flattened into the string
 *  (where the bidi algorithm can reorder it against surrounding
 *  Urdu punctuation). Unknown placeholders stay literal, matching
 *  translate(). */
export function interpolateNodes(
  template: string,
  values: Record<string, ReactNode>,
): ReactNode {
  const parts = template.split(/(\{\w+\})/g);
  return (
    <>
      {parts.map((part, i) => {
        const match = /^\{(\w+)\}$/.exec(part);
        return (
          <Fragment key={i}>
            {match && match[1]! in values ? values[match[1]!] : part}
          </Fragment>
        );
      })}
    </>
  );
}

/** Isolate a business-entered value (shop/branch/food/person name)
 *  in its own typed direction inside either interface language. */
export function Bidi({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="auto" className={className} style={{ unicodeBidi: "isolate" }}>
      {children}
    </bdi>
  );
}
