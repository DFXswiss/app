# Passkey-Wallet

## Wallet öffnen

Wähle in der Login-Karte von DFX **Passkey** und entsperre die Wallet über die Passkey-Anmeldung.

Mit dem Schalter `walletPasskeyOnOpen` (sein Wert je Umgebung steht in `src/config/features/`) fragt die Wallet bei
jedem Öffnen der App oder der Website nach dem Passkey, auch wenn du sie erst vor einer Minute geschlossen hast: in
einem neuen Tab, in einem geschlossenen und wieder geöffneten Tab oder Browser (auch mit wiederhergestellten Tabs), beim
erneuten Start der installierten App, über einen Link in die Wallet und mit **Zurück** von einer anderen Seite. Offen
bleibt sie nur, wenn du denselben, noch offenen Tab neu lädst. Das gilt für eine Wallet mit Passwort genauso: Zuerst
kommt die Passkey-Anmeldung, danach öffnet der auf dem Gerät gemerkte Schlüssel („Keep the wallet unlocked on this
device“) die Wallet, sonst fragt sie nach dem Passwort. Ohne Verbindung zum Wallet-Server erscheint beim Öffnen nur die
Passkey-Anmeldung, keine gespeicherte Ansicht.

Eine Wallet mit E-Mail und Passwort hat keinen Passkey: Beim Öffnen meldest du dich mit **Use e-mail and password** an,
mit deiner E-Mail-Adresse und deinem Passwort; nach einem Passkey fragt sie nie. Sperrt die Wallet in demselben Tab
(auch wenn du mit **Zurück** auf die Seite zurückkehrst), zeigt sie wieder den Anmeldeschritt mit E-Mail und Passwort.
Lädst du denselben, noch offenen Tab neu, bleibt sie offen, wenn du sie auf diesem Gerät entsperrt gelassen hast, sonst
fragt sie nur nach dem Passwort (**Enter the password of your e-mail wallet.**).

Ohne diesen Schalter gilt: Lädst du die Seite neu oder öffnest die Wallet in einem neuen Tab desselben Browsers, bleibt sie offen, ohne erneute
Passkey-Anmeldung, solange die Sitzung gültig ist und du die Wallet in den letzten 15 Minuten benutzt hast (Tippen,
Klicken, Tastatur oder Scrollen auf der sichtbaren Seite; höchstens 12 Stunden nach der Anmeldung; wo eingeschaltet).
Mit dem Schalter gilt das nur für das Neuladen desselben, noch offenen Tabs. Eine nur offene oder im Hintergrund liegende Seite zählt nicht: Lädst du mehr als 15 Minuten nach deiner letzten
Aktivität neu, fragt die Wallet wieder nach dem Passkey. Der Browser behält dafür die Wiederherstellungswörter nur
verschlüsselt: mit einem Schlüssel, den kein Skript exportieren kann, und mit einem Geheimnis der Sitzung, das der
Wallet-Server nur herausgibt, solange die Sitzung gültig ist und benutzt wurde. Eine Kopie des Browserprofils öffnet die
Wörter nach dem Ende der Sitzung oder nach 15 Minuten ohne Aktivität deshalb nicht. Solange die Sitzung gültig ist,
kann aber Schadcode auf der Seite (etwa eine bösartige Browser-Erweiterung) die Wallet öffnen; melde dich mit **Use
another passkey** ab, wenn du ein fremdes oder geteiltes Gerät verlässt. **Use another
passkey** in den Einstellungen, das Sperren des Passkeys und eine DFX-Abmeldung beenden das: Danach fragt die Wallet
wieder nach dem Passkey. Ist die Sitzung abgelaufen oder warst du 15 Minuten nicht aktiv, erscheint die
Passkey-Anmeldung. Weitere Wallets
(**Manage wallets** in den Einstellungen, wo eingeschaltet) zeigt die Wallet nach dem Neuladen nicht: Ihr Schlüssel
kommt aus der Passkey-Anmeldung und bleibt nur im Speicher des Tabs. Wähle **Use another passkey** und melde dich mit
dem Passkey an, dann sind sie wieder da.

![Anmeldung mit Wallet-Vorschau und den Schaltflächen Log in und Create a new wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-available-chromium-linux.png)

Die Anmeldung bietet neben **Log in** auch **Create a new wallet** an (Schalter `walletLoginCreate`, sein Wert je
Umgebung steht in `src/config/features/`). So erstellst du eine Wallet, ohne vorher eine Passkey-Anfrage des Browsers
zu öffnen (#2225). Die Karte ist für jede Wallet gleich, ob Passkey, Passwort oder E-Mail: Die App liest dafür nichts
auf dem Gerät. Nur wenn die Wallet in diesem Tab gesperrt (Inaktivität, ein anderer Tab) oder abgemeldet wurde, zeigt
die Karte allein **Unlock** oder **Log in**; eine E-Mail-Wallet zeigt dann ihren E-Mail-Schritt. Nach dem Neuladen der
Seite, nach **Use another passkey** und nach **Block passkey** bietet die Karte wieder beide an. **Log in** öffnet
immer sofort die Passkey-Anfrage.

Lehnst du die Passkey-Anfrage ab, zeigt die Auswahl oben dieselbe Wallet-Karte ohne Namen und fragt **Do you already
have a DFX wallet?**. Mit **Log in with existing wallet** meldest du dich mit dem Passkey einer bestehenden Wallet an.
Für eine neue Wallet wählst du **Create a new wallet**, gibst einen Namen ein und bestätigst **Create wallet**.

![Willkommensschritt mit Wallet-Vorschau, Namensfeld und Schaltfläche Create wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-welcome-chromium-linux.png)

Gib einen Namen mit höchstens 64 Zeichen und 64 UTF-8-Bytes ein. Sonderzeichen und Emojis können mehr als ein
Byte belegen. Bei ungültigem Namen erscheint die Fehlermeldung rot unter dem Hinweis zum Namen.

![Markiertes Namensfeld mit Fehlermeldung im Dialog zum Erstellen einer Wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-welcome-invalid-chromium-linux.png)

Lehnt die Wallet den Namen ab, steht der Fehler im Willkommensschritt rot unter dem Hinweis zum Namen. Brichst du die
Passkey-Abfrage ab, kommst du mit demselben Namen in den Willkommensschritt zurück. Zeigt das Erstellen eine
Fehlerkarte, wähle **Try again**. Ein eigener Hinweis erscheint, wenn der gewählte
Passkey keine Wallet speichern kann. Passt der Passkey nicht zu den Adressen dieser Wallet, öffnet sich die Wallet
nicht; auch das nennt ein eigener Hinweis, und **Try again** versucht es erneut. Kann die Wallet zu einem Fehler
etwas Bestimmtes sagen, steht ein eigener verständlicher Satz da, zum Beispiel **The wallet service cannot be reached
right now. Your bitcoin is safe. Check your connection and try again in a moment.** Jeder andere Fehler zeigt
**Something went wrong. Your bitcoin is safe. Please try again.**; eine technische Meldung erscheint nie.

![Registrierungsfehler mit einem Hinweis und der Schaltfläche Try again](../screenshots/baseline/passkey-login.spec.ts-passkey-login-error-chromium-linux.png)

![Hinweis auf einen Passkey, der keine Wallet speichern kann](../screenshots/baseline/passkey-login.spec.ts-passkey-login-prf-chromium-linux.png)

Während der neue Passkey entsteht, zeigt zuerst die Wallet-Karte den gewählten Namen, darunter steht **Creating your wallet** mit der DFX-Ladeanimation.
Dein Browser bittet, den Passkey zu speichern. **Cancel** schliesst diese Ansicht, und die App öffnet danach keine Wallet. Die Abfrage des Browsers und die Anfrage an wallet-api laufen dabei weiter, ein Passkey und ein Konto können also trotzdem entstehen.

![Creating your wallet mit der Wallet-Karte, der DFX-Ladeanimation, dem Hinweis zum Speichern des Passkeys und der Schaltfläche Cancel](../screenshots/baseline/passkey-login.spec.ts-passkey-login-creating-chromium-linux.png)

Während der Vorbereitung einer Anmeldung siehst du die DFX-Ladeanimation: Die Buchstaben des DFX-Logos heben sich nacheinander leicht an, und hinter dem Status laufen drei Punkte. Ist auf deinem Gerät reduzierte Bewegung eingestellt, steht das Logo still, und die drei Punkte stehen fest. Läuft die Passkey-Abfrage schon, schliesst **Cancel** diese Ansicht, und die App öffnet danach keine Wallet, auch wenn die Anmeldung im Browser noch zu Ende läuft.

![DFX-Ladeanimation mit Status der Passkey-Anmeldung und Back to DFX oben links](../screenshots/baseline/passkey-login.spec.ts-passkey-login-preparing-chromium-linux.png)

![DFX-Ladeanimation während der Passkey-Abfrage mit der Schaltfläche Cancel](../screenshots/baseline/passkey-login.spec.ts-passkey-login-preparing-ceremony-chromium-linux.png)

Falls sich die Wallet mit dem gewählten Passkey nicht öffnen lässt, wähle **Log in** und bestätige den Passkey dieser Wallet.

![Hinweis bei fehlgeschlagener Passkey-Anmeldung mit den Schaltflächen Log in und Create a new wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-failed-chromium-linux.png)

Zeigt die Anmeldung eine Fehlerkarte, wählst du **Try again** für einen neuen Versuch oder **Create a new wallet**
für eine neue Wallet (Schalter `walletCreateOnError`, sein Wert je Umgebung steht in `src/config/features/`): Das führt in denselben
Willkommensschritt wie auf der Wahl, und **Back** bringt dich zur Fehlerkarte zurück. Nach einem fehlgeschlagenen Erstellen fehlt diese zweite Schaltfläche, weil **Try again** die Wallet
dort schon mit dem gewählten Namen erneut erstellt.

Wenn DFX zu einem Passkey keine Wallet findet, kannst du die Anmeldung wiederholen oder eine neue Wallet erstellen.

![Hinweis für einen Passkey ohne zugeordnete Wallet mit den Aktionen Try again und Create a new wallet](../screenshots/baseline/passkey-login.spec.ts-passkey-login-unknown-chromium-linux.png)

Ein Hinweis mit **Close** zeigt dir, wenn dein Browser oder dein Betriebssystem keine Passkey-Anmeldung erlaubt.

![Hinweis auf eine nicht unterstützte Betriebssystemversion](../screenshots/baseline/passkey-login.spec.ts-passkey-login-os-chromium-linux.png)

Öffnet sich die Wallet innerhalb von Telegram oder einer anderen App, wähle **Open in browser**. Bei Bedarf kannst
du die Adresse mit **Copy link** kopieren und in Safari oder Chrome öffnen. Danach steht auf der Schaltfläche und in
einer Zeile über den Schaltflächen **Copied**, auch für Screenreader; lehnt der Browser das Kopieren ab, steht dort **Clipboard is not
available.** Auf dem iPhone zeigt der Hinweis, wo du das Browsersymbol findest.

![In-App-Browser: der Link konnte nicht kopiert werden](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-entry-inapp-no-clipboard-chromium-linux.png)

![Passkey-Hinweis für den Browser innerhalb einer App auf dem iPhone](../screenshots/baseline/passkey-login.spec.ts-passkey-login-inapp-ios-chromium-linux.png)

### Direkt eine neue Wallet erstellen (/wallet/new)

Mit dem Schalter `walletNewEntry` (Wert in `src/config/features/`) öffnet `/wallet/new` sofort den Willkommensschritt
einer neuen Wallet, für alle, mit oder ohne Einladung (`/wallet/new?invite=…`). Vor **Create wallet** gibt es keine
Anmeldung und keine Passkey-Abfrage. **Log in with existing wallet** und der Weg zurück führen zur Anmeldung unter
`/wallet`; die Einladung bleibt dabei erhalten, wie unter `/wallet?invite=…`. `/wallet` selbst bleibt unverändert.

Ist auf dem Gerät schon eine Wallet (offen, in der Offline-Ansicht oder nach einem Neuladen beim Passwortschritt),
fragt die Seite zuerst: **Open my wallet** öffnet sie, **Create a new wallet** zeigt eine Bestätigung. Erst **Sign out
and create a new wallet** meldet diese Wallet ab, wie **Sign out** in ihren Einstellungen; gelöscht wird sie nicht.
Solange eine Zahlung noch gesendet wird, meldet die Seite nichts ab.

### Mit E-Mail und Passwort, ohne Passkey

Bietet der Wallet-Server die Anmeldung mit E-Mail und Passwort an (seine Funktion `emailPasswordLogin`, die die App
aus seiner Konfiguration liest; ein eigener Schalter der App existiert dafür nicht), bietet die Anmeldung unter
**Log in** auch **Use e-mail and password** an, und der
Willkommensschritt **Use e-mail and password instead**. Die Wallet braucht dann keinen Passkey: Sie ist eine
Passwort-Wallet, deren Passkey-Anmeldung durch die E-Mail-Adresse und das Passwort ersetzt ist. Das Passwort verlässt
das Gerät nie. Das Gerät leitet daraus einen Anmeldenachweis ab, den allein der Wallet-Server prüft, und getrennt
davon den Schlüssel, der die Wiederherstellungswörter auf dem Gerät öffnet. Der Server speichert die E-Mail-Adresse
nicht im Klartext und verschickt keine E-Mail; die Adresse wird nicht bestätigt.

![Anmeldeschritt mit E-Mail-Adresse und Passwort](../screenshots/baseline/passkey-email.spec.ts-passkey-email-login-chromium-linux.png)

Für eine neue Wallet wählst du **Create a new wallet**, gibst die E-Mail-Adresse, zweimal das Passwort (mindestens 10
Zeichen) und den Namen der Wallet ein und bestätigst **Create wallet**. Ein vergessenes Passwort kann niemand
zurücksetzen, auch DFX nicht: Dann öffnen nur noch die zwölf Wiederherstellungswörter die Wallet. Das Absichern dauert
einige Sekunden; währenddessen steht **Securing your wallet. This can take a few seconds…** da.

![Erstellschritt mit E-Mail-Adresse, Passwort, Wiederholung und Wallet-Name](../screenshots/baseline/passkey-email.spec.ts-passkey-email-create-chromium-linux.png)

![Erstellschritt während das Gerät die Wallet absichert](../screenshots/baseline/passkey-email.spec.ts-passkey-email-create-busy-chromium-linux.png)

Gehört zur Adresse schon eine Wallet, steht **There is already a wallet with this e-mail address. Log in instead.**
da, und **I already have a wallet with this e-mail address** führt mit derselben Adresse zur Anmeldung. Eine falsche
Adresse und ein falsches Passwort ergeben dieselbe Meldung **The e-mail address or the password is not correct.**
Nach zu vielen Versuchen nennt die Meldung, nach wie vielen Minuten ein neuer Versuch möglich ist. Ist die Anmeldung
mit E-Mail und Passwort auf dem Server ausgeschaltet, sagt die Wallet das; ohne Verbindung erscheint der übliche
Hinweis, dass der Wallet-Dienst nicht erreichbar ist.

![Hinweis auf eine falsche E-Mail-Adresse oder ein falsches Passwort](../screenshots/baseline/passkey-email.spec.ts-passkey-email-login-failed-chromium-linux.png)

![Hinweis auf zu viele Versuche mit der Wartezeit](../screenshots/baseline/passkey-email.spec.ts-passkey-email-login-rate-limited-chromium-linux.png)

![Hinweis auf eine bestehende Wallet zu dieser E-Mail-Adresse](../screenshots/baseline/passkey-email.spec.ts-passkey-email-create-taken-chromium-linux.png)

Danach ist alles wie bei einer Passwort-Wallet: Guthaben, Verlauf, Senden, Empfangen, Kaufen, Verkaufen und die
Wiederherstellungswörter (sie öffnen sich mit dem Passwort). **Keep the wallet unlocked on this device for 7 days.**
lässt die Wallet auf diesem Gerät entsperrt; ohne diese Wahl fragt die Wallet nach dem Neuladen der Seite nach dem
Passwort. Nach **Sign out** und nach dem automatischen Sperren zeigt die Wallet wieder den Anmeldeschritt mit der
Adresse, die dieser Tab kennt. In den Einstellungen stehen **Change password** (bestätigt mit dem aktuellen Passwort)
und **Sign out**; Passkey-Einträge wie **Use another passkey** und **Block passkey** fehlen.

![Anmeldeschritt nach Sign out mit der bekannten Adresse](../screenshots/baseline/passkey-email.spec.ts-passkey-email-signed-out-chromium-linux.png)

![Einstellungen einer Wallet mit E-Mail und Passwort](../screenshots/baseline/passkey-email.spec.ts-passkey-email-settings-chromium-linux.png)

![Passwortänderung einer Wallet mit E-Mail und Passwort](../screenshots/baseline/passkey-email.spec.ts-passkey-email-password-change-chromium-linux.png)

![Entsperren nach dem Neuladen der Seite](../screenshots/baseline/passkey-email.spec.ts-passkey-email-reload-unlock-chromium-linux.png)

Wo eine Wallet mit Passkey jede Zahlung mit ihrem Passkey bestätigt (Senden, Senden aus einer importierten Wallet,
Verkaufen, Stornieren und Beschleunigen einer Zahlung), bestätigt eine Wallet mit E-Mail und Passwort mit ihrem Passwort; nach einem
Passkey fragt sie nie. Das gilt nur, solange der Wallet-Server die Bestätigung von Zahlungen anbietet (seine Funktion
`transactionPasskeyConfirmation`). Ohne sie geht die Zahlung wie bisher ohne Abfrage hinaus. Kann die Wallet gerade
nicht lesen, ob der Server die Bestätigung verlangt, sendet sie nichts und zeigt **The payment cannot be confirmed right
now. Nothing was sent. Please try again in a moment.** Nach **Confirm and send** fragt die Wallet **Enter the password
of your wallet to confirm this payment.**; das Passwort prüft das Gerät, es verlässt das Gerät nicht. Ein falsches Passwort
zeigt **This password is not correct.** und fragt erneut; **X**, Escape oder ein Klick neben die Abfrage brechen die
Zahlung ab, und nichts wird gesendet. Fehlt dem Server noch der Bestätigungsschlüssel einer älteren Wallet, meldet sich
die Wallet einmal neu an; nach dem Neuladen der Seite fragt sie dafür auch die E-Mail-Adresse. Eine Anmeldung bei
einer anderen Wallet zählt nicht und ergibt **The e-mail address or the password is not correct.**

![Passwortabfrage beim Bestätigen einer Zahlung](../screenshots/baseline/passkey-email.spec.ts-passkey-email-confirm-password-chromium-linux.png)

![Passwortabfrage nach einem falschen Passwort](../screenshots/baseline/passkey-email.spec.ts-passkey-email-confirm-password-refused-chromium-linux.png)

![Passwortabfrage mit E-Mail-Adresse nach dem Neuladen](../screenshots/baseline/passkey-email.spec.ts-passkey-email-confirm-password-address-chromium-linux.png)

Szenarien der Wallet mit E-Mail und Passwort und ihre Tests (wie die PW-Szenarien der Passwort-Wallet; der
Szenarienkatalog aus DFXswiss/app#1964 ist noch nicht auf `develop`, deshalb stehen sie hier):

| ID    | Szenario                                                                               | Tests                                                                                                                |
| ----- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| EM-01 | Wallet mit E-Mail und Passwort erstellen                                               | `e2e-stack/specs/passkey-email.spec.ts`, `e2e/passkey-email.spec.ts`, `src/__tests__/connect-passkey-email.test.tsx` |
| EM-02 | Anmeldung in einem zweiten Browser mit Adresse und Passwort                            | `e2e-stack/specs/passkey-email.spec.ts`                                                                              |
| EM-03 | Falsche Adresse oder falsches Passwort (401), zu viele Versuche mit Wartezeit (429)    | `e2e-stack/specs/passkey-email.spec.ts`, `e2e/passkey-email.spec.ts`, `src/__tests__/passkey-email.test.tsx`         |
| EM-04 | Adresse hat schon eine Wallet (409)                                                    | `e2e-stack/specs/passkey-email.spec.ts`, `e2e/passkey-email.spec.ts`                                                 |
| EM-05 | Anmeldung mit E-Mail auf dem Server ausgeschaltet (403), keine Verbindung              | `e2e/passkey-email.spec.ts`, `src/__tests__/connect-passkey-email.test.tsx`                                          |
| EM-06 | Neuladen der Seite: mit gemerkter Entsperrung offen, sonst Passwortabfrage             | `e2e-stack/specs/passkey-email.spec.ts`, `e2e/passkey-email.spec.ts`, `src/__tests__/passkey-reload.test.ts`         |
| EM-07 | Sign out und automatisches Sperren zeigen den E-Mail-Schritt mit der bekannten Adresse | `e2e-stack/specs/passkey-email.spec.ts`, `src/__tests__/connect-passkey-email.test.tsx`                              |
| EM-08 | Passwort ändern, danach öffnet nur das neue Passwort                                   | `e2e-stack/specs/passkey-email.spec.ts`, `e2e/passkey-email.spec.ts`, `src/__tests__/wallet-client-email.test.ts`    |
| EM-09 | Empfangen und Senden auf Regtest                                                       | `e2e-stack/specs/passkey-email.spec.ts`                                                                              |
| EM-10 | Wiederherstellungswörter mit dem Passwort, sie ergeben die angezeigte Adresse          | `e2e-stack/specs/passkey-email.spec.ts`                                                                              |
| EM-11 | Einstellungen ohne Passkey-Einträge                                                    | `e2e/passkey-email.spec.ts`, `src/__tests__/passkey-email-screens.test.tsx`, `src/__tests__/passkey-desk.test.tsx`   |
| EM-12 | Schalter aus: kein Eintrag, keine Anfrage an die E-Mail-Routen                         | `src/__tests__/connect-passkey-email.test.tsx`, `src/__tests__/wallet-client-email.test.ts`                          |
| EM-13 | Zahlung mit dem Passwort bestätigen, nur mit `transactionPasskeyConfirmation`          | `e2e-stack/specs/passkey-email.spec.ts`, `src/__tests__/wallet-client-confirm.test.ts`                               |
| EM-14 | Bestätigungsschlüssel fehlt (409): neu anmelden, andere Wallet abgelehnt               | `src/__tests__/wallet-client-confirm.test.ts`                                                                        |
| EM-15 | Passwortabfrage auch beim Verkauf über /sell, Sperren oder Abmelden bricht sie ab      | `src/__tests__/passkey-confirm-host.test.tsx`                                                                        |

EM-13 prüft `e2e-stack/specs/passkey-email.spec.ts` gegen das echte wallet-api: Der Fall liest
`features.transactionPasskeyConfirmation` aus `GET /v1/wallet/config`. Ist der Schalter an, bestätigt die Wallet die
Zahlung in der Passwortabfrage mit ihrem Passwort, und die Zahlung wird gesendet; ist er aus, erscheint keine Abfrage.
EM-14 prüfen nur Unit-Tests gegen ein nachgebildetes Wallet-Paket; die Bilder der Passwortabfrage aus
`e2e/passkey-email.spec.ts` zeigen nur die Abfrage, keine echte Bestätigung. Die Passwortabfrage steht einmal in der
App (`src/components/home/wallet/passkey-confirm-host.tsx`), daher fragt auch ein Verkauf über `/sell` nach dem
Passwort (EM-15).

## Guthaben und Verlauf ansehen

Die Startseite zeigt das Gesamtguthaben mit der Guthabengrafik, deine Vermögenswerte (**Your assets**) und den
Transaktionsverlauf. Einen eigenen Adressbereich gibt es nicht: Nur ein Vermögenswert auf einem Netzwerk, auf dem
die Wallet eine Adresse hat, lässt sich aufklappen. Tippst du auf ihn, erscheint darunter diese Adresse mit dem
Kopiersymbol (**Copy address**); ein zweiter Tipp klappt sie wieder zu. Guthaben in Euro oder Franken und
Vermögenswerte auf anderen Netzwerken klappen nicht auf.
Name und Wert einer Zeile teilen sich ihre Breite auf jedem Bildschirm ab 320 px, auch mit den längeren deutschen
Texten: Der Name wird nie schmaler als sein längstes Wort und läuft nie in den Wert, der Wert bekommt den Rest bis zu
seiner ganzen Breite, sodass Betrag und Einheit auf einer Zeile bleiben, wo sie passen. Erst dann bricht der Wert in
seiner eigenen Spalte um (ein Satz wie „… is not available for this wallet right now.“ an seinen Leerzeichen).
Mit dem Schalter `walletAssetIcons` (Werte je Umgebung in `src/config/features/`) zeigt jede Zeile links das Symbol
des Vermögenswerts, etwa das Bitcoin-Symbol. Das Netzwerk steht nur noch darunter, wenn es etwas anderes sagt als der
Name (zum Beispiel **Testnet4**). In der aufgeklappten Bitcoin-Zeile steht das Bitcoin-Symbol statt des
Netzwerknamens über der Adresse; andere Zeilen behalten dort den Namen ihrer Adresse, etwa **Ethereum & EVM** für einen
Token auf Ethereum.
Ohne Liste der Vermögenswerte (wenn wallet-api sie abgeschaltet hat) öffnest du über **Show wallet** die
Wallet-Zeilen mit den Adressen. In den Einstellungen kannst du die Anzeige zwischen CHF, EUR und USD umstellen.

![Wallet-Startseite mit Gesamtguthaben, Transaktionsverlauf und den Aktionen Receive und Send](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-start-chromium-linux.png)

![Wallet-Startseite mit Gesamtguthaben in Euro](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-start-eur-chromium-linux.png)

In der Grafik kannst du zwischen einem Tag, einer Woche, einem Monat, einem Jahr und dem gesamten Zeitraum
wechseln.

![Wallet-Startseite mit Bitcoin-Bestand und der Schaltfläche Copy address](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-expanded-chromium-linux.png)

Wenn die Bitcoin-Kontodaten vorübergehend fehlen, markiert die Wallet die betreffenden Werte als nicht verfügbar
und zeigt die Fehlermeldung. Die Wallet-Adresse bleibt sichtbar, sofern wallet-api ihren Empfangsindex schon
genannt hat; vorher steht in der Bitcoin-Zeile **The receive address is not known yet. Please try again in a few
seconds.**

![Aufgeklappte Wallet bei nicht verfügbaren Bitcoin-Kontodaten](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-bitcoin-offline-chromium-linux.png)

Unter **History** stehen die jüngsten Transaktionen. **Show more** erweitert die Liste. Ein ausstehender Vorgang
zeigt seinen Status unter dem Datum.

Mit dem Schalter `walletOnchainIcon` (sein Wert je Umgebung steht in `src/config/features/`) markiert ein kleines
Kettensymbol, was direkt auf der Blockchain liegt (Tooltip **On-chain**): die Empfangsadresse einer aufgeklappten
Vermögenswert-Zeile neben ihrem Netzwerk (nicht die Spark-Adresse), die eigenen Blockchain-Transaktionen im Verlauf
neben ihrem Titel und die Zeile **Network** auf der Transaktionsseite. So lässt sich On-Chain später von anderen
Ebenen wie Lightning (Spark) unterscheiden.

![Wallet-Verlauf mit eingehenden und ausgehenden Transaktionen sowie der Aktion Show more](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-populated-chromium-linux.png)

![Erweiterter Verlauf nach der Auswahl von Show more](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-expanded-chromium-linux.png)

Zahlungen, die wallet-api noch sendet oder nicht senden konnte, stehen im Verlauf als **Sent Bitcoin**, mit dem Status
von wallet-api unter dem Datum: **Being sent** (wallet-api hält die signierte Zahlung, das Netzwerk hat sie noch nicht
angenommen), **Sent, waiting for confirmation**, **Cancelling…** (gelb, der Vorgang läuft noch), **Refused by the
Bitcoin network** oder **Could not be sent** (rot, die Zahlung ist nicht angekommen). Eine eigene Liste dafür gibt es
nicht. Hat der Verlauf die Zahlung schon (ihre unbestätigte Zeile), nennt diese Zeile den Status von wallet-api statt
**Unconfirmed** oder **Pending**; sonst steht die Zahlung als eigene Zeile oben im Verlauf. Der Status kommt aus der
Kontoantwort von wallet-api (`unresolvedPayment`, `outgoing`) und ist deshalb auch nach einem Neuladen oder einer neuen
Anmeldung da; die App hält dafür nichts selbst fest. Eine bestätigte Zahlung steht mit ihrer eigenen Zeile im Verlauf.
Ein Tippen auf die Zeile öffnet die Transaktionsseite der Zahlung mit demselben Status.
Lädt der zusammengeführte Verlauf noch oder konnte er nicht laden, stehen diese Zahlungen trotzdem als Zeilen über
**Loading transactions…** bzw. **Could not load transactions.**

![Startseite mit zwei Zahlungen im Verlauf: eine wird gesendet, eine wurde vom Netzwerk abgelehnt](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-home-outgoing-chromium-linux.png)

Mit dem Schalter `walletPullToRefresh` (sein Wert je Umgebung steht in `src/config/features/`) lädt die Startseite
der installierten App (vom Home-Bildschirm, ohne Adressleiste und ohne Neuladen-Knopf des Browsers) Guthaben, Verlauf
und die ausgehenden Zahlungen auch ohne die Einstellungen neu, auf demselben Weg wie **Reload data**: Neben **Settings**
steht ein Knopf **Reload wallet**, dessen Pfeil sich dreht, solange das Laden läuft, und ein Zug nach unten lädt
ebenfalls neu: Steht die Seite ganz oben, zeigt sie beim Ziehen **Pull down to reload**, ab der Schwelle **Release to
reload**, und nach dem Loslassen **Reloading…**, bis die Daten da sind. Ein Zug, während schon geladen wird, ein
Fenster wie die Einstellungen offen ist, das Gerät offline ist oder die Wallet ihren zuletzt synchronisierten Stand
offline zeigt, lädt nichts. Im Browser-Tab, der sein eigenes
Neuladen hat, gibt es weder Knopf noch Zug; ist der Schalter aus, auch in der installierten App nicht, und die Daten
lädt **Reload data** in den Einstellungen neu.

![Startseite der installierten App, während nach unten gezogen wird](../screenshots/baseline/passkey-pull-refresh.spec.ts-passkey-pull-armed-chromium-linux.png)

![Startseite, während das Neuladen läuft](../screenshots/baseline/passkey-pull-refresh.spec.ts-passkey-pull-reloading-chromium-linux.png)

![Transaktionsseite einer Zahlung, die wallet-api noch sendet](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-sending-chromium-linux.png)

### Zahlung stornieren

Diese Funktion steht hinter dem Schalter `walletBitcoinCancel` (sein Wert je Umgebung steht in `src/config/features/`) und braucht den Schalter `bitcoinCancel` von wallet-api. Eine eigene ausgehende Zahlung, die noch in keinem
Block ist, kannst du stornieren, wie in der DFX Bitcoin Wallet (BTC Taro): Die Wallet sendet eine neue Transaktion mit
höherer Netzwerkgebühr, die dieselben Coins ausgibt und den Betrag an deine eigene Wallet zurückzahlt (Replace-by-Fee).
Sobald sie bestätigt ist, kann die ursprüngliche Zahlung nicht mehr ankommen.

Ob eine Zahlung storniert werden kann, entscheidet wallet-api: nur dann steht auf der Transaktionsseite der Zahlung
**Cancel payment**. Die Startseite selbst bietet **Cancel payment** nicht an: tippe auf die Zeile der Zahlung im
Verlauf, dann öffnet sich ihre Transaktionsseite. wallet-api baut die Ersatz-Transaktion und berechnet ihre
Gebühr; das Gerät prüft, dass sie ausschliesslich an diese Wallet zurückzahlt und ihre Gebühr die Grenze unten nicht
übersteigt, und signiert sie erst dann.
**Cancel this payment?** zeigt zuerst **Preparing the cancellation…**, dann **Refund to your wallet** (was
zurückkommt), **New network fee** und, wenn das Gerät sie nachgewiesen hat, **Network fee paid so far**. Nachgewiesen
ist die Gebühr der ursprünglichen Zahlung, wenn wallet-api deren signierte Transaktion mitschickt und das Paket
`@dfx.swiss/wallet` sie auf dem Gerät prüft: ihr Hash ist die Transaktions-ID der gewählten Zahlung, sie gibt genau die
Eingänge der Ersatz-Transaktion aus, deren Beträge das Gerät belegt hat, die Wallet hat sie signiert (jeder Eingang
trägt eine gültige Signatur des Schlüssels, dem der ausgegebene Betrag gehört), und ihre Gebühr (Eingänge minus
Ausgänge) ist nicht negativ und die, die wallet-api meldet; sonst lehnt das Gerät ab (**The cancellation could not be
verified on this device. Nothing was signed.**, derselbe Satz wie für eine Stornierung, die nicht an diese Wallet
zurückzahlt). Die neue Gebühr darf höchstens das
Grössere von zwei Grenzen sein: was eine Ersatz-Transaktion zum aktuellen schnellen Satz braucht, oder was die
Ersatzregeln für genau diese Zahlung verlangen (ihre Gebühr plus 0,1 sat/vB der Ersatzgrösse, oder mehr als ihr eigener
Satz) plus 1 sat/vB Reserve. Darüber lehnt das Gerät ab, bevor die Stornierung angezeigt wird (**The network fee rate of
this payment is above the current fast rate.**). Eine Zahlung mit einem eigenen Satz über dem schnellen bleibt so
stornierbar. Schickt wallet-api die signierte Transaktion nicht mit, rechnet das Gerät mit der gemeldeten Gebühr
(höchstens 1000 sat/vB) und zeigt sie nicht an; eine Zahlung, deren eigene Gebühr darüber liegt (etwa weil sie
unbestätigte Vorgänger mitbezahlt hat), kann dann nicht storniert werden, bis wallet-api die signierte Transaktion
mitschickt (DFXswiss/wallet-api#173). Weil ein Server die signierte Transaktion auch weglassen kann, ist diese Grenze
der schlimmste Fall, bis die App eine Stornierung ohne sie ablehnt. Ohne die signierte Transaktion bindet nichts die
Eingänge der Ersatz-Transaktion an die gewählte Zahlung (das Gerät prüft nur, dass es die von wallet-api gemeldeten
Eingänge dieser Wallet sind): ein lügender Server bestimmt also, wie viele Münzen der Wallet sie ausgibt, und mit jedem
weiteren Eingang wächst die Grenze, im schlimmsten Fall um etwa 69 000 sats; das Geld kommt trotzdem an die Wallet
zurück, abzüglich dieser Gebühr. **Cancel payment** signiert und sendet (**Sending the
cancellation…**), **Keep payment** schliesst die Prüfung sofort und gibt die vorbereitete Stornierung frei; ebenso,
wenn du die Seite verlässt. Bleibt das Einreichen ohne Antwort, steht **The cancellation may have been sent.** mit
**Try again**, das dieselbe signierte Stornierung noch einmal einreicht, nie eine neue. Lehnt wallet-api das Einreichen
ab, sprechen die Texte von der Stornierung, nie von der Zahlung, die ja gesendet ist: **The cancellation was not
sent. The payment is still waiting for confirmation.**, bei einer abgelaufenen Stornierung **This cancellation has
expired. Nothing was sent. Cancel payment prepares a new one.**

![Stornierung wird vorbereitet](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-preparing-chromium-linux.png)

![Stornierung wird gesendet](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-sending-chromium-linux.png)

![Von wallet-api abgelehntes Einreichen der Stornierung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-submit-refused-chromium-linux.png)

![Einreichen der Stornierung ohne klare Antwort, mit Try again](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-may-be-sent-chromium-linux.png)

![Vorläufig abgelehntes Einreichen der Stornierung, mit Try again](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-submit-retryable-chromium-linux.png)

![Abgelaufene Stornierung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-expired-chromium-linux.png)

Im Verlauf steht eine Zahlung, deren Stornierung läuft, mit dem Status **Cancelling…** (deutsch: Stornierung läuft);
ist sie storniert, steht im Verlauf nur noch die Ersatz-Transaktion mit ihrer Gebühr, und der Kontostand ist der von
wallet-api.

![Startseite mit einer Zahlung, die storniert wird](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-home-outgoing-cancelling-chromium-linux.png)

![Startseite mit einer stornierbaren Zahlung im Verlauf, ohne eigenes Cancel payment](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-home-outgoing-cancel-chromium-linux.png)

![Prüfung der Stornierung mit Rückzahlung und neuer Netzwerkgebühr](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-review-chromium-linux.png)

![Transaktionsseite nach dem Senden der Stornierung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-sent-chromium-linux.png)

Lehnt wallet-api ab, steht ihr Satz in der Prüfung, zum Beispiel **This payment is already confirmed and can no longer
be cancelled.**

![Abgelehnte Stornierung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-error-chromium-linux.png)

Danach zeigt die Transaktionsseite den Stand, den wallet-api meldet, in Titel und Status gleich: die Stornierung wird
gesendet oder wartet auf Bestätigung (**Cancelling…**), die Zahlung ist storniert und der Betrag zurück
(**Cancelled**), die Zahlung wurde zuerst bestätigt und ist deshalb nicht storniert (**Sent Bitcoin**, Status
**Confirmed**), oder das Netzwerk hat die Stornierung abgelehnt (**Sent, waiting for confirmation**); dann bietet die
Seite **Cancel payment** erneut an. Solange die Stornierung wartet, liest die Seite den Stand von wallet-api alle
30 Sekunden neu.

![Stornierung wartet auf Bestätigung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-pending-chromium-linux.png)

![Stornierte Zahlung mit Rückzahlung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancelled-chromium-linux.png)

![Zahlung wurde vor der Stornierung bestätigt](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-confirmed-first-chromium-linux.png)

![Vom Netzwerk abgelehnte Stornierung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-failed-chromium-linux.png)

### Transaktion beschleunigen

Diese Funktion folgt dem Schalter `bitcoinSpeedUp` von wallet-api (`features` von `GET /v1/wallet/config`); die App hat
keinen eigenen Schalter dafür. Ist er aus, fehlt er, ist die Konfiguration nicht gelesen oder schlug das Lesen fehl,
bietet die App nichts davon an. Was wallet-api zu einer Zahlung schon gemeldet hat (eine schnellere Version, eine
Transaktion, die eine eingehende Zahlung beschleunigt), liest sie aus der Zahlung selbst: ein späteres Lesen der
Konfiguration ändert nicht, wie eine angezeigte Zahlung heisst. Ist der Schalter bei wallet-api aus, meldet wallet-api
davon nichts, und alles sieht aus wie ohne diese Funktion.
Eine Transaktion, die noch in keinem Block ist, kannst du
beschleunigen, für eine Passkey-Wallet, eine Passwort-Wallet und eine Wallet mit E-Mail und Passwort gleich:

- **Eigene ausgehende Zahlung:** Die Wallet sendet die Zahlung noch einmal mit höherer Netzwerkgebühr
  (Replace-by-Fee). Empfänger und Betrag bleiben gleich; nur eine der beiden Transaktionen kann bestätigt werden.
- **Eingehende Zahlung:** Die Wallet sendet den unbestätigten Betrag an sich selbst weiter, mit einer Gebühr, die auch
  die eingehende Zahlung bezahlt (Child Pays for Parent), so dass beide früher bestätigt werden. Die Prüfung sagt dazu:
  **You do not need to wait for this payment to be confirmed. You can already send the amount on: unconfirmed incoming
  amounts can be sent directly.** (deutsch: Du musst nicht auf die Bestätigung dieser Zahlung warten. Du kannst den
  Betrag schon jetzt weitersenden: Unbestätigte Eingänge lassen sich direkt weitersenden.) Der Hinweis steht erst, wenn
  wallet-api für diese Zahlung ein Weitersenden an die Wallet vorbereitet hat, und von da an in jedem Schritt der
  Prüfung: Damit ist belegt, dass der Betrag weitergesendet werden kann (wallet-api kennt die unbestätigten Vorgänger und
  sie liegen in seinen Grenzen). Solange die Prüfung vorbereitet, und wenn wallet-api schon die erste Rate ablehnt,
  steht er nicht; ebenso nicht, wenn wallet-api die Prüfung beendet, etwa weil es die unbestätigten Vorgänger nicht
  kennt oder sie über seinen Grenzen liegen: Einen solchen Betrag sendet auch das gewöhnliche Senden noch nicht weiter.

Ob eine Transaktion beschleunigt werden kann, entscheidet wallet-api: nur dann steht auf ihrer Transaktionsseite
**Speed up**, neben **Cancel payment**, nie auf der Startseite. Kann eine unbestätigte Transaktion nicht beschleunigt
werden, steht der Grund statt des Knopfs (ausser die Seite sagt ihn schon selbst: bestätigt, storniert, eine Stornierung
oder die Zahlung selbst ist unterwegs), zum Beispiel **This transaction cannot be sped up.**, **Another payment already
spends part of this transaction, so it cannot be sped up now.** für eine Zahlung, deren Betrag eine andere Zahlung schon
weitersendet (auch eine Zahlung des Empfängers), oder **The amount of this transaction is already used by another payment, so it cannot be
sped up now.** Weiss wallet-api über eine eingehende Transaktion oder die unbestätigten Transaktionen, von denen sie
abhängt, noch nicht genug (wallet-api#204), steht **Not everything about this transaction or the unconfirmed
transactions it depends on is known yet, so it cannot be sped up now. Please try again later.**; hängt sie von zu vielen
unbestätigten Transaktionen ab (wallet-api#204), steht
**This transaction depends on too many unconfirmed transactions. Please wait for a confirmation and try again.**; einen Grund, den die App
nicht kennt, nennt sie mit **This transaction cannot be sped up.**, nie mit nichts. Andere Gründe nennt wallet-api erst,
wenn die Prüfung die Beschleunigung vorbereitet, zum Beispiel für
eine Zahlung, die alles gesendet hat, bei der gewählten Rate über dem Feld der Rate: **At 3 sat/vB this payment cannot be
sped up: it sent everything, and the wallet has no further confirmed coins worth more than their own network fee at this
rate.** Nur der Klick öffnet die Prüfung;
kein Link, kein Parameter und nichts Gespeichertes tut es, und nichts davon bleibt auf dem Gerät.

**Speed up this payment?** (oder **Speed up this incoming payment?**) zeigt zuerst **Preparing the speed-up…**, dann
**Current fee rate**, **New fee rate** (vorgeschlagen ist die schnelle Rate; liegt sie unter dem, was ein Ersatz
mindestens zahlen muss, bereitet die Prüfung ohne Hinweis zur nächsten Rate vor, die wallet-api nennt (`min` von
`FeeRateTooLow`: auf develop die eine Untergrenze, mit wallet-api#204 die erste mögliche Rate von der gewählten an
aufwärts; eine tiefere kann dort auch gehen); lehnt wallet-api eine Rate ab, die du eingibst, sagt sie es: **At 2
sat/vB this speed-up is not possible. The figures below are prepared at 2.1 sat/vB, the next fee rate up from it that
is. Because fees are whole satoshis, the new fee rate can be slightly higher.** Liegt diese Rate über der höchsten, die
das Feld annimmt, endet die Prüfung mit **At 10 sat/vB this speed-up is not possible, and the next fee rate to try,
150 sat/vB, is above 100 sat/vB, the highest fee rate offered here.** **New fee rate** zeigt die Rate der vorbereiteten Gebühr, die
wallet-api auf ganze Satoshis aufrundet; sie kann deshalb einen Schritt über der gewählten Rate liegen. Zahlt die
Zahlung für unbestätigte Vorgänger mit, ist **Current fee rate** die Rate, zu der ein Miner die laufende Version mit
ihnen nimmt, und **New fee rate** dieselbe Rate der Beschleunigung (`packageFeeRate` von wallet-api#204), nicht die viel
höhere eigene Rate der Beschleunigung, die das Gerät prüft; sendet wallet-api das Feld auch für eine eingehende
Zahlung, steht es dort ebenso; ohne dieses Feld steht wie bisher die Rate, die wallet-api sendet. Lehnt wallet-api die
Rate einer eingehenden Zahlung mit `ParentFeeSufficient` ab (auf develop: die Zahlung zahlt mit ihren unbestätigten
Vorgängern die Rate schon; mit wallet-api#204: die Rate liegt nicht über ihrer aktuellen Rate, auf 0,1 sat/vB
aufgerundet, die Zahlung kann also etwas weniger zahlen), bleibt die Prüfung mit dem Feld der Rate offen: **At 3
sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.**, und erst eine höhere Rate bereitet
etwas vor; gilt das sogar für die höchste Rate des Felds, endet die Prüfung mit **No fee rate up to 100 sat/vB can
speed up this transaction.** (mit der höchsten Rate, nach der entschieden wurde). Die Grenzen des Felds sind auch für
ein Kind die von wallet-api; eine untere Grenze aus seiner aktuellen Rate leitet die App nicht ab, wallet-api
entscheidet. Es gilt das neueste Wort von wallet-api zu den Grenzen: die `feeRateLimits` einer Vorbereitung oder
`min` und `max` einer Ablehnung `FeeRateOutOfRange`, was zuletzt kam, vor `GET fees` beim Öffnen, auch im Feld nach
einer Ablehnung und für die höchste Rate), **Additional network fee**, **New total network fee**, bei einer ausgehenden Zahlung **Recipient** und
**Amount**, wie das Gerät sie aus der geprüften Transaktion liest, und **Stays in your wallet**. Mit dem Schalter
`walletFiatValues` stehen die neue Gesamtgebühr und der Betrag auch in der Anzeigewährung, aber nur, wenn die Werte von
wallet-api genau zu den geprüften Sats passen; sonst steht keiner der beiden Werte. Bereitet wallet-api beim Bestätigen
etwas anderes vor als gezeigt (irgendeine der gezeigten Zahlen), zeigt die Prüfung zuerst die neuen Zahlen. Die Rate lässt sich in
den angezeigten Grenzen ändern (**Apply** bereitet neu vor); eine hohe Gebühr muss eigens bestätigt werden. **Speed up**
signiert und sendet (**Sending the speed-up…**): das Gerät signiert nie mehr als die angezeigte Gebühr, und bereitet
wallet-api inzwischen andere Zahlen vor (auch eine höhere Gebühr), zeigt die Prüfung sie zuerst an (**The figures of the speed-up changed. Check
them and confirm again.**). Solange wallet-api sein Merkmal `transactionPasskeyConfirmation` eingeschaltet hat,
bestätigst du die Beschleunigung nach **Speed up** und vor dem Signieren mit deinem Passkey, genau wie eine Zahlung oder
eine Stornierung, bei einer Passwort-Wallet ebenso mit dem Passkey allein; eine Wallet mit E-Mail und Passwort hat keinen
Passkey und bestätigt mit ihrem Passwort (**Enter the password of your wallet to confirm this payment.**, wie oben). Die
Vorbereitungen der Prüfung fragen nie nach einer Bestätigung. Brichst du die Passkey-Abfrage ab, steht **Not confirmed
with your passkey. Nothing was sent.** an der Stelle der Prüfung, kann der Passkey nicht bestätigen, **Your passkey could
not confirm this. Nothing was sent. Please try again.**; brichst du die Passwortabfrage ab, steht **The payment was not
confirmed. Nothing was sent.**, wird die Bestätigung mit dem Passwort abgelehnt, **The payment could not be confirmed.
Nothing was sent. Please try again.**; in allen Fällen ist die vorbereitete Beschleunigung freigegeben und nichts
signiert. **Try again** nach einem
Einreichen ohne Antwort reicht dieselbe signierte Beschleunigung mit derselben Bestätigung ein, ohne neue Abfrage.
**Keep as it is** schliesst die Prüfung und gibt die vorbereitete Beschleunigung frei; ebenso,
wenn du die Seite verlässt. Bleibt das Einreichen ohne Antwort, steht **The speed-up may have been sent. Try again
submits this same speed-up again.** mit **Try again**, das dieselbe signierte Beschleunigung noch einmal einreicht,
und **Keep as it is**. Lehnt wallet-api die Beschleunigung bei der gewählten Rate ab und kann eine andere Rate helfen
(zu wenig bestätigte Coins, zu viele Coins für eine Transaktion, ein zu kleiner eingehender Betrag, eine Rate unter dem
Minimum oder ausserhalb der Grenzen, eine Rate, die schon bezahlt ist), bleibt die Prüfung mit dem Feld der Rate offen und
nennt die Ablehnung für diese Rate, zum Beispiel **At 3 sat/vB the higher network fee cannot be paid from the confirmed
coins of this wallet. A lower fee rate, still above the current one, may be payable.** Bei der Rate, die
wallet-api genannt hat, rät kein Satz zu einer tieferen: **At 2.1 sat/vB the higher network fee cannot be paid from the
confirmed coins of this wallet.** Jede andere Ablehnung beendet die
Prüfung, und die Seite zeigt den Satz an ihrer Stelle; einen Button «Close» unten gibt es nicht, der Weg zurück ist oben
links.

Bittet wallet-api nur zu warten (die Adressen der Wallet sind noch nicht gelesen, `AccountSyncPending`, oder die Kette,
die Gebühren oder eine andere Vorbereitung der Wallet brauchen einen Moment), bleibt die Prüfung bei **Preparing the
speed-up…** und fragt nach 2 Sekunden von selbst noch einmal, höchstens dreimal; währenddessen beendet **Keep as it is**
die Prüfung. Wartet wallet-api danach noch immer, steht über dem Feld der Rate **The data is being updated. Please try
again in a minute.** (Adressen, Kette oder Gebühren) oder **Another payment of this wallet is being prepared. Please try
again in a moment.** (eine andere Vorbereitung der Wallet, `SpendLockBusy`), und **Apply** fragt erneut, ohne die Prüfung
neu zu öffnen. Ein Klick fragt so höchstens viermal bei einer Rate, fünfmal mit der tiefsten Rate, die wallet-api nennt. Bei einer eingehenden Zahlung steht der
Hinweis, dass der Betrag nicht warten muss, erst, wenn wallet-api ein Weitersenden vorbereitet hat (siehe oben); zahlt
die Zahlung die vorgeschlagene Rate schon und erscheint nur das Feld der Rate, steht er noch nicht.

![Transaktionsseite mit Speed up neben Cancel payment](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-offer-chromium-linux.png)

![Prüfung der Beschleunigung einer ausgehenden Zahlung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-review-chromium-linux.png)

![Prüfung der Beschleunigung einer eingehenden Zahlung mit dem Hinweis](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-incoming-review-chromium-linux.png)

![Eingehende Zahlung, die die vorgeschlagene Rate schon zahlt: nur das Feld der Rate, noch ohne den Hinweis](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-incoming-rate-chromium-linux.png)

![Hohe Gebühr: Speed up erst nach der Bestätigung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-high-fee-chromium-linux.png)

![Von wallet-api bei dieser Rate abgelehnte Beschleunigung, mit dem Feld der Rate](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-error-chromium-linux.png)

![Grund statt Speed up](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-reason-chromium-linux.png)

Danach zeigt die Transaktionsseite den Stand, den wallet-api meldet, mit beiden Transaktionen: die schnellere wird
gesendet (**Speeding up…**), sie ist bestätigt (**This payment was confirmed with the higher network fee.**), die
ursprüngliche wurde zuerst bestätigt (**Confirmed, without the speed-up**), oder das Netzwerk hat die schnellere
abgelehnt (**The Bitcoin network refused the faster transaction. The original one is still waiting for
confirmation.**) oder wallet-api konnte sie nicht senden (**The faster transaction could not be sent. The original one is
still waiting for confirmation.**). Bei einer eingehenden Zahlung sagt die Seite, was beide Transaktionen getan haben:
im selben Block (**This payment was confirmed together with the transaction that sped it up.**), oder die eingehende
Zahlung war schon vorher in einem Block, weil ihre eigene Gebühr reichte (**This payment was confirmed before the
transaction that was meant to speed it up. It was confirmed without the speed-up.**); fehlt eine Blockhöhe, sagt sie nur,
dass beide bestätigt sind. Die Seite der Überweisung an dich selbst sagt dann **The incoming payment was confirmed
without this transfer. This transfer now only moves the amount within your wallet and waits for confirmation.** Diese
Überweisung ist für wallet-api eine Zahlung wie jede andere: ihre Seite bietet **Speed up** und **Cancel payment** an,
solange wallet-api es erlaubt. Sobald eine Version einer Zahlung in einem Block ist, bietet die Seite nichts mehr an,
auch wenn wallet-api sie noch sendet. Nach einer Beschleunigung bietet die Seite **Cancel payment** weiter an, solange
wallet-api es erlaubt: bei eingeschaltetem Schalter storniert der Klick die laufende Version (`currentTxid`); nennt
wallet-api beim Stornieren eine neuere Version (`replacedBy`), storniert der nächste Klick diese. Ist der Schalter danach
aus (so gelesen, nicht nur ungelesen), nennen die Zeilen keine laufende Version, und erst ein wallet-api, das `replacedBy`
weitergibt (wallet-api#204), nennt sie; vorher steht
**A faster version of this transaction takes its place. This payment cannot be cancelled here now.**;
nach einer Stornierung keine Beschleunigung. Der Verlauf zeigt die Zahlung einmal: solange die schnellere Transaktion
wartet, als **Speeding up…**, danach mit der wirklich bezahlten Gebühr; eine Transaktion, die eine eingehende Zahlung beschleunigt, steht als eine Überweisung an
dich selbst, die nur ihre Gebühr kostet. Wird eine beschleunigte Zahlung storniert, zeigen die Seite der Zahlung und die
Seite der Stornierung (im Verlauf eine Überweisung an dich selbst) dieselben zwei Transaktionen mit demselben Stand:
zuerst die schnellere Version, die wartet oder bestätigt wurde, mit ihrer eigenen Gebühr, dann die Stornierung.

Ein Verkauf an DFX bleibt auch beschleunigt ein Verkauf (wallet-api gibt der schnelleren Transaktion denselben Verkauf
mit): die Seite heisst in jedem Stand **Sale of Bitcoin**, die Prüfung **Speed up this sale?** ohne Empfänger, solange die
schnellere Transaktion wartet, steht **Sale is being sped up…** (auch im Verlauf, als eine Zeile **Sold**), danach **Sale
confirmed, DFX is processing it** (oder **Sale confirmed without the speed-up, DFX is processing it**), und die Sätze
und die beiden Transaktionen sprechen vom Verkauf. Einen Verkauf beschleunigt keine Überweisung an dich selbst: die gibt
es nur für eine eingehende Zahlung.

![Verkauf, dessen schnellere Transaktion bestätigt ist](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-sped-up-sale-chromium-linux.png)

![Beschleunigung wird gesendet](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-sent-chromium-linux.png)

![Mit der höheren Gebühr bestätigt](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-sped-up-chromium-linux.png)

![Ohne die Beschleunigung bestätigt](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-confirmed-first-chromium-linux.png)

![Vom Netzwerk abgelehnte Beschleunigung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-failed-chromium-linux.png)

![Eingehende Zahlung, die beschleunigt wird](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-child-pending-chromium-linux.png)

![Startseite mit einer Zahlung, die beschleunigt wird](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-home-outgoing-speeding-up-chromium-linux.png)

Ohne bisherige Transaktionen zeigt der Verlauf **No transactions yet.**

![Leerer Transaktionsverlauf](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-empty-chromium-linux.png)

Wenn weitere Einträge gerade geladen werden, siehst du Platzhalter. Falls das Laden fehlschlägt, wähle **Try again**.

![Hinweis beim fehlgeschlagenen Laden weiterer Transaktionen und Schaltfläche Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-error-chromium-linux.png)

### Zusammengeführter Verlauf mit Belegen

Mit dem Schalter `walletBusinessHistory` (sein Wert je Umgebung steht in `src/config/features/`) zeigt **History** den Verlauf, den
wallet-api zusammenführt: Käufe, Verkäufe, Tausche, Bankeinzahlungen, Auszahlungen aus dem Guthaben in EUR und CHF
(**Bank payout**) und die Blockchain-Transaktionen der Wallet. Ein Tausch steht als ein Eintrag mit beiden Beträgen da;
eine Bankeinzahlung, die DFX noch keinem Auftrag zuordnen konnte, heisst **Unassigned bank deposit**. Ist das DFX-Konto
nicht mit der Wallet verknüpft, enthält der Verlauf nur die Transaktionen der Wallet selbst. Über der Liste steht kein
Hinweis zur Verknüpfung, weder vor noch nach der Verknüpfung.

Die Verknüpfung entsteht einmal, bei der DFX-Anmeldung, die es ohnehin gibt: Meldest du dich mit dieser Wallet für einen
Kauf oder Verkauf bei DFX an, lässt die App DFX mit derselben Anmeldung einen Lesezugriff auf den Transaktionsverlauf
deines DFX-Kontos ausstellen und gibt nur diesen Zugriff an wallet-api weiter. Es gibt keine zweite Anmeldung und keine
eigene Zustimmungsseite. Der Zugriff kann kein Geld bewegen und dein Konto nicht ändern. Nimmt wallet-api den Zugriff
nicht an, widerruft die App ihn sofort wieder bei DFX. Wird die Verknüpfung gerade entfernt, ist sie entfernt oder hat
DFX sie abgelehnt, stellt eine spätere Anmeldung sie nicht von selbst wieder her. Wiederherstellungswörter, Schlüssel
und Passwort bleiben auf dem Gerät. Danach zeigt der Verlauf auch die Käufe, Verkäufe, Tausche, Bankeinzahlungen und
Auszahlungen des DFX-Kontos.

Ausstehende, laufende und nicht zugeordnete Einträge sind gelb mit ihrem Zustand markiert; fehlgeschlagene und
zurückerstattete Einträge nennen ihren Zustand rot. Ein Kauf, Verkauf, Tausch oder eine Auszahlung, die fehlschlug oder
zurückkam, zeigt den Betrag, der bezahlt wurde; was zurückkam, steht auf ihrer Seite unter **Returned to you**. Eine
zurückerstattete Bankeinzahlung zeigt beide Beträge, die Einzahlung und die Rückzahlung an den Absender.

In den Einstellungen der Wallet, unter **Export**, lädt **Export for CoinTracking (CSV)** alle abgeschlossenen Einträge als CSV-Datei für CoinTracking.
**Export without the DFX account (CSV)** lässt die Käufe, Verkäufe, Tausche und Empfehlungsprämien weg, die der
CoinTracking-Export des DFX-Kontos schon enthält, damit nichts doppelt gezählt wird. Die Exporte stehen dort nur,
solange die Startseite den zusammengeführten Verlauf zeigt; die Startseite selbst zeigt keine Export-Knöpfe.

![Zusammengeführter Verlauf mit einem Tausch, einem ausstehenden Kauf und einer nicht zugeordneten Einzahlung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-business-history-chromium-linux.png)

Ein Eintrag öffnet seine eigene Seite mit Status, Zeiten, Beträgen, Gebühren, Kursen, Zahlungsart, DFX-Referenz und
den Blockchain-Transaktionen; bei einem Geschäft von DFX auch mit dem DFX-Status und seinem Grund, zum Beispiel
**KYC required**. **Download receipt (PDF)** lädt den Beleg in der Währung der Wallet und der Sprache der
Seite. Kann wallet-api keinen Beleg erstellen, nennt die Seite den Grund, zum Beispiel einen fehlenden Kurs.

![Seite eines Tauschs mit Gebühren, Kurs, Zeiten und beiden Blockchain-Transaktionen](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-business-detail-swap-chromium-linux.png)

Ein Eintrag des Guthabens in EUR und CHF nennt als DFX-Referenz die Auftragsnummer bei DFX und zeigt unter **Balance
movements** die Bewegungen des Guthabens, die zu ihm gehören, mit Art, Betrag und Buchungszeit; bei einer
zurückgekommenen Auszahlung zum Beispiel die Reservierung, die gesendete und die zurückgekommene Auszahlung.

![Seite einer zurückgekommenen Auszahlung mit dem Betrag, der zurückkam, der Auftragsnummer und den Bewegungen des Guthabens](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-business-detail-payout-returned-chromium-linux.png)

Die Seite einer zurückerstatteten Bankeinzahlung zeigt beide Beträge so, wie wallet-api sie nennt: die Einzahlung und
den Betrag, der an den Absender zurückging, mit dem DFX-Status und seinem Grund.

![Seite einer zurückerstatteten Bankeinzahlung mit der Einzahlung, der Rückzahlung an den Absender und dem DFX-Status](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-business-detail-deposit-returned-chromium-linux.png)

## Bitcoin empfangen oder per Banküberweisung kaufen

Wähle in der Wallet **Receive**, um deine Bitcoin-Adresse mit QR-Code zu öffnen. Mit **Copy** kopierst du die
vollständige Adresse. Die Kachel sagt danach vier Sekunden lang **Copied**; lehnt der Browser das Kopieren ab, sagt sie
**Not copied**. Screenreader hören den ganzen Satz, **Address copied** oder **Clipboard is not available.** Eine
Zeile unter den Kacheln gibt es nicht, weil die Seite genau in den Bildschirm passt. Zeigt die Seite eine andere
Adresse (eine andere Familie oder ein neuer Empfangsindex), beginnt sie ohne diese Rückmeldung, denn diese Adresse
ist nicht kopiert. **Share** erscheint, wenn dein Browser das Teilen unterstützt.

![Empfangen: die Adresse ist kopiert](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-copied-chromium-linux.png)

![Empfangen: der Browser lehnt das Kopieren ab](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-no-clipboard-chromium-linux.png)

Welche Adresse gezeigt wird, wählt wallet-api: Das Gerät schickt seine ersten 50 Empfangsadressen
(`BitcoinSend.receiveAccount()`), wallet-api sucht die erste unbenutzte und nennt ihren Index. Das Gerät leitet die
Adresse an diesem Index selbst ab und nimmt die Antwort nur an, wenn der Index eine ganze Zahl von 0 bis 49 ist und
die genannte Adresse mit der eigenen übereinstimmt. Hat wallet-api noch keinen Index genannt, zeigt die Seite keine
Adresse, sondern **The receive address is not known yet. Please try again in a few seconds.** Solange wallet-api die
Wallet noch synchronisiert, fragt die App bis zu zwölfmal im Abstand von fünf Sekunden nach.

![Empfangsseite, bevor wallet-api einen Empfangsindex genannt hat](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-pending-chromium-linux.png)

Die Kachel **Bank purchase** führt nach erfolgreicher DFX-Anmeldung zur Wallet-Seite **Buy** (/wallet/buy), als neuer
Eintrag im Verlauf: **Back** auf der Seite und **Zurück** im Browser führen wieder hierher. Die Seite gehört zur Wallet
(siehe [Kaufen und Verkaufen in der Wallet](#kaufen-und-verkaufen-in-der-wallet)). Sie bleibt in jedem Zustand
dieser Seite im Bild. Solange die Wallet noch lädt, gibt es keine Adresskarte, und **Bank purchase** ist
sichtbar und deaktiviert. Kann die Adresse nicht gelesen werden, fehlt die Adresskarte, über der Fläche steht die
Fehlermeldung rot, und **Bank purchase** bleibt sichtbar und deaktiviert.

![Empfangsseite mit QR-Code, gruppierter Bitcoin-Adresse und den Kacheln Copy und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bitcoin-chromium-linux.png)

![Empfangsseite am Desktop mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bitcoin-share-chromium-linux.png)

![Mobile Empfangsseite mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-chromium-linux.png)

Während die DFX-Anmeldung läuft, bleibt **Bank purchase** auf derselben Seite deaktiviert.

![Empfangsseite am Desktop mit deaktivierter Kachel Bank purchase während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bank-pending-chromium-linux.png)

![Mobile Empfangsseite mit deaktivierter Kachel Bank purchase während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bank-pending-chromium-linux.png)

Schlägt die Anmeldung fehl, steht unter der Adresskarte **DFX could not be reached** mit **Your wallet is fine.
Try again in a moment.** **Bank purchase** bleibt sichtbar und ist danach wieder aktiv.

![Empfangsseite am Desktop mit dem Hinweis DFX could not be reached](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bank-error-chromium-linux.png)

![Mobile Empfangsseite mit dem Hinweis DFX could not be reached](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bank-error-chromium-linux.png)

Dieselbe Empfangsseite mit Teilen bei 390×667 und 390×560:

![Empfangsseite bei 390×667 mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-h667-chromium-linux.png)

![Empfangsseite bei 390×560 mit QR-Code und den Kacheln Copy, Share und Bank purchase](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-h560-chromium-linux.png)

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

![Sendeseite am Desktop mit der Kachel Opening… während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-bank-pending-chromium-linux.png)

![Mobile Sendeseite mit der Kachel Opening… während der DFX-Anmeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-bank-pending-chromium-linux.png)

Schlägt die Anmeldung fehl, steht zwischen Kamera und Kacheln **DFX could not be reached** mit **Your wallet is
fine. Try again in a moment.** **To bank** bleibt im Bild und ist danach wieder aktiv.

![Sendeseite am Desktop mit dem Hinweis DFX could not be reached zwischen Kamera und Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-bank-error-chromium-linux.png)

![Mobile Sendeseite mit dem Hinweis DFX could not be reached zwischen Kamera und Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-bank-error-chromium-linux.png)

### Empfänger wählen

Du kannst einen QR-Code scannen, eine Adresse einfügen oder sie von Hand eingeben. Die App prüft das Format
einer Bitcoin-Adresse nicht. wallet-api entscheidet beim Vorbereiten der Zahlung, ob das Ziel gilt.

![Aktive Kamera am Desktop mit den Kacheln Paste, Enter, Contacts und To bank](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-camera-chromium-linux.png)

![Aktive Handykamera mit den Kacheln Paste, Enter, Contacts und To bank](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-chromium-linux.png)

![Aktive Kamera bei 390×667](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-h667-chromium-linux.png)

![Aktive Kamera bei 390×560](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-h560-chromium-linux.png)

Ist die Kamera abgelehnt, steht in der Fläche **Camera access is off** mit **Allow the camera to scan a QR code,
or paste or enter the address below.** und der Schaltfläche **Allow camera**. Die vier Kacheln bleiben darunter.

![Desktop bei abgelehnter Kamera mit Allow camera und den vier Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-denied-chromium-linux.png)

![Telefon bei abgelehnter Kamera mit Allow camera und den vier Kacheln](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-denied-chromium-linux.png)

Jeder Browser mit Kamera scannt: mit seinem eigenen `BarcodeDetector`, wo dieser QR-Codes liest (Chromium auf
Android, ChromeOS und macOS), sonst mit dem QR-Decoder der App (jsQR; Safari, Firefox, Chrome unter Windows und
Linux, Webviews). Beide lesen die Bilder der Kamera nur auf dem Gerät.

Kann die Seite gar keine Kamera öffnen, sagt die Fläche warum, ohne Schaltfläche **Allow camera**; die vier Kacheln
bleiben darunter:

- Die Seite läuft ohne sichere Verbindung (HTTP): **QR scanning needs a secure connection (HTTPS). Paste or enter
  the address below.**
- Das Gerät hat keine Kamera: **No camera was found. Paste or enter the address below.**
- Der Browser oder die Webview gibt Seiten keinen Zugriff auf die Kamera: **QR scanning is not available in this
  browser.**

![Desktop ohne QR-Scannen im Browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-scan-unsupported-chromium-linux.png)

![Telefon ohne QR-Scannen im Browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-scan-unsupported-chromium-linux.png)

**Paste** übernimmt jeden nicht leeren Text der Zwischenablage und öffnet die Betragsseite; das Format der
Adresse prüft die App nicht. Ist die Zwischenablage leer oder enthält nur Leerzeichen, steht **No Bitcoin
address to paste** mit **Copy a Bitcoin address first, or enter it by hand.** Es wird nichts zum Empfänger. Fehlt der Zugriff auf die Zwischenablage, steht an derselben Stelle
dieselbe Hinweiskarte mit **Paste is not available in this browser.**, ohne zweiten Satz.

![Desktop mit dem Hinweis Paste is not available in this browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-paste-chromium-linux.png)

![Telefon mit dem Hinweis Paste is not available in this browser](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-paste-chromium-linux.png)

![Desktop mit dem Hinweis No Bitcoin address to paste](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-paste-empty-chromium-linux.png)

![Telefon mit dem Hinweis No Bitcoin address to paste](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-paste-empty-chromium-linux.png)

**Enter** öffnet das Blatt **Enter address** mit dem Feld **Bitcoin address**. Der Hinweis nennt das Netz der
Wallet. Auf diesem Regtest-Host lautet er **Starts with bcrt1.** **Continue** bleibt deaktiviert, solange das
Feld leer ist, und wird aktiv, sobald etwas darin steht. Einen Satz, die Eingabe sei keine Bitcoin-Adresse,
gibt es nicht.

![Leeres Blatt Enter address am Desktop](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-manual-empty-chromium-linux.png)

![Blatt Enter address am Desktop mit eingetragener Adresse und aktivem Continue](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-manual-chromium-linux.png)

![Leeres Blatt Enter address auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-manual-empty-chromium-linux.png)

![Blatt Enter address auf dem Telefon mit eingetragener Adresse und aktivem Continue](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-manual-chromium-linux.png)

### Betrag

**Back** in der Kopfzeile führt zur Kamera zurück, nicht zur Startseite. Die Zeile **To** zeigt die kurze
Adresse und **Change**. Ohne den Schalter `walletBtcAmount` (sein Wert je Umgebung steht in `src/config/features/`) steht der Betrag in
Sats. Darunter steht keine Fiat-Zeile, ausser mit dem Schalter `walletFiatValues` (unten). Ist das Bitcoin-Guthaben von wallet-api bekannt, steht **Available … sats**,
derselbe Wert wie auf der Startseite. Die Zahl im Feld beginnt bei 48 px und wird in Zweierschritten verkleinert,
bis die Ziffern in das Feld passen, mindestens auf 16 px. Die Einheit **sats** liegt rechts im Feld.

Mit dem Schalter `walletBtcAmount` (auf den Bildern: die Bilder entstehen mit dem Testschaltersatz `src/config/features/test.json`, in dem jeder Schalter an ist) gibst du den Betrag in BTC oder
in Sats ein. Rechts im Feld steht eine Schaltfläche mit der aktiven Einheit, **BTC** oder **sats**; für Screenreader
heisst sie **BTC, switch to sats** bzw. **sats, switch to BTC**. Zu Beginn gilt BTC, die Tastatur des Telefons zeigt
dann Ziffern mit Dezimaltrennzeichen, bei Sats nur Ziffern. Das Feld heisst **Amount (BTC)** bzw. **Amount
(sats)**. In BTC gelten Ziffern mit höchstens einem Dezimaltrennzeichen und höchstens 8 Nachkommastellen, auch
`.5`. Der Punkt gilt immer, das Komma nur als Dezimaltrennzeichen und nur, wenn die Sprache der App oder eine der
Sprachen des Browsers (`navigator.languages`) es so schreibt (etwa Deutsch, Französisch, Italienisch): die Tastatur
eines Telefons zeigt das Trennzeichen der Region des Geräts, nicht das der App, so dass eine App auf Englisch auf
einem deutsch eingestellten iPhone nur `,` anbietet. Die App selbst schreibt umgerechnete und angezeigte Beträge mit
dem Trennzeichen ihrer Sprache. Tausendertrennzeichen, Vorzeichen, Exponenten und Buchstaben sind kein Betrag; dann bleibt
**Continue** deaktiviert. Die App rundet und kürzt nichts: `0.123456789` bleibt im Feld und bleibt ungültig. Die
Umrechnung in Sats rechnet nur mit den Ziffern, nie mit Gleitkommazahlen (`0.0015` BTC sind `150000` Sats,
`0.00000001` ist `1`). Ein Wechsel der Einheit rechnet den Text genau um (Sats in BTC ohne Nullen am Ende, BTC in
ganze Sats); ein leeres Feld bleibt leer, ein Text, der in der alten Einheit kein Betrag ist, wird geleert, weil er in
der neuen Einheit einen anderen Betrag meinen würde. **Available …** steht in der aktiven Einheit, in BTC genau, etwa
**Available 0.0015 BTC**, mit dem Dezimaltrennzeichen der Sprache. Die Zahl im Feld lässt links und rechts den Platz
der Schaltfläche frei und wird wie oben verkleinert, bevor sie die Schaltfläche erreicht. Passt sie auch mit 16 px
nicht (etwa 21 Ziffern auf einem Telefon), gibt das Feld den Platz links auf: die Ziffern reichen dann vom linken
Rand (12 px wie ohne Schaltfläche) bis vor die Schaltfläche und laufen nie unter sie. Bei **Send everything** steht
statt des Felds der Satz unten, ohne Schaltfläche; die Einheit bleibt für **Available …**, die Prüfung und den
Abschluss. wallet-api bekommt in beiden Einheiten nur die ganzen Sats (oder `max`), nie die Einheit; die App sammelt
damit nur deine Eingabe, und ob der Betrag bezahlt werden kann, entscheidet weiter wallet-api.

**Send everything** ist eine einfache Schaltfläche. Sie setzt den Modus und zeigt **The network fee is taken
from the amount.** statt einer Zahl, in einem Kasten von der Grösse des Betragsfelds und auf höchstens zwei
Zeilen. **Continue** bleibt deaktiviert, bis der Betrag eine ganze Zahl ist (in BTC: ein Betrag wie oben)
oder alles gesendet wird. Ob ein Betrag bezahlt werden kann (0, Staub, mehr als das Guthaben), entscheidet
wallet-api: die App prüft das nicht selbst und zeigt die Antwort von wallet-api.

![Leere Betragsseite am Desktop mit Available und deaktiviertem Continue](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-empty-chromium-linux.png)

![Leere Betragsseite auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-empty-chromium-linux.png)

![Betragsseite am Desktop mit 0.00015 BTC](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-chromium-linux.png)

![Betragsseite auf dem Telefon mit 0.00015 BTC](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-chromium-linux.png)

![Betragsseite bei 390×667 mit 0.00015 BTC](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-h667-chromium-linux.png)

![Betragsseite bei 390×560 mit 0.00015 BTC](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-h560-chromium-linux.png)

![Betragsfeld am Desktop mit 21 Ziffern in Sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-21-chromium-linux.png)

![Betragsfeld auf dem Telefon mit 21 Ziffern in Sats](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-21-chromium-linux.png)

![Betragsseite am Desktop mit The network fee is taken from the amount](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-all-chromium-linux.png)

![Betragsseite auf dem Telefon mit The network fee is taken from the amount](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-all-chromium-linux.png)

Mit dem Schalter `walletFiatValues` (sein Wert je Umgebung steht in `src/config/features/`) steht unter dem Feld
der Wert des Betrags in der Anzeigewährung (Settings → Display: CHF, EUR oder USD), etwa **≈ CHF 108.77**, im
selben Format wie die übrigen Geldbeträge der Wallet. Den Wert berechnet wallet-api aus den Sats und ihrem
gespeicherten Kurs (`GET /v1/wallet/prices/btc/value`, ihre Funktion `fiatValues`); die App rechnet nichts um.
Sie fragt erst 300 ms nach der letzten Eingabe und nur für einen gültigen Betrag, immer mit seinen ganzen Sats (ein
Betrag in BTC genau umgerechnet, wie oben); welche Beträge wallet-api
bewertet (etwa höchstens 21 Millionen BTC), entscheidet wallet-api. Eine Antwort zu einem älteren Betrag zeigt sie
nicht. Die Zeile steht zentriert unter dem Feld, der Testwert-Hinweis darunter. Bei leerem oder ungültigem Betrag,
mit **Send everything** und wenn wallet-api keinen Wert liefert (Funktion aus, kein Kurs, Ablehnung, Fehler), steht
dort nichts, auch keine Fehlermeldung. Ein veralteter Kurs
(`stale`) wird nicht eigens markiert: das Zeichen **≈** zeigt, dass der Wert nur ungefähr ist, und bezahlt wird in
Sats. Ohne den Schalter sieht der Schritt aus wie oben, und die App fragt wallet-api nach keinem Wert.

Die App nennt wallet-api dabei die Blockchain der Wallet (dieselbe wie für Gebühren und Vorbereitung). Antwortet
wallet-api mit `testValue` (Münzen eines Testnetzes, `BitcoinTestnet4` oder `BitcoinRegtest`, zum Bitcoin-Kurs
bewertet), steht unter dem Wert derselbe Hinweis wie auf der Wallet-Karte: **Test value at the Bitcoin price**. Das
gilt auch für **Check the payment** und **Payment sent** (`testValue` in `fiat` der Vorbereitung). Ob ein Wert ein
Testwert ist, entscheidet wallet-api, nicht die App nach dem Namen der Blockchain.

![Betragsseite mit dem Wert in CHF](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-amount-fiat-chromium-linux.png)

Lehnt wallet-api den Betrag ab (zum Beispiel `InsufficientFunds` oder `AmountInvalid`), zeigt **Check the
payment** den Hinweis **The payment could not be prepared** mit dem Satz von wallet-api (`userMessage`), etwa
**Your balance is not enough for this amount and the network fee.** Einen Code zeigt die App nie; eine Antwort ohne Satz zeigt den allgemeinen Text.

Kann eine andere Gebühr oder ein anderer Betrag die Ablehnung lösen (`InsufficientFunds`, `FeeExceedsAmount`), ist
**Check the payment** keine Sackgasse (DFXswiss/app#2110): dort stehen **Nothing was sent. Choose another network fee
below or change the amount.**, die Gebührenwahl mit den Sätzen von wallet-api (eine andere Gebühr bereitet die
Zahlung sofort neu vor, auch **Custom**) und **Change amount**, das mit dem eingegebenen Betrag zum Betrag
zurückführt. Bezahlt die Wallet mit einer unbestätigten eingehenden Zahlung auch deren Gebühr mit (child pays for
parent), sagt der Satz von wallet-api das und nennt eine tiefere Gebühr, das Warten auf die Bestätigung oder einen
grösseren Betrag. Bei einem abgelehnten Gebührensatz (`FeeRateOutOfRange`) bleibt nur die Gebührenwahl mit **Nothing
was sent. Choose another network fee below.**; bei einer Ablehnung, die nur ein anderer Betrag lösen kann (zu viele
Münzen, Staubgrenze), nur **Change amount** ohne Gebührenwahl.

Lehnt wallet-api die vorgewählte Gebühr für den Betrag ab (`FeeExceedsAmount` oder `InsufficientFunds`) und hast du
keine Gebühr gewählt, bereitet die App die Zahlung mit der nächst tieferen Option vor, deren Satz tiefer ist, und sagt
es auf der Prüfung, etwa **Fast is not possible for this amount, so Normal is selected.** Die gewählte Option ist
markiert; der nächste Betrag beginnt wieder mit der vorgewählten Gebühr.

Nennt wallet-api eine andere Ablehnung endgültig (`retryable: false`), stehen dort weder **Nothing was sent. Try
again.** noch **Try again**, nur **Back**: dieselbe Anfrage kann nicht gelingen, der Satz von wallet-api sagt, was zu
tun ist. **Back** und **Change amount** führen zum Betrag zurück, der eingegebene Betrag bleibt im Feld, in der
Einheit, in der du ihn eingegeben hast. Eine Prüfung gegen das Guthaben im Client und eine Höchstzahl gibt es nicht.

![Desktop: wallet-api lehnt den Betrag ab](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-error-chromium-linux.png)

![Telefon: wallet-api lehnt den Betrag ab](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-insufficient-funds-chromium-linux.png)

![Desktop: die vorgewählte Gebühr kann den Betrag nicht bezahlen, Normal ist gewählt](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-fee-fallback-chromium-linux.png)

![Desktop: nur ein anderer Betrag löst die Ablehnung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-change-amount-chromium-linux.png)

### Zahlung prüfen

**Check the payment**. **Back** in der Kopfzeile und die Schaltfläche **Back** führen zum Betrag zurück, mit
deinem Text und deiner Einheit. Der Betrag ist die grosse Zahl, ohne Fiat (mit dem Schalter `walletFiatValues` siehe
unten): in Sats, mit dem Schalter
`walletBtcAmount` in der Einheit, die du beim Betrag gewählt hast (in BTC genau aus den Sats von wallet-api, etwa
**0.00015 BTC**; nennt wallet-api keine ganze Zahl von Sats, steht ihr Wert in Sats). **Network fee** ist die Wahl **Fast**, **Normal** und **Slow**
mit dem sat/vB von wallet-api, mit dem Schalter `walletUltraFee` **Ultra**, **Fast**, **Normal** und **Custom** (siehe
unten). Darunter stehen **To** (die gruppierte volle Adresse; bei einer
Viewport-Höhe von 700 px oder weniger ersetzt die Kurzform sie; der zugängliche Name bleibt die volle
Adresse) und **Network fee** in Sats, so wie wallet-api sie zurückgibt; eine Summe rechnet die App nicht selbst aus.
Die Schaltflächen sind **Back** und **Confirm and send**.

Mit dem Schalter `walletFiatValues` steht unter dem grossen Betrag sein Wert in der Anzeigewährung, und unter der
Netzwerkgebühr in Sats deren Wert, etwa **≈ CHF 108.77** und **≈ CHF 0.32**. Beide Werte kommen aus `fiat` der
Antwort von wallet-api auf die Vorbereitung; die App fragt dafür nichts nach. Fehlt `fiat` oder darin die
Anzeigewährung, steht die Prüfung ohne Werte da, wie ohne den Schalter. Die Werte sind nur Anzeige: geprüft und
signiert werden die Sats der PSBT. Meldet wallet-api `testValue`, steht unter dem Wert des Betrags **Test value at the
Bitcoin price** (siehe «Betrag»). Das gilt für jede Wahl der Netzwerkgebühr, auch für **Custom**: nach **Apply**
stammen beide Werte aus der neuen Vorbereitung mit diesem Satz.

![Zahlungsprüfung mit den Werten von Betrag und Netzwerkgebühr in CHF](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-review-fiat-chromium-linux.png)

Mit dem Schalter `walletUltraFee` (sein Wert je Umgebung steht in `src/config/features/`) ist die Wahl **Ultra**,
**Fast**, **Normal** und **Custom**, **Fast** ist vorgewählt, und **Slow** gibt es nicht. **Ultra** zeigt die
Next-Block-Rate von wallet-api (`nextBlock` von `GET fees`, Feature `nextBlockFee` von wallet-api, DFXswiss/wallet-api#167)
und bereitet die Zahlung mit genau dieser Rate vor (`feeRateSatPerVb`); die Methode ist die von wallet-api, die App
rechnet nichts dazu. Vor jeder Vorbereitung liest die App die Gebühren neu, damit **Ultra** die Rate von jetzt ist und
nicht die vom Öffnen der Seite. Nennt wallet-api keine solche Rate (Feature aus, ältere wallet-api, noch kein
Mempool-Histogramm, oder die Gebühren konnten nicht geladen werden), fehlt **Ultra**, und **Fast** bleibt vorgewählt.
Ohne den Schalter bleibt die Wahl Fast, Normal und Slow mit Normal vorgewählt wie bisher. Die Bilder zeigen die
visuellen Tests mit Ultra 4 sat/vB, Fast 3 und Normal 2 sat/vB.

![Zahlungsprüfung am Desktop: Ultra, Fast (gewählt), Normal und Custom, 0.00015 BTC und 213 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-chromium-linux.png)

![Zahlungsprüfung auf dem Telefon: Fast gewählt, 213 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-chromium-linux.png)

![Zahlungsprüfung bei 390×667: Fast gewählt](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-h667-chromium-linux.png)

![Zahlungsprüfung bei 390×560: Fast gewählt](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-h560-chromium-linux.png)

![Zahlungsprüfung am Desktop: Ultra 4 sat/vB gewählt, 284 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-ultra-chromium-linux.png)

![Zahlungsprüfung auf dem Telefon: Ultra 4 sat/vB gewählt, 284 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-ultra-chromium-linux.png)

![Zahlungsprüfung am Desktop: Normal 2 sat/vB gewählt, 141 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-normal-chromium-linux.png)

![Zahlungsprüfung auf dem Telefon: Normal 2 sat/vB gewählt, 141 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-normal-chromium-linux.png)

Mit dem Schalter `walletCustomFee` (sein Wert je Umgebung steht in `src/config/features/`) hat **Network fee** eine
vierte Wahl, **Custom**. Sie öffnet das Feld **Fee rate (sat/vB)** für eine Rate in Schritten von 0,1 (Ziffern mit
höchstens einem Dezimaltrennzeichen; die App prüft die Grenzen von wallet-api, wenn sie sie kennt, sonst 0.1 bis 1000)
mit **Apply**; der Bereich von wallet-api steht rechtsbündig in der Zeile der Beschriftung über dem Feld, zum Beispiel
**1 to 500 sat/vB** in den visuellen Tests (die Grenzen aus `custom` von `GET fees`, nur wenn wallet-api sie nennt; mit
ihrem Feature `nextBlockFee` reichen sie bis 1000 sat/vB).
**Apply** bereitet die Zahlung mit dieser Rate neu vor,
wie ein Wechsel der Gebühr; danach steht die Rate unter **Custom** und **Network fee** in Sats, so wie wallet-api und
das SDK sie zurückgeben. Solange **Custom** offen ist und die Zahlung die Zahl im Feld noch nicht hat (noch kein
**Apply**, oder eine andere Zahl als die übernommene), zeigt die Prüfung noch die Zahlung der vorigen Rate: dann ist
**Confirm and send** deaktiviert, und unter dem Feld steht **Apply the fee rate to update the payment.** (die
Beschreibung der Schaltfläche). **Back** zum Betrag und wieder weiter behält die eigene Rate. Ohne den Schalter bleibt die
Wahl Fast, Normal und Slow wie bisher.

Mit `walletUltraFee` schützt eine Warnung vor einem Tippfehler, denn die Grenze von wallet-api reicht dann bis
1000 sat/vB: Ist die Gebühr einer Zahlung mit eigener Rate mehr als ein Zehntel des Betrags, oder liegt die Rate über
dem Doppelten der höchsten angebotenen Rate (Ultra, sonst Fast) und über 10 sat/vB, steht unter der Zusammenfassung
**Please check the network fee** mit dem Grund, und **Confirm and send** geht erst, wenn **I have checked the network
fee and want to pay it.** angekreuzt ist. Abgelehnt wird die Zahlung dafür nie; jede neue Vorbereitung fragt neu.

![Zahlungsprüfung am Desktop mit Custom und dem Feld für die Gebührenrate](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-custom-chromium-linux.png)

![Zahlungsprüfung auf dem Telefon mit Custom](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-custom-chromium-linux.png)

![Zahlungsprüfung am Desktop mit 12 sat/vB und 1692 sats Netzwerkgebühr](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-custom-applied-chromium-linux.png)

![Zahlungsprüfung auf dem Telefon mit 12 sat/vB](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-custom-applied-chromium-linux.png)

Ist der Text keine gültige Rate oder liegt sie ausserhalb der angezeigten Grenzen, steht unter dem Feld zum Beispiel
**Enter a fee rate from 1 to 500 sat/vB.** (ohne Grenzen von wallet-api die Grenzen des Wallet-Pakets), ohne dass
wallet-api gefragt wird.
Lehnt wallet-api die Rate trotzdem ab (`FeeRateOutOfRange`), steht ihr Satz ebenso unter dem Feld. In beiden Fällen
bleibt die Zahlung der letzten gültigen Rate mit Betrag, Empfänger und Netzwerkgebühr stehen, und **Confirm and send**
ist deaktiviert, bis eine gültige Rate übernommen oder eine der Raten von wallet-api gewählt ist: so wird nie eine
Zahlung mit einer anderen Gebühr gesendet als der, die im Feld steht. Hat wallet-api die Rate abgelehnt, bereitet auch
die Wahl der vorigen Rate die Zahlung neu vor, weil ihre Prüfung schon verworfen ist.

![Desktop: 600 sat/vB liegt ausserhalb der Grenzen, die Zahlung mit 12 sat/vB bleibt stehen](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-custom-refused-chromium-linux.png)

![Telefon: 600 sat/vB liegt ausserhalb der Grenzen](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-custom-refused-chromium-linux.png)

Während die bestätigte Zahlung gesendet wird, ist die Schaltfläche **Sending…** und deaktiviert.

![Zahlungsprüfung am Desktop mit Sending…](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-sending-chromium-linux.png)

![Zahlungsprüfung auf dem Telefon mit Sending…](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-sending-chromium-linux.png)

Schlägt die Vorbereitung fehl, bevor du bestätigst, und nennt wallet-api die Ablehnung nicht endgültig (eine
wiederholbare Ablehnung wie `AccountSyncPending`, eine fehlende Antwort oder ein Fehler des Geräts), steht **The
payment could not be prepared** mit **Nothing was sent. Try again.** und der Schaltfläche **Try again**. Das gilt auch nach einem Wechsel der Gebühr oder
einem geänderten Betrag: Betrag und Gebühr der vorherigen Prüfung stehen dann nicht mehr da. Der Grund steht
darunter als eigener verständlicher Satz (der Satz von wallet-api oder der Satz zum Fehlercode), ausser
**Something went wrong. Your bitcoin is safe. Please try again.**, das den Hinweis nur wiederholen würde.

![Vorbereitung fehlgeschlagen am Desktop mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-review-error-chromium-linux.png)

![Vorbereitung fehlgeschlagen auf dem Telefon mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-review-error-chromium-linux.png)

Schlägt es nach der Bestätigung fehl, bevor die signierte Zahlung eingereicht ist, ist der Satz zum Fehler der
Titel, nie die technische Meldung. Es gibt keinen Hinweis und kein **Try again**. **Back** führt zum Betrag zurück.

![Fehler nach der Bestätigung am Desktop](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-confirmed-error-chromium-linux.png)

![Fehler nach der Bestätigung auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-confirmed-error-chromium-linux.png)

Schlägt das Einreichen der signierten Zahlung fehl, zeigt die Seite die Antwort von wallet-api und entscheidet
nichts selbst nach einem Code. Bei `submit-unknown` (der Ausgang ist offen) steht **The payment may have been sent.**
mit **Try again submits this same payment again.** Lehnt wallet-api ab, steht ihr Satz für dich (`userMessage`),
zum Beispiel **Another payment from your account is still being sent. Please wait until it is sent or has failed.**;
eine Ablehnung ohne diesen Satz zeigt **The payment was refused.** mit dem Satz zum Grund der Ablehnung
darunter, wenn es dafür einen gibt. Einen Code zeigt die Seite nie. **Try again** gibt
es bei `submit-unknown` und dort, wo wallet-api die Ablehnung als wiederholbar meldet (`retryable`); es reicht
dieselbe signierte Zahlung noch einmal ein (`submit()` des Pakets mit derselben Vorbereitung) und bereitet keine neue
vor; dabei steht **Sending…**, danach die Zahlungsbestätigung oder wieder die Antwort. Eine endgültige Ablehnung
bietet kein **Try again**. **Back** führt zum Betrag zurück. Nur solange die Seite die signierte Zahlung hält, gibt es **Try again**:
kehrst du über den Browserverlauf zur Seite zurück, steht nur noch die Meldung; über **Send** auf der Startseite
oder nach einem Neuladen ist auch sie weg: **Send** verwirft das festgehaltene Ergebnis, und die App hält es nur im
Speicher des Tabs, nicht im Browserspeicher. Ob eine zweite Zahlung abgelehnt
wird, solange eine eingereichte offen ist, entscheidet nicht die App, sondern wallet-api (CONTRIBUTING.md, «Where
the logic lives»): sie antwortet dann mit ihrem Satz, und die Startseite zeigt die offene Zahlung unter **Outgoing
payments**. Nach einer fehlgeschlagenen Zahlung lädt die Startseite die Kontoantwort neu.

![submit-unknown am Desktop mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-unknown-chromium-linux.png)

![submit-unknown auf dem Telefon mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-unknown-chromium-linux.png)

![submit-refused am Desktop mit der Antwort von wallet-api](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-refused-chromium-linux.png)

![submit-refused auf dem Telefon mit der Antwort von wallet-api](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-refused-chromium-linux.png)

![submit-refused am Desktop ohne Satz von wallet-api, mit dem Grund der Ablehnung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-refused-reason-chromium-linux.png)

![submit-refused auf dem Telefon ohne Satz von wallet-api, mit dem Grund der Ablehnung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-refused-reason-chromium-linux.png)

### Zahlungsbestätigung

**Payment sent**, der Betrag in Sats (mit dem Schalter `walletBtcAmount` in der Einheit, die du beim Betrag gewählt
hast, wie auf der Prüfung), **To** mit der ganzen Adresse in Vierergruppen, **Status** **Waiting for confirmation**,
**Transaction** mit der ganzen Kennung und dem Kopier-Symbol, in derselben grauen Gruppe wie die Fakten der
Zahlungsprüfung. Adresse und Kennung werden nie gekürzt: sie brechen in ihrer Spalte um, die Adresse zwischen den
Gruppen, die Kennung an jeder Stelle. Jedes Netz zeigt sein Ergebnis so (auch Waystone im Testnet des Expertenmodus,
dort mit dem Namen des Netzes über dem Haken, mit dem Abstand zum oberen Rand, den sonst die Kopfzeile gibt). Das Symbol heisst für Screenreader **Copy transaction ID**. Nach dem Kopieren wird es vier Sekunden
lang zum Haken, und eine Zeile unter der Gruppe sagt **Transaction ID copied**, sichtbar und für Screenreader; lehnt
der Browser das Kopieren ab, sagt sie **Clipboard is not available.** **Done** führt zur Wallet-Startseite zurück.

![Zahlung gesendet: die Transaktions-ID ist kopiert](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-done-copied-chromium-linux.png)

![Zahlung gesendet: der Browser lehnt das Kopieren ab](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-done-no-clipboard-chromium-linux.png)

Die Kopfzeile mit **Back** ist auf diesem Schritt nicht da. War die Zahlung schon
abgeschickt, bleibt der Satz **This payment was already submitted.**

![Desktop mit Payment sent, ganzer Kennung und Done](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-done-chromium-linux.png)

![Telefon mit Payment sent, ganzer Kennung und Done](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-done-chromium-linux.png)

![Payment sent bei 390×667](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-done-h667-chromium-linux.png)

![Payment sent bei 390×560](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-done-h560-chromium-linux.png)

Mit dem Schalter `walletFiatValues` steht unter dem Betrag sein Wert in der Anzeigewährung aus derselben Antwort der
Vorbereitung wie bei **Check the payment**, bei einem Testwert mit **Test value at the Bitcoin price**.

![Payment sent mit dem Wert in CHF](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-done-fiat-chromium-linux.png)

Während die eigene Anfrage dieses Tabs für eine bestätigte Zahlung läuft, bleiben auf der Startseite **Settings**,
**Receive** und **Send** gesperrt. **Bank purchase** und **To bank** sind dann ebenfalls deaktiviert; ein Verkauf an
die Bank wird in dieser Zeit mit dem Satz abgelehnt, den wallet-api dafür verwendet. Danach entscheidet wallet-api. Ein Swap wird mit der
Passkey-Wallet nicht bezahlt.

## Waystone (nur DEV)

**Seit DFXswiss/app#2315 gibt es keine Waystone-Oberfläche eigener Art mehr:** keinen Abschnitt auf der Startseite,
keine eigene Netzwahl und keine eigenen Fenster für Receive und Send. Waystone ist eine Zeile der einen Anlagenliste von
Testnet im Expertenmodus (`passkey-testnet-assets.tsx`), seine Zahlungen und Eingänge sind Zeilen des gemeinsamen
Verlaufs mit ihren Links zu waystone.info, Receive zeigt die Einzahlungsansicht jedes Netzes und Send die Schritte,
die Prüfung und das Ergebnis jedes Netzes (`SendReviewFrame`, `SendDoneFrame` in `passkey-transfer.tsx`). Ohne
Expertenmodus, auf Mainnet und mit dem Schalter `walletExpertMode` aus zeigt und liest die Wallet nichts von Waystone.
Das Protokoll unten (Konto, Registrierung, Begrüssungsguthaben, Zahlung, Bestätigung, Abfragen) gilt unverändert; wo
es einen Abschnitt oder ein Fenster nennt, ist heute die Zeile, der Verlauf oder die Seite gemeint.

Waystone ist ein Netzwerk der Wallet selbst, nur auf DEV (auf dev-app.dfx.swiss selbst, mit dem DEV-Build oder dem
Test-Build, den der Full-Stack-Harness dort gegen wallet-api von DEV ausliefert), nie lokal, auf STG oder in Produktion,
und nur, solange der Schalter `waystoneRegtest` von wallet-api an ist. So hat es der Owner am
2026-12-18 entschieden: kein eigenes Experiment und keine Offline-Demo mehr, sondern das gemeinsame Netz von
waystone.info als normales Netzwerk der Wallet. Die frühere Seite /wallet/waystone mit dem Eintrag **Experiments** in den
Einstellungen, ihrem P2MR-Experiment, der Live-Wallet mit Wegwerf-Schlüsseln und der Offline-Demo gibt es nicht mehr;
die Adresse antwortet wie jede unbekannte Seite.

Auf Testnet steht Waystone als Zeile **Waystone** in der einen Anlagenliste. Sie liest zuerst das Konto bei wallet-api.
Erst wenn die Antwort den gemeinsamen Modus nennt (`mode: 'shared'`), registriert die Wallet ihre feste Waystone-Adresse
und die Zeile ist bereit (Guthaben, aufklappbar zur Adresse mit Copy); in jedem anderen Modus, ohne Modus, gesperrt und
ohne Internet ist sie nicht verfügbar. Das Wort Regtest steht auf keinem Waystone-Text.

- **Schlüssel:** Die Adresse kommt aus dem Schlüsselbund der entsperrten Wallet (`WaystoneTripleWallet` von
  `@dfx.swiss/wallet`, DFXswiss/packages#392): drei Schlüssel, secp256k1, P-521 und SHRINCS (zustandslos), in einem
  einzigen P2MR-Blatt (Schlüsselversion 0xa7), und jede Zahlung trägt alle drei Signaturen (DFX-Testnetz v2). Das
  Paket erzeugt die Schlüssel beim Öffnen, was einen Moment dauern kann; solange lädt die Zeile, und wer
  die Sitzung vorher verlässt oder sperrt, bricht die Erzeugung ab, ohne dass eine Adresse oder ein Guthaben einer
  anderen Sitzung erscheint. Die Adresse bleibt nach Navigation, Neuladen und Wiederherstellung gleich. Die App sieht
  keinen Schlüssel und rechnet keine Kryptografie selbst. Es gibt nur diese eine Identität: keine Schlüsselwahl, keine
  Einstellung, keinen Rückfall auf die frühere Ein-Schlüssel-Identität (`WaystoneSharedWallet`) oder auf
  Wegwerf-Schlüssel.
- **Harter Schnitt (Owner-Entscheid vom 2026-12-20, nur DEV):** Für alle Konten, neue wie bestehende, gilt nur noch die
  Dreifach-Identität. Coins auf einer früheren Adresse bleiben dort; die Wallet migriert und sammelt sie nicht ein und
  zeigt sie nicht mehr an. Guthaben, Coins und Empfangenes gelten nur für die Dreifach-Adresse; die Zahlungsliste des
  Kontos bleibt, wie wallet-api sie führt (DFXswiss/wallet-api#231, README „Triple key“). Ein früherer Schlüssel oder
  eine frühere Empfangsadresse wird nie angeboten.
- **Registrierung:** jedes Mal, wenn eine Ansicht von Testnet mit Waystone öffnet (die Startseite auf Testnet, die
  Einzahlungsansicht oder die Send-Schritte von Waystone), in einer entsperrten Sitzung, auch nach Anmeldung,
  Entsperrung und Neuladen. Ein neues Konto bekommt von
  wallet-api einmal 10'000 Test-Sats als echte Zahlung auf der Kette (DFXswiss/wallet-api#224); ein Konto, das schon eine
  Startgutschrift hatte, bekommt keine zweite. Die Wallet zeigt nur ihren Zustand (**Starting test coins**) und zählt
  sie erst, wenn sie als Coin des Kontos dasteht. Hält das Konto noch eine frühere Adresse (eine Wegwerf-Adresse oder
  die frühere feste Ein-Schlüssel-Adresse), wird zuerst die Dreifach-Adresse registriert, und wallet-api ersetzt die
  frühere einmal damit (DFXswiss/wallet-api#231). Führt wallet-api für das Konto eine andere feste Adresse, die es nicht
  ersetzt (409 `WaystoneStableAddressLocked`), hört Waystone mit diesem Satz auf, statt endlos „Try again“ anzubieten.
  Lehnt das Paket den Schlüsseltyp ab oder lehnt wallet-api den Schlüssel der Wallet ab (`WaystoneKeyTypeRetired`,
  `WaystoneStableAddressRequired`), hört Waystone ebenfalls auf; eine andere Identität gibt es nicht. Eine
  Startgutschrift, die wallet-api als die einer früheren Adresse nennt (`welcomeGrant.retired`, unabhängig von ihrem
  Status), zeigt der Verlauf nur als Zeile mit dem Satz, dass die einmalige Startgutschrift zu einer früheren Adresse gehört und es
  keine neue gibt, ohne Status, Betrag und Link: Sie ist kein Eingang der Dreifach-Adresse und zählt nie zum Guthaben. Eine
  Startgutschrift, die wallet-api nicht senden konnte (`failed`), hat nichts bezahlt: Der Verlauf zeigt sie als Fehler
  mit dem Fehlersymbol statt des Empfangssymbols und dem roten Satz, dass die Start-Test-Coins nicht gesendet werden
  konnten (als Meldung für Screenreader), ohne Betrag, ohne Vorzeichen, ohne Grün und ohne Link. Scheitert ein Lesen oder die Registrierung vorübergehend, auch
  schon beim ersten Öffnen, bleibt der Hinweis mit **Try again** stehen, und die Wallet führt den ganzen Start (Lesen,
  Registrierung derselben Adresse, Lesen) von selbst erneut aus, solange die Seite sichtbar ist und nicht vor der
  Wartezeit, die wallet-api nennt: nach 15 s, 30 s, 1 min, 2 min und danach alle 5 min, damit die Registrierungen das
  Schreibbudget von wallet-api für Zahlungen nicht aufbrauchen; **Try again** tut dasselbe sofort. Dabei wird nur gelesen und
  registriert, nie etwas vorbereitet, signiert oder gesendet. Ist Waystone bereit, liest die Wallet das Konto alle paar
  Sekunden.
  Eine erneute Registrierung derselben Adresse ändert bei wallet-api nichts und löst keine zweite Startgutschrift aus.
- **Guthaben und Verlauf:** Das Guthaben der Zeile ist die Summe der Coins (bestätigt, darunter der noch nicht
  bestätigte Teil). Der gemeinsame Verlauf zeigt die Startgutschrift mit ihrem Zustand, die empfangenen Beträge
  (**Received**, auch nach dem Ausgeben) und die eigenen Zahlungen mit ihrem Status. Links gehen nur zum Explorer
  https://waystone.info/.
- **Empfangen und Senden:** **Receive** führt über die Wahl der Netze zur Einzahlungsansicht jedes Netzes mit
  QR-Code, Adresse, **Copy** und **Share**. **Send** führt über dieselbe Wahl zu den Schritten von Waystone auf der
  Seite selbst: der Empfänger getippt, eingefügt oder gescannt, dann der Betrag. Ab dem Betrag stehen die Netzwahl und
  der Hinweis nicht mehr da, und solange die Zahlung geprüft oder bestätigt wird, hält die Seite ihren Weg zurück an.
  Das Paket prüft die vorbereitete Zahlung, die Wallet zeigt sie im Aufbau jeder Prüfung (wie Bitcoin) mit Betrag,
  Netzwerkgebühr, Summe, Wechselgeld und Transaktions-ID, und **Confirm and send** bestätigt sie mit der
  gewohnten Zahlungsbestätigung (Passkey, beim E-Mail-Konto das Passwort) für `BitcoinRegtest`, bevor etwas signiert
  wird. Die Ausnahme für Wegwerf-Schlüssel gilt hier nicht. Wird die Prüfung abgebrochen oder nicht bestätigt, wird
  nichts gesendet; die Coins der vorbereiteten Zahlung bleiben bei wallet-api aber bis zu 10 Minuten reserviert (so
  lange gilt eine Vorbereitung), und die Wallet sagt das. Eine gesendete Zahlung belegt ihre Coins, bis ihr Block da
  ist; eine neue Zahlung, die keine freien Coins findet, nennt beide Fälle. Eine Zahlung, die vor dem Wechsel auf die
  Dreifach-Adresse vorbereitet wurde (409 `WaystonePrepareStale`), wird nicht signiert; die Wallet sagt, dass nichts
  gesendet wurde und die Zahlung neu zu starten ist. Die Netzwerkgebühr legt wallet-api fest (die genaue Grösse der
  signierten Transaktion); das Paket prüft sie vor der Bestätigung. Lässt die Zahlungsbestätigung eine Zahlung
  ohne Bestätigung durch, die das Paket mit dem beim Öffnen geladenen Stand doch verlangt (die Einstellung hat sich
  geändert), wird nichts gesendet: Die Wallet vergisst den gemerkten Stand und liest die Konfiguration von wallet-api
  neu; sobald wallet-api sie geliefert hat, öffnet sie Waystone für dieselbe Sitzung an Ort und Stelle damit neu, und
  die offenen Schritte bleiben mit dem Hinweis stehen. Einmal angezeigt, bleiben die Schritte (Prüfung, laufende
  Bestätigung, Ergebnis) stehen, auch wenn ein Lesen dazwischen das Netz als nicht erreichbar meldet. Scheitert das Lesen, bleibt alles, wie es ist, und die nächste
  Zahlung fragt erneut. Die Zahlung wird nicht von selbst wiederholt, der Nutzer sendet sie erneut.
- **Abnahme:** `e2e-stack/specs/waystone-dev.acceptance.ts` prüft das alles mit zwei echten Wallets auf DEV, nur
  auf ausdrücklichen Aufruf (siehe `e2e-stack/README.md`, „The Waystone acceptance on DEV“). Sie liest jede
  Startgutschrift und jede Zahlung zusätzlich aus der API des öffentlichen Explorers und prüft dort, dass jeder Input in
  beide Richtungen und bei zwei Inputs genau den Dreifach-Witness trägt (Signatur 5973 Bytes mit SIGHASH_ALL, Skript mit
  Schlüsselversion 0xa7, Kontrollblock `c3`, von der Adresse festgelegt), dass die Gebühr auf der Kette der geprüften
  Gebühr entspricht und dass jede Adresse genau eine Startgutschrift hat, auch nach dem Neuladen.
- **Kein Faucet:** Test-Coins gibt es nur vom Betreiber des Netzes; sie haben keinen Wert.

Die App pinnt die veröffentlichte Version von `@dfx.swiss/wallet` mit `WaystoneTripleWallet` (DFXswiss/packages#392,
siehe `src/__tests__/waystone-package-pins.test.ts`) und nimmt die Klasse und ihre Typen über den benannten Import.

**Visuelle Abdeckung:** Der visuelle Gate läuft auf localhost, wo Waystone wegen der strengen Prüfung auf den DEV-Host
nie erscheint; eine Ausnahme für die Baselines gibt es nicht. `e2e/passkey-expert-mode.spec.ts` öffnet die Seite für
Waystone deshalb unter `https://dev-app.dfx.swiss` und beantwortet jede Anfrage an diesen Host im Test aus dem eigenen
Dev-Server des Gates (`e2e/helpers/passkey-waystone.ts`, `serveDevHost`): Die App läuft mit ihrem Test-Build unter dem
DEV-Hostnamen, die Prüfung bleibt unverändert, und keine Anfrage erreicht eine bereitgestellte Umgebung. Die Antworten
von wallet-api baut der Test aus der Adresse, die das Gerät registriert; eine Zahlung prüft und signiert das Paket auf
dem Gerät. Dafür importiert der Test-Helper `@dfx.swiss/waystone` (Dreifach-Blatt, Adresse und Transaktion, wie
wallet-api sie baut): eine bewusste Ausnahme von der Regel, dass die App dieses Paket nie importiert und nicht in
`package.json` führt. Sie gilt nur für Testcode, der an Stelle von wallet-api antwortet, nicht für die App; das Paket
kommt als Abhängigkeit von `@dfx.swiss/wallet` aus der Lock-Datei und bleibt ausserhalb von `package.json`. Der Katalog
`e2e/visual/passkey-catalog.json` führt die Zustände des Expertenmodus (Startseite von Testnet mit der Waystone-Zeile,
aufgeklappt, Verlauf, Wahl auf Receive, Einzahlungsansicht, Senden, Prüfung und Ergebnis) mit ihren Baselines, das
Handbuch die Gruppe «Passkey-Wallet: Expertenmodus mit Mainnet und Testnet». Die Abschnitt-, Fenster- und
Netzwahl-Zustände der früheren `e2e/passkey-waystone.spec.ts` gibt es mit DFXswiss/app#2315 nicht mehr.

CONTRIBUTING.md beschreibt an drei Stellen noch die alte Seite: die Ausnahme der Zahlungsbestätigung für die
Live-Wallet mit Wegwerf-Schlüsseln, den Absatz zu Waystone in der Wallet-Client-Regel (Seite, Demo, fünf Aufrufe mit
Faucet, isolierter Modus) und den Explorer auf 127.0.0.1 bei den Wegen aus der Wallet. Eine vierte Stelle nennt
`isWalletFeatureEnabled` „von `passkey-wallet-features.ts`“; der eine Leser der Schalter steht jetzt in
`passkey-wallet-feature-switch.ts` (ohne Importe, damit der Waystone-Adapter ihn laden darf), und
`passkey-wallet-features.ts` reicht ihn unverändert weiter. Der Owner hat untersagt,
CONTRIBUTING.md in dieser Änderung anzupassen; massgeblich für Waystone ist der Stand hier und im Code
(`src/util/waystone-wallet.ts`, `src/components/home/wallet/passkey-waystone.tsx`).

## Kaufen und Verkaufen in der Wallet

Diese Seiten stehen hinter dem Schalter `walletTradePages` (sein Wert je Umgebung steht in `src/config/features/`).
Solange er aus ist, führen **Bank purchase** und **To bank** wie bisher nach der DFX-Anmeldung auf /buy bzw. /sell der
App, und /wallet/buy und /wallet/sell ersetzen sich nach ihrer Anmeldung durch diese Seiten.

**Buy** (/wallet/buy) und **Sell** (/wallet/sell) sind eigene Seiten der Wallet, mit der Kopfzeile der Wallet und
**Back** zu **Receive** bzw. **Send**; Kauf und Verkauf selbst führen nicht in die DFX-App. Ausnahmen sind die Wege,
die das Formular der App auch hat: Hinweise auf eine nötige Identifizierung (KYC) und fehlende Personendaten führen
auf die KYC- bzw. Profilseite der App, ebenso die persönliche IBAN beim Kauf, eine abgelaufene DFX-Anmeldung,
«I am already verified with DFX» (/link), die Support-Anfrage aus einem Kursfehler und beim Hinzufügen einer IBAN
sowie /connect beim Hinzufügen einer IBAN.
Inhaltlich sind es dieselben Formulare wie unter /buy und /sell der App (Betrag, Währung, Wechselkurs und Gebühren,
beim Verkauf die IBAN), mit einem Unterschied: Die Seiten zeigen keine Blockchain-Adresse und fragen nach keiner.
Bietet DFX für die Blockchain des Wallet-Netzes nichts zum Kaufen bzw. Verkaufen an (so auf DEV der Verkauf von
Bitcoin Regtest), zeigt die Seite statt eines leeren Formulars **Buying into this wallet is not available yet.** bzw.
**Selling from this wallet is not available yet.**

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
Der rechte Innenabstand von 52 px (`padding: 0 52px 0 12px`) ist der Platz für die Einheit **sats**; mit dem
Schalter `walletBtcAmount` lässt das Feld auf beiden Seiten 76 px für die Schaltfläche der Einheit frei, links nur
12 px, wenn die Zahl sonst auch mit 16 px nicht passt. Auf einem
Telefon (Viewport höchstens 639 px breit), auf einem Host unter 720 px Höhe und auf dem Abschluss wird ein
Sende-Schritt, der höher ist als der freie Platz, abgeschnitten statt in der Fläche gescrollt. Auf einem
Desktop mit einer Scrollfläche von mindestens 720 px Höhe werden Betrag und Prüfung nicht abgeschnitten,
solange das sichtbare Fenster den Layout-Viewport nicht beschneidet.

## Einstellungen und Wiederherstellung

Öffne **Settings** über das Zahnrad auf der Wallet-Karte. Unter **Display** wählst du die Währung für das
angezeigte Guthaben und die Sprache der App. Die dunkel hinterlegte Schaltfläche zeigt die aktuelle Auswahl.

![Einstellungen mit Anzeige in CHF und ausgewählter Sprache Englisch](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-settings-display-chromium-linux.png)

**Export** und **Danger zone** sind bei jedem Öffnen der Einstellungen geschlossen: Tippe auf ihre Überschrift, um sie
zu öffnen, und noch einmal, um sie zu schließen. Mit dem Schalter `walletSettingsGroups` (Werte je Umgebung in
`src/config/features/`) sind auch **Security** und **Help** so geschlossen, und bei Fragen öffnet **Support for your
questions** direkt unter **Display** und **Wallets** die FAQ von DFX auf docs.dfx.swiss in deiner Sprache, in einem
neuen Tab; ohne den Schalter sind **Security** und **Help** offen und es gibt keine Support-Zeile. **Security** zeigt
sich nur, wenn sie einen Eintrag hat, etwa **Change password** einer Passwort-Wallet, **Imported wallets**, **DFX
Ultra** oder **Hardware wallets**.

Unter **Help** lädt **Reload data** Guthaben und Verlauf neu. Mit **Check passkey status** siehst du, wie viele
Passkeys zum Konto gehören. Über **Use another passkey** kommst du zurück zur Passkey-Anmeldung.

**Sign out** ist eine eigene Kachel ganz unten in den Einstellungen, außerhalb jeder Gruppe, und sperrt die Wallet.

Unter **Export** liegt alles, was die Daten deiner Wallet nach außen bringt: **Export recovery phrase**, **Open your
wallet outside DFX** und, wenn die Wallet den Geschäftsverlauf zeigt, die beiden CSV-Exporte für CoinTracking.

Öffne **Export** und wähle **Export recovery phrase**. Lies alle sechs Hinweise und bestätige jeden einzeln.
Über **Show recovery phrase** bestätigst du anschließend mit deinem Passkey. Die App zeigt dir die zwölf Wörter
in ihrer Reihenfolge. Schreibe sie auf Papier, bewahre sie sicher auf und schließe die Ansicht mit **Done**.
Wer die Wörter kennt, kann über das Guthaben verfügen.

![Sicherheitshinweise vor der Anzeige der Wiederherstellungswörter](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-recovery-warnings-chromium-linux.png)

![Sicherheitshinweise und Bestätigungsfelder auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-words-warnings-chromium-linux.png)

Ebenfalls unter **Export** liegt **Open your wallet outside DFX**: die Angaben, mit denen du dieselbe Wallet in einer
Standard-Wallet oder nur zum Ansehen öffnest. Ohne diesen Eintrag (Schalter `walletExit` aus) enthält **Export** nur
die Wiederherstellungsphrase und gegebenenfalls die CSV-Exporte.

Die **Danger zone** ist die letzte Gruppe und bei jedem Öffnen der Einstellungen geschlossen: zu sehen ist nur ihre
Überschrift. Tippe darauf, um sie zu öffnen. Dort kannst du den Passkey mit **Block passkey** dauerhaft sperren. Lies den Hinweis, bestätige
das Kontrollkästchen und wähle **Block**. Dafür bestätigst du ein letztes Mal mit deinem Passkey. Danach steht
wieder die Passkey-Anmeldung mit **The passkey wallet was revoked.**
Erscheint eine Fehlermeldung, bleibt sie zusammen mit den Aktionen im Dialog sichtbar.

![Sperrdialog mit bestätigtem Kontrollkästchen und Fehlermeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-revoke-active-chromium-linux.png)

## Expertenmodus: Mainnet und Testnet

Mit dem Schalter `walletExpertMode` (Wert je Umgebung in `src/config/features/`) zeigt **Settings** unter **Display**
die Wahl **Expert mode** (deutsch **Expertenmodus**) mit **Off** und **On**. Nur solange der Expertenmodus an ist,
folgt darunter **Network** mit **Mainnet** und **Testnet**. Ohne Expertenmodus ist die Wallet auf Mainnet; wer ihn
ausschaltet, ist wieder auf Mainnet, und die Netzwahl verschwindet.

- **Gespeichert beim Konto, nicht auf dem Gerät:** Beides liest die Wallet mit `GET /v1/wallet/settings` und speichert
  es mit `POST /v1/wallet/settings` (Felder `expertMode` und `networkMode`, DFXswiss/wallet-api#232). Jede Wahl schickt
  nur das eine geänderte Feld, nie die ganzen Einstellungen, damit die Währung und eine gleichzeitige Änderung erhalten
  bleiben. Eine Wahl gilt erst als getroffen, wenn wallet-api sie gespeichert hat; bis dahin warten die Schaltflächen.
  Nach dem Neuladen und auf einem anderen Gerät liest die Wallet den Modus erneut. Antwortet wallet-api ohne das Feld
  `expertMode` (ein älteres wallet-api vor #232, das nur die Währung kennt und ein Speichern ohne Währung mit 400
  `CurrencyInvalid` ablehnt), mit 403 `WalletFeatureDisabled` (Schalter `walletSettings` aus) oder 404 (kein
  Einstellungsweg), oder speichert es die Felder nicht, ist der Expertenmodus aus und Mainnet, gesperrt, und die
  Einstellungen sagen warum; einen Expertenmodus nur für den Tab gibt es nicht. Lehnt wallet-api eine
  Netzwahl mit `NetworkModeRequiresExpertMode` ab (der Expertenmodus wurde auf einem anderen Gerät ausgeschaltet), zeigt
  die Wallet den Expertenmodus aus und Mainnet und sagt das; 429 `WalletSettingsRateLimited` bittet um eine Minute. Schlägt das Lesen anders fehl, zeigt die Wallet Mainnet und
  die Einstellungen bieten **Try again**, das nur den Modus erneut liest: die gewählte Währung bleibt. Solange der Modus
  gelesen wird, zeigt die Wallet den Ladezustand und nichts von Mainnet oder Testnet.
- **Netze je Modus, auf DEV, STG und PRD gleich:** Mainnet bietet genau **Bitcoin Onchain**, **Spark** und
  **Lightning** (die Lightning-Adresse der Wallet), Testnet genau **Bitcoin Testnet (Mutinynet)** und **Waystone**, je als
  gleichwertige Wahl in dieser Reihenfolge. Was eine Umgebung nicht anbieten kann, zeigt denselben Zustand **… is not
  available for this wallet right now.**, nie ein anderes Netz an seiner Stelle. Regtest gibt es nur in Builds, die nie
  ausgeliefert werden (lokale Entwicklung und Jest `loc`, die Test-Builds `test`), dort mit seinem Namen **Bitcoin
  Regtest**; eine Testkette eines ausgelieferten Builds erscheint nie unter dem Namen von Mainnet, auch nicht auf der
  Startseite: dort steht dann nur, dass Bitcoin Onchain nicht verfügbar ist, ohne Summe, Diagramm, Anlagen und Verlauf. Seit
  den DFX-Paketen mit Mutinynet (DFXswiss/packages#393) ist die Wallet auf DEV, STG und PRD Bitcoin selbst; Regtest
  öffnet dort nur noch Waystone als sein eigenes Testnetz. **Bitcoin Testnet (Mutinynet)** ist derselbe Seed auf
  Mutinynet (ein Schwester-Schlüsselbund, den das Sperren der Wallet mitlöscht): die Wallet meldet seine
  Bitcoin-Adressen bei wallet-api an und liest das Konto auf `BitcoinMutinynet`. Bietet wallet-api Mutinynet nicht an
  (404 `EsploraNotConfigured`, 403 `WalletFamilyDisabled`) oder ist die Wallet gesperrt, ist es nicht verfügbar.
- **Ein Hinweis auf Testnet:** Auf jedem Bildschirm des Modus Testnet (Startseite, Receive, Send) steht einmal
  **Testnet: test coins have no value and cannot be exchanged for money.**; kein Netz hat einen Hinweis oder eine
  Kennzeichnung eigener Art.
- **Ein Empfangsweg für alle fünf Netze:** **Receive** öffnet die Wahl der Netze des Modus, danach dieselbe Ansicht für
  jedes Netz: der Name des Netzes, der QR-Code genau des Textes, den
  **Copy** und **Share** weitergeben, dieser Text (eine Adresse in Vierergruppen, eine Lightning-Adresse am Stück),
  Copy, Share und der Weg zurück oben links. Laden, Nicht verfügbar und Fehler mit **Try again** sehen für jedes Netz
  gleich aus. Mainnet bietet zusätzlich **Bank purchase**, Testnet nicht. Ein Link mit `?network=` wählt das Netz gleich,
  aber nur, wenn es zum Modus gehört. **Send** zeigt dieselbe Wahl: Mainnet beginnt mit Bitcoin Onchain und seinem
  Sendefenster, Spark und Lightning senden noch nicht; auf Testnet zeigt Waystone seine Schritte auf der Seite selbst,
  mit derselben Prüfung und demselben Ergebnis wie Bitcoin, Mutinynet sendet noch nicht.
- **Kein Mischen der Modi:** Die Startseite zeigt auf Testnet dieselbe Anlagenliste und denselben Verlauf wie Mainnet,
  mit genau zwei Zeilen, Bitcoin Testnet (Mutinynet) und Waystone (jede mit eigenem Zustand und, sobald bereit, mit
  ihrer Adresse zum Aufklappen; während ihr Konto gelesen wird, die Ladezeile; schlägt das Lesen fehl, steht der Satz
  mit **Try again** auf einer eigenen Zeile unter dem Namen), und einen Hinweis auf Testnet; keine Summe, kein Diagramm, keine Anlagen, keine Bankguthaben und keinen Mainnet-Verlauf; offline
  zeigt sie auf Testnet nicht die gespeicherte Mainnet-Ansicht. Receive und Send entstehen für jeden Modus und jede
  Sitzung neu, eine späte Antwort nach einem Wechsel wird verworfen, und während eine Zahlung gesendet wird, lässt sich
  der Modus nicht ändern. Kaufen und Verkaufen mit der Bank (`/wallet/buy`, `/wallet/sell`) gehören zu Mainnet: auf
  Testnet sagt die Seite das und meldet sich bei DFX nicht an. Eine Transaktionsseite (`/wallet/tx/…`) zeigt eine
  Transaktion von Mainnet nur auf Mainnet; auf Testnet führt sie zur Startseite, und ein direkter Link liest den Modus
  zuerst. Receive und Send sind die beiden Knöpfe der Startseite, für jedes Netz.

Ist der Schalter aus, zeigt die Wallet alles wie zuvor: keine Wahl in den Einstellungen, die Empfangsseite mit ihren
Familien und der Wahl zwischen Spark- und Lightning-Adresse, und nichts von Waystone.
`window.__dfxWalletExpertModeOff` schaltet den Schalter zur Laufzeit aus, nie ein, und wird nur in einem
Entwicklungs-Build und einem Build des Test-Schaltersatzes (`test.json`) gelesen: Die Specs des visuellen Gates zeigen
die Wallet so wie ein Build mit dem Schalter aus (`e2e/visual/fixtures.ts`), `e2e/passkey-expert-mode.spec.ts` hebt das
auf und zeigt den Expertenmodus.

## Abbildungen

Die Screenshots sind Browseraufnahmen aus dem Testaufbau. In der [Passkey-Screenshotgruppe](../?group=passkey-wallet)
findest du auch die Desktop-Ansicht und die Varianten mit geöffneten Dialogen.
