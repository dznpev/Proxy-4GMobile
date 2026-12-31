import { useEffect, useRef } from 'react';
import { cn } from '../../lib/utils';

export interface ApiDocsSection {
  id: string;
  label: string;
}

interface ApiDocsTocProps {
  label: string;
  sections: ReadonlyArray<ApiDocsSection>;
  activeId: string;
  onSelect: (id: string) => void;
}

export function ApiDocsToc({ label, sections, activeId, onSelect }: ApiDocsTocProps) {
  const listRef = useRef<HTMLUListElement>(null);
  // Labels change with the locale; chip widths change with them, so recenter.
  const labelsKey = sections.map((section) => section.label).join('\n');

  useEffect(() => {
    let cancelled = false;
    const centerActive = () => {
      if (cancelled) return;
      const list = listRef.current;
      if (!list || list.scrollWidth <= list.clientWidth) return;
      const button = list.querySelector<HTMLButtonElement>('[aria-current="location"]');
      if (!button) return;
      const listRect = list.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      const centered =
        buttonRect.left - listRect.left + list.scrollLeft - (list.clientWidth - buttonRect.width) / 2;
      list.scrollLeft = Math.max(0, centered);
    };
    centerActive();
    // Chip widths can change after webfonts settle; recenter once more then.
    const frame = window.requestAnimationFrame(centerActive);
    void document.fonts?.ready.then(centerActive);
    window.addEventListener('resize', centerActive);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', centerActive);
    };
  }, [activeId, labelsKey]);

  return (
    <nav
      aria-label={label}
      className="mb-4 min-w-0 min-[1025px]:sticky min-[1025px]:top-24 min-[1025px]:mb-0"
    >
      <ul
        ref={listRef}
        className="flex gap-1 overflow-x-auto pb-1 min-[1025px]:flex-col min-[1025px]:overflow-visible min-[1025px]:pb-0"
      >
        {sections.map((section) => {
          const active = activeId === section.id;
          return (
            <li key={section.id} className="shrink-0">
              <button
                type="button"
                aria-current={active ? 'location' : undefined}
                onClick={() => onSelect(section.id)}
                className={cn(
                  'whitespace-nowrap rounded-md px-3 py-1.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  active
                    ? 'bg-accent font-semibold text-foreground'
                    : 'text-(--text-secondary) hover:bg-accent/60 hover:text-foreground',
                )}
              >
                {section.label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
