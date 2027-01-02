import { DfxContextProvider, PaymentRoutesContextProvider, SupportChatContextProvider } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import type { DataRouter as Router } from 'react-router-dom';
import {
  Children,
  ComponentType,
  PropsWithChildren,
  ReactNode,
  Suspense,
  isValidElement,
  lazy,
  useRef,
  type JSX,
} from 'react';
import { LoaderFunctionArgs, Outlet, RouteObject, RouterProvider, redirect } from 'react-router-dom';
import { DeletedAddressGate } from './components/deleted-address-notice';
import PasskeyConfirmHost from './components/home/wallet/passkey-confirm-host';
import { Feature, FeatureFlags } from './config/feature-flags';
import { HardwareKeyGate } from './components/hardware-key/hardware-key-gate';
import { ADMIN_HARDWARE_KEY_PROOF_ROLES, HARDWARE_KEY_APPROVE_ROUTE } from './util/hardware-key-session';
import { LanguageGate } from './components/language-gate';
import { LayoutWrapper } from './components/layout-wrapper';
import { RealunitWorkspace } from './components/realunit/workspace';
import RootRoute from './components/root-route';
import { AppHandlingContextProvider, AppParams, CloseMessageData } from './contexts/app-handling.context';
import { BalanceContextProvider } from './contexts/balance.context';
import { OrderUIContextProvider } from './contexts/order-ui.context';
import PaymentLinkPosContext from './contexts/payment-link-pos.context';
import { PaymentLinkProvider } from './contexts/payment-link.context';
import { RealunitContextProvider } from './contexts/realunit.context';
import { SessionUserProvider } from './contexts/session-user.context';
import { SettingsContextProvider } from './contexts/settings.context';
import { WalletContextProvider } from './contexts/wallet.context';
import { WindowContextProvider } from './contexts/window.context';
import ErrorScreen from './screens/error.screen';
import HomeScreen from './screens/home.screen';
import { setupLanguages } from './translations';

type ScreenImport = () => Promise<{ default: ComponentType }>;

// Every lazily loaded screen, so a test can check that each import resolves to a component.
export const lazyScreenImports: ScreenImport[] = [];

function lazyScreen(load: ScreenImport) {
  lazyScreenImports.push(load);
  return lazy(load);
}

const SellScreen = lazyScreen(() => import('./screens/sell.screen'));
const SwapScreen = lazyScreen(() => import('./screens/swap.screen'));
const AccountScreen = lazyScreen(() => import('./screens/account.screen'));
const SettingsScreen = lazyScreen(() => import('./screens/settings.screen'));
const StaffKycRequiredScreen = lazyScreen(() => import('./screens/staff-kyc-required.screen'));
const BuyFailureScreen = lazyScreen(() => import('./screens/buy-failure.screen'));
const BuyInfoScreen = lazyScreen(() => import('./screens/buy-info.screen'));
const BuySuccessScreen = lazyScreen(() => import('./screens/buy-success.screen'));
const BuyScreen = lazyScreen(() => import('./screens/buy.screen'));
const KycRedirectScreen = lazyScreen(() => import('./screens/kyc-redirect.screen'));
const KycFileScreen = lazyScreen(() => import('./screens/kyc-file.screen'));
const DownloadScreen = lazyScreen(() => import('./screens/download.screen'));
const KycScreen = lazyScreen(() => import('./screens/kyc.screen'));
const KycLogScreen = lazyScreen(() => import('./screens/kyc-log.screen'));
const LinkScreen = lazyScreen(() => import('./screens/link.screen'));
const PaymentRoutesScreen = lazyScreen(() => import('./screens/payment-routes.screen'));
const PaymentLinkScreen = lazyScreen(() => import('./screens/payment-link.screen'));
const PaymentLinkPosScreen = lazyScreen(() => import('./screens/payment-link-pos.screen'));
const PaymentLinkAssignScreen = lazyScreen(() => import('./screens/payment-link-assign.screen'));
const PaymentLinkResultScreen = lazyScreen(() => import('./screens/payment-link-result.screen'));
const InvoiceScreen = lazyScreen(() => import('./screens/invoice.screen'));
const SellInfoScreen = lazyScreen(() => import('./screens/sell-info.screen'));
const SupportIssueScreen = lazyScreen(() => import('./screens/support-issue.screen'));
const SupportTicketsScreen = lazyScreen(() => import('./screens/support-tickets.screen'));
const SupportScreen = lazyScreen(() => import('./screens/support.screen'));
const ChatScreen = lazyScreen(() => import('./screens/chat.screen'));
const TfaScreen = lazyScreen(() => import('./screens/tfa.screen'));
const TransactionScreen = lazyScreen(() => import('./screens/transaction.screen'));
const AccountMergeScreen = lazyScreen(() => import('./screens/account-merge.screen'));
const MailLoginScreen = lazyScreen(() => import('./screens/mail-login.screen'));
const SepaScreen = lazyScreen(() => import('./screens/sepa.screen'));
const SepaManualScreen = lazyScreen(() => import('./screens/sepa-manual.screen'));
const StickersScreen = lazyScreen(() => import('./screens/stickers.screen'));
const BlockchainTransactionScreen = lazyScreen(() => import('./screens/blockchain-tx.screen'));
const EditMailScreen = lazyScreen(() => import('./screens/edit-mail.screen'));
const SafeScreen = lazyScreen(() => import('./screens/safe.screen'));
const ComplianceScreen = lazyScreen(() => import('./screens/compliance.screen'));
const ComplianceUserScreen = lazyScreen(() => import('./screens/compliance-user.screen'));
const ComplianceBankTxScreen = lazyScreen(() => import('./screens/compliance-bank-tx.screen'));
const ComplianceBankTxUnassignedScreen = lazyScreen(() => import('./screens/compliance-bank-tx-unassigned.screen'));
const ComplianceBankTxRecallScreen = lazyScreen(() => import('./screens/compliance-bank-tx-recall.screen'));
const ComplianceBankTxReturnScreen = lazyScreen(() => import('./screens/compliance-bank-tx-return.screen'));
const ComplianceKycFilesScreen = lazyScreen(() => import('./screens/compliance-kyc-files.screen'));
const ComplianceKycFilesDetailsScreen = lazyScreen(() => import('./screens/compliance-kyc-files-details.screen'));
const ComplianceKycStatsScreen = lazyScreen(() => import('./screens/compliance-kyc-stats.screen'));
const ComplianceTransactionListScreen = lazyScreen(() => import('./screens/compliance-transaction-list.screen'));
const ComplianceKycStepScreen = lazyScreen(() => import('./screens/compliance-kyc-step.screen'));
const ComplianceSupportIssueScreen = lazyScreen(() => import('./screens/compliance-support-issue.screen'));
const ComplianceRecommendationGraphScreen = lazyScreen(
  () => import('./screens/compliance-recommendation-graph.screen'),
);
const ComplianceScorechainScreen = lazyScreen(() => import('./screens/compliance-scorechain.screen'));
const ComplianceCustodyOrdersScreen = lazyScreen(() => import('./screens/compliance-custody-orders.screen'));
const ComplianceMrosListScreen = lazyScreen(() => import('./screens/compliance-mros-list.screen'));
const ComplianceMrosCreateScreen = lazyScreen(() => import('./screens/compliance-mros-create.screen'));
const ComplianceMrosDetailScreen = lazyScreen(() => import('./screens/compliance-mros-detail.screen'));
const ComplianceRecallListScreen = lazyScreen(() => import('./screens/compliance-recall-list.screen'));
const ComplianceChargebackListScreen = lazyScreen(() => import('./screens/compliance-chargeback-list.screen'));
const CompliancePendingMergesScreen = lazyScreen(() => import('./screens/compliance-pending-merges.screen'));
const ComplianceReviewScreen = lazyScreen(() => import('./screens/compliance-review.screen'));
const ComplianceCallQueuesScreen = lazyScreen(() => import('./screens/compliance-call-queues.screen'));
const ComplianceCallQueueScreen = lazyScreen(() => import('./screens/compliance-call-queue.screen'));
const ComplianceCallQueueDetailScreen = lazyScreen(() => import('./screens/compliance-call-queue-detail.screen'));
const ComplianceNotFoundScreen = lazyScreen(() => import('./screens/compliance-not-found.screen'));
const SupportDashboardOverviewScreen = lazyScreen(() => import('./screens/support-dashboard-overview.screen'));
const SupportDashboardScreen = lazyScreen(() => import('./screens/support-dashboard.screen'));
const SupportDashboardIssueScreen = lazyScreen(() => import('./screens/support-dashboard-issue.screen'));
const SupportDashboardCreateScreen = lazyScreen(() => import('./screens/support-dashboard-create.screen'));
const SupportDebugScreen = lazyScreen(() => import('./screens/support-debug.screen'));
const NotesScreen = lazyScreen(() => import('./screens/notes.screen'));
const TemplatesScreen = lazyScreen(() => import('./screens/support-templates.screen'));
const RealunitScreen = lazyScreen(() => import('./screens/realunit.screen'));
const RealunitTreasuryScreen = lazyScreen(() => import('./screens/realunit-treasury.screen'));
const RealunitInsightsScreen = lazyScreen(() => import('./screens/realunit-insights.screen'));
const RealunitHoldersScreen = lazyScreen(() => import('./screens/realunit-holders.screen'));
const RealunitQuotesScreen = lazyScreen(() => import('./screens/realunit-quotes.screen'));
const RealunitTransactionsScreen = lazyScreen(() => import('./screens/realunit-transactions.screen'));
const RealunitQuoteDetailScreen = lazyScreen(() => import('./screens/realunit-quote-detail.screen'));
const RealunitTransactionDetailScreen = lazyScreen(() => import('./screens/realunit-transaction-detail.screen'));
const RealunitUserScreen = lazyScreen(() => import('./screens/realunit-user.screen'));
const RealunitSupportScreen = lazyScreen(() => import('./screens/realunit-support.screen'));
const RealunitSupportIssueScreen = lazyScreen(() => import('./screens/realunit-support-issue.screen'));
const RealunitComplianceScreen = lazyScreen(() => import('./screens/realunit-compliance.screen'));
const RealunitComplianceUserScreen = lazyScreen(() => import('./screens/realunit-compliance-user.screen'));
const RealunitReferralScreen = lazyScreen(() => import('./screens/realunit-referral.screen'));
const RealunitPromoScreen = lazyScreen(() => import('./screens/realunit-promo.screen'));
const RealunitReferralDetailScreen = lazyScreen(() => import('./screens/realunit-referral-detail.screen'));
const PersonalIbanScreen = lazyScreen(() => import('./screens/personal-iban.screen'));
const FiatBalanceScreen = lazyScreen(() => import('./screens/fiat-balance.screen'));
const BuyCryptoUpdateScreen = lazyScreen(() => import('./screens/buy-crypto-update.screen'));
const DashboardScreen = lazyScreen(() => import('./screens/dashboard.screen'));
const DashboardFinancialScreen = lazyScreen(() => import('./screens/dashboard-financial.screen'));
const DashboardFinancialOverviewScreen = lazyScreen(() => import('./screens/dashboard-financial-overview.screen'));
const DashboardFinancialHistoryScreen = lazyScreen(() => import('./screens/dashboard-financial-history.screen'));
const DashboardFinancialLiveScreen = lazyScreen(() => import('./screens/dashboard-financial-live.screen'));
const DashboardFinancialExpensesScreen = lazyScreen(() => import('./screens/dashboard-financial-expenses.screen'));
const DashboardFinancialLiquidityScreen = lazyScreen(() => import('./screens/dashboard-financial-liquidity.screen'));
const DashboardFinancialLogValidityScreen = lazyScreen(
  () => import('./screens/dashboard-financial-log-validity.screen'),
);
const DashboardFinancialKundengelderScreen = lazyScreen(
  () => import('./screens/dashboard-financial-kundengelder.screen'),
);
const DashboardFinancialKundengelderLinesScreen = lazyScreen(() =>
  import('./screens/dashboard-financial-kundengelder.screen').then((module) => ({
    default: module.DashboardFinancialKundengelderLinesScreen,
  })),
);
const SitemapScreen = lazyScreen(() => import('./screens/sitemap.screen'));
const PartnerOnboardingFeeScreen = lazyScreen(() => import('./screens/partner-onboarding-fee.screen'));
const HardwareKeyScreen = lazyScreen(() => import('./screens/hardware-key.screen'));
const HardwareKeyAddScreen = lazyScreen(() => import('./screens/hardware-key-add.screen'));
const HardwareKeyApproveScreen = lazyScreen(() => import('./screens/hardware-key-approve.screen'));
const AdminHardwareKeysScreen = lazyScreen(() => import('./screens/admin-hardware-keys.screen'));
const HardwareWalletScreen = lazyScreen(() => import('./screens/hardware-wallet.screen'));
const WalletPartnerDashboardScreen = lazyScreen(() => import('./screens/wallet-partner-dashboard.screen'));

setupLanguages();

export const Routes = [
  {
    path: '/',
    element: (
      <LayoutWrapper>
        <Outlet />
      </LayoutWrapper>
    ),
    errorElement: (
      <LayoutWrapper>
        <ErrorScreen />
      </LayoutWrapper>
    ),
    children: [
      {
        index: true,
        element: <RootRoute />,
      },
      {
        path: 'account',
        element: withSuspense(<AccountScreen />),
      },
      {
        path: 'account/mail',
        element: withSuspense(<EditMailScreen />),
      },
      {
        path: 'settings',
        element: withSuspense(<SettingsScreen />),
      },
      {
        path: 'login',
        element: <HomeScreen />,
      },
      {
        path: 'login/mail',
        element: <HomeScreen />,
      },
      {
        path: 'login/wallet',
        element: <HomeScreen />,
      },
      {
        path: 'login/passkey',
        element: <HomeScreen />,
      },
      {
        path: 'login/key-pair',
        element: <HomeScreen />,
      },
      {
        path: 'wallet',
        element: <HomeScreen />,
      },
      // Passkey wallet pages (passkey-wallet-routes.ts); HomeScreen keeps the unlocked desk across them.
      {
        path: 'wallet/receive',
        element: <HomeScreen />,
      },
      {
        path: 'wallet/receive/address',
        element: <HomeScreen />,
      },
      {
        // The selections behind Receive and Send of the glass design. With the switch `walletGlassDesign` off they answer
        // like an unknown path.
        path: 'wallet/receive/choice',
        loader: () => featureRoute('walletGlassDesign'),
        element: <HomeScreen />,
      },
      {
        // The entries of the settings that are pages in the glass design, behind the same switch.
        path: 'wallet/wallets',
        loader: () => featureRoute('walletGlassDesign'),
        element: <HomeScreen />,
      },
      {
        path: 'wallet/words',
        loader: () => featureRoute('walletGlassDesign'),
        element: <HomeScreen />,
      },
      {
        path: 'wallet/other-app',
        loader: () => featureRoute('walletGlassDesign'),
        element: <HomeScreen />,
      },
      {
        path: 'wallet/block-passkey',
        loader: () => featureRoute('walletGlassDesign'),
        element: <HomeScreen />,
      },
      {
        path: 'wallet/buy',
        element: <HomeScreen />,
      },
      {
        path: 'wallet/send',
        element: <HomeScreen />,
      },
      {
        path: 'wallet/send/address',
        element: <HomeScreen />,
      },
      {
        path: 'wallet/send/choice',
        loader: () => featureRoute('walletGlassDesign'),
        element: <HomeScreen />,
      },
      {
        path: 'wallet/sell',
        element: <HomeScreen />,
      },
      {
        // The contact book of the wallet, in both designs. The app has no switch for it: the wallet follows wallet-api's
        // `features.contactEvents` and leads to its home while wallet-api does not offer it.
        path: 'wallet/contacts',
        element: <HomeScreen />,
      },
      {
        // The swap through DFX. wallet-api alone says whether it exists (feature `dfxSwap`): without a pair the page
        // leads to /wallet (passkey-desk.tsx).
        path: 'wallet/swap',
        element: <HomeScreen />,
      },
      {
        // DFX Ultra. With the switch `ultra` off it answers like an unknown path.
        path: 'wallet/ultra',
        loader: () => featureRoute('ultra'),
        element: <HomeScreen />,
      },
      {
        // The direct entry for a new wallet (with or without ?invite=): the welcome step at once, no passkey prompt
        // before Create wallet. With the switch `walletNewEntry` off it answers like an unknown path.
        path: 'wallet/new',
        loader: () => featureRoute('walletNewEntry'),
        element: <HomeScreen />,
      },
      {
        // The DFX referral link and invitations inside the wallet. With the switch `walletReferral` off it answers like an
        // unknown path.
        path: 'wallet/referral',
        loader: () => featureRoute('walletReferral'),
        element: <HomeScreen />,
      },
      {
        // Support tickets of the wallet's DFX account. With the switch `walletSupport` off they answer like an
        // unknown path.
        path: 'wallet/support',
        loader: () => featureRoute('walletSupport'),
        element: <HomeScreen />,
      },
      {
        path: 'wallet/support/new',
        loader: () => featureRoute('walletSupport'),
        element: <HomeScreen />,
      },
      {
        path: 'wallet/support/ticket',
        loader: () => featureRoute('walletSupport'),
        element: <HomeScreen />,
      },
      {
        // Identity verification inside the wallet (the app's KYC flow framed by the wallet). With the switch
        // `walletKyc` off it answers like an unknown path.
        path: 'wallet/kyc',
        loader: () => featureRoute('walletKyc'),
        element: <HomeScreen />,
      },
      {
        // One passkey wallet history entry. HomeScreen keeps the unlock flow on this URL after a reload.
        path: 'wallet/tx/:txid',
        element: <HomeScreen />,
      },
      {
        // Price, chart and position of one asset of the passkey wallet, on the same screen for the same reason.
        path: 'wallet/asset/:asset',
        element: <HomeScreen />,
      },
      {
        // Ledger, Trezor and BitBox02 accounts of the wallet (switch hardwareWallets).
        path: 'wallet/hardware',
        loader: () => featureRoute('hardwareWallets'),
        element: withSuspense(<HardwareWalletScreen />),
      },
      {
        // Orders of the EUR and CHF balances of the passkey wallet (WALLET_FIAT_BALANCE), a wallet page with its own
        // screen. The app has no switch for it: the DFX API decides with its own switch and refuses its fiat balance
        // routes while that is off, which the page shows as not available.
        path: 'wallet/fiat-balance',
        element: withSuspense(<FiatBalanceScreen />),
      },
      {
        path: 'connect',
        element: <HomeScreen />,
      },
      {
        path: 'mail-login',
        element: withSuspense(<MailLoginScreen />),
      },
      {
        path: 'buy',
        element: withSuspense(<BuyScreen />),
      },
      {
        path: 'buy/info',
        element: withSuspense(<BuyInfoScreen />),
      },
      {
        path: 'buy/success',
        element: withSuspense(<BuySuccessScreen />),
      },
      {
        path: 'buy/failure',
        element: withSuspense(<BuyFailureScreen />),
      },
      {
        path: 'buy/personal-iban',
        element: withSuspense(<PersonalIbanScreen />),
      },
      {
        path: 'sell',
        element: withSuspense(<SellScreen />),
      },
      {
        path: 'sell/info',
        element: withSuspense(<SellInfoScreen />),
      },
      {
        path: 'swap',
        element: withSuspense(<SwapScreen />),
      },
      {
        path: 'routes',
        element: withSuspense(
          <PaymentRoutesContextProvider>
            <PaymentRoutesScreen />
          </PaymentRoutesContextProvider>,
        ),
      },
      {
        path: 'pl/pos',
        element: withSuspense(
          <PaymentLinkPosContext>
            <PaymentLinkPosScreen />
          </PaymentLinkPosContext>,
        ),
      },
      {
        path: 'pl',
        element: withSuspense(
          <PaymentLinkProvider>
            <Outlet />
          </PaymentLinkProvider>,
        ),
        children: [
          {
            index: true,
            element: <PaymentLinkScreen />,
          },
          {
            path: 'assign',
            element: <PaymentLinkAssignScreen />,
          },
        ],
      },
      {
        path: 'pl/result',
        element: withSuspense(<PaymentLinkResultScreen />),
      },
      {
        path: 'payment-link',
        loader: ({ request }: LoaderFunctionArgs) => {
          const url = new URL(request.url);
          return redirect(`/pl${url.search}`);
        },
      },
      {
        path: 'invoice',
        element: withSuspense(<InvoiceScreen />),
      },
      {
        path: 'kyc',
        element: withSuspense(<KycScreen />),
        isKycScreen: true,
      },
      {
        path: 'kyc/redirect',
        element: withSuspense(<KycRedirectScreen />),
        isKycScreen: true,
      },
      {
        path: 'profile',
        element: withSuspense(<KycScreen />),
        isKycScreen: true,
      },
      {
        path: 'contact',
        element: withSuspense(<KycScreen />),
        isKycScreen: true,
      },
      {
        path: 'link',
        element: withSuspense(<LinkScreen />),
        isKycScreen: true,
      },
      {
        path: '2fa',
        element: withSuspense(<TfaScreen />),
        isKycScreen: true,
      },
      {
        path: 'staff-kyc-required',
        element: withSuspense(<StaffKycRequiredScreen />),
        isKycScreen: true,
      },
      {
        path: 'file/download',
        element: withHardwareKey(<DownloadScreen />),
      },
      {
        path: 'file/:id',
        element: withSuspense(<KycFileScreen />),
      },
      {
        path: 'kyc/log',
        element: withHardwareKey(<KycLogScreen />),
      },
      {
        path: 'buyCrypto/update',
        element: withHardwareKey(<BuyCryptoUpdateScreen />),
      },
      {
        path: 'tx',
        element: withSuspense(<TransactionScreen />),
      },
      {
        path: 'tx/:id/:secret/assign',
        element: withSuspense(<TransactionScreen />),
      },
      {
        path: 'tx/:id/:secret/refund',
        element: withSuspense(<TransactionScreen />),
      },
      {
        path: 'tx/:id/assign',
        element: withSuspense(<TransactionScreen />),
      },
      {
        path: 'tx/:id/refund',
        element: withSuspense(<TransactionScreen />),
      },
      {
        path: 'tx/:id/:secret',
        element: withSuspense(<TransactionScreen />),
      },
      {
        path: 'tx/:id',
        element: withSuspense(<TransactionScreen />),
      },
      {
        path: 'support',
        element: withSuspense(<SupportScreen />),
      },
      {
        path: 'support',
        element: (
          <SupportChatContextProvider>
            <Outlet />
          </SupportChatContextProvider>
        ),
        children: [
          {
            path: 'tickets',
            element: withSuspense(<SupportTicketsScreen />),
          },
          {
            path: 'issue',
            element: withSuspense(<SupportIssueScreen />),
          },
          {
            path: 'chat',
            element: withSuspense(<ChatScreen />),
          },
          {
            path: 'chat/:id',
            element: withSuspense(<ChatScreen />),
          },
        ],
      },
      {
        path: 'account-merge',
        element: withSuspense(<AccountMergeScreen />),
      },
      {
        path: 'sepa',
        element: withHardwareKey(<SepaScreen />),
      },
      {
        path: 'sepa/manual',
        element: withHardwareKey(<SepaManualScreen />),
      },
      {
        path: 'stickers',
        element: withSuspense(<StickersScreen />),
      },
      {
        path: 'blockchain/tx',
        element: withHardwareKey(<BlockchainTransactionScreen />),
      },
      {
        path: 'safe',
        element: withSuspense(<SafeScreen />),
      },
      {
        path: 'recommendation',
        loader: ({ request }: LoaderFunctionArgs) => {
          const url = new URL(request.url);
          return redirect(`/account${url.search}`);
        },
      },
      {
        path: 'compliance',
        element: withHardwareKey(<ComplianceScreen />),
      },
      {
        path: 'compliance/user/:id',
        element: withHardwareKey(<ComplianceUserScreen />),
      },
      {
        path: 'support/user/:id',
        element: withHardwareKey(<ComplianceUserScreen />),
      },
      {
        path: 'compliance/user/:id/kyc-step/:stepId',
        element: withHardwareKey(<ComplianceKycStepScreen />),
      },
      {
        path: 'compliance/user/:id/support-issue/:issueId',
        element: withHardwareKey(<ComplianceSupportIssueScreen />),
      },
      {
        path: 'compliance/recommendations/:id',
        element: withHardwareKey(<ComplianceRecommendationGraphScreen />),
      },
      {
        path: 'compliance/scorechain/user/:id',
        element: withHardwareKey(<ComplianceScorechainScreen />),
      },
      {
        path: 'compliance/bank-tx/unassigned',
        element: withHardwareKey(<ComplianceBankTxUnassignedScreen />),
      },
      {
        path: 'compliance/bank-tx/:id',
        element: withHardwareKey(<ComplianceBankTxScreen />),
      },
      {
        path: 'compliance/bank-tx/:id/recall',
        element: withHardwareKey(<ComplianceBankTxRecallScreen />),
      },
      {
        path: 'compliance/bank-tx/:id/return',
        element: withHardwareKey(<ComplianceBankTxReturnScreen />),
      },
      {
        path: 'compliance/kyc-files',
        element: withHardwareKey(<ComplianceKycFilesScreen />),
      },
      {
        path: 'compliance/kyc-files/details',
        element: withHardwareKey(<ComplianceKycFilesDetailsScreen />),
      },
      {
        path: 'compliance/kyc-stats',
        element: withHardwareKey(<ComplianceKycStatsScreen />),
      },
      {
        path: 'compliance/transactions',
        element: withHardwareKey(<ComplianceTransactionListScreen />),
      },
      {
        path: 'compliance/custody-orders',
        element: withHardwareKey(<ComplianceCustodyOrdersScreen />),
      },
      {
        path: 'compliance/mros',
        element: withHardwareKey(<ComplianceMrosListScreen />),
      },
      {
        path: 'compliance/mros/create',
        element: withHardwareKey(<ComplianceMrosCreateScreen />),
      },
      {
        path: 'compliance/mros/:id',
        element: withHardwareKey(<ComplianceMrosDetailScreen />),
      },
      {
        path: 'compliance/recalls',
        element: withHardwareKey(<ComplianceRecallListScreen />),
      },
      {
        path: 'compliance/pending-chargebacks',
        element: withHardwareKey(<ComplianceChargebackListScreen />),
      },
      {
        path: 'compliance/pending-merges',
        element: withHardwareKey(<CompliancePendingMergesScreen />),
      },
      {
        path: 'compliance/user/:id/kyc',
        element: withHardwareKey(<ComplianceReviewScreen />),
      },
      {
        path: 'compliance/call-queues',
        element: withHardwareKey(<ComplianceCallQueuesScreen />),
      },
      {
        path: 'compliance/call-queues/:queue',
        element: withHardwareKey(<ComplianceCallQueueScreen />),
      },
      {
        path: 'compliance/call-queues/:queue/:userDataId',
        element: withHardwareKey(<ComplianceCallQueueDetailScreen />),
      },
      // Must stay last among the compliance routes: React Router ranks static segments above a splat,
      // so this only matches paths none of the screens above claim.
      {
        path: 'compliance/*',
        element: withHardwareKey(<ComplianceNotFoundScreen />),
      },
      {
        path: 'partner/onboarding-fee',
        element: withSuspense(<PartnerOnboardingFeeScreen />),
      },
      {
        // staff sign-in with a YubiKey; whether the proof is required decides the API's switch hardwareKeyLogin
        path: 'hardware-key',
        // its element is HardwareKeyScreen, not HardwareKeyGate, so React never reuses another route's gate here
        element: withSuspense(<HardwareKeyScreen />),
      },
      {
        // a further YubiKey (a replacement after a lost one, a second key), with the pending session of the first factor
        // as well: no gate, the page asks for no proof
        path: 'hardware-key/add',
        element: withSuspense(<HardwareKeyAddScreen />),
      },
      {
        // staff approve the YubiKey they registered on the dashboard. The staff pages move there, so this page is the one
        // deliberate exception to the switch `internalPages` (switchInternalPages below): it stays reachable while they
        // are off. The key gives its gate an identity of its own. The page follows the API's status and has no role list
        // of its own; the shared gate still decides from the role claim of the token whether it asks for that status, and
        // asks for the proof when the status says it is required. The page is removed later by an order of its own
        path: 'hardware-key/approve',
        element: withSuspense(
          <HardwareKeyGate key="hardware-key-approve">
            <HardwareKeyApproveScreen />
          </HardwareKeyGate>,
        ),
      },
      {
        path: 'admin/hardware-keys',
        // the API's hardware-key administration needs a proven session even while the proof is not enforced yet; the
        // key gives the gate its own identity, so React does not reuse the open gate of the route before (sitemap)
        element: withSuspense(
          <HardwareKeyGate key="admin-hardware-keys" proofFor={ADMIN_HARDWARE_KEY_PROOF_ROLES}>
            <AdminHardwareKeysScreen />
          </HardwareKeyGate>,
        ),
      },
      {
        path: 'partner-dashboard',
        // no app switch: the statistics open only on the API's signal of the company sign-in, and without it the screen
        // answers like an unknown path (src/screens/wallet-partner-dashboard.screen.tsx)
        element: withSuspense(<WalletPartnerDashboardScreen />),
      },
      {
        path: 'sitemap',
        element: withHardwareKey(<SitemapScreen />),
      },
      {
        path: 'support/dashboard',
        element: withHardwareKey(<SupportDashboardOverviewScreen />),
      },
      {
        path: 'support/dashboard/all',
        element: withHardwareKey(<SupportDashboardScreen />),
      },
      {
        path: 'support/dashboard/issue/:id',
        element: withHardwareKey(<SupportDashboardIssueScreen />),
      },
      {
        path: 'support/dashboard/create',
        element: withHardwareKey(<SupportDashboardCreateScreen />),
      },
      {
        path: 'support/debug',
        // switch debugQuery: while it is off, the path answers like an unknown one
        loader: () => featureRoute('debugQuery'),
        element: withHardwareKey(<SupportDebugScreen />),
      },
      {
        path: 'notes',
        element: withHardwareKey(<NotesScreen />),
      },
      {
        path: 'templates',
        element: withHardwareKey(<TemplatesScreen />),
      },
      {
        path: 'realunit',
        element: (
          <HardwareKeyGate>
            <RealunitContextProvider>
              <RealunitWorkspace />
            </RealunitContextProvider>
          </HardwareKeyGate>
        ),
        children: [
          {
            index: true,
            element: withSuspense(<RealunitScreen />),
          },
          {
            path: 'treasury',
            element: withSuspense(<RealunitTreasuryScreen />),
          },
          {
            path: 'insights',
            element: withSuspense(<RealunitInsightsScreen />),
          },
          {
            path: 'holders',
            element: withSuspense(<RealunitHoldersScreen />),
          },
          {
            path: 'quotes',
            element: withSuspense(<RealunitQuotesScreen />),
          },
          {
            path: 'quotes/:id',
            element: withSuspense(<RealunitQuoteDetailScreen />),
          },
          {
            path: 'transactions',
            element: withSuspense(<RealunitTransactionsScreen />),
          },
          {
            path: 'transactions/:id',
            element: withSuspense(<RealunitTransactionDetailScreen />),
          },
          {
            path: 'user/:address',
            element: withSuspense(<RealunitUserScreen />),
          },
          {
            path: 'support',
            element: withSuspense(<RealunitSupportScreen />),
          },
          {
            path: 'support/issue/:id',
            element: withSuspense(<RealunitSupportIssueScreen />),
          },
          {
            path: 'compliance',
            element: withSuspense(<RealunitComplianceScreen />),
          },
          {
            path: 'compliance/user/:id',
            element: withSuspense(<RealunitComplianceUserScreen />),
          },
          {
            path: 'promo',
            element: withSuspense(<RealunitPromoScreen />),
          },
          {
            path: 'promo/:id',
            element: withSuspense(<RealunitReferralDetailScreen />),
          },
          {
            path: 'referral',
            element: withSuspense(<RealunitReferralScreen />),
          },
          {
            path: 'referral/:id',
            element: withSuspense(<RealunitReferralDetailScreen />),
          },
        ],
      },
      {
        path: 'dashboard',
        element: (
          <HardwareKeyGate>
            <Outlet />
          </HardwareKeyGate>
        ),
        children: [
          {
            index: true,
            element: withSuspense(<DashboardScreen />),
          },
          {
            path: 'financial',
            children: [
              {
                index: true,
                element: withSuspense(<DashboardFinancialScreen />),
              },
              {
                path: 'overview',
                element: withSuspense(<DashboardFinancialOverviewScreen />),
              },
              {
                path: 'live',
                element: withSuspense(<DashboardFinancialLiveScreen />),
              },
              {
                path: 'history',
                children: [
                  {
                    index: true,
                    element: withSuspense(<DashboardFinancialHistoryScreen />),
                  },
                  {
                    path: 'expenses',
                    element: withSuspense(<DashboardFinancialExpensesScreen />),
                  },
                ],
              },
              {
                path: 'liquidity',
                element: withSuspense(<DashboardFinancialLiquidityScreen />),
              },
              {
                path: 'log-validity',
                element: withSuspense(<DashboardFinancialLogValidityScreen />),
              },
              {
                path: 'kundengelder',
                children: [
                  {
                    index: true,
                    element: withSuspense(<DashboardFinancialKundengelderScreen />),
                  },
                  {
                    path: 'lines',
                    element: withSuspense(<DashboardFinancialKundengelderLinesScreen />),
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

switchInternalPages(Routes);

export enum Service {
  BUY = 'buy',
  SELL = 'sell',
  SWAP = 'swap',
  CONNECT = 'connect',
}

export interface WidgetParams extends AppParams {
  service?: Service;
  onClose?: (data: CloseMessageData) => void;
}

interface AppProps {
  routerFactory: (routes: RouteObject[]) => Router;
  params?: WidgetParams;
}

function App({ routerFactory, params }: AppProps) {
  const routerRef = useRef<Router | undefined>(undefined);
  if (!routerRef.current) {
    routerRef.current = routerFactory(Routes);
  }
  const router = routerRef.current;

  const hasNavigatedHomeRef = useRef(false);
  if (!hasNavigatedHomeRef.current) {
    hasNavigatedHomeRef.current = true;
    const home = params?.service && `/${params.service}`;
    if (home) router.navigate(home);
  }

  return (
    <LanguageGate fallback={<SuspenseFallback />}>
      <WindowContextProvider>
        <DfxContextProvider api={{}} data={{}} includePrivateAssets={true}>
          <SessionUserProvider>
            <BalanceContextProvider>
              <OrderUIContextProvider>
                <AppHandlingContextProvider
                  isWidget={params != null}
                  service={params?.service}
                  closeCallback={params?.onClose}
                  params={params}
                  router={router}
                >
                  <SettingsContextProvider>
                    <WalletContextProvider router={router}>
                      <DeletedAddressGate router={router}>
                        {/* React Router 7 wraps every navigation in startTransition by default, which keeps the
                        previous screen visible while a lazy screen loads instead of showing its spinner;
                        false keeps the behaviour of version 6. */}
                        <RouterProvider router={router} useTransitions={false} />
                      </DeletedAddressGate>
                      {/* The password prompt of an e-mail wallet's payment confirmation, once for every screen that pays
                      with the open wallet (the wallet and /sell); it shows only while the gate asks. */}
                      <PasskeyConfirmHost />
                    </WalletContextProvider>
                  </SettingsContextProvider>
                </AppHandlingContextProvider>
              </OrderUIContextProvider>
            </BalanceContextProvider>
          </SessionUserProvider>
        </DfxContextProvider>
      </WindowContextProvider>
    </LanguageGate>
  );
}

// A route of a feature switch: while the switch is off, the route answers 404 like a path the app does not know, so
// the screen never mounts and sends no request.
export function featureRoute(feature: Feature): null {
  if (!FeatureFlags[feature]) throw new Response('Not Found', { status: 404, statusText: 'Not Found' });
  return null;
}

// The one place that ties the switch `internalPages` to the staff pages: every route with HardwareKeyGate in its
// element is covered, also one added later, so no route names the switch itself. While it is off, such a route (and
// with it its children) answers 404 before the gate, the screen or a request of either starts. While it is on, the
// route keeps exactly the loader it declares, or none: a loader of its own would make every navigation to a staff page
// wait for it. The table is adjusted in place because scripts and tests read `Routes` as a literal list.
// The one exception is HARDWARE_KEY_APPROVE_ROUTE: staff need that page to move to the dashboard.
function switchInternalPages(routes: RouteObject[]): void {
  for (const route of routes) {
    if (route.children) switchInternalPages(route.children);
    if (`/${route.path}` === HARDWARE_KEY_APPROVE_ROUTE || !holdsHardwareKeyGate(route.element)) continue;

    const { loader } = route;
    Object.defineProperty(route, 'loader', {
      configurable: true,
      enumerable: true,
      get: () => (FeatureFlags.internalPages ? loader : () => featureRoute('internalPages')),
    });
  }
}

function holdsHardwareKeyGate(node: ReactNode): boolean {
  return Children.toArray(node).some(
    (child) =>
      isValidElement<PropsWithChildren>(child) &&
      (child.type === HardwareKeyGate || holdsHardwareKeyGate(child.props.children)),
  );
}

function withSuspense(WrappedComponent: JSX.Element): JSX.Element {
  return <Suspense fallback={<SuspenseFallback />}>{WrappedComponent}</Suspense>;
}

// A staff screen behind HardwareKeyGate (its header says when the proof, the status request or the session-expired
// step comes first; docs/hardware-key-login.md of the API). Customer sessions pass straight through to the screen and
// its own role guard.
function withHardwareKey(WrappedComponent: JSX.Element): JSX.Element {
  return withSuspense(<HardwareKeyGate>{WrappedComponent}</HardwareKeyGate>);
}

function SuspenseFallback(): JSX.Element {
  return <StyledLoadingSpinner size={SpinnerSize.LG} />;
}

export default App;
