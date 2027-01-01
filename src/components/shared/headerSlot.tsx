import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Compact-header slots (owner 2026-12-31, exact simple pattern):
 * Row 1 = title + status chip + info ... quiet actions + ONE primary
 * Row 2 = folder/app tabs ............ picker + quiet tools
 *
 * The shell owns Row 2 (HomeSubNav / platform Tabs) but the page owns
 * its title and tools, so the shell renders two empty slots and the
 * page portals into them: PageHeader -> header slot (above the tabs),
 * TabTools -> tools slot (right end of the tab row). Without a shell
 * (unit tests, standalone pages) both render inline where they are,
 * so no action is ever lost.
 */
interface HeaderSlots {
  headerEl: HTMLElement | null;
  preTabsEl: HTMLElement | null;
  toolsEl: HTMLElement | null;
  setHeaderEl: (el: HTMLElement | null) => void;
  setPreTabsEl: (el: HTMLElement | null) => void;
  setToolsEl: (el: HTMLElement | null) => void;
}

const HeaderSlotContext = createContext<HeaderSlots | null>(null);

export function HeaderSlotProvider({ children }: { children: ReactNode }) {
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null);
  const [preTabsEl, setPreTabsEl] = useState<HTMLElement | null>(null);
  const [toolsEl, setToolsEl] = useState<HTMLElement | null>(null);
  return (
    <HeaderSlotContext.Provider value={{ headerEl, preTabsEl, toolsEl, setHeaderEl, setPreTabsEl, setToolsEl }}>
      {children}
    </HeaderSlotContext.Provider>
  );
}

export function useHeaderSlots(): HeaderSlots | null {
  return useContext(HeaderSlotContext);
}

/** Shell mount point for Row 1. Renders nothing visible itself; the
 *  portalled PageHeader carries its own spacing. */
export function PageHeaderSlot() {
  const slots = useHeaderSlots();
  if (!slots) return null;
  return <div ref={slots.setHeaderEl} data-page-header-slot />;
}

/** Shell mount point between the title row and the tabs: the Foods
 *  exact order (owner 2027-01-01) is title > dropdowns/status >
 *  tabs > Add tools > filters, so the Prices-for picker + status
 *  chip portal here, never into the tab row. Empty on other pages. */
export function PreTabsSlot() {
  const slots = useHeaderSlots();
  if (!slots) return null;
  return <div ref={slots.setPreTabsEl} data-pre-tabs-slot />;
}

/** Page-side row between title and tabs (dropdowns + status).
 *  Falls back to an inline row without a shell slot. */
export function PreTabs({ children }: { children: ReactNode }) {
  const slots = useHeaderSlots();
  if (slots?.preTabsEl) return createPortal(children, slots.preTabsEl);
  return <div className="mb-2 flex min-w-0 max-w-full flex-wrap items-center gap-2">{children}</div>;
}

/** Shell mount point at the right end of the tab row (Row 2 tools). */
export function TabToolsSlot({ className }: { className?: string }) {
  const slots = useHeaderSlots();
  if (!slots) return null;
  return (
    <div
      ref={slots.setToolsEl}
      data-tab-tools-slot
      className={className ?? "flex min-w-0 max-w-full flex-wrap items-center gap-1"}
    />
  );
}

/** Page-side quiet tools for the tab row: picker, Add group, Add
 *  existing food, Bring list… Quiet text actions, never a second
 *  primary. Falls back to an inline row without a shell slot. */
export function TabTools({ children }: { children: ReactNode }) {
  const slots = useHeaderSlots();
  if (slots?.toolsEl) return createPortal(children, slots.toolsEl);
  return <div className="mb-2 flex min-w-0 max-w-full flex-wrap items-center gap-1">{children}</div>;
}
