# Passkey-Wallet

## Wallet öffnen

Wähle beim DFX-Login **Passkey** und entsperre das Wallet mit dem Passkey deines Geräts.

![Anmeldung mit Wallet-Vorschau und der Schaltfläche für den Passkey](../screenshots/baseline/passkey-login.spec.ts-passkey-login-available-chromium-darwin.png)

Für ein neues Wallet wählst du **Open a new account**, gibst einen Namen ein und bestätigst **Create wallet**.
Das Gerät fragt anschließend nach dem neuen Passkey.

![Willkommensschritt mit Wallet-Vorschau, Namensfeld und Schaltfläche zum Erstellen](../screenshots/baseline/passkey-login.spec.ts-passkey-login-welcome-chromium-darwin.png)

## Guthaben und Verlauf ansehen

Die Startseite zeigt das Gesamtguthaben und den Transaktionsverlauf. Über **Show wallet** öffnest du die
Guthabengrafik mit Zeitraumauswahl und siehst die verfügbaren Wallet-Adressen. In den Einstellungen kannst du
die Anzeige zwischen CHF, EUR und USD umstellen.

![Wallet-Startseite mit Gesamtguthaben, Transaktionsverlauf und den Aktionen Empfangen und Senden](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-start-chromium-darwin.png)

## Bitcoin empfangen oder per Banküberweisung kaufen

Wähle im Wallet **Receive**, um deine Bitcoin-Adresse mit QR-Code zu öffnen. Mit **Copy** kopierst du die vollständige
Adresse. **Share** erscheint, wenn dein Browser das Teilen unterstützt.

Die Kachel **Bank purchase** unter dem QR-Code führt direkt zur DFX-Kaufseite.

![Empfangsseite mit QR-Code, gruppierter Bitcoin-Adresse und Kacheln zum Kopieren und Kaufen](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-receive-bitcoin-chromium-darwin.png)

![Empfangsseite am Desktop mit QR-Code und Kacheln zum Kopieren, Teilen und Kaufen](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-receive-bitcoin-share-chromium-darwin.png)

![Mobile Empfangsseite mit QR-Code und Kacheln zum Kopieren, Teilen und Kaufen](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-receive-bitcoin-share-chromium-darwin.png)

## Bitcoin senden oder auf das Bankkonto verkaufen

Wähle im Wallet **Send**, um die Kamera für den QR-Code zu öffnen. Die Bankkachel öffnet nach der Anmeldung
die DFX-Verkaufsseite für die Auszahlung auf dein Bankkonto.

### Empfänger wählen

Du kannst einen QR-Code scannen, eine Adresse einfügen oder sie von Hand eingeben.

![Aktive Handykamera mit QR-Suchrahmen und den Kacheln Einfügen, Eingeben, Adressbuch und Bankkonto](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-camera-address-book-chromium-darwin.png)

![Aktive Kamera am Desktop mit QR-Suchrahmen und den Kacheln Einfügen, Eingeben, Adressbuch und Bankkonto](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-camera-chromium-darwin.png)

Bei blockierter Kamera stehen **Einfügen**, **Eingeben** und **Bankkonto** zur Verfügung. Ein vorhandenes Adressbuch erscheint als eigene Kachel.

![Mobiler Bildschirm bei blockierter Kamera mit den Kacheln Einfügen, Eingeben, Adressbuch und Bankkonto](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-denied-mobile-chromium-darwin.png)

![Desktop-Bildschirm bei blockierter Kamera auf Deutsch mit den Kacheln zum Einfügen, Eingeben, zum Adressbuch und zum Bankkonto](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-denied-chromium-darwin.png)

Öffne **Adressbuch**, um eine gespeicherte Adresse auszuwählen. Du gelangst direkt zur Betragseingabe.

![Desktop-Adressbuch mit den gespeicherten Beispielen Anna und Cold Storage](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-address-book-chromium-darwin.png)

![Leeres Desktop-Adressbuch mit dem Hinweis „Noch keine Adressen gespeichert“](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-address-book-empty-chromium-darwin.png)

Wähle **Eingeben**, um die Adresse oder Zahlungsanforderung von Hand einzutragen. Mit **Weiter** gelangst du zur Betragseingabe.

![Desktop-Dialog für die manuelle Adresseingabe mit eingetippter Beispieladresse und aktiver Weiter-Schaltfläche](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-manual-chromium-darwin.png)

### Betrag und Gebühr prüfen

Gib den Betrag in Sats ein oder halte **Alles senden** gedrückt, bis die Leiste vollständig gefüllt ist.

![Desktop-Betragseingabe in Sats mit gespeichertem Empfänger und den Schaltflächen Alles senden und Weiter](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-amount-chromium-darwin.png)

![Mobile Betragseingabe mit Empfängeradresse, Sats-Feld, Halteknopf für das gesamte Guthaben und Weiter-Schaltfläche](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-amount-chromium-darwin.png)

Reicht das Guthaben nicht, fordert der Hinweis direkt unter dem Betrag dazu auf, einen kleineren Betrag einzugeben.

![Desktop-Betrag mit Insufficient funds und dem Satz Enter a smaller amount.](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-error-chromium-darwin.png)

![Betrag auf dem Telefon mit dem Hinweis auf unzureichendes Guthaben](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-insufficient-funds-chromium-darwin.png)

Längere Hinweise zur Vorbereitung erscheinen unter dem Sats-Feld. Der eingegebene Betrag bleibt im Feld.
Auf einem kurzen Bildschirm kannst du die Betragsseite scrollen, um die ganze Meldung zu lesen und es mit
einem angepassten Betrag erneut zu versuchen.

![Betragseingabe auf dem Telefon mit einem mehrzeiligen Vorbereitungshinweis](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-error-chromium-darwin.png)

![Mehrzeiliger Vorbereitungshinweis bei kurzer Bildschirmhöhe](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-error-constrained-chromium-darwin.png)

Unter **Check the payment** siehst du die Zieladresse und den Betrag in BTC. Wähle unter **Speed** zwischen
**Fast**, **Normal** und **Slow**. Jede Option zeigt ihren Gebührensatz in sat/vB. Darunter siehst du die Netzwerkgebühr
für die gewählte Geschwindigkeit und das Wechselgeld, das an deine Wallet zurückgeht. Bestätige mit **Send**.

![Zahlungsprüfung mit markierter Option Normal, Gebührensätzen in sat/vB und den Beträgen für Netzwerkgebühr und Wechselgeld](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-review-chromium-darwin.png)

![Mobile Zahlungsprüfung mit vollständiger Zieladresse, drei Gebührenoptionen und den Aktionen zum Senden und Abbrechen am unteren Rand](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-review-chromium-darwin.png)

### Zahlungsbestätigung

Die Bestätigung zeigt Betrag, Zieladresse und Transaktions-ID. Mit **Done** schließt du die Bestätigung.
Wenn das Adressbuch verfügbar ist, kannst du die Zieladresse mit **Save address to address book** speichern.

![Desktop-Sendebestätigung mit Betrag und Transaktions-ID](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-done-chromium-darwin.png)

![Desktop-Sendebestätigung mit zusätzlicher Schaltfläche zum Speichern der Zieladresse im Adressbuch](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-done-save-address-chromium-darwin.png)

![Mobile Sendebestätigung mit vollständiger Zieladresse und Transaktions-ID](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-done-chromium-darwin.png)

![Mobile Sendebestätigung mit zusätzlicher Schaltfläche zum Speichern der Zieladresse im Adressbuch](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-done-save-address-chromium-darwin.png)

## Einstellungen und Wiederherstellung

Unter **Settings** siehst du die Einstellungen für Anzeige, Sicherheit und Hilfe. Mit **Reload data** lädst du
Guthaben und Verlauf neu. Über **Use another passkey** kommst du zurück zur Geräteanmeldung.

Mit **Export recovery phrase** öffnest du die Sicherheitshinweise für die Wiederherstellung.
Nach den sechs Bestätigungen verlangt **Show recovery phrase** den Passkey. Schreibe die Wörter offline auf
und bewahre sie sicher auf. Wer die Wörter kennt, kann über das Guthaben verfügen.

![Sicherheitshinweise vor der Anzeige der Wiederherstellungswörter](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-recovery-warnings-chromium-darwin.png)

## Abbildungen

Die Screenshots sind Browseraufnahmen aus dem Testaufbau. In der [Passkey-Screenshotgruppe](../?group=passkey-login)
findest du auch die Desktop-Ansicht und die Varianten mit geöffneten Dialogen. Das Adressbuch erscheint in den
Handbuchaufnahmen mit einer Testquelle. In der App wird es nach Anbindung einer Datenquelle verfügbar.
