# Passkey-Wallet

## Wallet öffnen

Wähle beim DFX-Login **DFX Wallet** und entsperre die Wallet über die Passkey-Anmeldung.

![Anmeldung mit Wallet-Vorschau und der Schaltfläche Log in](../screenshots/baseline/passkey-login.spec.ts-passkey-login-available-chromium-darwin.png)

Lehnst du die Passkey-Anfrage ab, zeigt die Kontenwahl oben dieselbe Wallet-Karte ohne Namen und fragt, ob du schon
ein Konto hast. Für eine neue Wallet wählst du dort **Open a new account**, gibst einen Namen ein und bestätigst
**Create wallet**.

![Willkommensschritt mit Wallet-Vorschau, Namensfeld und Schaltfläche Create wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-welcome-chromium-darwin.png)

Gib einen Namen mit höchstens 64 Zeichen und 64 UTF-8-Bytes ein. Sonderzeichen und Emojis können mehr als ein
Byte belegen. Bei ungültigem Namen erscheint die Fehlermeldung rot unter dem Hinweis zum Namen.

![Markiertes Namensfeld mit Fehlermeldung im Dialog zum Erstellen einer Wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-welcome-invalid-chromium-darwin.png)

Lehnt die Wallet den Namen ab, steht der Fehler im Willkommensschritt rot unter dem Hinweis zum Namen. Brichst du die
Passkey-Abfrage ab, kommst du mit demselben Namen in den Willkommensschritt zurück. Zeigt das Erstellen eine
Fehlerkarte, wähle **Try again**. Ein eigener Hinweis erscheint, wenn der gewählte
Passkey keine Wallet speichern kann. Passt der Passkey nicht zu den Adressen dieses Kontos, öffnet sich die Wallet
nicht; auch das nennt ein eigener Hinweis, und **Try again** versucht es erneut.

![Registrierungsfehler mit einem Hinweis und der Schaltfläche Try again](../screenshots/baseline/passkey-login.spec.ts-passkey-login-error-chromium-darwin.png)

![Hinweis auf einen Passkey, der keine Wallet speichern kann](../screenshots/baseline/passkey-login.spec.ts-passkey-login-prf-chromium-darwin.png)

Während der neue Passkey entsteht, zeigt zuerst die Wallet-Karte den gewählten Namen, darunter steht **Creating your wallet**.
Dein Browser bittet, den Passkey zu speichern. **Cancel** schliesst diese Ansicht, und die App öffnet danach keine Wallet. Die Abfrage des Browsers und die Anfrage an wallet-api laufen dabei weiter, ein Passkey und ein Konto können also trotzdem entstehen.

![Creating your wallet mit der Wallet-Karte, dem Hinweis zum Speichern des Passkeys und der Schaltfläche Cancel](../screenshots/baseline/passkey-login.spec.ts-passkey-login-creating-chromium-darwin.png)

Während der Vorbereitung einer Anmeldung siehst du die DFX-Ladeanimation. **Close** schliesst diese Ansicht, und die App öffnet danach keine Wallet, auch wenn die Anmeldung im Browser noch zu Ende läuft.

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

![Wallet-Startseite mit Gesamtguthaben, Transaktionsverlauf und den Aktionen Receive und Send](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-start-chromium-darwin.png)

![Wallet-Startseite mit Gesamtguthaben in Euro](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-start-eur-chromium-darwin.png)

In der aufgeklappten Wallet kannst du zwischen einem Tag, einer Woche, einem Monat, einem Jahr und dem gesamten
Zeitraum wechseln. Unter **Addresses** kopierst du die gewünschte Adresse mit dem Kopiersymbol. **Hide wallet**
klappt die Ansicht wieder ein.

![Aufgeklappte Wallet mit Zeitraumauswahl, Bitcoin-Bestand und Schaltfläche Copy address](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-expanded-chromium-darwin.png)

Wenn die Bitcoin-Kontodaten vorübergehend fehlen, markiert die Wallet die betreffenden Werte als nicht verfügbar
und zeigt die Fehlermeldung. Die Wallet-Adresse bleibt sichtbar, sofern sie bereits verfügbar ist.

![Aufgeklappte Wallet bei nicht verfügbaren Bitcoin-Kontodaten](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-bitcoin-offline-chromium-darwin.png)

Unter **History** stehen die jüngsten Transaktionen. **Show more** erweitert die Liste. Ein ausstehender Vorgang
zeigt seinen Status unter dem Datum.

![Wallet-Verlauf mit eingehenden und ausgehenden Transaktionen sowie der Aktion Show more](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-populated-chromium-darwin.png)

![Erweiterter Verlauf nach der Auswahl von Show more](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-expanded-chromium-darwin.png)

Ohne bisherige Transaktionen zeigt der Verlauf **No transactions yet.**

![Leerer Transaktionsverlauf](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-empty-chromium-darwin.png)

Wenn weitere Einträge gerade geladen werden, siehst du Platzhalter. Falls das Laden fehlschlägt, wähle **Try again**.

![Hinweis beim fehlgeschlagenen Laden weiterer Transaktionen und Schaltfläche Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-error-chromium-darwin.png)

## Bitcoin empfangen oder per Banküberweisung kaufen

Wähle in der Wallet **Receive**, um deine Bitcoin-Adresse mit QR-Code zu öffnen. Mit **Copy** kopierst du die
vollständige Adresse. **Share** erscheint, wenn dein Browser das Teilen unterstützt. Einen eigenen Hinweistext
neben dem QR-Code gibt es im Erfolgsfall nicht.

Die Kachel **Bank purchase** führt nach erfolgreicher DFX-Anmeldung zur Wallet-Seite **Buy** (/wallet/buy), als neuer
Eintrag im Verlauf: **Back** auf der Seite und **Zurück** im Browser führen wieder hierher. Die Seite gehört zur Wallet
(siehe [Kaufen und Verkaufen in der Wallet](#kaufen-und-verkaufen-in-der-wallet)). Sie bleibt in jedem Zustand
dieser Seite im Bild. Solange die Wallet noch lädt, gibt es keine Adresskarte, und **Bank purchase** ist
sichtbar und deaktiviert. Kann die Adresse nicht gelesen werden, fehlt die Adresskarte, über der Fläche steht die
Fehlermeldung rot, und **Bank purchase** bleibt sichtbar und deaktiviert.

![Empfangsseite mit QR-Code, gruppierter Bitcoin-Adresse und den Kacheln Copy und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bitcoin-chromium-darwin.png)

![Empfangsseite am Desktop mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bitcoin-share-chromium-darwin.png)

![Mobile Empfangsseite mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-chromium-darwin.png)

Während die DFX-Anmeldung läuft, bleibt **Bank purchase** auf derselben Seite deaktiviert.

![Empfangsseite am Desktop mit deaktivierter Kachel Bank purchase während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bank-pending-chromium-darwin.png)

![Mobile Empfangsseite mit deaktivierter Kachel Bank purchase während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bank-pending-chromium-darwin.png)

Schlägt die Anmeldung fehl, steht unter der Adresskarte **DFX could not be reached** mit **Your wallet is fine.
Try again in a moment.** **Bank purchase** bleibt sichtbar und ist danach wieder aktiv.

![Empfangsseite am Desktop mit dem Hinweis DFX could not be reached](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bank-error-chromium-darwin.png)

![Mobile Empfangsseite mit dem Hinweis DFX could not be reached](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bank-error-chromium-darwin.png)

Dieselbe Empfangsseite mit Teilen bei 390×667 und 390×560:

![Empfangsseite bei 390×667 mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-h667-chromium-darwin.png)

![Empfangsseite bei 390×560 mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-h560-chromium-darwin.png)

## Bitcoin senden oder auf das Bankkonto verkaufen

Wähle **Send**. Die Seite öffnet direkt die Kamera mit dem Hinweis **Point the camera at a Bitcoin QR code**.
Darunter stehen genau vier Kacheln in einer Reihe: **Paste**, **Enter**, **Contacts** und **To bank**.
**Contacts** ist sichtbar und immer deaktiviert. **Back** in der Kopfzeile führt zur Wallet-Startseite zurück.

**To bank** öffnet nach der DFX-Anmeldung die Wallet-Seite **Sell** (/wallet/sell) als neuen Eintrag im Verlauf;
bezahlt wird der Verkauf über dieselbe Zahlungsstrecke wie ein Senden aus der Wallet. Einen Tausch bietet
die Wallet nicht an; auf dem Tausch-Bildschirm bietet sie keine Zahlung an, dort stehen die Einzahlungsadresse und,
wenn die DFX API eine Zahlungsanforderung liefert, deren QR-Code für die manuelle Überweisung. Während die DFX-Anmeldung läuft, zeigt die Kachel **Opening…**, ist beschäftigt markiert
und deaktiviert. Solange sind auch **Paste** und **Enter** deaktiviert, und ein gescannter QR-Code wird nicht
übernommen. Danach steht sie wieder auf **To bank**.

![Sendeseite am Desktop mit der Kachel Opening… während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-bank-pending-chromium-darwin.png)

![Mobile Sendeseite mit der Kachel Opening… während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-bank-pending-chromium-darwin.png)

Schlägt die Anmeldung fehl, steht zwischen Kamera und Kacheln **DFX could not be reached** mit **Your wallet is
fine. Try again in a moment.** **To bank** bleibt im Bild und ist danach wieder aktiv.

![Sendeseite am Desktop mit dem Hinweis DFX could not be reached zwischen Kamera und Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-bank-error-chromium-darwin.png)

![Mobile Sendeseite mit dem Hinweis DFX could not be reached zwischen Kamera und Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-bank-error-chromium-darwin.png)

### Empfänger wählen

Du kannst einen QR-Code scannen, eine Adresse einfügen oder sie von Hand eingeben. Die App prüft das Format
einer Bitcoin-Adresse nicht. wallet-api entscheidet beim Vorbereiten der Zahlung, ob das Ziel gilt.

![Aktive Kamera am Desktop mit den Kacheln Paste, Enter, Contacts und To bank](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-camera-chromium-darwin.png)

![Aktive Handykamera mit den Kacheln Paste, Enter, Contacts und To bank](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-chromium-darwin.png)

![Aktive Kamera bei 390×667](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-h667-chromium-darwin.png)

![Aktive Kamera bei 390×560](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-h560-chromium-darwin.png)

Ist die Kamera abgelehnt, steht in der Fläche **Camera access is off** mit **Allow the camera to scan a QR code,
or paste or enter the address below.** und der Schaltfläche **Allow camera**. Die vier Kacheln bleiben darunter.

![Desktop bei abgelehnter Kamera mit Allow camera und den vier Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-denied-chromium-darwin.png)

![Telefon bei abgelehnter Kamera mit Allow camera und den vier Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-denied-chromium-darwin.png)

Kann der Browser keinen QR-Code lesen, steht **QR scanning is not available in this browser.** Es gibt dann
keine Schaltfläche **Allow camera**.

![Desktop ohne QR-Scannen im Browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-scan-unsupported-chromium-darwin.png)

![Telefon ohne QR-Scannen im Browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-scan-unsupported-chromium-darwin.png)

**Paste** übernimmt jeden nicht leeren Text der Zwischenablage und öffnet die Betragsseite; das Format der
Adresse prüft die App nicht. Ist die Zwischenablage leer oder enthält nur Leerzeichen, steht **No Bitcoin
address to paste** mit **Copy a Bitcoin address first, or enter it by hand.** Es wird nichts zum Empfänger. Fehlt der Zugriff auf die Zwischenablage, steht an derselben Stelle
dieselbe Hinweiskarte mit **Paste is not available in this browser.**, ohne zweiten Satz.

![Desktop mit dem Hinweis Paste is not available in this browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-paste-chromium-darwin.png)

![Telefon mit dem Hinweis Paste is not available in this browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-paste-chromium-darwin.png)

![Desktop mit dem Hinweis No Bitcoin address to paste](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-paste-empty-chromium-darwin.png)

![Telefon mit dem Hinweis No Bitcoin address to paste](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-paste-empty-chromium-darwin.png)

**Enter** öffnet das Blatt **Enter address** mit dem Feld **Bitcoin address**. Der Hinweis nennt das Netz der
Wallet. Auf diesem Regtest-Host lautet er **Starts with bcrt1.** **Continue** bleibt deaktiviert, solange das
Feld leer ist, und wird aktiv, sobald etwas darin steht. Einen Satz, die Eingabe sei keine Bitcoin-Adresse,
gibt es nicht.

![Leeres Blatt Enter address am Desktop](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-manual-empty-chromium-darwin.png)

![Blatt Enter address am Desktop mit eingetragener Adresse und aktivem Continue](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-manual-chromium-darwin.png)

![Leeres Blatt Enter address auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-manual-empty-chromium-darwin.png)

![Blatt Enter address auf dem Telefon mit eingetragener Adresse und aktivem Continue](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-manual-chromium-darwin.png)

### Betrag

**Back** in der Kopfzeile führt zur Kamera zurück, nicht zur Startseite. Die Zeile **To** zeigt die kurze
Adresse und **Change**. Der Betrag steht in Sats. Darunter steht keine Fiat-Zeile. Die App rechnet nichts um.
Ist das Bitcoin-Guthaben von wallet-api bekannt, steht **Available … sats**, derselbe Wert wie auf der
Startseite. Die Zahl im Feld beginnt bei 48 px und wird in Zweierschritten verkleinert, bis die Ziffern in das
Feld passen, mindestens auf 16 px. Die Einheit **sats** liegt rechts im Feld.

**Send everything** ist eine einfache Schaltfläche. Sie setzt den Modus und zeigt **The network fee is taken
from the amount.** statt einer Zahl, in einem Kasten von der Grösse des Betragsfelds und auf höchstens zwei
Zeilen. **Continue** bleibt deaktiviert, bis der Betrag eine ganze Zahl über 0
ist oder alles gesendet wird. Eine 0 zeigt **Enter an amount above 0 sats.**

![Leere Betragsseite am Desktop mit Available und deaktiviertem Continue](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-empty-chromium-darwin.png)

![Leere Betragsseite auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-empty-chromium-darwin.png)

![Betragsseite am Desktop mit 15000 sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-chromium-darwin.png)

![Betragsseite auf dem Telefon mit 15000 sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-chromium-darwin.png)

![Betragsseite bei 390×667 mit 15000 sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-h667-chromium-darwin.png)

![Betragsseite bei 390×560 mit 15000 sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-h560-chromium-darwin.png)

![Betragsfeld am Desktop mit 21 Ziffern](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-21-chromium-darwin.png)

![Betragsfeld auf dem Telefon mit 21 Ziffern](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-21-chromium-darwin.png)

![Betragsseite am Desktop mit dem Hinweis Enter an amount above 0 sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-zero-chromium-darwin.png)

![Betragsseite auf dem Telefon mit dem Hinweis Enter an amount above 0 sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-zero-chromium-darwin.png)

![Betragsseite am Desktop mit The network fee is taken from the amount](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-all-chromium-darwin.png)

![Betragsseite auf dem Telefon mit The network fee is taken from the amount](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-all-chromium-darwin.png)

Reicht das Guthaben nicht, bleibt die Betragsseite stehen. Sie zeigt **That is more than you have.** mit
**Enter a smaller amount, or use Send everything.** Der eingegebene Betrag bleibt im Feld. Eine Prüfung gegen
das Guthaben im Client und eine Höchstzahl gibt es nicht.

![Desktop-Betrag mit That is more than you have](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-error-chromium-darwin.png)

![Telefon-Betrag mit That is more than you have](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-insufficient-funds-chromium-darwin.png)

### Zahlung prüfen

**Check the payment**. **Back** in der Kopfzeile und die Schaltfläche **Back** führen zum Betrag zurück. Der
Betrag in Sats ist die grosse Zahl, ohne Fiat. **Network fee** ist die Wahl **Fast**, **Normal** und **Slow**
mit dem sat/vB von wallet-api. Darunter stehen **To** (die gruppierte volle Adresse; bei einer
Viewport-Höhe von 700 px oder weniger ersetzt die Kurzform sie; der zugängliche Name bleibt die volle
Adresse) und **Network fee** in Sats, so wie wallet-api sie zurückgibt; eine Summe rechnet die App nicht selbst aus.
Die Schaltflächen sind **Back** und **Confirm and send**.

![Zahlungsprüfung am Desktop mit Normal, 15000 sats und 141 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-chromium-darwin.png)

![Zahlungsprüfung auf dem Telefon mit Normal](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-chromium-darwin.png)

![Zahlungsprüfung bei 390×667 mit Normal](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-h667-chromium-darwin.png)

![Zahlungsprüfung bei 390×560 mit Normal](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-h560-chromium-darwin.png)

![Zahlungsprüfung am Desktop mit Fast und 213 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-fast-chromium-darwin.png)

![Zahlungsprüfung auf dem Telefon mit Fast](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-fast-chromium-darwin.png)

![Zahlungsprüfung am Desktop mit Slow und 71 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-slow-chromium-darwin.png)

![Zahlungsprüfung auf dem Telefon mit Slow](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-slow-chromium-darwin.png)

Während die bestätigte Zahlung gesendet wird, ist die Schaltfläche **Sending…** und deaktiviert.

![Zahlungsprüfung am Desktop mit Sending…](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-sending-chromium-darwin.png)

![Zahlungsprüfung auf dem Telefon mit Sending…](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-sending-chromium-darwin.png)

Schlägt die Vorbereitung fehl, bevor du bestätigst, steht **The payment could not be prepared** mit **Nothing
was sent. Try again.** und der Schaltfläche **Try again**. Das gilt auch nach einem Wechsel der Gebühr oder
einem geänderten Betrag: Betrag und Gebühr der vorherigen Prüfung stehen dann nicht mehr da. Jede Meldung von wallet-api oder vom Passkey
erscheint darunter als eigener Satz, ausser **Something went wrong. Please try again.**, das den Hinweis nur
wiederholen würde.

![Vorbereitung fehlgeschlagen am Desktop mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-error-chromium-darwin.png)

![Vorbereitung fehlgeschlagen auf dem Telefon mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-error-chromium-darwin.png)

Schlägt es nach der Bestätigung fehl, bevor die signierte Zahlung eingereicht ist, ist die echte Meldung der Titel.
Es gibt keinen Hinweis und kein **Try again**. **Back** führt zum Betrag zurück.

![Fehler nach der Bestätigung am Desktop](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-confirmed-error-chromium-darwin.png)

![Fehler nach der Bestätigung auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-confirmed-error-chromium-darwin.png)

Schlägt das Einreichen der signierten Zahlung fehl, richtet sich die Seite nach dem Code, den `@dfx.swiss/wallet`
dafür dokumentiert. Bei `submit-unknown` steht **The payment may have been sent.** mit **Try again submits this same
payment again.**, bei `submit-refused` **The payment was refused.** mit der Antwort von wallet-api darunter. In
beiden Fällen reicht **Try again** dieselbe signierte Zahlung noch einmal ein (`submit()` des Pakets mit derselben
Vorbereitung) und bereitet keine neue vor; dabei steht **Sending…**, danach die Zahlungsbestätigung oder wieder der
Fehler. **Back** führt zum Betrag zurück. Nur solange die Seite die signierte Zahlung hält, gibt es **Try again**:
kehrst du über den Browserverlauf zur Seite zurück, steht nur noch die Meldung; über **Send** auf der Startseite
oder nach einem Neuladen ist auch sie weg: **Send** verwirft das festgehaltene Ergebnis, und die App hält es nur im
Speicher des Tabs, nicht im Browserspeicher. Ob eine zweite Zahlung abgelehnt
wird, solange eine eingereichte offen ist, entscheidet nicht die App, sondern wallet-api (CONTRIBUTING.md, «Where
the logic lives»).

![submit-unknown am Desktop mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-unknown-chromium-darwin.png)

![submit-unknown auf dem Telefon mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-unknown-chromium-darwin.png)

![submit-refused am Desktop mit der Antwort von wallet-api](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-refused-chromium-darwin.png)

![submit-refused auf dem Telefon mit der Antwort von wallet-api](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-refused-chromium-darwin.png)

### Zahlungsbestätigung

**Payment sent**, der Betrag in Sats, **To** mit der kurzen Adresse, **Status** **Waiting for confirmation**,
**Transaction** mit der kurzen Kennung und dem Kopier-Symbol, in derselben grauen Gruppe wie die Fakten der
Zahlungsprüfung. Das Symbol heisst für Screenreader **Copy transaction ID**, nach dem Kopieren **Copied**. **Done** führt zur
Wallet-Startseite zurück. Die Kopfzeile mit **Back** ist auf diesem Schritt nicht da. War die Zahlung schon
abgeschickt, bleibt der Satz **This payment was already submitted.**

![Desktop mit Payment sent, kurzer Kennung und Done](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-done-chromium-darwin.png)

![Telefon mit Payment sent, kurzer Kennung und Done](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-done-chromium-darwin.png)

![Payment sent bei 390×667](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-done-h667-chromium-darwin.png)

![Payment sent bei 390×560](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-done-h560-chromium-darwin.png)

Während eine bestätigte Zahlung gesendet wird, bleiben auf der Startseite **Settings**, **Receive** und
**Send** gesperrt. **Bank purchase** und **To bank** sind dann ebenfalls deaktiviert. Ein Swap wird mit der
Passkey-Wallet nicht bezahlt.

## Kaufen und Verkaufen in der Wallet

**Buy** (/wallet/buy) und **Sell** (/wallet/sell) sind eigene Seiten der Wallet, mit der Kopfzeile der Wallet und
**Back** zu **Receive** bzw. **Send**; Kauf und Verkauf selbst führen nicht in die DFX-App. Ausnahmen sind die Wege,
die das Formular der App auch hat: Hinweise auf eine nötige Identifizierung (KYC) und fehlende Personendaten führen
auf die KYC- bzw. Profilseite der App, ebenso die persönliche IBAN beim Kauf und eine abgelaufene DFX-Anmeldung.
Inhaltlich sind es dieselben Formulare wie unter /buy und /sell der App (Betrag, Währung, Wechselkurs und Gebühren,
beim Verkauf die IBAN), mit einem Unterschied: Die Seiten zeigen keine Blockchain-Adresse und fragen nach keiner.

- **Buy** bietet nur die Assets der Blockchain des Wallet-Netzes an (Bitcoin; auf einem Regtest-Host Bitcoin Regtest). Die
  Wallet meldet sich mit ihrer eigenen
  DFX-Anmeldeadresse bei DFX an; an diese Adresse zahlt DFX den Kauf aus. Es gibt keine Adressauswahl und keine
  Empfangsadresse im Bild. Die Seite zeigt die Bankangaben für die Überweisung wie in der App; **Close** auf dem
  Abschluss führt zurück zur Wallet-Startseite.
- **Sell** zeigt keine Einzahlungsadresse und keinen QR-Code. Statt der Adresse steht dort, dass die Wallet den Betrag
  nach der Bestätigung selbst an DFX sendet und DFX den Erlös auf die gewählte IBAN auszahlt. **Complete transaction in
  your wallet** zahlt aus der Wallet über dieselbe Zahlungsstrecke wie ein Senden. Die IBAN-Auswahl öffnet sich als
  Dialog, den ein Klick daneben oder Escape schliesst. Schlägt die Zahlung fehl, steht dort **The payment from your
  wallet failed. Please try again.**; eine manuelle Überweisung bietet die Seite nie an. Scheitert eine schon
  unterschriebene Zahlung beim Einreichen, zeigt die Seite nur noch diesen Auftrag mit **The payment may have been
  sent.** (bzw. **The payment was refused.**) und **Try again**, das dieselbe Zahlung erneut einreicht; das gilt auch
  nach dem Verlassen und erneuten Öffnen der Seite, solange die Wallet offen bleibt. **Close** auf dem Abschluss führt
  zurück zur Wallet-Startseite.

Das Formular erscheint nur, solange die DFX-Sitzung die eigene der Wallet ist (angemeldet über die Passkey-Wallet mit
ihrer DFX-Anmeldeadresse). Wird die Seite direkt geöffnet (Neuladen, Lesezeichen, Verlauf), meldet sie sich nach dem
Entsperren selbst bei DFX an und bleibt auf derselben Adresse; bis dahin steht dort **Connecting to your DFX account…**.
Schlägt die Anmeldung fehl, zeigt die Seite **DFX could not be reached** mit **Your wallet is fine. Try again in a
moment.** und **Try again**. Solange eine bestätigte Zahlung der Wallet läuft, meldet sich die Seite nicht an und
**Back** ist gesperrt; danach meldet sie sich von selbst an.

Die Aufnahmen von Kamera, Betrag, Prüfung, Abschluss und Empfangen stehen bei 1280×720 und 390×844, dieselben
Schritte zusätzlich bei 390×667 und 390×560.
Der rechte Innenabstand von 52 px (`padding: 0 52px 0 12px`) ist der Platz für die Einheit **sats**. Auf einem
Telefon (Viewport höchstens 639 px breit), auf einem Host unter 720 px Höhe und auf dem Abschluss wird ein
Sende-Schritt, der höher ist als der freie Platz, abgeschnitten statt in der Fläche gescrollt. Auf einem
Desktop mit einer Scrollfläche von mindestens 720 px Höhe werden Betrag und Prüfung nicht abgeschnitten,
solange das sichtbare Fenster den Layout-Viewport nicht beschneidet.

## Einstellungen und Wiederherstellung

Öffne **Settings** über das Zahnrad auf der Wallet-Karte. Unter **Display** wählst du die Währung für das
angezeigte Guthaben und die Sprache der App. Die dunkel hinterlegte Schaltfläche zeigt die aktuelle Auswahl.

![Einstellungen mit Anzeige in CHF und ausgewählter Sprache Englisch](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-settings-display-chromium-darwin.png)

Unter **Help** lädt **Reload data** Guthaben und Verlauf neu. Mit **Check passkey status** siehst du, wie viele
Passkeys zum Konto gehören. Über **Use another passkey** kommst du zurück zur Passkey-Anmeldung.

Wähle unter **Security** die Aktion **Export recovery phrase**. Lies alle sechs Hinweise und bestätige jeden einzeln.
Über **Show recovery phrase** bestätigst du anschließend mit deinem Passkey. Die App zeigt dir die zwölf Wörter
in ihrer Reihenfolge. Schreibe sie auf Papier, bewahre sie sicher auf und schließe die Ansicht mit **Done**.
Wer die Wörter kennt, kann über das Guthaben verfügen.

![Sicherheitshinweise vor der Anzeige der Wiederherstellungswörter](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-recovery-warnings-chromium-darwin.png)

![Sicherheitshinweise und Bestätigungsfelder auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-words-warnings-chromium-darwin.png)

Unter **Danger zone** kannst du den Passkey mit **Block passkey** dauerhaft sperren. Lies den Hinweis, bestätige
das Kontrollkästchen und wähle **Block**. Dafür bestätigst du ein letztes Mal mit deinem Passkey. Danach steht
wieder die Passkey-Anmeldung mit **The passkey wallet was revoked.**
Erscheint eine Fehlermeldung, bleibt sie zusammen mit den Aktionen im Dialog sichtbar.

![Sperrdialog mit bestätigtem Kontrollkästchen und Fehlermeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-revoke-active-chromium-darwin.png)

## Abbildungen

Die Screenshots sind Browseraufnahmen aus dem Testaufbau. In der [Passkey-Screenshotgruppe](../?group=passkey-wallet)
findest du auch die Desktop-Ansicht und die Varianten mit geöffneten Dialogen.
