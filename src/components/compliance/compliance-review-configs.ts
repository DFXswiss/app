import { KycStepInfo, UserDataDetail } from 'src/hooks/compliance.hook';
import { declaredAccountType } from 'src/util/tax-residence-declaration';
import { TaxResidenceRejectReason, TaxResidenceRejectReasonLabels } from 'src/util/tax-residence-reject-reason';

export type ReviewCheckTab =
  | 'legalEntity'
  | 'authority'
  | 'ownerDirectory'
  | 'signatoryPower'
  | 'beneficialOwner'
  | 'operationalActivity'
  | 'financialData'
  | 'freigabe'
  | 'stammdaten'
  | 'ident'
  | 'residencePermit'
  | 'nationalityData'
  | 'taxResidence'
  | 'recommendation'
  | 'soleProprietorshipConfirmation'
  | 'statutes'
  | 'realUnitRegistration'
  | 'bankDataReview'
  | 'amlPending';

export type TabGroup = 'review' | 'kyc';

export type CheckItemType = 'yesno' | 'select' | 'fileLink' | 'conditional' | 'link' | 'info';

export interface CheckItemConfig {
  id: string;
  label: string;
  // For type 'info': the right-hand value template (e.g. '{firstname} {surname}').
  // Resolved via the same placeholder mechanism as `label`.
  value?: string;
  altLabel?: string;
  altCondition?: (userData: UserDataDetail) => boolean;
  type?: CheckItemType;
  options?: string[];
  fileType?: string;
  href?: string;
  condition?: (checks: Record<string, string>) => boolean;
  // declaredAccountType: the account type the step's declaration was made for, on a tab that names one
  // (ReviewTabConfig.declaredAccountType)
  visibleCondition?: (userData: UserDataDetail, declaredAccountType?: string) => boolean;
}

// A reason of a rejection: a text the tab shows and sends as the comment, or a code the API takes (value) with the text
// the tab shows for it (label).
export type RejectionReason = string | { value: string; label: string };

export interface ReviewTabConfig {
  key: ReviewCheckTab;
  label: string;
  group: TabGroup;
  stepName: string;
  fileTypes: string[];
  checkItems: CheckItemConfig[];
  showResult?: boolean;
  decisionLabel: string;
  rejectionReasons: RejectionReason[];
  // the API refuses a rejection of the step without one of its reasons (400): Save stays disabled until one is chosen
  reasonRequired?: boolean;
  isCustomPanel?: boolean;
  accountTypes?: string[];
  // a step the API switches on and off itself (its switch lives only in the backend): the tab shows only for a user
  // who has the step, and the Pending Reviews overview shows its row only when the API's summary names the step
  onlyWithStep?: boolean;
  // a step of which an account can have several attempts in review at once: an item of the Pending Reviews overview
  // opens the tab with the id of its step (query parameter `step`), and the tab then reviews exactly that step, never
  // another attempt in its place; without the parameter the tab reviews the newest attempt, as every other tab does
  stepFromUrl?: boolean;
  // a step whose result the API never lets staff write (it refuses a `result` in the staff update with 400): Save sends
  // only the status and the comment, so the check items of the tab are not stored with the step
  readOnlyResult?: boolean;
  // a step whose declaration was made for an account type, which the API stores with it: the checks of the tab follow
  // that type instead of the account's current one, and the labels of the tab can name it as {declaredAccountType}
  declaredAccountType?: (step: KycStepInfo | undefined) => string | undefined;
}

// Whether a tax self-certification is that of an entity: by the account type it was made for, which the API evaluates
// it by, also when the account type has changed since; a step result that names none falls back to the account's.
function isEntityDeclaration(userData: UserDataDetail, declared?: string): boolean {
  return (declared ?? userData.accountType) === 'Organization';
}

export const reviewTabs: ReviewTabConfig[] = [
  // --- Transaction review & post-onboarding admin (left, visually separated from KYC tabs) ---
  {
    key: 'amlPending',
    label: 'AML Pending',
    group: 'review',
    stepName: '',
    fileTypes: [],
    checkItems: [],
    showResult: false,
    decisionLabel: '',
    rejectionReasons: [],
    isCustomPanel: true,
  },
  {
    key: 'bankDataReview',
    label: 'BankData Review',
    group: 'review',
    stepName: '',
    fileTypes: [],
    checkItems: [],
    showResult: false,
    decisionLabel: '',
    rejectionReasons: [],
    isCustomPanel: true,
  },
  {
    key: 'stammdaten',
    label: 'Stammdaten',
    group: 'review',
    stepName: '',
    fileTypes: [],
    checkItems: [],
    showResult: false,
    decisionLabel: '',
    rejectionReasons: [],
    isCustomPanel: true,
  },

  // --- KYC onboarding flow (in customer process order) ---
  {
    key: 'nationalityData',
    label: 'Nationalität',
    group: 'kyc',
    stepName: 'NationalityData',
    fileTypes: [],
    showResult: true,
    decisionLabel: 'Entscheid:',
    rejectionReasons: [],
    checkItems: [
      { id: 'infoUserDataId', label: 'UserDataId', value: '{id}', type: 'info' },
      { id: 'infoName', label: 'Name', value: '{firstname} {surname}', type: 'info' },
      { id: 'infoAddress', label: 'Adresse', value: '{street} {houseNumber}, {zip} {location}', type: 'info' },
      { id: 'infoMail', label: 'Mail', value: '{mail}', type: 'info' },
      { id: 'infoLanguage', label: 'Sprache', value: '{language}', type: 'info' },
      { id: 'infoStatus', label: 'Status', value: '{status}', type: 'info' },
      { id: 'nationalityPlausible', label: 'Die angegebene Nationalität ist plausibel' },
    ],
  },
  {
    key: 'recommendation',
    label: 'Recommendation',
    group: 'kyc',
    stepName: 'Recommendation',
    fileTypes: [],
    showResult: true,
    decisionLabel: 'Entscheid:',
    rejectionReasons: [],
    checkItems: [],
  },
  {
    key: 'residencePermit',
    label: 'Aufenthaltsbewilligung',
    group: 'kyc',
    stepName: 'ResidencePermit',
    fileTypes: ['ResidencePermit'],
    showResult: false,
    decisionLabel: 'Die Aufenthaltsbewilligung wird:',
    rejectionReasons: [
      'Document expired',
      'Dokument abgelaufen',
      'Name stimmt nicht überein',
      'Kein gültiges Dokument',
    ],
    checkItems: [
      { id: 'infoUserDataId', label: 'UserDataId', value: '{id}', type: 'info' },
      { id: 'infoName', label: 'Name', value: '{firstname} {surname}', type: 'info' },
      { id: 'infoVerifiedName', label: 'VerifiedName', value: '{verifiedName}', type: 'info' },
      { id: 'infoMail', label: 'Mail', value: '{mail}', type: 'info' },
      { id: 'infoLanguage', label: 'Sprache', value: '{language}', type: 'info' },
      { id: 'nameMatch', label: 'Das Dokument lautet auf den Namen "{firstname} {surname}"' },
      { id: 'permitValid', label: 'Die Aufenthaltsbewilligung ist gültig (nicht abgelaufen)' },
      {
        id: 'permitType',
        label: 'Art der Bewilligung',
        type: 'select',
        options: ['B', 'C', 'L', 'F', 'N', 'S', 'Andere'],
      },
    ],
  },
  {
    key: 'ident',
    label: 'Ident',
    group: 'kyc',
    stepName: 'Ident',
    fileTypes: ['Identification'],
    showResult: false,
    decisionLabel: '',
    rejectionReasons: [],
    checkItems: [],
    isCustomPanel: true,
  },
  {
    key: 'legalEntity',
    label: 'Handelsregisterauszug',
    group: 'kyc',
    accountTypes: ['Organization', 'SoleProprietorship'],
    stepName: 'LegalEntity',
    fileTypes: ['CommercialRegister'],
    decisionLabel: 'Der Handelsregisterauszug wird:',
    rejectionReasons: [
      'Document is too old',
      'Dokument ist zu alt',
      'Es wurde kein Handelsregister hochgeladen',
      'Name nicht korrekt',
    ],
    checkItems: [
      { id: 'nameMatch', label: 'Das Dokument lautet auf den Namen "{organization.name}"' },
      {
        id: 'verifiedNameMatch',
        label:
          'Der verifizierte Name des Kunden "{verifiedName}" stimmt mit dem Unternehmensnamen "{organization.name}" überein',
        visibleCondition: (userData) => !!userData.verifiedName && userData.verifiedName.trim().length > 0,
      },
      {
        id: 'legalEntityMatch',
        label: 'Das Unternehmen ist gemäss Onboarding eine "{legalEntity}"',
        altLabel: 'Es handelt sich um eine Einzelfirma',
        altCondition: (userData) => userData.accountType === 'SoleProprietorship',
      },
      { id: 'docAge', label: 'Das Dokument ist weniger als 3 Monate alt' },
      { id: 'legalFormConsistent', label: 'Die Rechtsform stimmt mit den Onboarding Infos überein' },
    ],
  },
  {
    key: 'soleProprietorshipConfirmation',
    label: 'SoleProprietorship',
    group: 'kyc',
    accountTypes: ['SoleProprietorship'],
    stepName: 'SoleProprietorshipConfirmation',
    fileTypes: ['SoleProprietorshipConfirmation'],
    showResult: false,
    decisionLabel: 'Die Bestätigung wird:',
    rejectionReasons: ['Document is too old', 'Dokument ist zu alt', 'Falsches Dokument'],
    checkItems: [],
  },
  {
    key: 'ownerDirectory',
    label: 'Aktienbuch',
    group: 'kyc',
    accountTypes: ['Organization'],
    stepName: 'OwnerDirectory',
    fileTypes: ['StockRegister'],
    decisionLabel: 'Das Dokument wird:',
    rejectionReasons: [
      'Document is too old',
      'Dokument ist zu alt',
      'Statuten werden benötigt',
      'Falsches Dokument hochgeladen',
      'nicht plausibel',
      '§',
    ],
    checkItems: [
      { id: 'nameMatch', label: 'Das Dokument lautet auf den Namen "{organization.name}"' },
      { id: 'plausible', label: 'Das Dokument ist plausibel' },
    ],
  },
  {
    key: 'signatoryPower',
    label: 'Unterschriftsberechtigung',
    group: 'kyc',
    accountTypes: ['Organization'],
    stepName: 'SignatoryPower',
    fileTypes: [],
    decisionLabel: 'Die Einzel-unterschriftsberechtigung wird:',
    rejectionReasons: ['Document is too old', 'Dokument ist zu alt', 'Person im HR-Auszug nicht eingetragen'],
    checkItems: [
      {
        id: 'signatoryPerson',
        label: '"{firstname} {surname}" ist Einzelunterschriftsberechtigt gemäss Handelsregisterauszug',
      },
      {
        id: 'commercialRegister',
        label: 'Handelsregisterauszug',
        type: 'fileLink',
        fileType: 'CommercialRegister',
      },
      {
        id: 'signerCount',
        label: 'Anzahl Personen welche unterschrieben haben',
        type: 'select',
        options: ['0', '1', '2'],
      },
      {
        id: 'singleSignatory',
        label: 'Die Person welche unterschrieben hat, ist gemäss Handelsregisterauszug Einzelunterschriftsberechtigt',
        type: 'conditional',
        condition: (checks) => checks['signerCount'] === '1',
      },
      {
        id: 'firstSignatory',
        label: 'Die erste Person welche unterschrieben hat, ist gemäss Handelsregisterauszug Unterschriftsberechtigt',
        type: 'conditional',
        condition: (checks) => checks['signerCount'] === '2',
      },
      {
        id: 'secondSignatory',
        label: 'Die zweite Person welche unterschrieben hat, ist gemäss Handelsregisterauszug Unterschriftsberechtigt',
        type: 'conditional',
        condition: (checks) => checks['signerCount'] === '2',
      },
    ],
  },
  {
    key: 'authority',
    label: 'Vollmacht',
    group: 'kyc',
    accountTypes: ['Organization'],
    stepName: 'Authority',
    fileTypes: ['Authority'],
    decisionLabel: 'Die Vollmacht wird:',
    rejectionReasons: ['Document is too old', 'Dokument ist zu alt', 'Keine Vollmacht hochgeladen'],
    checkItems: [
      {
        id: 'authorityName',
        label: 'Die Vollmacht lautet auf den Namen "{organization.name}"',
      },
      {
        id: 'docAge',
        label: 'Das Dokument ist weniger als 3 Monate alt',
      },
      {
        id: 'authorityRecipient',
        label: 'Die Vollmacht wird an "{firstname} {surname}" ausgestellt',
      },
      {
        id: 'signerCount',
        label: 'Anzahl Personen welche die Vollmacht unterschrieben haben',
        type: 'select',
        options: ['0', '1', '2'],
      },
      {
        id: 'commercialRegister',
        label: 'Handelsregisterauszug',
        type: 'fileLink',
        fileType: 'CommercialRegister',
      },
      {
        id: 'singleSignatory',
        label: 'Die Person welche unterschrieben hat, ist gemäss Handelsregisterauszug Einzelunterschriftsberechtigt',
        type: 'conditional',
        condition: (checks) => checks['signerCount'] === '1',
      },
      {
        id: 'firstSignatory',
        label: 'Die erste Person welche unterschrieben hat, ist gemäss Handelsregisterauszug Unterschriftsberechtigt',
        type: 'conditional',
        condition: (checks) => checks['signerCount'] === '2',
      },
      {
        id: 'secondSignatory',
        label: 'Die zweite Person welche unterschrieben hat, ist gemäss Handelsregisterauszug Unterschriftsberechtigt',
        type: 'conditional',
        condition: (checks) => checks['signerCount'] === '2',
      },
    ],
  },
  {
    key: 'operationalActivity',
    label: 'Operational Activity',
    group: 'kyc',
    accountTypes: ['Organization'],
    stepName: 'OperationalActivity',
    fileTypes: [],
    showResult: true,
    decisionLabel: 'Entscheid:',
    rejectionReasons: [],
    checkItems: [
      {
        id: 'aktennotiz',
        label: 'Aktennotiz erstellen',
        type: 'link',
        href: '/kyc/log?userDataId={id}&eventDate={today}',
      },
    ],
  },
  {
    key: 'beneficialOwner',
    label: 'Beneficial Owner',
    group: 'kyc',
    accountTypes: ['Organization'],
    stepName: 'BeneficialOwner',
    fileTypes: ['CommercialRegister', 'StockRegister'],
    showResult: true,
    decisionLabel: 'Entscheid:',
    rejectionReasons: [],
    checkItems: [],
  },
  {
    // the tax self-certification (CARF); the submitted data show above the checks (TaxResidenceResult)
    key: 'taxResidence',
    label: 'Steuerlicher Wohnsitz',
    group: 'kyc',
    // shown for every account whose data hold the step, independent of the API's switch for customers
    onlyWithStep: true,
    // the API can send several self-certifications of one account to review (a changed date of birth sends every
    // completed attempt that declares another one)
    stepFromUrl: true,
    stepName: 'TaxResidence',
    fileTypes: [],
    showResult: false,
    // the API takes only the status and a comment for this step; the stored self-certification is never edited
    readOnlyResult: true,
    decisionLabel: 'Die Selbstauskunft wird:',
    // a rejection sends the code of its reason as the comment, which the API mails the customer translated
    rejectionReasons: Object.values(TaxResidenceRejectReason).map((value) => ({
      value,
      label: TaxResidenceRejectReasonLabels[value],
    })),
    reasonRequired: true,
    declaredAccountType: (step) => declaredAccountType(step?.result),
    checkItems: [
      { id: 'infoUserDataId', label: 'UserDataId', value: '{id}', type: 'info' },
      { id: 'infoName', label: 'Name', value: '{firstname} {surname}', type: 'info' },
      {
        id: 'infoAddress',
        label: 'Adresse',
        value: '{street} {houseNumber}, {zip} {location}, {country}',
        type: 'info',
      },
      { id: 'infoDeclaredAccountType', label: 'Kontotyp bei Abgabe', value: '{declaredAccountType}', type: 'info' },
      { id: 'infoAccountType', label: 'Aktueller Kontotyp', value: '{accountType}', type: 'info' },
      { id: 'infoVerifiedCountry', label: 'Verifiziertes Land', value: '{verifiedCountry}', type: 'info' },
      { id: 'infoBirthday', label: 'Geburtsdatum', value: '{birthday}', type: 'info' },
      {
        id: 'residenceCountryDeclared',
        label: 'Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben',
      },
      {
        id: 'verifiedCountryDeclared',
        label: 'Das bei der Identifikation verifizierte Land ist als steuerlicher Wohnsitz angegeben',
        visibleCondition: (userData, declared) => !isEntityDeclaration(userData, declared),
      },
      {
        id: 'birthdayMatches',
        label: 'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein',
        visibleCondition: (userData, declared) => !isEntityDeclaration(userData, declared),
      },
      { id: 'tinPlausible', label: 'Die angegebenen TINs sind plausibel' },
      {
        id: 'classificationPlausible',
        label: 'Die Klassifikation (und das Kriterium) der Organisation ist plausibel',
        visibleCondition: isEntityDeclaration,
      },
      {
        id: 'controllingPersonsComplete',
        label: 'Eine passive Organisation nennt alle beherrschenden Personen mit Rollen und steuerlichen Wohnsitzen',
        visibleCondition: isEntityDeclaration,
      },
    ],
  },
  {
    key: 'financialData',
    label: 'Financial Data',
    group: 'kyc',
    stepName: 'FinancialData',
    fileTypes: [],
    showResult: true,
    decisionLabel: 'Entscheid:',
    rejectionReasons: [],
    checkItems: [],
  },
  {
    key: 'statutes',
    label: 'Statuten',
    group: 'kyc',
    accountTypes: ['Organization'],
    stepName: 'Statutes',
    fileTypes: ['Statutes'],
    showResult: false,
    decisionLabel: 'Die Statuten werden:',
    rejectionReasons: ['Document is too old', 'Dokument ist zu alt', 'Falsches Dokument'],
    checkItems: [],
  },
  {
    key: 'realUnitRegistration',
    label: 'RealUnit',
    group: 'kyc',
    stepName: 'RealUnitRegistration',
    fileTypes: [],
    showResult: true,
    decisionLabel: 'Entscheid:',
    rejectionReasons: [],
    checkItems: [],
  },
  {
    key: 'freigabe',
    label: 'Freigabe',
    group: 'kyc',
    stepName: 'DfxApproval',
    fileTypes: [],
    checkItems: [],
    showResult: false,
    decisionLabel: 'Finaler Entscheid:',
    rejectionReasons: [],
  },
];
