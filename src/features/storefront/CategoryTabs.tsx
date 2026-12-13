/**
 * The one sticky category rail: plain name + count chips that jump to
 * the menu section. Categories have no backend image, so no photo
 * tile is faked from a dish photo — a chip says exactly what it is.
 * One rail at every width (the old mobile chip row + desktop sidebar
 * duplicates are gone); it sticks under the shop bar inside the
 * menu's sticky block.
 */
export interface CategoryTab {
  idx: number;
  name: string;
  count: number;
}

export function CategoryTabs({
  tabs,
  activeSection,
  onSelect,
}: {
  tabs: CategoryTab[];
  activeSection: number;
  onSelect: (idx: number) => void;
}) {
  if (tabs.length <= 1) return null;
  return (
    <nav aria-label="Menu categories" className="sf-category-rail">
      {tabs.map(({ idx, name, count }) => (
        <a
          key={idx}
          href={`#menu-section-${idx}`}
          aria-current={activeSection === idx ? "true" : undefined}
          onClick={(event) => {
            event.preventDefault();
            onSelect(idx);
          }}
        >
          {name}
          <span className="text-xs opacity-70">{count}</span>
        </a>
      ))}
    </nav>
  );
}
