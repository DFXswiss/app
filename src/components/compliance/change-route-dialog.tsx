import { useState, type JSX } from 'react';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import type { BuyCryptoRouteChangeRefusal, BuyRouteInfo } from 'src/hooks/compliance.hook';
import { formatBuyRouteOption, getRouteChangeRefusalText } from 'src/util/buy-crypto-route-change.util';

interface ChangeRouteDialogProps {
  buyCryptoId: number;
  /** The current route, when the dossier lists it. */
  currentRoute?: BuyRouteInfo;
  /** The targets the API offers. */
  routes: BuyRouteInfo[];
  /** The API says that the change clears the mail send date. */
  resetsMail: boolean;
  isLoading: boolean;
  /** False once the reloaded transaction no longer allows the change, or while a stop or refund of it reloads. */
  isOffered: boolean;
  /** The API's reason why the change is not allowed. */
  refusal?: BuyCryptoRouteChangeRefusal;
  /** The list reload after a change, stop, refund or refusal failed: the shown data are older than that action. */
  reloadFailed?: boolean;
  error?: string;
  onConfirm: (buyId: number) => void;
  onCancel: () => void;
}

export function ChangeRouteDialog({
  buyCryptoId,
  currentRoute,
  routes,
  resetsMail,
  isLoading,
  isOffered,
  refusal,
  reloadFailed,
  error,
  onConfirm,
  onCancel,
}: ChangeRouteDialogProps): JSX.Element {
  const [chosenRouteId, setChosenRouteId] = useState('');
  // The routes reload while the dialog stays open (after a refusal): a choice that is no longer listed counts as none.
  const selectedRouteId = routes.some((route) => String(route.id) === chosenRouteId) ? chosenRouteId : '';

  return (
    <ConfirmDialog
      isOpen
      title="Route ändern"
      message={`Neue Kaufroute für BuyCrypto ${buyCryptoId} wählen. Die Änderung setzt die Gebühren und die Referral-Daten zurück und den Status auf Created: die Transaktion geht zurück in die automatische Verarbeitung.`}
      confirmLabel="Change route"
      isLoading={isLoading}
      confirmDisabled={!isOffered || selectedRouteId === ''}
      onConfirm={() => onConfirm(Number(selectedRouteId))}
      onCancel={onCancel}
    >
      {currentRoute && (
        <p className="mb-2 text-sm text-dfxBlue-800">Aktuelle Route: {formatBuyRouteOption(currentRoute)}</p>
      )}
      {!isOffered ? (
        <p className="mb-2 text-sm text-primary-red">
          {reloadFailed
            ? 'Die Kundendaten konnten nicht neu geladen werden. Die Route kann erst nach einem erfolgreichen Neuladen wieder geändert werden.'
            : getRouteChangeRefusalText(refusal)}
        </p>
      ) : (
        <>
          {resetsMail && (
            <p className="mb-2 text-sm text-dfxBlue-800">
              Die Änderung setzt das Mail-Versanddatum zurück; je nach AML-Status und -Grund wird die Kunden-Mail zu
              dieser Transaktion erneut versendet.
            </p>
          )}
          {routes.length > 0 ? (
            <select
              aria-label="Neue Kaufroute"
              className="w-full rounded border border-dfxGray-400 px-2 py-1 text-sm text-dfxBlue-800"
              value={selectedRouteId}
              disabled={isLoading}
              onChange={(e) => setChosenRouteId(e.target.value)}
            >
              <option value="" disabled>
                Route wählen
              </option>
              {routes.map((route) => (
                <option key={route.id} value={String(route.id)}>
                  {formatBuyRouteOption(route)}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-sm text-dfxGray-700">Keine andere wählbare Kaufroute vorhanden.</p>
          )}
        </>
      )}
      {error && <p className="mt-2 text-xs text-primary-red">{error}</p>}
    </ConfirmDialog>
  );
}
