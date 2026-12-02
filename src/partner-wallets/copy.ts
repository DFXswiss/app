import type { ChartLabels, Granularity, Language, Period } from './types';

export interface DashboardCopy {
  title: string;
  theme: string;
  themeLight: string;
  themeDark: string;
  language: string;
  currency: string;
  period: string;
  granularity: string;
  approximate: string;
  demoRate: string;
  ecbRate: string;
  ratePending: string;
  rateError: string;
  from: string;
  periods: Record<Period, string>;
  granularities: Record<Granularity, string>;
  totalVolume: string;
  transactions: string;
  activeUsers: string;
  averageVolume: string;
  newUsers: string;
  assets: string;
  fiat: string;
  blockchains: string;
  paymentMethods: string;
  referral: string;
  referralVolume: string;
  referralEarned: string;
  referralPaid: string;
  referralOpen: string;
  paidCaption: string;
  openCaption: string;
  loading: string;
  empty: string;
  dataError: string;
  retry: string;
  withheld: string;
  unavailable: string;
  withheldNote: string;
  noRows: string;
  chart: ChartLabels;
  rowLabels: Record<string, string>;
}

export const LOCALES: Record<Language, string> = {
  de: 'de-CH',
  en: 'en-US',
  fr: 'fr-FR',
  it: 'it-IT',
};

export const COPY: Record<Language, DashboardCopy> = {
  de: {
    title: 'Non-Custodial Partnerprogramm',
    theme: 'Darstellung',
    themeLight: 'Hell',
    themeDark: 'Dunkel',
    language: 'Sprache',
    currency: 'Währung',
    period: 'Zeitraum',
    granularity: 'Gruppierung',
    approximate: 'Ungefähre Anzeige',
    demoRate: 'Demokurs',
    ecbRate: 'EZB-Referenzkurs',
    ratePending: 'Referenzkurs wird geladen · Anzeige vorerst in CHF',
    rateError: 'Referenzkurs nicht verfügbar · CHF-Fallback aktiv',
    from: 'vom',
    periods: { 30: '30 Tage', 90: '90 Tage', 365: '365 Tage' },
    granularities: { day: 'Tag', week: 'Woche', month: 'Monat' },
    totalVolume: 'Gesamtvolumen',
    transactions: 'Transaktionen',
    activeUsers: 'Aktive Nutzer',
    averageVolume: 'Ø Transaktionsvolumen',
    newUsers: 'Neue Nutzer',
    assets: 'Volumen je Kryptowährung',
    fiat: 'Fiat-Währungen',
    blockchains: 'Blockchains',
    paymentMethods: 'Zahlungswege',
    referral: 'Referral',
    referralVolume: 'Partner-Referral-Volumen',
    referralEarned: 'Verdiente Partnergutschrift',
    referralPaid: 'Ausgezahlte Gutschrift',
    referralOpen: 'Offene Gutschrift',
    paidCaption: 'Persönlich und Partner',
    openCaption: 'Kontoweit',
    loading: 'Partnerstatistik wird geladen …',
    empty: 'Für diesen Zeitraum sind keine Daten vorhanden.',
    dataError: 'Die Partnerstatistik konnte nicht geladen werden.',
    retry: 'Wiederholen',
    withheld: 'Zurückgehalten',
    unavailable: 'Nicht verfügbar',
    withheldNote: 'Nicht verfügbare Werte werden zurückgehalten.',
    noRows: 'Keine Daten.',
    chart: {
      metric: 'Kennzahl',
      volume: 'Volumen',
      transactions: 'Transaktionen',
      volumeTitle: 'Volumenverlauf',
      transactionsTitle: 'Transaktionsverlauf',
      showTable: 'Als Tabelle anzeigen',
      hideTable: 'Tabelle ausblenden',
      unavailable: 'Nicht verfügbar',
      noData: 'Keine Daten im gewählten Zeitraum.',
      visibilityThreshold: 'Sichtbarkeitsschwelle',
      date: 'Datum',
      buy: 'Kauf',
      sell: 'Verkauf',
      swap: 'Swap',
      total: 'Gesamt',
    },
    rowLabels: {
      Bank: 'Banküberweisung',
      OnChain: 'On-Chain',
      Card: 'Karte',
      'bank-transfer': 'Banküberweisung',
      'on-chain': 'On-Chain',
      card: 'Karte',
    },
  },
  en: {
    title: 'Non-Custodial Partner Program',
    theme: 'Appearance',
    themeLight: 'Light',
    themeDark: 'Dark',
    language: 'Language',
    currency: 'Currency',
    period: 'Period',
    granularity: 'Grouping',
    approximate: 'Approximate display',
    demoRate: 'Demo rate',
    ecbRate: 'ECB reference rate',
    ratePending: 'Loading reference rate · temporarily showing CHF',
    rateError: 'Reference rate unavailable · CHF fallback active',
    from: 'from',
    periods: { 30: '30 days', 90: '90 days', 365: '365 days' },
    granularities: { day: 'Day', week: 'Week', month: 'Month' },
    totalVolume: 'Total volume',
    transactions: 'Transactions',
    activeUsers: 'Active users',
    averageVolume: 'Average transaction volume',
    newUsers: 'New users',
    assets: 'Volume by cryptocurrency',
    fiat: 'Fiat currencies',
    blockchains: 'Blockchains',
    paymentMethods: 'Payment methods',
    referral: 'Referral',
    referralVolume: 'Partner referral volume',
    referralEarned: 'Earned partner credit',
    referralPaid: 'Paid credit',
    referralOpen: 'Open credit',
    paidCaption: 'Personal and partner',
    openCaption: 'Account-wide',
    loading: 'Loading partner statistics …',
    empty: 'No data is available for this period.',
    dataError: 'The partner statistics could not be loaded.',
    retry: 'Try again',
    withheld: 'Withheld',
    unavailable: 'Unavailable',
    withheldNote: 'Unavailable values are withheld.',
    noRows: 'No data.',
    chart: {
      metric: 'Count',
      volume: 'Volume',
      transactions: 'Transactions',
      volumeTitle: 'Volume over time',
      transactionsTitle: 'Transaction history',
      showTable: 'Show as table',
      hideTable: 'Hide table',
      unavailable: 'Unavailable',
      noData: 'No data in the selected period.',
      visibilityThreshold: 'Visibility threshold',
      date: 'Date',
      buy: 'Buy',
      sell: 'Sell',
      swap: 'Swap',
      total: 'Total',
    },
    rowLabels: {
      Bank: 'Bank transfer',
      OnChain: 'On-chain',
      Card: 'Card',
      'bank-transfer': 'Bank transfer',
      'on-chain': 'On-chain',
      card: 'Card',
    },
  },
  fr: {
    title: 'Programme partenaire non dépositaire',
    theme: 'Affichage',
    themeLight: 'Clair',
    themeDark: 'Sombre',
    language: 'Langue',
    currency: 'Devise',
    period: 'Période',
    granularity: 'Regroupement',
    approximate: 'Affichage indicatif',
    demoRate: 'Cours de démonstration',
    ecbRate: 'taux de référence BCE',
    ratePending: 'Chargement du taux · affichage provisoire en CHF',
    rateError: 'Taux indisponible · repli sur le CHF actif',
    from: 'du',
    periods: { 30: '30 jours', 90: '90 jours', 365: '365 jours' },
    granularities: { day: 'Jour', week: 'Semaine', month: 'Mois' },
    totalVolume: 'Volume total',
    transactions: 'Opérations',
    activeUsers: 'Utilisateurs actifs',
    averageVolume: 'Volume moyen par opération',
    newUsers: 'Nouveaux utilisateurs',
    assets: 'Volume par cryptomonnaie',
    fiat: 'Monnaies fiat',
    blockchains: 'Blockchains',
    paymentMethods: 'Moyens de paiement',
    referral: 'Parrainage',
    referralVolume: 'Volume partenaire parrainé',
    referralEarned: 'Crédit partenaire acquis',
    referralPaid: 'Crédit versé',
    referralOpen: 'Crédit en attente',
    paidCaption: 'Personnel et partenaire',
    openCaption: 'Tout le compte',
    loading: 'Chargement des statistiques partenaire …',
    empty: 'Aucune donnée disponible pour cette période.',
    dataError: 'Impossible de charger les statistiques partenaire.',
    retry: 'Réessayer',
    withheld: 'Masqué',
    unavailable: 'Indisponible',
    withheldNote: 'Les valeurs indisponibles sont masquées.',
    noRows: 'Aucune donnée.',
    chart: {
      metric: 'Indicateur',
      volume: 'Volume',
      transactions: 'Opérations',
      volumeTitle: 'Évolution du volume',
      transactionsTitle: 'Évolution des opérations',
      showTable: 'Afficher en tableau',
      hideTable: 'Masquer le tableau',
      unavailable: 'Indisponible',
      noData: 'Aucune donnée sur la période sélectionnée.',
      visibilityThreshold: 'Seuil de visibilité',
      date: 'Date',
      buy: 'Achat',
      sell: 'Vente',
      swap: 'Échange',
      total: 'Total',
    },
    rowLabels: {
      Bank: 'Virement bancaire',
      OnChain: 'Sur la blockchain',
      Card: 'Carte',
      'bank-transfer': 'Virement bancaire',
      'on-chain': 'Sur la blockchain',
      card: 'Carte',
    },
  },
  it: {
    title: 'Programma partner non custodial',
    theme: 'Aspetto',
    themeLight: 'Chiaro',
    themeDark: 'Scuro',
    language: 'Lingua',
    currency: 'Valuta',
    period: 'Periodo',
    granularity: 'Raggruppamento',
    approximate: 'Visualizzazione indicativa',
    demoRate: 'Tasso demo',
    ecbRate: 'tasso di riferimento BCE',
    ratePending: 'Caricamento del tasso · visualizzazione temporanea in CHF',
    rateError: 'Tasso non disponibile · fallback CHF attivo',
    from: 'del',
    periods: { 30: '30 giorni', 90: '90 giorni', 365: '365 giorni' },
    granularities: { day: 'Giorno', week: 'Settimana', month: 'Mese' },
    totalVolume: 'Volume totale',
    transactions: 'Operazioni',
    activeUsers: 'Utenti attivi',
    averageVolume: 'Volume medio per operazione',
    newUsers: 'Nuovi utenti',
    assets: 'Volume per criptovaluta',
    fiat: 'Valute fiat',
    blockchains: 'Blockchain',
    paymentMethods: 'Metodi di pagamento',
    referral: 'Referral',
    referralVolume: 'Volume referral del partner',
    referralEarned: 'Credito partner maturato',
    referralPaid: 'Credito erogato',
    referralOpen: 'Credito da erogare',
    paidCaption: 'Personale e partner',
    openCaption: 'Intero account',
    loading: 'Caricamento delle statistiche partner …',
    empty: 'Nessun dato disponibile per questo periodo.',
    dataError: 'Impossibile caricare le statistiche partner.',
    retry: 'Riprova',
    withheld: 'Nascosto',
    unavailable: 'Non disponibile',
    withheldNote: 'I valori non disponibili vengono nascosti.',
    noRows: 'Nessun dato.',
    chart: {
      metric: 'Metrica',
      volume: 'Volume',
      transactions: 'Operazioni',
      volumeTitle: 'Andamento del volume',
      transactionsTitle: 'Andamento delle operazioni',
      showTable: 'Mostra come tabella',
      hideTable: 'Nascondi tabella',
      unavailable: 'Non disponibile',
      noData: 'Nessun dato nel periodo selezionato.',
      visibilityThreshold: 'Soglia di visibilità',
      date: 'Data',
      buy: 'Acquisto',
      sell: 'Vendita',
      swap: 'Scambio',
      total: 'Totale',
    },
    rowLabels: {
      Bank: 'Bonifico bancario',
      OnChain: 'Su blockchain',
      Card: 'Carta',
      'bank-transfer': 'Bonifico bancario',
      'on-chain': 'Su blockchain',
      card: 'Carta',
    },
  },
};
