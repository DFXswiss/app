import { useState } from 'react';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import type { BuyRouteInfo } from 'src/hooks/compliance.hook';
import { formatBuyRouteOption } from 'src/util/buy-crypto-route-change.util';

interface ChangeRouteDialogProps {
  buyCryptoId: number;
  isStopped: boolean;
  resendsCustomerMail: boolean;
  routes: BuyRouteInfo[];
  isLoading: boolean;
  error?: string;
  onConfirm: (buyId: number) => void;
  onCancel: () => void;
}

export function ChangeRouteDialog({
  buyCryptoId,
  isStopped,
  resendsCustomerMail,
  routes,
  isLoading,
  error,
  onConfirm,
  onCancel,
}: ChangeRouteDialogProps): JSX.Element {
  const [selectedRouteId, setSelectedRouteId] = useState('');

  return (
    <ConfirmDialog
      isOpen
      title="Route ändern"
      message={`Neue Kaufroute für BuyCrypto ${buyCryptoId} wählen. Die aktuelle Route ist hier nicht bekannt und kann in der Liste erscheinen. Jede Änderung, auch auf die aktuelle Route, setzt die Gebühren und die Referral-Daten zurück und den Status auf Created: die Transaktion geht zurück in die automatische Verarbeitung.`}
      confirmLabel="Change route"
      isLoading={isLoading}
      confirmDisabled={selectedRouteId === ''}
      onConfirm={() => onConfirm(Number(selectedRouteId))}
      onCancel={onCancel}
    >
      {isStopped && (
        <p className="mb-2 text-sm font-semibold text-primary-red">
          Diese Transaktion ist gestoppt. Die Änderung der Route setzt sie ohne weitere Bestätigung fort.
        </p>
      )}
      {resendsCustomerMail && (
        <p className="mb-2 text-sm text-dfxBlue-800">
          Die AML-Prüfung ist offen oder fehlgeschlagen: die Änderung setzt das Mail-Versanddatum zurück, die
          Kunden-Mail zu dieser Transaktion wird erneut versendet.
        </p>
      )}
      {routes.length > 0 ? (
        <select
          aria-label="Neue Kaufroute"
          className="w-full rounded border border-dfxGray-400 px-2 py-1 text-sm text-dfxBlue-800"
          value={selectedRouteId}
          disabled={isLoading}
          onChange={(e) => setSelectedRouteId(e.target.value)}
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
