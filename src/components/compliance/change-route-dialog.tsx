import { useState } from 'react';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import type { BuyRouteInfo } from 'src/hooks/compliance.hook';
import { formatBuyRouteOption } from 'src/util/buy-crypto-route-change.util';

interface ChangeRouteDialogProps {
  buyCryptoId: number;
  resetsMailSendDate: boolean;
  routes: BuyRouteInfo[];
  isLoading: boolean;
  /** False once the reloaded transaction no longer allows the change, for example because it was stopped meanwhile. */
  isOffered: boolean;
  error?: string;
  onConfirm: (buyId: number) => void;
  onCancel: () => void;
}

export function ChangeRouteDialog({
  buyCryptoId,
  resetsMailSendDate,
  routes,
  isLoading,
  isOffered,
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
      message={`Neue Kaufroute für BuyCrypto ${buyCryptoId} wählen. Die aktuelle Route ist hier nicht bekannt und kann in der Liste erscheinen. Jede Änderung, auch auf die aktuelle Route, setzt die Gebühren und die Referral-Daten zurück und den Status auf Created: die Transaktion geht zurück in die automatische Verarbeitung.`}
      confirmLabel="Change route"
      isLoading={isLoading}
      confirmDisabled={!isOffered || selectedRouteId === ''}
      onConfirm={() => onConfirm(Number(selectedRouteId))}
      onCancel={onCancel}
    >
      {!isOffered && (
        <p className="mb-2 text-sm text-primary-red">
          Die Route kann nicht mehr geändert werden: die Transaktion ist gestoppt, zurückerstattet, in Auszahlung oder
          abgeschlossen, oder ihre Details konnten nicht geladen werden.
        </p>
      )}
      {resetsMailSendDate && (
        <p className="mb-2 text-sm text-dfxBlue-800">
          Die AML-Prüfung ist offen oder fehlgeschlagen: die Änderung setzt das Mail-Versanddatum zurück; je nach
          AML-Status und -Grund wird die Kunden-Mail zu dieser Transaktion erneut versendet.
        </p>
      )}
      {routes.length > 0 ? (
        <select
          aria-label="Neue Kaufroute"
          className="w-full rounded border border-dfxGray-400 px-2 py-1 text-sm text-dfxBlue-800"
          value={selectedRouteId}
          disabled={isLoading || !isOffered}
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
        <p className="text-sm text-dfxGray-700">Keine aktive Kaufroute vorhanden.</p>
      )}
      {error && <p className="mt-2 text-xs text-primary-red">{error}</p>}
    </ConfirmDialog>
  );
}
