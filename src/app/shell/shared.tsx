import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

/** Skip link + focus-main on route change (G-15): keyboard/screen-reader
 *  users land on the new page's content, not back at the nav. */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:font-semibold focus:text-on-brand"
    >
      Skip to main content
    </a>
  );
}

export function useFocusMainOnRouteChange(): void {
  const location = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [location.pathname]);
}

