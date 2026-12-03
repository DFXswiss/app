# Passkey-Wallet

## Wallet öffnen

Wähle beim DFX-Login **Passkey** und entsperre die Wallet über die Passkey-Anmeldung.

![Anmeldung mit Wallet-Vorschau und der Schaltfläche Passkey](../screenshots/baseline/passkey-login.spec.ts-passkey-login-available-chromium-darwin.png)

Für eine neue Wallet wählst du **Open a new account**, gibst einen Namen ein und bestätigst **Create wallet**.
Anschließend fragt dein Browser nach dem neuen Passkey.

![Willkommensschritt mit Wallet-Vorschau, Namensfeld und Schaltfläche Create wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-welcome-chromium-darwin.png)

Gib einen Namen mit höchstens 64 Zeichen und 64 UTF-8-Bytes ein. Sonderzeichen und Emojis können mehr als ein
Byte belegen. Bei ungültigem Namen erscheint der Hinweis direkt unter dem Feld.

![Markiertes Namensfeld mit Fehlermeldung im Dialog zum Erstellen einer Wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-welcome-invalid-chromium-darwin.png)

Wenn beim Erstellen ein Fehler auftritt, wähle **Try again**. Ein eigener Hinweis erscheint, wenn der gewählte
Passkey keine Wallet speichern kann.

![Registrierungsfehler mit einem Hinweis und der Schaltfläche Try again](../screenshots/baseline/passkey-login.spec.ts-passkey-login-error-chromium-darwin.png)

![Hinweis auf einen Passkey, der keine Wallet speichern kann](../screenshots/baseline/passkey-login.spec.ts-passkey-login-prf-chromium-darwin.png)

Während der Vorbereitung der Passkey-Anmeldung siehst du die DFX-Ladeanimation. Mit **Close** kannst du abbrechen.

![DFX-Ladeanimation mit Status der Passkey-Anmeldung und der Schaltfläche Close](../screenshots/baseline/passkey-login.spec.ts-passkey-login-preparing-chromium-darwin.png)

Falls sich die Wallet mit dem gewählten Passkey nicht öffnen lässt, wähle **Log in** und bestätige den Passkey dieser Wallet.

![Hinweis bei fehlgeschlagener Passkey-Anmeldung mit der Schaltfläche Log in](../screenshots/baseline/passkey-login.spec.ts-passkey-login-failed-chromium-darwin.png)

Wenn DFX zu einem Passkey keine Wallet findet, kannst du die Anmeldung wiederholen oder eine neue Wallet erstellen.

![Hinweis für einen Passkey ohne zugeordnete Wallet mit den Aktionen Try again und Open a new account](../screenshots/baseline/passkey-login.spec.ts-passkey-login-unknown-chromium-darwin.png)

Ein Hinweis mit **Close** zeigt dir, wenn dein Browser oder dein Betriebssystem keine Passkey-Anmeldung erlaubt.

![Hinweis auf eine nicht unterstützte Betriebssystemversion](../screenshots/baseline/passkey-login.spec.ts-passkey-login-os-chromium-darwin.png)

Öffnet sich die Wallet innerhalb von Telegram oder einer anderen App, wähle **Open in browser**. Bei Bedarf kannst
du die Adresse mit **Copy link** kopieren und in Safari oder Chrome öffnen. Auf dem iPhone zeigt der Hinweis, wo du
das Browsersymbol findest.

![Passkey-Hinweis für den Browser innerhalb einer App auf dem iPhone](../screenshots/baseline/passkey-login.spec.ts-passkey-login-inapp-ios-chromium-darwin.png)

## Guthaben und Verlauf ansehen

Die Startseite zeigt das Gesamtguthaben und den Transaktionsverlauf. Über **Show wallet** öffnest du die
Guthabengrafik mit Zeitraumauswahl und siehst die verfügbaren Wallet-Adressen. In den Einstellungen kannst du
die Anzeige zwischen CHF, EUR und USD umstellen.

![Wallet-Startseite mit Gesamtguthaben, Transaktionsverlauf und den Aktionen Receive und Send](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-start-chromium-darwin.png)

![Wallet-Startseite mit Gesamtguthaben in Euro](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-start-eur-chromium-darwin.png)

In der aufgeklappten Wallet kannst du zwischen einem Tag, einer Woche, einem Monat, einem Jahr und dem gesamten
Zeitraum wechseln. Unter **Addresses** kopierst du die gewünschte Adresse mit dem Kopiersymbol. **Hide wallet**
klappt die Ansicht wieder ein.

![Aufgeklappte Wallet mit Zeitraumauswahl, Bitcoin-Bestand und Schaltfläche Copy address](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-expanded-chromium-darwin.png)

Wenn die Bitcoin-Kontodaten vorübergehend fehlen, markiert die Wallet die betreffenden Werte als nicht verfügbar
und zeigt die Fehlermeldung. Die Wallet-Adresse bleibt sichtbar, sofern sie bereits verfügbar ist.

![Aufgeklappte Wallet bei nicht verfügbaren Bitcoin-Kontodaten](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-bitcoin-offline-chromium-darwin.png)

Unter **History** stehen die jüngsten Transaktionen. **Show more** erweitert die Liste. Ein ausstehender Vorgang
zeigt seinen Status unter dem Datum.

![Wallet-Verlauf mit eingehenden und ausgehenden Transaktionen sowie der Aktion Show more](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-history-populated-chromium-darwin.png)

![Erweiterter Verlauf nach der Auswahl von Show more](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-history-expanded-chromium-darwin.png)

Ohne bisherige Transaktionen zeigt der Verlauf **No transactions yet.**

![Leerer Transaktionsverlauf](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-history-empty-chromium-darwin.png)

Wenn weitere Einträge gerade geladen werden, siehst du Platzhalter. Falls das Laden fehlschlägt, wähle **Try again**.

![Hinweis beim fehlgeschlagenen Laden weiterer Transaktionen und Schaltfläche Try again](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-history-error-chromium-darwin.png)

## Bitcoin empfangen oder per Banküberweisung kaufen

Wähle in der Wallet **Receive**, um deine Bitcoin-Adresse mit QR-Code zu öffnen. Mit **Copy** kopierst du die vollständige
Adresse. **Share** erscheint, wenn dein Browser das Teilen unterstützt.

Die Kachel **Bank purchase** unter dem QR-Code führt nach erfolgreicher DFX-Anmeldung direkt zur DFX-Kaufseite.

![Empfangsseite mit QR-Code, gruppierter Bitcoin-Adresse und den Kacheln Copy und Bank purchase](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-receive-bitcoin-chromium-darwin.png)

![Empfangsseite am Desktop mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-receive-bitcoin-share-chromium-darwin.png)

![Mobile Empfangsseite mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-receive-bitcoin-share-chromium-darwin.png)

Während die DFX-Anmeldung läuft, bleibt **Bank purchase** auf derselben Seite deaktiviert.

![Empfangsseite am Desktop mit deaktivierter Kachel Bank purchase während der DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-receive-bank-pending-chromium-darwin.png)

![Mobile Empfangsseite mit deaktivierter Kachel Bank purchase während der DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-receive-bank-pending-chromium-darwin.png)

Schlägt die Anmeldung fehl, zeigt dieselbe Empfangsseite den Fehler.

![Empfangsseite am Desktop mit Fehlermeldung nach fehlgeschlagener DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-receive-bank-error-chromium-darwin.png)

![Mobile Empfangsseite mit Fehlermeldung nach fehlgeschlagener DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-receive-bank-error-chromium-darwin.png)

## Bitcoin senden oder auf das Bankkonto verkaufen

Wähle in der Wallet **Send**, um die Kamera für den QR-Code zu öffnen. Die Kachel **Bank account** führt nach
erfolgreicher DFX-Anmeldung direkt zur DFX-Verkaufsseite für die Auszahlung auf dein Bankkonto.

Während die DFX-Anmeldung läuft, bleibt **Bank account** auf derselben Seite deaktiviert.

![Sendeseite am Desktop mit deaktivierter Kachel Bank account während der DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-bank-pending-chromium-darwin.png)

![Mobile Sendeseite mit deaktivierter Kachel Bank account während der DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-bank-pending-chromium-darwin.png)

Schlägt die Anmeldung fehl, zeigt dieselbe Sendeseite den Fehler.

![Sendeseite am Desktop mit Fehlermeldung nach fehlgeschlagener DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-bank-error-chromium-darwin.png)

![Mobile Sendeseite mit Fehlermeldung nach fehlgeschlagener DFX-Anmeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-bank-error-chromium-darwin.png)

### Empfänger wählen

Du kannst einen QR-Code scannen, eine Adresse einfügen oder sie von Hand eingeben.

![Aktive Handykamera mit QR-Suchrahmen und den Kacheln Paste, Enter, Address book und Bank account](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-camera-chromium-darwin.png)

![Aktive Kamera am Desktop mit QR-Suchrahmen und den Kacheln Paste, Enter, Address book und Bank account](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-camera-chromium-darwin.png)

Bei blockierter Kamera stehen **Paste**, **Enter** und **Bank account** zur Verfügung; **Address book** ist sichtbar,
aber noch deaktiviert.

![Mobiler Bildschirm bei blockierter Kamera mit den Kacheln Paste, Enter, Address book und Bank account](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-denied-chromium-darwin.png)

![Desktop-Bildschirm bei blockierter Kamera mit den Kacheln Paste, Enter, Address book und Bank account](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-denied-chromium-darwin.png)

Wenn der Browser den Zugriff auf die Zwischenablage verweigert oder sie leer ist, erscheint ein Hinweis unter der
Kamerameldung. Wähle **Enter**, um die Adresse von Hand einzugeben.

![Hinweis bei fehlendem Zugriff auf die Zwischenablage, mit weiterhin sichtbarer Eingabekachel](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-paste-chromium-darwin.png)

![Hinweis bei leerer Zwischenablage, mit weiterhin sichtbarer Eingabekachel](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-paste-empty-chromium-darwin.png)

Die Kachel **Address book** ist bereits sichtbar, hat aber noch keine Funktion; das Speichern und Auswählen von
Adressen folgt in einer späteren Version.

Wähle **Enter**, um die Bitcoin-Adresse von Hand einzutragen. Mit **Continue** gelangst du zur Betragseingabe.

![Desktop-Dialog Enter recipient mit eingetippter Beispieladresse und aktiver Schaltfläche Continue](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-manual-chromium-darwin.png)

![Mobiles Eingabeblatt Enter recipient mit eingetippter Beispieladresse und aktiver Schaltfläche Continue](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-manual-chromium-darwin.png)

### Betrag und Gebühr prüfen

Gib den Betrag in Sats ein oder halte **Send everything** gedrückt, bis die Leiste vollständig gefüllt ist.

![Desktop-Betragseingabe in Sats mit Empfängeradresse und den Schaltflächen Send everything und Continue](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-amount-chromium-darwin.png)

![Mobile Betragseingabe mit Empfängeradresse, Sats-Feld und den Schaltflächen Send everything und Continue](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-amount-chromium-darwin.png)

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

![Mobile Zahlungsprüfung mit vollständiger Zieladresse, drei Gebührenoptionen und den Aktionen Send und Cancel am unteren Rand](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-review-chromium-darwin.png)

### Zahlungsbestätigung

Während die Wallet eine bestätigte Zahlung sendet – aus der Wallet selbst oder für einen Verkauf auf der DFX-Verkaufsseite –, bleiben **Settings**, **Receive** und **Send** auf der Startseite sowie **Bank purchase** und **Bank account** gesperrt. Die Sperre gilt bis zum Ergebnis der Zahlung und bleibt auch beim Wechsel der Wallet-Seite aktiv. Ein Swap kann nicht mit der Passkey-Wallet bezahlt werden.

Nach einem fehlgeschlagenen Sendeversuch kannst du auf der Wallet-Startseite mit **Send** einen neuen Empfänger wählen.

Die Bestätigung zeigt Betrag, Zieladresse und Transaktions-ID. Mit **Done** schließt du die Bestätigung.

![Desktop-Sendebestätigung mit Betrag und Transaktions-ID](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-send-done-chromium-darwin.png)

![Mobile Sendebestätigung mit vollständiger Zieladresse und Transaktions-ID](../screenshots/baseline/passkey-login.spec.ts-passkey-phone-send-done-chromium-darwin.png)

## Einstellungen und Wiederherstellung

Öffne **Settings** über das Zahnrad auf der Wallet-Karte. Unter **Display** wählst du die Währung für das
angezeigte Guthaben und die Sprache der App. Die dunkel hinterlegte Schaltfläche zeigt die aktuelle Auswahl.

![Einstellungen mit Anzeige in CHF und ausgewählter Sprache Englisch](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-settings-display-chromium-darwin.png)

Unter **Help** lädt **Reload data** Guthaben und Verlauf neu. Mit **Check passkey status** siehst du, wie viele
Passkeys zum Konto gehören. Über **Use another passkey** kommst du zurück zur Passkey-Anmeldung.

Wähle unter **Security** die Aktion **Export recovery phrase**. Lies alle sechs Hinweise und bestätige jeden einzeln.
Über **Show recovery phrase** bestätigst du anschließend mit deinem Passkey. Die App zeigt dir die zwölf Wörter
in ihrer Reihenfolge. Schreibe sie auf Papier, bewahre sie sicher auf und schließe die Ansicht mit **Done**.
Wer die Wörter kennt, kann über das Guthaben verfügen.

![Sicherheitshinweise vor der Anzeige der Wiederherstellungswörter](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-recovery-warnings-chromium-darwin.png)

![Sicherheitshinweise und Bestätigungsfelder auf dem Telefon](../screenshots/baseline/passkey-login.spec.ts-passkey-wallet-words-warnings-chromium-darwin.png)

Unter **Danger zone** kannst du den Passkey mit **Block passkey** dauerhaft sperren. Lies den Hinweis, bestätige
das Kontrollkästchen und wähle **Block**. Anschließend öffnet sich die Passkey-Anmeldung ein letztes Mal.
Erscheint eine Fehlermeldung, bleibt sie zusammen mit den Aktionen im Dialog sichtbar.

![Sperrdialog mit bestätigtem Kontrollkästchen und Fehlermeldung](../screenshots/baseline/passkey-login.spec.ts-passkey-desk-revoke-active-chromium-darwin.png)

## Abbildungen

Die Screenshots sind Browseraufnahmen aus dem Testaufbau. In der [Passkey-Screenshotgruppe](../?group=passkey-login)
findest du auch die Desktop-Ansicht und die Varianten mit geöffneten Dialogen.
