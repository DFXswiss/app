import { useEffect, useMemo, useState } from 'react';
import { useGuardedApi } from './guarded-api.hook';

export const TEMPLATE_NAME_MAX_LENGTH = 256;
export const TEMPLATE_CONTENT_MAX_LENGTH = 8000;

export type TemplateLanguage = 'de' | 'en';

export const TEMPLATE_LANGUAGES: TemplateLanguage[] = ['de', 'en'];

export const TEMPLATE_LANGUAGE_LABELS: Record<TemplateLanguage, string> = {
  de: 'Deutsch',
  en: 'English',
};

export interface TemplateContents {
  de: string;
  en?: string;
}

export interface SupportIssueTemplateInfo {
  id: number;
  name: string;
  contents: TemplateContents;
  authorMail: string;
  isOwn: boolean;
  isAdmin: boolean;
  created: string;
  updated: string;
}

// --- Placeholders: the API detects and fills them (POST support/template/resolve and /placeholders) ---

export type TemplateTokenSource = 'userData' | 'transaction' | 'issue';
export type TemplateTokenSelector = 'last' | 'first' | 'issue';

export interface TemplatePlaceholder {
  key: string; // as written, e.g. 'transaction:last.id'
  baseKey: string; // stable token key, e.g. 'transaction.id'
  source: TemplateTokenSource;
  selector?: TemplateTokenSelector;
  needsSelection: boolean; // a transaction placeholder without selector: the transaction is chosen when filled
}

export interface ResolvedTemplate {
  content: string;
  placeholders: TemplatePlaceholder[]; // left in the filled text
  missing: TemplatePlaceholder[]; // the data cannot fill them (apart from pending transaction selections)
  requiresTransactionSelection: boolean;
}

export interface TemplateCatalogueToken {
  key: string; // what the picker inserts
  baseKey: string;
  selector?: TemplateTokenSelector;
  needsSelection: boolean;
}

export interface TemplateCatalogueGroup {
  source: TemplateTokenSource;
  selector?: TemplateTokenSelector;
  tokens: TemplateCatalogueToken[];
}

// What a template is filled for: an issue (its account and the issue) or an account alone.
export type TemplateTarget = { issueId: number } | { userDataId: number };

export interface UseTemplates {
  listTemplates: (search?: string) => Promise<SupportIssueTemplateInfo[]>;
  createTemplate: (name: string, contents: TemplateContents) => Promise<SupportIssueTemplateInfo>;
  updateTemplate: (
    id: number,
    data: { name?: string; contents?: Partial<TemplateContents> },
  ) => Promise<SupportIssueTemplateInfo>;
  deleteTemplate: (id: number) => Promise<void>;
  getTemplateTokens: () => Promise<TemplateCatalogueGroup[]>;
  resolveTemplate: (content: string, target: TemplateTarget, transactionId?: number) => Promise<ResolvedTemplate>;
  checkPlaceholders: (content: string) => Promise<TemplatePlaceholder[]>;
}

export function useTemplates(): UseTemplates {
  const { call } = useGuardedApi();

  async function listTemplates(search?: string): Promise<SupportIssueTemplateInfo[]> {
    const suffix = search ? `?search=${encodeURIComponent(search)}` : '';
    return call<SupportIssueTemplateInfo[]>({
      url: `support/template${suffix}`,
      method: 'GET',
    });
  }

  async function createTemplate(name: string, contents: TemplateContents): Promise<SupportIssueTemplateInfo> {
    return call<SupportIssueTemplateInfo>({
      url: 'support/template',
      method: 'POST',
      data: { name, contents },
    });
  }

  async function updateTemplate(
    id: number,
    data: { name?: string; contents?: Partial<TemplateContents> },
  ): Promise<SupportIssueTemplateInfo> {
    return call<SupportIssueTemplateInfo>({
      url: `support/template/${id}`,
      method: 'PUT',
      data,
    });
  }

  async function deleteTemplate(id: number): Promise<void> {
    return call<void>({
      url: `support/template/${id}`,
      method: 'DELETE',
    });
  }

  async function getTemplateTokens(): Promise<TemplateCatalogueGroup[]> {
    return call<TemplateCatalogueGroup[]>({ url: 'support/template/tokens', method: 'GET' });
  }

  async function resolveTemplate(
    content: string,
    target: TemplateTarget,
    transactionId?: number,
  ): Promise<ResolvedTemplate> {
    return call<ResolvedTemplate>({
      url: 'support/template/resolve',
      method: 'POST',
      data: { content, ...target, transactionId },
    });
  }

  async function checkPlaceholders(content: string): Promise<TemplatePlaceholder[]> {
    const result = await call<{ placeholders: TemplatePlaceholder[] }>({
      url: 'support/template/placeholders',
      method: 'POST',
      data: { content },
    });
    return result.placeholders;
  }

  return useMemo(
    () => ({
      listTemplates,
      createTemplate,
      updateTemplate,
      deleteTemplate,
      getTemplateTokens,
      resolveTemplate,
      checkPlaceholders,
    }),
    [call],
  );
}

const ONLY_OWN_STORAGE_KEY = 'support.template.onlyOwn';

/**
 * Persistent toggle "Nur eigene Vorlagen anzeigen" — geteilt zwischen Liste und Picker
 * via localStorage. Default ist `true`.
 */
export function useTemplateOnlyOwn(): [boolean, (value: boolean) => void] {
  const [onlyOwn, setOnlyOwnState] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(ONLY_OWN_STORAGE_KEY);
      return stored === null ? true : stored === 'true';
    } catch {
      return true;
    }
  });

  // Sync state across components/tabs when localStorage changes
  useEffect(() => {
    function handleStorage(e: StorageEvent): void {
      if (e.key === ONLY_OWN_STORAGE_KEY && e.newValue !== null) {
        setOnlyOwnState(e.newValue === 'true');
      }
    }
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  function setOnlyOwn(value: boolean): void {
    setOnlyOwnState(value);
    try {
      localStorage.setItem(ONLY_OWN_STORAGE_KEY, String(value));
    } catch {
      // localStorage unavailable (private mode etc.) — fall back to in-memory only
    }
  }

  return [onlyOwn, setOnlyOwn];
}

export const TEMPLATE_GROUP_LABELS = {
  own: 'Meine Vorlagen',
  foreign: 'Andere Vorlagen',
} as const;

export function groupTemplatesByOwnership(templates: SupportIssueTemplateInfo[]): {
  own: SupportIssueTemplateInfo[];
  foreign: SupportIssueTemplateInfo[];
} {
  const byName = (a: SupportIssueTemplateInfo, b: SupportIssueTemplateInfo): number => a.name.localeCompare(b.name);
  const own = templates.filter((t) => t.isOwn).sort(byName);
  const foreign = templates.filter((t) => !t.isOwn).sort(byName);
  return { own, foreign };
}
