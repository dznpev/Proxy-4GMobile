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
  return (
    <nav
      aria-label={label}
      className="mb-4 min-w-0 min-[1025px]:sticky min-[1025px]:top-24 min-[1025px]:mb-0"
    >
      <ul className="flex gap-1 overflow-x-auto pb-1 min-[1025px]:flex-col min-[1025px]:overflow-visible min-[1025px]:pb-0">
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
