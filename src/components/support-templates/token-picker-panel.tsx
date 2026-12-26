import { useEffect, useState } from 'react';
import { TemplateCatalogueGroup, TemplateTokenSource, useTemplates } from 'src/hooks/support-templates.hook';
import { groupLabel, SOURCE_LABELS, tokenLabel } from './template-token-labels';

interface Props {
  onInsert: (key: string) => void;
}

// The tokens the API offers (GET support/template/tokens), grouped by source; the app only labels them.
export function TokenPickerPanel({ onInsert }: Readonly<Props>): JSX.Element {
  const { getTemplateTokens } = useTemplates();
  const [groups, setGroups] = useState<TemplateCatalogueGroup[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    getTemplateTokens()
      .then((result) => active && setGroups(result))
      .catch((e: unknown) => active && setError(e instanceof Error ? e.message : 'Failed to load placeholders'));
    return () => {
      active = false;
    };
  }, [getTemplateTokens]);

  const list = groups ?? [];
  const sources: TemplateTokenSource[] = Array.from(new Set(list.map((g) => g.source)));

  return (
    <div className="border border-dfxGray-400 rounded bg-white p-2 text-xs max-h-60 overflow-auto">
      {error && <div className="text-dfxRed-100">{error}</div>}
      {!groups && !error && <div className="text-dfxGray-700">Lade...</div>}
      {sources.map((source) => (
        <div key={source} className="mb-3 last:mb-0">
          <div className="text-dfxGray-700 font-semibold mb-1">{SOURCE_LABELS[source]}</div>
          {list
            .filter((group) => group.source === source)
            .map((group) => {
              const label = groupLabel(group);
              return (
                <div key={group.selector ?? `__plain-${source}`} className="mb-2 last:mb-0">
                  {label && <div className="text-dfxGray-700 text-[11px] mb-1 pl-1">{label}</div>}
                  <div className="flex flex-wrap gap-1">
                    {group.tokens.map((t) => (
                      <button
                        key={t.key}
                        type="button"
                        className={`px-2 py-0.5 rounded transition-colors font-mono ${
                          t.needsSelection
                            ? 'border border-dashed border-dfxBlue-400 bg-dfxBlue-300/10 text-dfxBlue-800 hover:bg-dfxBlue-300/30'
                            : 'border border-transparent bg-dfxBlue-300/20 text-dfxBlue-800 hover:bg-dfxBlue-300/40'
                        }`}
                        onClick={() => onInsert(t.key)}
                        title={t.needsSelection ? `${tokenLabel(t)} (Liste – Auswahl beim Einfügen)` : tokenLabel(t)}
                      >
                        ${t.key}
                        {t.needsSelection && <span className="ml-1 text-[10px]">[ ]</span>}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
        </div>
      ))}
    </div>
  );
}
