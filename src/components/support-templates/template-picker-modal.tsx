import { useEffect, useMemo, useState } from 'react';
import { MdWarning } from 'react-icons/md';
import { ErrorHint } from 'src/components/error-hint';
import { Modal } from 'src/components/modal';
import { TransactionInfo } from 'src/hooks/compliance.hook';
import {
  ResolvedTemplate,
  SupportIssueTemplateInfo,
  TEMPLATE_GROUP_LABELS,
  TEMPLATE_LANGUAGES,
  TEMPLATE_LANGUAGE_LABELS,
  TemplateLanguage,
  TemplatePlaceholder,
  TemplateTarget,
  groupTemplatesByOwnership,
  useTemplateOnlyOwn,
  useTemplates,
} from 'src/hooks/support-templates.hook';
import { TemplateArrayPickerModal } from './template-array-picker-modal';

export interface TemplatePickerContext {
  // what the API fills the template for; without it nothing is filled yet (the data is still loading)
  target?: TemplateTarget;
  // the customer's transactions, listed when the clerk chooses one
  transactions: TransactionInfo[];
  // language symbol of the customer's account, for the default language variant
  languageSymbol?: string;
}

interface Props {
  isOpen: boolean;
  context: TemplatePickerContext;
  onClose: () => void;
  onInsert: (text: string) => void;
  /** Override für das Action-Button-Label. Wird im copyMode ignoriert. */
  actionLabel?: string;
  /** Aktiviert die State-Machine für den Copy-Workflow (Customer-Search). */
  copyMode?: boolean;
}

const ARRAY_MARKER_VALUE = '[Auswahl beim Einfügen]';
const CHECK_DEBOUNCE_MS = 300;

function detectCustomerLanguage(context: TemplatePickerContext): TemplateLanguage {
  return context.languageSymbol?.toLowerCase() === 'en' ? 'en' : 'de';
}

// The picked text filled by the API for the target (and a chosen transaction); only the newest request may write.
function useResolvedTemplate(
  text: string | undefined,
  target: TemplateTarget | undefined,
  transactionId: number | undefined,
): { resolution?: ResolvedTemplate; error?: string } {
  const { resolveTemplate } = useTemplates();
  const [state, setState] = useState<{ resolution?: ResolvedTemplate; error?: string }>({});
  // the target by value, so a new object with the same issue or account does not fill again
  const targetKey = target ? JSON.stringify(target) : undefined;

  useEffect(() => {
    setState({});
    if (text == null || !targetKey) return;
    let current = true;
    resolveTemplate(text, JSON.parse(targetKey) as TemplateTarget, transactionId)
      .then((resolution) => current && setState({ resolution }))
      .catch(
        (e: unknown) => current && setState({ error: e instanceof Error ? e.message : 'Failed to fill template' }),
      );
    return () => {
      current = false;
    };
  }, [text, targetKey, transactionId, resolveTemplate]);

  return state;
}

interface PlaceholderCheck {
  // the placeholders the API found in the current text; undefined while pending or after a failed check
  placeholders?: TemplatePlaceholder[];
  // why the check of the current text failed
  error?: string;
  // checks the current text again
  retry: () => void;
}

// The placeholders the API finds in a text the clerk edited, checked after a short pause.
function usePlaceholderCheck(text: string | undefined): PlaceholderCheck {
  const { checkPlaceholders } = useTemplates();
  const [checked, setChecked] = useState<{ text: string; placeholders?: TemplatePlaceholder[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (text == null) return;
    let current = true;
    const timer = setTimeout(() => {
      checkPlaceholders(text)
        .then((placeholders) => current && setChecked({ text, placeholders }))
        .catch(
          (e: unknown) =>
            current && setChecked({ text, error: e instanceof Error ? e.message : 'Placeholder check failed' }),
        );
    }, CHECK_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text, attempt, checkPlaceholders]);

  const result = checked?.text === text ? checked : undefined;
  return {
    placeholders: result?.placeholders,
    error: result?.error,
    retry: () => {
      setChecked(undefined);
      setAttempt((n) => n + 1);
    },
  };
}

function pickContent(
  template: SupportIssueTemplateInfo,
  lang: TemplateLanguage,
): { text: string; usedFallback: boolean } {
  const direct = template.contents[lang];
  if (direct) return { text: direct, usedFallback: false };
  // Fallback to DE if requested variant is missing
  return { text: template.contents.de, usedFallback: lang !== 'de' };
}

export function TemplatePickerModal({
  isOpen,
  context,
  onClose,
  onInsert,
  actionLabel,
  copyMode = false,
}: Readonly<Props>): JSX.Element {
  const { listTemplates } = useTemplates();

  const [templates, setTemplates] = useState<SupportIssueTemplateInfo[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number>();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();

  const customerLang = detectCustomerLanguage(context);
  const [activeLang, setActiveLang] = useState<TemplateLanguage>(customerLang);

  const [onlyOwn, setOnlyOwn] = useTemplateOnlyOwn();

  // --- copyMode state machine ---
  const [selections, setSelections] = useState<{ transactionId?: number }>({});
  const [editedText, setEditedText] = useState<string>();
  const [arrayPickerOpen, setArrayPickerOpen] = useState(false);

  useEffect(() => {
    if (isOpen) setActiveLang(customerLang);
  }, [isOpen, customerLang]);

  useEffect(() => {
    if (!isOpen) return;
    setIsLoading(true);
    setError(undefined);
    listTemplates()
      .then((items) => {
        setTemplates(items);
        const initial = onlyOwn ? items.filter((t) => t.isOwn) : items;
        if (initial.length > 0 && selectedId == null) setSelectedId(initial[0].id);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load templates'))
      .finally(() => setIsLoading(false));
  }, [isOpen, listTemplates]);

  // Drop the current selection if the onlyOwn toggle hides it; re-pick first of the visible set.
  useEffect(() => {
    if (!isOpen || templates.length === 0) return;
    const visible = onlyOwn ? templates.filter((t) => t.isOwn) : templates;
    if (selectedId != null && !visible.some((t) => t.id === selectedId)) {
      setSelectedId(visible[0]?.id);
    }
  }, [isOpen, onlyOwn, templates, selectedId]);

  // Reset transient copyMode state when template or language changes
  useEffect(() => {
    setSelections({});
    setEditedText(undefined);
    setArrayPickerOpen(false);
  }, [selectedId, activeLang]);

  // On close: reset transient state so a fresh open starts clean.
  // `onlyOwn` is intentionally kept across openings — it's a user preference.
  useEffect(() => {
    if (isOpen) return;
    setSelectedId(undefined);
    setSearch('');
    setSelections({});
    setEditedText(undefined);
    setArrayPickerOpen(false);
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const scoped = onlyOwn ? templates.filter((t) => t.isOwn) : templates;
    if (!q) return scoped;
    return scoped.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.contents.de.toLowerCase().includes(q) ||
        (t.contents.en?.toLowerCase().includes(q) ?? false),
    );
  }, [templates, search, onlyOwn]);

  const selected = templates.find((t) => t.id === selectedId);
  const picked = selected ? pickContent(selected, activeLang) : undefined;
  const pickedText = picked?.text ?? '';

  // The API fills the picked text; in copyMode with the transaction the clerk chose.
  const { resolution, error: resolveError } = useResolvedTemplate(
    picked?.text,
    isOpen ? context.target : undefined,
    copyMode ? selections.transactionId : undefined,
  );

  // --- Insert-mode (default) computed values ---
  const needsArraySelection = resolution?.requiresTransactionSelection ?? false;
  const insertPreview = resolution?.content ?? pickedText;
  // the transaction placeholders the clerk fills when inserting, shown as a marker
  const insertPreviewWithMarker = (resolution?.placeholders ?? [])
    .filter((p) => p.needsSelection && needsArraySelection)
    .reduce((preview, p) => preview.split(`$${p.key}`).join(ARRAY_MARKER_VALUE), insertPreview);
  const nonArrayMissing = resolution?.missing ?? [];

  // --- copyMode computed values ---
  const baseResolved = resolution?.content ?? '';
  const currentText = editedText ?? baseResolved;
  const editCheck = usePlaceholderCheck(editedText);
  // a failed check of the edited text is named and the action button checks it again
  const checkError = editedText !== undefined ? editCheck.error : undefined;
  // undefined while the API has not answered for the current text yet
  const remainingTokens = editedText !== undefined ? editCheck.placeholders : resolution?.placeholders;
  const isPending = !resolution || remainingTokens === undefined;
  // Array-Pick nur anbieten, solange keine TX gewählt wurde — sonst nützt eine erneute Auswahl nichts.
  const canPickArray = needsArraySelection && selections.transactionId == null;
  const openTokens = remainingTokens ?? [];
  const inEditMode = editedText !== undefined || (openTokens.length > 0 && !canPickArray);

  // The action button is disabled without a selected template and, in copyMode, while the API has not answered or
  // placeholders remain open (finalButtonDisabled), so it runs only with a template and a complete text.
  function handleAction(): void {
    if (checkError) {
      editCheck.retry();
      return;
    }
    if (copyMode && canPickArray && !inEditMode) {
      setArrayPickerOpen(true);
      return;
    }
    onInsert(copyMode ? currentText : pickedText);
    onClose();
  }

  const copyButtonLabel = checkError ? 'Erneut prüfen' : canPickArray && !inEditMode ? 'Ausfüllen' : 'Kopieren';
  const copyButtonDisabled =
    !checkError && (isPending || (!(canPickArray && !inEditMode) && openTokens.length > 0));
  const insertButtonLabel = actionLabel ?? (needsArraySelection ? 'Ausfüllen' : 'Einfügen');
  const finalButtonLabel = copyMode ? copyButtonLabel : insertButtonLabel;
  const finalButtonDisabled = !selected || (copyMode && copyButtonDisabled);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      variant="dialog"
      maxWidthClass="max-w-6xl"
      label="Vorlage auswählen"
      title={
        <h2 className="text-dfxBlue-800 font-semibold flex items-center gap-2">
          <span>Vorlage auswählen</span>
          <label className="flex items-center gap-1 text-xs font-normal text-dfxBlue-800 cursor-pointer select-none">
            <span>(</span>
            <input
              type="checkbox"
              className="cursor-pointer"
              checked={onlyOwn}
              onChange={(e) => setOnlyOwn(e.target.checked)}
            />
            <span>Nur eigene)</span>
          </label>
        </h2>
      }
    >
      <div className="flex flex-col max-h-[80vh] w-full border-t border-dfxGray-300">
        <div className="p-3 border-b border-dfxGray-300 flex flex-wrap items-center gap-2">
          <input
            type="text"
            className="px-3 py-1.5 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800 flex-1 min-w-[200px]"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Vorlage suchen..."
            autoFocus
          />
          <div className="flex border border-dfxGray-400 rounded overflow-hidden">
            {TEMPLATE_LANGUAGES.map((lang) => (
              <button
                key={lang}
                type="button"
                className={`px-3 py-1 text-xs transition-colors ${
                  activeLang === lang ? 'bg-dfxBlue-800 text-white' : 'bg-white text-dfxBlue-800 hover:bg-dfxGray-300'
                }`}
                onClick={() => setActiveLang(lang)}
                title={lang === customerLang ? 'Sprache des Kunden' : undefined}
              >
                {TEMPLATE_LANGUAGE_LABELS[lang]}
                {lang === customerLang && <span className="ml-1">●</span>}
              </button>
            ))}
          </div>
        </div>

        {(error ?? resolveError ?? checkError) && (
          <div className="p-3">
            <ErrorHint message={(error ?? resolveError ?? checkError) as string} />
          </div>
        )}

        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="w-1/4 min-w-[200px] max-w-[280px] border-r border-dfxGray-300 overflow-auto">
            <TemplateListSection
              isLoading={isLoading}
              templates={filtered}
              selectedId={selectedId}
              activeLang={activeLang}
              onSelect={setSelectedId}
            />
          </div>
          <div className="flex-1 min-w-0 p-4 overflow-auto">
            {picked ? (
              <PreviewSection
                picked={picked}
                activeLang={activeLang}
                copyMode={copyMode}
                inEditMode={inEditMode}
                editedText={editedText}
                onEditChange={setEditedText}
                currentText={currentText}
                previewWithMarker={insertPreviewWithMarker}
                remainingTokens={openTokens}
                needsArraySelection={needsArraySelection}
                nonArrayMissing={nonArrayMissing}
                canPickArray={canPickArray}
                hasTxSelection={selections.transactionId != null}
              />
            ) : (
              <div className="text-sm text-dfxGray-700">Bitte links eine Vorlage auswählen.</div>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 p-3 border-t border-dfxGray-300">
          <button
            type="button"
            className="px-3 py-1.5 text-xs text-dfxBlue-800 bg-dfxGray-300 rounded hover:bg-dfxGray-400 transition-colors"
            onClick={onClose}
          >
            Abbrechen
          </button>
          <button
            type="button"
            className="px-3 py-1.5 text-xs font-medium bg-dfxBlue-800 text-white rounded hover:bg-dfxBlue-800/80 transition-colors disabled:opacity-50"
            onClick={handleAction}
            disabled={finalButtonDisabled}
          >
            {finalButtonLabel}
          </button>
        </div>
      </div>

      {copyMode && (
        <TemplateArrayPickerModal
          isOpen={arrayPickerOpen}
          transactions={context.transactions}
          onSelect={(transactionId) => {
            setSelections({ transactionId });
            setArrayPickerOpen(false);
          }}
          onCancel={() => setArrayPickerOpen(false)}
        />
      )}
    </Modal>
  );
}

// ----- Sub-components -----

interface TemplateListSectionProps {
  isLoading: boolean;
  templates: SupportIssueTemplateInfo[];
  selectedId: number | undefined;
  activeLang: TemplateLanguage;
  onSelect: (id: number) => void;
}

function TemplateListSection({
  isLoading,
  templates,
  selectedId,
  activeLang,
  onSelect,
}: Readonly<TemplateListSectionProps>): JSX.Element {
  if (isLoading) {
    return <div className="p-4 text-sm text-dfxGray-700 text-center">Lade...</div>;
  }
  if (templates.length === 0) {
    return <div className="p-4 text-sm text-dfxGray-700 text-center">Keine Vorlagen gefunden</div>;
  }
  const { own, foreign } = groupTemplatesByOwnership(templates);
  const showSectionHeaders = own.length > 0 && foreign.length > 0;
  function renderItem(t: SupportIssueTemplateInfo): JSX.Element {
    const hasActive = !!t.contents[activeLang];
    return (
      <li key={t.id}>
        <button
          type="button"
          className={`w-full text-left px-3 py-2 text-sm border-b border-dfxGray-300 transition-colors ${
            selectedId === t.id
              ? 'bg-dfxBlue-300/20 text-dfxBlue-800 font-semibold'
              : 'text-dfxBlue-800 hover:bg-dfxGray-300'
          }`}
          onClick={() => onSelect(t.id)}
        >
          <div className="truncate flex items-center gap-1">
            {t.name}
            {!hasActive && (
              <span className="text-[10px] text-dfxGray-700" title="Variante in dieser Sprache fehlt">
                (kein {activeLang.toUpperCase()})
              </span>
            )}
          </div>
          <div className="text-xs text-dfxGray-700 truncate">{t.contents[activeLang] ?? t.contents.de}</div>
        </button>
      </li>
    );
  }
  function renderSectionHeader(label: string): JSX.Element {
    return (
      <li className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-dfxGray-700 bg-dfxGray-300/40 border-b border-dfxGray-400">
        {label}
      </li>
    );
  }
  return (
    <ul>
      {showSectionHeaders && renderSectionHeader(TEMPLATE_GROUP_LABELS.own)}
      {own.map(renderItem)}
      {showSectionHeaders && renderSectionHeader(TEMPLATE_GROUP_LABELS.foreign)}
      {foreign.map(renderItem)}
    </ul>
  );
}

interface PreviewSectionProps {
  picked: { text: string; usedFallback: boolean };
  activeLang: TemplateLanguage;
  copyMode: boolean;
  inEditMode: boolean;
  editedText: string | undefined;
  onEditChange: (text: string) => void;
  currentText: string;
  previewWithMarker: string;
  remainingTokens: TemplatePlaceholder[];
  needsArraySelection: boolean;
  nonArrayMissing: TemplatePlaceholder[];
  canPickArray: boolean;
  hasTxSelection: boolean;
}

function PreviewSection(props: Readonly<PreviewSectionProps>): JSX.Element {
  const { picked, activeLang, copyMode } = props;
  return (
    <>
      <div className="text-xs text-dfxGray-700 mb-2 flex items-center gap-2">
        Vorschau ({TEMPLATE_LANGUAGE_LABELS[activeLang]}):
        {picked.usedFallback && (
          <span className="text-dfxRed-150 inline-flex items-center gap-1">
            <MdWarning size={14} />
            Variante in {TEMPLATE_LANGUAGE_LABELS[activeLang]} fehlt – Deutsch wird verwendet.
          </span>
        )}
      </div>
      {copyMode ? <CopyModeContent {...props} /> : <InsertModeContent {...props} />}
    </>
  );
}

function CopyModeContent({
  inEditMode,
  editedText,
  onEditChange,
  currentText,
  remainingTokens,
  canPickArray,
  hasTxSelection,
}: Readonly<PreviewSectionProps>): JSX.Element {
  return (
    <>
      {inEditMode && remainingTokens.length > 0 && (
        <div className="text-xs text-dfxRed-150 mb-2 p-2 border border-dashed border-dfxRed-150 rounded bg-dfxRed-100/10">
          <div className="font-semibold mb-1">
            {hasTxSelection && editedText === undefined
              ? 'Die gewählte Transaktion enthält keinen Wert für folgende Platzhalter:'
              : `Noch ${remainingTokens.length} Platzhalter offen:`}
          </div>
          <div className="flex flex-wrap gap-1">
            {remainingTokens.map((t) => (
              <span key={t.key} className="font-mono px-1 py-0.5 bg-white rounded border border-dfxRed-150">
                ${t.key}
              </span>
            ))}
          </div>
          <div className="mt-1">Bitte unten manuell mit echten Werten ersetzen.</div>
        </div>
      )}
      {inEditMode ? (
        <textarea
          className="w-full text-sm text-dfxBlue-800 whitespace-pre-wrap bg-white border border-dfxGray-400 rounded p-3 min-h-[200px] resize-y"
          value={currentText}
          onChange={(e) => onEditChange(e.target.value)}
        />
      ) : (
        <div className="text-sm text-dfxBlue-800 whitespace-pre-wrap bg-dfxGray-300/30 rounded p-3 min-h-[150px]">
          {currentText}
        </div>
      )}
      {canPickArray && !inEditMode && (
        <div className="text-xs text-dfxGray-700 mt-2">
          Diese Vorlage referenziert eine Transaktion – beim Ausfüllen wird ein Auswahl-Dialog geöffnet.
        </div>
      )}
    </>
  );
}

function InsertModeContent({
  previewWithMarker,
  needsArraySelection,
  nonArrayMissing,
}: Readonly<PreviewSectionProps>): JSX.Element {
  return (
    <>
      <div className="text-sm text-dfxBlue-800 whitespace-pre-wrap bg-dfxGray-300/30 rounded p-3 min-h-[150px]">
        {previewWithMarker}
      </div>
      {needsArraySelection && (
        <div className="text-xs text-dfxGray-700 mt-2">
          Diese Vorlage referenziert eine Transaktion – beim Einfügen wird ein Auswahl-Dialog geöffnet.
        </div>
      )}
      {nonArrayMissing.length > 0 && (
        <div className="text-xs text-dfxGray-800 mt-2 p-2 border border-dashed border-dfxGray-700 rounded bg-dfxGray-300/30">
          <div className="font-semibold mb-1">Es fehlen Werte für:</div>
          <div className="flex flex-wrap gap-1">
            {nonArrayMissing.map((t) => (
              <span key={t.key} className="font-mono px-1 py-0.5 bg-white rounded border border-dfxGray-400">
                ${t.key}
              </span>
            ))}
          </div>
          <div className="mt-1">Diese Platzhalter bleiben im eingefügten Text und müssen manuell ersetzt werden.</div>
        </div>
      )}
    </>
  );
}
