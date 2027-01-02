# DFX Web Wallet

## Glass design

The `walletGlassDesign` switch in `src/config/features/` controls the standalone wallet, including sign-in and the payment
confirmation sheet. With the switch off, Receive and Send open their pages directly, history previews five rows with
titles and Show more, the entries of the settings open as sheets, and Display has no Glass effect setting.

With the switch on, the dock holds Receive, Scan and Send. Scan opens the camera on networks that support sending and a
notice otherwise. Back returns focus to Scan.
Where a bank trade is available, Receive and Send open a page with a choice first. Without that trade the button opens
its page directly.

- `/wallet/receive/choice`: Receive (address and QR code) and Buy (by bank transfer).
- `/wallet/send/choice`: Send (the form for amount and address), Sell (to the bank account), Scan QR code (the camera)
  and Send to a contact, which is disabled.

Receive opens with the first network of the wallet. The other available networks stay selectable. Send has one form for
the amount and the address. Continue to review stays disabled until both can be used. A wallet that is known to be empty
and unused shows a welcome view instead of the dock, the balance and the assets.
The history is one line, History, that unfolds the whole list in place. It is closed on arrival and still open on the way
back from a transaction. An entry shows the kind below the date or in its place when the date is missing, then the status
and the amounts on the right. The plot comes first in the balance
chart, and a drawn plot has no second line with the total below it. Where the wallet offers Show wallet, the control sits at the bottom of the card.
The kind is Receive, Send, Buy, Sell, Payment or Swap. Bank deposits (including unassigned ones), bank payouts,
referral rewards, transfers to yourself, Waystone change and welcome grants show their own title once instead.
Speed up and Cancel payment open their review as a full page over the transaction.

The settings stay a sheet; their entries open as pages: `/wallet/wallets`, `/wallet/words`, `/wallet/other-app` and
`/wallet/block-passkey`, besides the pages of the recommendations, support, DFX Ultra and hardware wallets. Back returns
to the settings. A page this wallet does not have leads to the wallet home. Add wallet starts with a choice (scan, paste,
enter or by kind); the camera starts only after Scan QR code. The address of a hardware wallet account unfolds in the row
of the account, together with its check on the device.

Settings → Display → Glass effect changes the surfaces across the wallet. Off keeps the dock, sheets and history with
opaque surfaces and no optical effects; sizes, edges and shadows stay the same.
Without a choice the effect follows reduced transparency and increased contrast, either of which turns it off. A saved
choice takes precedence across tabs and on the next visit before sign-in.
If the browser refuses the write, the next sync (a change in reduced transparency, increased contrast or forced colours,
a return from the browser cache or a change in another tab) or reload restores the last saved choice or, if none exists,
the system preference. A blocked read counts as no choice: the system preference applies, and the switch still changes
the effect until the next read.
Forced colours or a browser without backdrop filters always give opaque controls. Reduced motion skips the switch travel.

## Wallet öffnen

Öffne die Adresse `/wallet` und entsperre die Wallet über die Passkey-Anmeldung.

Öffnest du `/wallet` (über die Adresse, einen Link, ein Lesezeichen, die installierte App, die
Wallet-Kachel der Startseite, den Menüpunkt Wallet oder **DFX Web Wallet** der Wallet-Auswahl), öffnet die Wallet
die Passkey-Abfrage deines Geräts (Touch ID, Face ID oder dein Passwortmanager) selbst, ohne Klick auf **Log in**. In
einem Tab im Hintergrund wartet sie, bis du ihn ansiehst. Dahinter steht **Preparing your login…** mit **Cancel**; nach deiner Bestätigung
geht es weiter wie nach **Log in**: Die Wallet ist offen; bei einem Konto mit Passwort öffnet sie der auf dem Gerät
gemerkte Schlüssel („Keep the wallet unlocked on this device“), sonst folgt zuerst sein Passwortschritt.
Keine Abfrage öffnet sich von selbst, wenn die Wallet in diesem Tab schon offen ist oder sich beim
Laden von selbst öffnet, wenn sie nach dem Passwort fragt, offline ihren letzten Stand zeigt, ihre Fehlerkarte zeigt,
weil sich die behaltene Sitzung beim Laden nicht wiederherstellen liess, in einem anderen Tab offen ist, dieser Browser
oder dieses Gerät keinen Passkey kann, oder wenn dieser Tab zuletzt eine Wallet mit E-Mail und Passwort offen hatte
(dann erscheint deren Anmeldeschritt, oder die Anmeldekarte, wenn die Anmeldung mit E-Mail gerade nicht angeboten
wird). Auch wenn die Wallet in diesem Tab gesperrt oder abgemeldet wurde, und auf einer Seite mit einer Einladung,
öffnet sich keine Abfrage von selbst: Dann zeigt die Wallet ihre Anmeldekarte.

Der Eintrag **Passkey** unter `/login` öffnet nicht die Wallet, sondern die Seite `/login/passkey`: Sie fragt sofort nach
dem Passkey, meldet dich bei deinem DFX-Konto an und führt weiter wie die anderen Anmeldungen.

Lehnst du die Abfrage ab, weist der Browser sie zurück oder wählst du **Cancel**, erscheint die Auswahl **Do you already
have a DFX Web Wallet?** mit **Log in with existing wallet** und **Create a new wallet** und, wo angeboten, **Use e-mail and
password**; **Back to DFX** führt aus der Wallet hinaus. Die Auswahl erscheint auch, wenn der Browser erst bei der
Abfrage meldet, dass er keine Passkeys kann. Meldet er es schon vorher, steht dort **This browser has no passkey
support** und, wo angeboten, **Use e-mail and password**. Scheitert die Abfrage (etwa ohne Verbindung oder mit einem
unbekannten Passkey), zeigt die Wallet wie nach **Log in** ihre Fehlerkarte oder die Karte zum unbekannten Passkey;
**Back** führt von dort zur Auswahl. Eine zweite Abfrage öffnet sich in keinem dieser Fälle von selbst, auch nicht mit
**Zurück** und **Vorwärts** im Browser. Lädst du die Seite neu oder öffnest du `/wallet` erneut, ist das ein neues
Öffnen mit einer eigenen Abfrage.

Hat dich eine Seite von DFX vor höchstens 30 Minuten zur Anmeldung geschickt (heute nur
`/partner/onboarding-fee`) und ist dieses Ziel noch frisch, also weder verbraucht noch ersetzt, führt die
Anmeldung auf `/login/passkey` zu dieser Seite zurück statt nach `/buy`. Auch die Kachel **DFX Web Wallet** einer
Wallet-Auswahl (etwa `/connect`, `/?mode=wallets`, Kaufen und Verkaufen → Bitcoin; die Wallet-Auswahl des Logins führt
sie nicht) öffnet dann `/login/passkey` statt der Wallet. Ist das Ziel abgelaufen, verhalten sich beide wie ohne Ziel.

Mit dem Schalter `walletPasskeyOnOpen` (sein Wert je Umgebung steht in `src/config/features/`) fragt die Wallet bei
jedem Öffnen der App oder der Website nach dem Passkey, auch wenn du sie erst vor einer Minute geschlossen hast: in
einem neuen Tab, in einem geschlossenen und wieder geöffneten Tab oder Browser (auch mit wiederhergestellten Tabs), beim
erneuten Start der installierten App, über einen Link in die Wallet und mit **Zurück** von einer anderen Seite. Offen
bleibt sie nur, wenn du denselben, noch offenen Tab neu lädst. Das gilt für eine Wallet mit Passwort genauso: Zuerst
kommt die Passkey-Anmeldung, danach öffnet der auf dem Gerät gemerkte Schlüssel („Keep the wallet unlocked on this
device“) die Wallet, sonst fragt sie nach dem Passwort. Ohne Verbindung zum Wallet-Server erscheint beim Öffnen nur die
Passkey-Anmeldung, keine gespeicherte Ansicht.

Eine Wallet mit E-Mail und Passwort hat keinen Passkey. In einem neuen Tab weiss die Wallet das nicht und öffnet
trotzdem die Passkey-Abfrage: Lehne sie ab und melde dich in der Auswahl mit **Use e-mail and password** an, mit deiner
E-Mail-Adresse und deinem Passwort. Sperrt die Wallet in demselben Tab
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

![Anmeldekarte mit Wallet-Vorschau und der Schaltfläche Log in](../screenshots/baseline/passkey-login.spec.ts-passkey-login-available-chromium-linux.png)

Die Anmeldekarte erscheint nur, wo sich keine Abfrage von selbst öffnet, etwa nach einer Sperre oder einer Abmeldung in
diesem Tab. Sie zeigt **Unlock** oder **Log in**, das immer sofort die Passkey-Abfrage öffnet; eine E-Mail-Wallet zeigt
dann ihren E-Mail-Schritt. Eine neue Wallet erstellst du über die Auswahl oder über `/wallet/new`, wo eingeschaltet.

Lehnst du die Passkey-Anfrage ab, zeigt die Auswahl oben dieselbe Wallet-Karte ohne Namen und fragt **Do you already
have a DFX Web Wallet?**. Mit **Log in with existing wallet** meldest du dich mit dem Passkey einer bestehenden Wallet an.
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

![Hinweis bei fehlgeschlagener Passkey-Anmeldung mit der Schaltfläche Log in](../screenshots/baseline/passkey-login.spec.ts-passkey-login-failed-chromium-linux.png)

Zeigt die Anmeldung eine Fehlerkarte, wählst du **Try again** für einen neuen Versuch oder **Create a new wallet**
für eine neue Wallet (Schalter `walletCreateOnError`, sein Wert je Umgebung steht in `src/config/features/`): Das führt in denselben
Willkommensschritt wie auf der Wahl, und **Back** bringt dich zur Fehlerkarte zurück. Nach einem fehlgeschlagenen Erstellen fehlt diese zweite Schaltfläche, weil **Try again** die Wallet
dort schon mit dem gewählten Namen erneut erstellt.

Nennt wallet-api ein Spark-Netz, das diese App nicht annimmt (einen unbekannten Wert oder das Testnetz in Production),
bricht die Anmeldung ab, statt ohne Lightning weiterzumachen: Es steht **The wallet service runs on a network this app
does not accept. The wallet was not opened.** mit **Try again**. Die Wallet wurde dann nicht geöffnet, und nichts
wurde abgeleitet, gelesen oder registriert. Das gilt auch, solange Lightning ausgeschaltet ist.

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
Transaktionsverlauf. Jeder Vermögenswert hat genau eine Zeile mit seinem Guthaben über alle Netzwerke: Bitcoin auf
Bitcoin und auf Spark ist eine Zeile **Bitcoin**. Die Summe, den Wert, den Namen und die Reihenfolge nennt wallet-api
(`holdings` von `GET /v1/wallet/portfolio`, je Vermögenswert ein Eintrag mit seinen Netzwerken in `parts`); die App
summiert, sortiert und filtert nichts. Ist ein Netzwerk des Vermögenswerts noch nicht synchronisiert, steht **Syncing…**
statt eines Betrags. Testmünzen sind ein eigener Vermögenswert (**Test Bitcoin**). Nennt wallet-api keine `holdings`,
steht **Assets not available**, Gesamtguthaben und Grafik bleiben; die Offline-Ansicht sagt dann dasselbe.

Einen eigenen Adressbereich gibt es nicht. Tippst du auf einen Vermögenswert, erscheinen darunter sein Guthaben auf
jedem Netzwerk und die Adresse, die die Wallet dort hat, mit dem Kopiersymbol (**Copy address**); ein zweiter Tipp
klappt sie wieder zu. Nur dort nennt die Übersicht ein Netzwerk. Hat ein Vermögenswert Adressen mehrerer Arten, steht
jede mit ihrem Namen da. Die EVM-Adresse steht nur bei einem Vermögenswert auf einem EVM-Netz, das die neueste Antwort
auf `GET /v1/wallet/config` anbietet: Schaltet wallet-api ein Netz ab, bleibt ein vorher gelesenes Guthaben darauf in der
Liste, aber ohne Adresse und ohne Kopiersymbol. Guthaben in Euro oder Franken klappen nicht auf. Mit
`walletGlassDesign` stehen zuerst zwei Vermögenswerte da, **Show all** zeigt alle.

![Bitcoin mit seinen Guthaben auf Bitcoin und Spark](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-home-asset-networks-chromium-linux.png)

Name und Wert einer Zeile teilen sich ihre Breite auf jedem Bildschirm ab 320 px, auch mit den längeren deutschen
Texten: Der Name wird nie schmaler als sein längstes Wort und läuft nie in den Wert, der Wert bekommt den Rest bis zu
seiner ganzen Breite, sodass Betrag und Einheit auf einer Zeile bleiben, wo sie passen. Erst dann bricht der Wert in
seiner eigenen Spalte um (ein Satz wie „… is not available for this wallet right now.“ an seinen Leerzeichen).
Mit dem Schalter `walletAssetIcons` (Werte je Umgebung in `src/config/features/`) zeigt jede Zeile links das Symbol
des Vermögenswerts, etwa das Bitcoin-Symbol. Ohne `walletGlassDesign` steht in der aufgeklappten Bitcoin-Zeile das Bitcoin-Symbol statt des
Netzwerknamens über der Adresse; andere Zeilen behalten dort den Namen ihrer Adresse, etwa **Ethereum & EVM** für einen
Token auf Ethereum.
Ohne Liste der Vermögenswerte (wenn wallet-api sie abgeschaltet hat) öffnest du über **Show wallet** die Adressen.
Darüber steht **Assets not available**, nie der Betrag des Bitcoin-Kontos: Einen Betrag je Vermögenswert nennt die
Startseite nur aus `holdings`. Auch die Offline-Ansicht sagt dann **Assets not available**. Das Gesamtguthaben kommt aus
dem Portfolio von wallet-api oder, wenn auch das Portfolio aus ist, aus der Guthaben-Historie des Bitcoin-Kontos. Ist
dabei Lightning an, fehlen dieses Gesamtguthaben und seine Grafik, denn sie wären nur ein Teil deiner Bitcoin. Dasselbe
gilt auf einer Testkette, solange wallet-api neben der Kette der Sitzung ein weiteres Testnetz anbietet (Regtest, Testnet4,
Mutinynet, Waystone): Alle gehören zu einem Test-Vermögenswert, und das Konto einer Kette wäre nur ein Teil davon. In den
Einstellungen kannst du die Anzeige zwischen CHF, EUR und USD umstellen.

Mit `walletGlassDesign` begrüsst dich eine Wallet, die sicher leer und unbenutzt ist und in der keine Zahlung unterwegs
ist, mit **Welcome**, **Your wallet is ready** und **Only you have access to your Bitcoin**. Darunter fragt sie **How
would you like to start?**: **Buy Bitcoin** (**With CHF or EUR by bank**, nur wo der Bankkauf angeboten wird) öffnet den
Kauf, **Transfer to your wallet** (**From another wallet or an exchange**) die Empfangsseite. Gesamtguthaben, Grafik,
Vermögenswerte und die untere Leiste fehlen in dieser Ansicht. In jeder anderen Wallet steht **Welcome** über dem
Gesamtguthaben, ohne Namen, denn die App kennt keinen.

![Wallet-Startseite mit Gesamtguthaben, Transaktionsverlauf und den Aktionen Receive, Scan und Send](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-start-chromium-linux.png)

![Wallet-Startseite mit Gesamtguthaben in Euro](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-start-eur-chromium-linux.png)

In der Grafik kannst du zwischen einem Tag, einer Woche, einem Monat, einem Jahr und dem gesamten Zeitraum
wechseln.

Jeder Vermögenswert hat eine eigene Seite unter `/wallet/asset/<Schlüssel>`, Bitcoin zum Beispiel unter
`/wallet/asset/BTC`; der Schlüssel ist der, den wallet-api in der Liste der Vermögenswerte nennt, mit seiner Gross- und
Kleinschreibung. Von der Startseite führt noch kein Link dorthin. Die Seite zeigt den aktuellen Preis mit seiner Quelle
(**Market price** oder **Price of the asset contract**) und seiner Zeit, die Preisgrafik über dieselben fünf Zeiträume
mit der Änderung des Preises (**Price change**) und unter **Your position** deinen Bestand und seinen Wert über alle
Netzwerke, mit dem Anteil jedes Netzwerks (**Share per network**). Einen Gewinn oder Verlust nennt sie nicht, weil die
Wallet keine Kaufpreise kennt. Alle Zahlen rechnet wallet-api, auch die Summen, Anteile und Änderungen. Was nicht
bekannt ist, steht nie als 0 da: Ohne Preis steht **Price not known** mit dem Grund, ohne Wert **Value not known**, und
solange wallet-api den Bestand eines Vermögenswerts nicht liefert, **Your position is not available at the moment.** Ein
Preis, der nicht mehr aktuell ist, ein simulierter Preis und eine Testmünze sind als solche bezeichnet. Beim Öffnen
der Seite lässt sie wallet-api die Preise und das Guthaben mit ihrer Quelle abgleichen und sagt es, solange das läuft;
**Try again** ordnet den Abgleich der Preise neu an, beim Bestand auch den des Guthabens. Offline fragt
die Seite nichts an und behält, was sie zeigt. Schlägt eine spätere Aktualisierung von Preis, Grafik oder Bestand fehl
oder dauert sie länger als eine Sekunde, bleibt der gezeigte Teil stehen und ist als nicht aktuell bezeichnet, mit **Try
again**; die anderen Teile bleiben ohne diesen Hinweis. Ist die Wallet-Sitzung abgelaufen, zeigt die Seite keine Zahlen
mehr, nur diesen Satz und **Log in**. Ist der Ereignis-Stream von wallet-api unterbrochen, sagt sie **Live updates are
interrupted. New data may be missing.** und liest alles neu, sobald er wieder steht. Passkey- und Passwort-Konten sehen
dieselbe Seite.

![Wallet-Startseite mit Bitcoin-Bestand und der Schaltfläche Copy address](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-expanded-chromium-linux.png)

Wenn die Bitcoin-Kontodaten vorübergehend fehlen, markiert die Wallet die betreffenden Werte als nicht verfügbar
und zeigt die Fehlermeldung. Die Wallet-Adresse bleibt sichtbar, sofern wallet-api ihren Empfangsindex schon
genannt hat; vorher steht in der Bitcoin-Zeile **The receive address is not known yet. Please try again in a few
seconds.**

![Aufgeklappte Wallet bei nicht verfügbaren Bitcoin-Kontodaten](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-bitcoin-offline-chromium-linux.png)

Mit `walletGlassDesign` ist der Verlauf hinter der einen Zeile **History** zugeklappt. Ein Tipp darauf klappt die ganze
Liste auf, ein zweiter klappt sie wieder zu. Kommst du von einer Transaktion zurück, ist sie noch offen. Unter dem Datum
steht die Art des Vorgangs, darunter gegebenenfalls sein Status. Rechts stehen Betrag und Gegenwert. Ohne diesen Schalter siehst du zunächst bis zu fünf Einträge mit Titel und bei Bedarf **Show more**.
Bei Bankeinzahlungen (auch ohne Zuordnung), Bankauszahlungen, Empfehlungsprämien, Überträgen an dich selbst sowie
Wechselgeld und Startguthaben auf Waystone siehst du mit `walletGlassDesign` den Titel als Art des Vorgangs.

Unter **Settings** → **Display** wählst du mit **Glass effect** (**Glaseffekt**) zwischen **Off** (**Aus**) und **On**
(**An**). Aus macht die Flächen deckend; Grössen, Kanten und Schatten bleiben gleich. Die untere Leiste,
die Auswahlseiten und der Verlauf bleiben erhalten.
Die gespeicherte Wahl gilt für diesen Browser, auch auf der Anmeldeseite. Lehnt der Browser das Speichern ab, gilt beim
nächsten Abgleich (Änderung bei reduzierter Transparenz, erhöhtem Kontrast oder erzwungenen Farben, Rückkehr aus dem
Browser-Cache oder Änderung in einem anderen Tab) oder Neuladen wieder die zuletzt gespeicherte Wahl oder, falls keine
vorliegt, die Geräteeinstellung. Sperrt der Browser das Lesen, zählt das als keine Wahl: Es gilt die Geräteeinstellung,
und der Schalter ändert den Effekt trotzdem bis zum nächsten Lesen.
Ohne eigene Wahl folgt die Wallet dem Gerät. Weniger Transparenz oder mehr Kontrast schalten den Effekt aus.
Bei erzwungenen Farben oder fehlender Browserunterstützung bleiben die Flächen immer deckend. Bei ausgeschaltetem
`walletGlassDesign` fehlt die Einstellung.

![Einstellungen mit eingeschaltetem Glaseffekt auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-settings-on-chromium-linux.png)

![Einstellungen mit eingeschaltetem Glaseffekt auf dem Desktop](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-referral-settings-desktop-chromium-linux.png)

![Einstellungen mit ausgeschaltetem Glaseffekt auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-settings-off-chromium-linux.png)

![Einstellungen mit ausgeschaltetem Glaseffekt auf dem Desktop](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-settings-off-desk-chromium-linux.png)

![Wallet mit deckenden Bedienelementen auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-home-off-chromium-linux.png)

![Wallet mit deckenden Bedienelementen auf dem Desktop](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-home-off-desk-chromium-linux.png)

![Auswahl zwischen Receive und Buy ohne Glaseffekt auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-choice-off-chromium-linux.png)

![Auswahl zwischen Receive und Buy ohne Glaseffekt auf dem Desktop](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-choice-off-desk-chromium-linux.png)

![Gesperrter Glaseffekt bei erzwungenen Farben auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-settings-forced-chromium-linux.png)

![Gesperrter Glaseffekt bei erzwungenen Farben auf dem Desktop](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-settings-forced-desk-chromium-linux.png)

![Startseite bei erzwungenen Farben auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-home-forced-chromium-linux.png)

![Startseite bei erzwungenen Farben auf dem Desktop](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-home-forced-desk-chromium-linux.png)

![Startseite nach einer fehlgeschlagenen DFX-Anmeldung auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-home-dfx-error-chromium-linux.png)

![Startseite nach einer fehlgeschlagenen DFX-Anmeldung auf dem Desktop](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-glass-home-dfx-error-desk-chromium-linux.png)

Mit dem Schalter `walletOnchainIcon` (sein Wert je Umgebung steht in `src/config/features/`) markiert ein kleines
Kettensymbol, was direkt auf der Blockchain liegt (Tooltip **On-chain**): die Empfangsadresse einer aufgeklappten
Vermögenswert-Zeile neben ihrem Netzwerk (nicht die Spark-Adresse), die eigenen Blockchain-Transaktionen im Verlauf
neben dem Titel und die Zeile **Network** auf der Transaktionsseite. Mit `walletGlassDesign` steht es nur auf der
Transaktionsseite.

![Startseite mit dem zugeklappten Verlauf hinter der Zeile History](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-populated-chromium-linux.png)

![Aufgeklappter Verlauf mit eingehenden und ausgehenden Transaktionen](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-history-expanded-chromium-linux.png)

Zahlungen, die wallet-api noch sendet oder deren Ausgang offen ist, stehen im Verlauf wie andere Zahlungen derselben Art.
Darunter steht gelb ihr Stand: **Being sent** (wallet-api hält die signierte Zahlung, das Netzwerk hat sie
noch nicht angenommen), **Sent, waiting for confirmation**, **Cancelling…** oder **Payment sent, outcome open**
(wallet-api nennt sie abgelehnt oder nicht gesendet, sie kann aber noch bestätigt werden, siehe «Zahlungsbestätigung»).
Die Zahlung eines Verkaufs hat
dafür eigene Texte, zum Beispiel **Sale is being sent to DFX** oder **Sale sent, outcome open**. Eine eigene Liste dafür gibt es nicht. Hat der Verlauf
die Zahlung schon (ihre unbestätigte Zeile), nennt diese Zeile den Status von wallet-api statt ihres eigenen, zum
Beispiel statt **Unconfirmed** oder **Pending**; sonst steht die Zahlung als eigene Zeile oben im Verlauf. Der Status
kommt aus der Kontoantwort von wallet-api (`unresolvedPayment`, `outgoing`) und ist deshalb auch nach einem Neuladen
oder einer neuen Anmeldung da; die App hält dafür nichts selbst fest. Eine bestätigte Zahlung steht mit ihrer eigenen
Zeile im Verlauf. Ein Tippen auf die Zeile öffnet die Transaktionsseite der Zahlung mit demselben Status.
Mit `walletGlassDesign` zeigt eine aus dem Verlauf geöffnete Transaktionsseite Titel, Betrag, Status und Datum der Zeile
sofort (ohne den Schalter bis zur Antwort nur **Loading transaction…**); der Rest steht
bis zur Antwort als Platzhalter, und die Antwort ersetzt auch die schon gezeigten Werte. Über einen Link geöffnet
zeigt sie bis dahin nur Platzhalter, ebenso bei einer beschleunigten Zahlung und einer Stornierung, deren Seite andere
Beträge nennen kann als die Zeile. Die App reicht die Werte nur im Arbeitsspeicher weiter.
Lädt der zusammengeführte Verlauf noch oder konnte er nicht laden, stehen diese Zahlungen trotzdem als Zeilen über
**Loading transactions…** bzw. **Could not load transactions.**

![Startseite mit zwei Zahlungen im Verlauf: eine wird gesendet, der Ausgang der anderen ist offen](../screenshots/baseline/passkey-payment-open.spec.ts-passkey-home-outgoing-chromium-linux.png)

Mit dem Schalter `walletPullToRefresh` (sein Wert je Umgebung steht in `src/config/features/`) lädt die Startseite
der installierten App (vom Home-Bildschirm, ohne Adressleiste und ohne Neuladen-Knopf des Browsers) Guthaben, Verlauf
und die ausgehenden Zahlungen auch ohne die Einstellungen neu, auf demselben Weg wie **Reload data**: Neben **Settings**
steht ein Knopf **Reload wallet**, dessen Pfeil sich dreht, solange das Laden läuft, und ein Zug nach unten lädt
ebenfalls neu: Steht die Seite ganz oben, zeigt sie beim Ziehen **Pull down to reload**, ab der Schwelle **Release to
reload**, und nach dem Loslassen **Reloading…**, bis die Daten da sind. Ein Zug, während schon geladen wird, ein
Fenster wie die Einstellungen offen ist, das Gerät offline ist oder die Wallet ihren zuletzt synchronisierten Stand
offline zeigt, lädt nichts. Im Browser-Tab, der sein eigenes
Neuladen hat, gibt es weder Knopf noch Zug; ist der Schalter aus, auch in der installierten App nicht, und die Daten
lädt **Reload data** in den Einstellungen neu. Ist Lightning an, vergleicht jedes dieser Neuladen die Spark-Wallet
zusätzlich mit dem Spark-Netzwerk (Abschnitt «Live-Ereignisse und Abgleich mit dem Spark-Netzwerk»); die Anzeige
**Reloading…** und der Pfeil laufen, bis auch dieser Abgleich zu Ende ist.

Bekannter Mangel: Ausser für die Spark-Wallet lesen alle diese Wege nur den Stand, den wallet-api zuletzt gespeichert
hat. Die
[harte Regel zu Ereignissen](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)
verlangt, dass ein Neuladen sofort einen echten Abgleich mit der Quelle auslöst.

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
Mit `walletGlassDesign` ist die Prüfung eine eigene Ansicht mit dem Titel **Cancel payment** (bei einem Verkauf **Cancel
sale**), oben mit Betrag und Empfänger der Zahlung (ein Verkauf nennt keinen); **Back** behält die Zahlung.
Ohne diesen Schalter ist sie der Bereich **Cancel this payment?** der Transaktionsseite. Sie zeigt zuerst **Preparing the
cancellation…**, dann **Refund to your wallet** (was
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
sent. The payment is still waiting for confirmation.** Hatte das Bitcoin-Netzwerk die Stornierung schon angenommen und
lehnt sie jetzt ab, steht **The Bitcoin network had accepted this cancellation and now refuses it. It may still be
confirmed. Please check the status in the history.** Eine Stornierung hat kein Zeitlimit. Sagt wallet-api, dass die
bestätigte Stornierung nicht mehr gesendet werden kann, bereitet die Seite sie einmal neu vor und zeigt sie zur neuen
Bestätigung: **This cancellation had to be prepared again. Nothing was sent. Check it and confirm again.** Endet auch
diese so, steht **This cancellation can no longer be sent. Nothing was sent. Cancel payment prepares a new one.**

![Stornierung wird vorbereitet](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-preparing-chromium-linux.png)

![Stornierung wird gesendet](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-sending-chromium-linux.png)

![Von wallet-api abgelehntes Einreichen der Stornierung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-submit-refused-chromium-linux.png)

![Einreichen der Stornierung ohne klare Antwort, mit Try again](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-may-be-sent-chromium-linux.png)

![Vorläufig abgelehntes Einreichen der Stornierung, mit Try again](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-submit-retryable-chromium-linux.png)

![Neu vorbereitete Stornierung zur neuen Bestätigung](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-prepared-again-chromium-linux.png)

![Stornierung, die auch neu vorbereitet nicht mehr gesendet werden kann](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-cancel-expired-chromium-linux.png)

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
Seite **Cancel payment** erneut an. Die offene Transaktionsseite folgt bei jeder eingehenden oder ausgehenden Zahlung
jeder Änderung über den Ereignisstrom von wallet-api, ohne Lesen nach Zeitplan
([harte Regel zu Ereignissen](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)).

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
  **An unconfirmed incoming amount does not have to be sped up to be used. The wallet can usually send it on while it
  is unconfirmed, and Send shows whether that is possible right now.** (deutsch: Ein unbestätigter Eingang muss nicht
  beschleunigt werden, damit du ihn verwenden kannst. Die Wallet kann ihn meist schon unbestätigt weitersenden, und
  Senden zeigt, ob das gerade möglich ist.) Der Hinweis verspricht kein Weitersenden: Ein vorbereitetes Weitersenden an
  die Wallet zeigt nur, dass wallet-api die Ausgänge dieser einen Zahlung ausgeben kann. Das gewöhnliche Senden wählt
  Coins aus der ganzen Wallet (zuerst bestätigte, dann die grössten unbestätigten) und prüft die Grenzen der
  unbestätigten Vorgänger aller gewählten Coins zusammen; es kann deshalb abgelehnt werden, wo das Weitersenden
  vorbereitet wird. Ob es gerade geht, sagt **Send**: Es zeigt die Ablehnung von wallet-api, zum Beispiel **This payment
  would depend on too many unconfirmed payments. Please wait for a confirmation and try again.**, bevor etwas signiert
  ist. Der Hinweis steht erst, wenn wallet-api in dieser Prüfung ein Weitersenden vorbereitet hat, und von da an in
  jedem Schritt der Prüfung; solange die Prüfung vorbereitet, und wenn wallet-api schon die erste Rate ablehnt, steht er
  nicht, ebenso nicht, während die Beschleunigung gesendet wird, und nicht nach einem Einreichen, das fehlschlug oder
  ohne Antwort blieb.

Die Prüfung gilt nur, solange die neueste Antwort von wallet-api, die die Seite liest (auch bei einem Live-Ereignis
während der Prüfung), die Beschleunigung anbietet. Bietet sie sie nicht mehr an (der Absender hat die Zahlung ersetzt,
ihr Betrag ist schon verwendet, eine Version ist bestätigt, `speedUp.possible` ist falsch) oder schlug das Lesen fehl,
so dass unbekannt ist, ob sie noch angeboten wird, endet eine Prüfung, in der nichts signiert ist: Sie gibt die
vorbereitete Beschleunigung frei, bereitet nichts mehr vor und bestätigt nichts mehr. Nach einem fehlgeschlagenen Lesen
steht **The latest state of this transaction could not be loaded, so the speed-up was stopped. Nothing was sent.**;
sonst nennt die Seite den Grund der Zeile, wo sie einen zeigt, und sonst **This transaction cannot be sped up right
now. Nothing was sent.** Eine signierte Beschleunigung (sie wird gesendet, oder **Try again** nach einem Einreichen)
bleibt. Steht die Zahlung gar nicht mehr in der Antwort, sagt die Seite, dass die Transaktion nicht gefunden wird, und
die Prüfung schliesst sich wie mit **Keep as it is**. Das gilt schon für die Antwort, die die Prüfung beim Öffnen selbst
liest: Sie ist die neueste, die Seite zeigt sie und prüft sie nach derselben Regel wie ihren Knopf, bevor etwas
vorbereitet wird. Bietet sie die Beschleunigung nicht mehr an, endet die Prüfung ohne jede Vorbereitung auf demselben
Weg (der Grund der Zeile oder **This transaction cannot be sped up right now. Nothing was sent.**), auch wenn eine ältere
Antwort der Seite im selben Moment ankommt, und ohne die Transaktion schliesst sie sich; schlägt dieses Lesen fehl, endet
sie ohne Vorbereitung mit dem Satz von wallet-api zum Fehler. Ein Lesen der Seite, das vor dem Klick auf **Speed up**
begann, ändert nach dieser Antwort nichts mehr, auch wenn es später ankommt.

Für jeden Satz, mit dem eine Prüfung endet, gilt dieselbe Regel, damit keiner je falsch dasteht: Ein Satz, der berichtet,
was geschah (die Ablehnung von wallet-api auf den Klick, das fehlgeschlagene Lesen, nichts gesendet), bleibt bis zum
nächsten Klick auf **Speed up** oder **Cancel payment**. Ein Satz, mit dem die Prüfung auf den Klick endete, kann vom
Zustand der Transaktion beim Klick sprechen (etwa **Another payment already spends part of this transaction, so it
cannot be sped up now.**, bis eine Reservierung freigegeben ist); bietet ein Lesen nach dem Ende **Speed up** wieder an,
steht er deshalb unter **Your last attempt to speed up this transaction ended with this message:** (deutsch: Dein
letzter Versuch, diese Transaktion zu beschleunigen, endete mit dieser Meldung:), bis zum nächsten Klick, auch wenn ein
späteres Lesen den Knopf wieder zurücknimmt. **The latest state of this transaction could not be loaded, so the speed-up
was stopped. Nothing was sent.** berichtet selbst in der Vergangenheit und braucht diese Zeile nicht. Ein Satz, der von
jetzt spricht (**This transaction cannot be sped up right now. Nothing was sent.** und **Speeding up is not available
right now. Nothing was sent.**), steht nur, bis die Seite **Speed up** wieder anbietet, und verschwindet dann; der
Grund der Zeile folgt ohnehin der neuesten Antwort. Kann auch eine neu vorbereitete Beschleunigung nicht mehr gesendet
werden, steht **This speed-up can no longer be sent. Nothing was sent.**; **Speed up prepares a new one.** steht darunter
nur, solange die Seite
den Knopf zeigt (nicht offline, nicht während sie neu liest und nicht, wenn die neueste Antwort ihn nicht mehr anbietet).

Ob eine Transaktion beschleunigt werden kann, entscheidet wallet-api: nur dann steht auf ihrer Transaktionsseite
**Speed up**, zusammen mit **Cancel payment**, nie auf der Startseite. Kann eine unbestätigte Transaktion nicht beschleunigt
werden, steht der Grund statt des Knopfs (ausser die Seite sagt ihn schon selbst: bestätigt, storniert, eine Stornierung
oder die Zahlung selbst ist unterwegs), zum Beispiel **This transaction cannot be sped up.**, **Another payment already
spends part of this transaction, so it cannot be sped up now.** für eine Zahlung, deren Betrag eine andere Zahlung schon
weitersendet (auch eine Zahlung des Empfängers), oder **The amount of this transaction is already used by another payment, so it cannot be
sped up now.** Weiss wallet-api über eine eingehende Transaktion oder die unbestätigten Transaktionen, von denen sie
abhängt, noch nicht genug (wallet-api develop seit wallet-api#204), steht **Not everything about this transaction or
the unconfirmed transactions it depends on is known yet, so it cannot be sped up now. Please try again later.**; hängt
sie von zu vielen unbestätigten Transaktionen ab (ebenso seit wallet-api#204), steht
**This transaction depends on too many unconfirmed transactions. Please wait for a confirmation and try again.**; einen Grund, den die App
nicht kennt, nennt sie mit **This transaction cannot be sped up.**, nie mit nichts. Andere Gründe nennt wallet-api erst,
wenn die Prüfung die Beschleunigung vorbereitet, zum Beispiel für
eine Zahlung, die alles gesendet hat, bei der gewählten Rate über dem Feld der Rate: **At 3 sat/vB this payment cannot be
sped up: it sent everything, and the wallet has no further confirmed coins worth more than their own network fee at this
rate.** Nur der Klick öffnet die Prüfung;
kein Link, kein Parameter und nichts Gespeichertes tut es, und nichts davon bleibt auf dem Gerät.

Mit `walletGlassDesign` ist die Prüfung eine eigene Ansicht mit dem Titel **Speed up payment** (oder **Speed up incoming
payment**). Betrag, Gegenwert und Empfänger (ein Verkauf nennt keinen) stehen oben, **Speed up** und **Keep as it is** unten. **Back** behält die
Zahlung, wie sie ist. Die neue Rate steht in einer Zeile **Fee rate**, darunter die bisherige (**previously … sat/vB**).
Das Feld der Rate öffnest du mit **Adjust the fee**; offen ist es von selbst, wenn die Rate noch nicht übernommen oder
abgelehnt ist. Ohne diesen Schalter ist die Prüfung der Bereich **Speed up this payment?** (oder **Speed up this
incoming payment?**) der Transaktionsseite mit den Zeilen **Current fee rate** und **New fee rate**, und Empfänger und
Betrag stehen in der Liste. Die folgenden Regeln gelten in beiden Darstellungen;
**Current fee rate** und **New fee rate** heissen die beiden Raten nur ohne diesen Schalter.

Die Prüfung zeigt zuerst **Preparing the speed-up…**, dann
**Current fee rate**, **New fee rate** (vorgeschlagen ist die schnelle Rate; liegt sie oder eine Rate, die du eingibst,
unter dem, was ein Ersatz mindestens zahlen muss, steht die nächste Rate, die wallet-api nennt (`min` von
`FeeRateTooLow`: auf wallet-api develop seit wallet-api#204 die erste mögliche Rate von der gewählten an aufwärts, eine
tiefere kann auch gehen; vor wallet-api#204 die eine Untergrenze), im Feld der Rate, mit **At 2 sat/vB this speed-up is not possible. The
next fee rate to try is 2.1 sat/vB.**; die Prüfung bereitet sie nicht von selbst vor, erst **Apply** fragt wallet-api
bei dieser Rate (CONTRIBUTING.md, «Where the logic lives»). Liegt diese Rate über der höchsten, die
das Feld annimmt, endet die Prüfung mit **At 10 sat/vB this speed-up is not possible, and the next fee rate to try,
150 sat/vB, is above 100 sat/vB, the highest fee rate offered here.** **New fee rate** zeigt die Rate der vorbereiteten Gebühr, die
wallet-api auf ganze Satoshis aufrundet; sie kann deshalb einen Schritt über der gewählten Rate liegen. Zahlt die
Zahlung für unbestätigte Vorgänger mit, ist **Current fee rate** die Rate, zu der ein Miner die laufende Version mit
ihnen nimmt, und **New fee rate** dieselbe Rate der Beschleunigung (`packageFeeRate`, seit wallet-api#204), nicht die viel
höhere eigene Rate der Beschleunigung, die das Gerät prüft; sendet wallet-api das Feld auch für eine eingehende
Zahlung, steht es dort ebenso; ohne dieses Feld steht wie bisher die Rate, die wallet-api sendet. Lehnt wallet-api die
Rate einer eingehenden Zahlung mit `ParentFeeSufficient` ab (auf wallet-api develop seit wallet-api#204: die Rate liegt
nicht über ihrer aktuellen Rate, auf 0,1 sat/vB aufgerundet, die Zahlung kann also etwas weniger zahlen; vor
wallet-api#204: die Zahlung zahlte mit ihren unbestätigten Vorgängern die Rate schon), bleibt die Prüfung mit dem Feld der Rate offen: **At 3
sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.**, und erst eine höhere Rate bereitet
etwas vor; gilt das sogar für die höchste Rate des Felds, endet die Prüfung mit **No fee rate up to 100 sat/vB can
speed up this transaction.** (mit der höchsten Rate, nach der entschieden wurde). Die Grenzen des Felds sind auch für
ein Kind die von wallet-api; eine untere Grenze aus seiner aktuellen Rate leitet die App nicht ab, wallet-api
entscheidet. Es gilt das neueste Wort von wallet-api zu den Grenzen: die `feeRateLimits` einer Vorbereitung oder
`min` und `max` einer Ablehnung `FeeRateOutOfRange`, was zuletzt kam, vor `GET fees` beim Öffnen, auch im Feld nach
einer Ablehnung und für die höchste Rate), **Additional network fee**, **New total network fee**, bei einer ausgehenden Zahlung **Recipient** und
**Amount**, wie das Gerät sie aus der geprüften Transaktion liest, und **Stays in your wallet**. Mit dem Schalter
`walletFiatValues` stehen die neue Gesamtgebühr und der Betrag auch in der Anzeigewährung, aber nur, wenn die Werte von
wallet-api genau zu den geprüften Sats passen; sonst steht keiner der beiden Werte. Ist ein Kurs nicht aktuell (`stale`
der Vorbereitung), steht unter jedem dieser Werte **Prices are not current.**, wie bei **Check the payment** (DFXswiss/app#2106);
ändert sich das zwischen der gezeigten Vorbereitung und der beim Bestätigen, zeigt die Prüfung es zuerst neu. Bereitet wallet-api beim Bestätigen
etwas anderes vor als gezeigt (irgendeine der gezeigten Zahlen, aber auch nur der Hinweis zum Testwert oder die Marke
eines nicht aktuellen Kurses), zeigt die Prüfung zuerst die neuen Angaben. Die Rate lässt sich in
den angezeigten Grenzen ändern (**Apply** bereitet neu vor); eine hohe Gebühr muss eigens bestätigt werden. **Speed up**
signiert und sendet (**Sending the speed-up…**): das Gerät signiert nie mehr als die angezeigte Gebühr, und bereitet
wallet-api inzwischen andere Angaben vor (auch eine höhere Gebühr) oder lehnt das Gerät die Vorbereitung ab
(`speed-up-mismatch`), zeigt die Prüfung die neue Vorbereitung zuerst an (**The details of the speed-up changed. Check
them and confirm again.**; der Satz nennt keine Zahl und stimmt deshalb auch, wenn sich nur die Marke geändert hat). Solange wallet-api sein Merkmal `transactionPasskeyConfirmation` eingeschaltet hat,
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
(zu wenig bestätigte Coins, zu viele Coins für eine Transaktion, bei einer ausgehenden Zahlung zu viele unbestätigte
Vorgänger, zu wenig vom eingehenden Betrag nach der Gebühr, eine Rate unter dem Minimum oder ausserhalb der Grenzen, eine Rate, die
schon bezahlt ist), bleibt die Prüfung mit dem Feld der Rate offen und
nennt die Ablehnung für diese Rate, zum Beispiel **At 3 sat/vB the higher network fee cannot be paid from the confirmed
coins of this wallet. A lower fee rate, still above the current one, may be payable.** Zu viele unbestätigte Vorgänger
hängen bei einer ausgehenden Zahlung von der Rate ab, weil wallet-api die Grenzen der Vorgänger für jeden weiteren
Coin prüft, den die Gebühr bei dieser Rate braucht: **At 10 sat/vB the speed-up would depend on too many unconfirmed
transactions. A lower fee rate may fit.** Bei einer eingehenden Zahlung hängt die Grösse des Weitersendens nicht von der
Rate ab; dort beendet diese Ablehnung die Prüfung. Bei der Rate, die
wallet-api genannt hat, rät kein Satz zu einer tieferen: **At 2.1 sat/vB the higher network fee cannot be paid from the
confirmed coins of this wallet.** Jede andere Ablehnung beendet die
Prüfung, und die Seite zeigt den Satz an ihrer Stelle; einen Button «Close» unten gibt es nicht, der Weg zurück ist oben
links.

Bittet wallet-api nur zu warten (die Adressen der Wallet sind noch nicht gelesen, `AccountSyncPending`, oder die Kette,
die Gebühren oder eine andere Vorbereitung der Wallet brauchen einen Moment), steht über dem Feld der Rate, das die Rate
behält, **The data is being updated. Please try again in a minute.** (Adressen, Kette oder Gebühren) oder **Another
payment of this wallet is being prepared. Please try again in a moment.** (eine andere Vorbereitung der Wallet,
`SpendLockBusy`), mit **Keep as it is**; **Apply** fragt erneut, ohne die Prüfung neu zu öffnen. Nach einer solchen
Bitte fragt die Prüfung nie von selbst noch einmal (CONTRIBUTING.md, «Where the logic lives»). Wie oft sie wallet-api
um eine Vorbereitung bittet, folgt allein den Klicks: eine beim Klick auf **Speed up** der Seite (das Öffnen), eine je
**Apply**, und beim Bestätigen (**Speed up** der Prüfung) die eigene Vorbereitung des Wallet-Pakets und nur dann eine
weitere, wenn deren Angaben von den gezeigten abweichen oder das Gerät sie ablehnt (`speed-up-mismatch`, oder
`prepare-changed`, siehe «Prüfung vor der Signatur»); diese zeigt die
neuen Angaben zur erneuten Bestätigung und ist keine Wiederholung nach einer Bitte zu warten. Bei einer eingehenden
Zahlung steht der Hinweis, dass der Betrag nicht beschleunigt werden muss, um verwendet zu werden, erst, wenn wallet-api ein Weitersenden vorbereitet hat
(siehe oben), und nur, solange er wahr ist: nicht mehr, während die Beschleunigung gesendet wird, und nicht nach einem
Einreichen ohne Antwort oder einem, das sich wiederholen lässt; zahlt die Zahlung die vorgeschlagene Rate schon und
erscheint nur das Feld der Rate, steht er noch nicht.

Offline fragt die Prüfung nichts: **Apply**, **Speed up** und **Try again** sind gesperrt, und darunter steht **You are
offline. Sending, receiving and changes need a connection.**; **Keep as it is** bleibt. Liest die App die Konfiguration
von wallet-api neu und ist `bitcoinSpeedUp` danach aus (oder schlägt das Lesen fehl), endet eine offene Prüfung, in der
noch nichts signiert ist, mit **Speeding up is not available right now. Nothing was sent.** (bis die Seite **Speed up**
wieder anbietet, siehe die Regel oben), und ihre Vorbereitung wird freigegeben; eine Bestätigung, die gerade vorbereitet wird, lehnt das Gerät vor der Passkey- oder Passwortabfrage ab.
Während der Abfrage liest das Gerät den Schalter nicht mehr, bevor es signiert (zwischen der Abfrage und der Signatur
prüft das Gerät nur die Vorbereitung selbst und ob die Sitzung noch offen ist, siehe «Prüfung vor der Signatur»);
wallet-api lehnt das Einreichen dann ab, solange `bitcoinSpeedUp` aus ist (`WalletFeatureDisabled`), und
es steht **The speed-up was not sent. Nothing changed for this transaction.** Hatte das Bitcoin-Netzwerk die
Beschleunigung schon angenommen und lehnt sie jetzt ab, steht **The Bitcoin network had accepted this speed-up and now
refuses it. It may still be confirmed. Please check the status in the history.** Eine schon signierte und eingereichte
Beschleunigung behält **Try again**.

![Transaktionsseite mit Speed up und Cancel payment](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-tx-speed-up-offer-chromium-linux.png)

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
aus (so gelesen, nicht nur ungelesen), nennen die Zeilen keine laufende Version, und nur ein wallet-api, das `replacedBy`
weitergibt (wallet-api develop seit wallet-api#204), nennt sie; ein älteres nicht, dann steht
**A faster version of this transaction takes its place. This payment cannot be cancelled here now.**;
nach einer Stornierung keine Beschleunigung. Der Verlauf zeigt die Zahlung einmal: solange die schnellere Transaktion
wartet, als **Speeding up…**, danach mit der wirklich bezahlten Gebühr; eine Transaktion, die eine eingehende Zahlung beschleunigt, steht als eine Überweisung an
dich selbst, die nur ihre Gebühr kostet. Wird eine beschleunigte Zahlung storniert, zeigen die Seite der Zahlung und die
Seite der Stornierung (im Verlauf eine Überweisung an dich selbst) dieselben zwei Transaktionen mit demselben Stand:
zuerst die schnellere Version, die wartet oder bestätigt wurde, mit ihrer eigenen Gebühr, dann die Stornierung.

Ein Verkauf an DFX bleibt auch beschleunigt ein Verkauf (wallet-api gibt der schnelleren Transaktion denselben Verkauf
mit): die Seite heisst in jedem Stand **Sale of Bitcoin**, die Prüfung **Speed up sale** (ohne `walletGlassDesign`
**Speed up this sale?**) ohne Empfänger, solange die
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
Kauf oder Verkauf oder über **Passkey** auf der Login-Seite (`/login/passkey`) bei DFX an, lässt die App DFX mit derselben Anmeldung einen Lesezugriff auf den Transaktionsverlauf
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

Wähle **Receive**. Mit `walletGlassDesign` und verfügbarem Bankkauf öffnet sich die Auswahlseite
`/wallet/receive/choice`: **Receive** (**Show address and QR code**) öffnet die Empfangsseite, **Buy** (**By bank
transfer**) nach der DFX-Anmeldung den Kauf. Andernfalls öffnet **Receive** die Empfangsseite direkt. Hat die Wallet
mehrere Netze, wählst du dort **On-Chain**, **Spark** oder **Lightning**; geöffnet ist das erste.

Unter dem QR-Code steht die Adresse auf einer Zeile, gekürzt auf ihre ersten und letzten acht Zeichen. Ein Tipp darauf
zeigt sie ganz in Vierergruppen. Darunter stehen **Copy** und, wenn dein Browser das Teilen unterstützt, **Share**. Mit
**Copy** kopierst du die vollständige Adresse, mit einem verlangten Betrag den Zahlungslink. Die Schaltfläche sagt danach
vier Sekunden lang **Copied**; lehnt der Browser das Kopieren ab, sagt sie **Not copied**. Screenreader hören den ganzen
Satz, **Address copied** oder **Clipboard is not available.** Zeigt die Seite eine andere Adresse (eine andere Familie
oder ein neuer Empfangsindex), beginnt sie ohne diese Rückmeldung, denn diese Adresse ist nicht kopiert. Ohne
`walletGlassDesign` steht die Adresse ganz in Vierergruppen da, und die Aktionen sind Kacheln.

Mit `walletGlassDesign` klappt bei **On-Chain** unter der Karte die Zeile **Set an amount** auf. Dort gibst du einen
Betrag in BTC oder, solange wallet-api einen Preis nennt, in deiner Anzeigewährung ein und, wenn du willst, eine **Note
for the payer**. Nach **Apply** stehen Betrag, Wert und Notiz über dem QR-Code, die Zeile heisst **Change amount**, und
der Code, **Copy** und **Share** enthalten den Zahlungslink mit Betrag und Notiz (BIP 21), den das Gerät aus der gezeigten
Adresse baut; nach **Copy** hören Screenreader **Payment request copied**. **Remove** nimmt den Betrag wieder weg, und
alle drei enthalten wieder die Adresse allein. Unter **Spark** und **Lightning** gibt es die Zeile nicht.

Trifft eine On-Chain-Zahlung ein, während die Seite offen ist, steht an der Stelle des Codes **Payment on its way**, nach
der Bestätigung **Payment received**, mit Betrag, Netz und Status. Die Notiz steht nur dabei, wenn die Zahlung genau den
verlangten Betrag hat und als einzige neue Zahlung in der Antwort kam, in der wallet-api eine neue Empfangsadresse nennt:
Dann ging sie an die Adresse der Anfrage. Eine Zahlung an eine frühere Adresse zeigt keine Notiz. Sind alle
Empfangsadressen benutzt, kommen mehrere Zahlungen zusammen, wartet eine eigene Zahlung noch auf ihre Bestätigung oder
bekommt sie diese gerade, fehlt die Notiz. Eine Zahlung über Spark oder Lightning zeigt diese Seite nicht an. Hatte
wallet-api den Verlauf beim Öffnen der Seite gekürzt, gilt nur eine noch unbestätigte Zahlung als neu, damit keine ältere
als neue erscheint. Erhöht jemand die Gebühr einer Zahlung, die du schon kennst, gilt sie bei gleichem Betrag weiter als
dieselbe.

![Empfangen: die aufgeklappte Zeile Set an amount mit Betrag, Währung und Notiz](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-amount-chromium-linux.png)

![Empfangen mit Betrag, Wert und Notiz über dem QR-Code](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-asked-chromium-linux.png)

![Eine eingehende Zahlung: Payment on its way](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-incoming-chromium-linux.png)

![Die eingegangene Zahlung nach der Bestätigung: Payment received](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-incoming-confirmed-chromium-linux.png)

Die QR-Codes sind schwarz auf weiss. In ihrer Mitte steht das Bitcoin-Symbol mit dem Zeichen des Netzes.

![Empfangen: die Adresse ist kopiert](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-copied-chromium-linux.png)

![Empfangen: der Browser lehnt das Kopieren ab](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-no-clipboard-chromium-linux.png)

Welche Adresse gezeigt wird, wählt wallet-api: Das Gerät schickt seine ersten 50 Empfangsadressen
(`BitcoinSend.receiveAccount()`), wallet-api sucht die erste unbenutzte und nennt ihren Index. Das Gerät leitet die
Adresse an diesem Index selbst ab und nimmt die Antwort nur an, wenn der Index eine ganze Zahl von 0 bis 49 ist und
die genannte Adresse mit der eigenen übereinstimmt. Hat wallet-api noch keinen Index genannt, zeigt die Seite keine
Adresse, sondern **The receive address is not known yet. Please try again in a few seconds.** Solange wallet-api die
Wallet noch synchronisiert, fragt die App bis zu zwölfmal im Abstand von fünf Sekunden nach.

Bekannter Mangel: Dieses Nachfragen nach Zeitplan verletzt die
[harte Regel zu Ereignissen](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based).
Das Ende der Synchronisierung muss als Ereignis in unter einer Sekunde ankommen.

![Empfangsseite, bevor wallet-api einen Empfangsindex genannt hat](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-receive-pending-chromium-linux.png)

**Buy** öffnet mit `walletTradePages` die Seite /wallet/buy; **Back** führt von dort zur Auswahl zurück. Ohne diesen
Schalter übernimmt /buy. Schlägt die DFX-Anmeldung fehl, steht auf der Auswahlseite **DFX could not be reached** mit
**Your wallet is fine. Try again in a moment.**, und du kannst **Buy** erneut wählen.
Ohne `walletGlassDesign` führt stattdessen die Kachel **Bank purchase** auf der Empfangsseite zum Kauf. Sie ist
deaktiviert, während die Adresse lädt oder fehlt und während die DFX-Anmeldung läuft; schlägt die Anmeldung fehl, steht
der Hinweis unter der Adresskarte.

![Auswahl zwischen Receive und Buy am Desktop](../screenshots/baseline/passkey-wallet.spec.ts-passkey-choice-receive-desk-chromium-linux.png)

![Auswahl zwischen Receive und Buy auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-choice-receive-phone-chromium-linux.png)

![Empfangsseite mit QR-Code, gekürzter Bitcoin-Adresse und der Schaltfläche Copy](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bitcoin-chromium-linux.png)

![Empfangsseite am Desktop mit QR-Code und den Schaltflächen Copy und Share](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-receive-bitcoin-share-chromium-linux.png)

![Mobile Empfangsseite mit QR-Code und den Schaltflächen Copy und Share](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-chromium-linux.png)

Dieselbe Empfangsseite mit Teilen bei 390×667 und 390×560:

![Empfangsseite bei 390×667 mit QR-Code und den Schaltflächen Copy und Share](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-h667-chromium-linux.png)

![Empfangsseite bei 390×560 mit QR-Code und den Schaltflächen Copy und Share](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-receive-bitcoin-share-h560-chromium-linux.png)

## Lightning (Spark) empfangen

Lightning gibt es nur, wenn wallet-api die Familie `spark` in seiner Konfiguration eingeschaltet hat
(`GET /v1/wallet/config`); die App hat dafür keinen eigenen Schalter. Ist sie aus, zeigt die Wallet nichts davon, baut
keine Spark-Sitzung auf, schickt keine Anfrage an `/v1/wallet/spark/*` und lädt das Signiermodul nicht.

Ist sie an, öffnet die Wallet nach dem Entsperren eine Spark-Sitzung und schliesst sie beim Sperren, beim Abmelden
und beim Verlassen der Wallet. Das Gerät signiert nur; Guthaben, Rechnungen und die Spark-Adresse kommen von
wallet-api, im Netz, das wallet-api nennt (`sparkNetwork`). Auf der Startseite gehört das Lightning-Guthaben zur Zeile
**Bitcoin** der Vermögenswerte und steht nirgends für sich, auch dann nicht, wenn wallet-api die Liste der
Vermögenswerte ausgeschaltet hat. **Lightning (Spark)** sagt dort nur etwas, wenn Lightning nicht erreichbar, gestoppt
oder nicht gestartet ist oder eine eingehende Zahlung wartet, und ohne die Liste der Vermögenswerte auch, solange ein
Abgleich mit dem Spark-Netzwerk läuft (unten), immer ohne Guthaben.

Auf **Receive** steht die Zeile **Lightning (Spark)** mit dem Guthaben in Sats (mit `walletGlassDesign` nur, solange die
Sitzung nicht läuft) und darunter **Updated** mit dem Zeitpunkt, zu dem wallet-api das
Guthaben zuletzt synchronisiert hat. Solange wallet-api noch kein Guthaben nennt, steht dort **Syncing…**; schlägt
das erste Lesen fehl, **The Lightning balance could not be updated.** Schlägt ein späteres Lesen im Hintergrund fehl,
bleibt das letzte bekannte Guthaben ohne Meldung stehen, und die Wallet liest von selbst erneut. Unter den Sats
steht der Wert des Guthabens in der Anzeigewährung der Wallet (CHF, EUR oder USD), so wie wallet-api ihn nennt
(`balance.fiat` des Pakets, Entscheid vom 11.12.2026): Die App rechnet nichts selbst um und zeigt den Wert nur, wenn
wallet-api für diese Währung einen nennt, sonst nichts. Fehlt wallet-api der Kurs einer der drei Währungen (`stale`),
steht unter dem Wert **Not every price is current.**

Läuft die Sitzung nicht, sagt **Lightning (Spark)**, warum: **Connecting to Lightning…** beim Start und **Lightning is
paused while this page is in the background or offline.** (beide nur auf **Receive**, nicht auf der Startseite),
**Lightning is not reachable right now. Trying again…**, und nach
einem endgültigen Stopp **Lightning is switched off.** (wallet-api hat die Familie ausgeschaltet), **The wallet is
locked. Open it again to use Lightning.**, **Your wallet session has ended. Open the wallet again to use Lightning.**,
**Lightning of this wallet is open in another account. Close it there first.** oder, für jeden anderen Grund,
**Lightning could not be started for this wallet.**

Lightning-Zahlungen sind Überweisungen an den Spark-Dienstleister (SSP), und das Gerät signiert sie nur an den SSP,
den das Paket für das Netz fest eingebaut hat. Ebenso hat das Paket die Spark-Operatoren je Netz fest eingebaut, und
das Gerät verschlüsselt Schlüsselanteile nur an sie. Die Wallet übernimmt weder SSP noch Operatoren von einem Server.
Nennt wallet-api ein Netz (`sparkNetwork` in `GET /v1/wallet/config`; ohne das Feld Mainnet), das das Paket nicht
kennt oder in diesem Build nicht zulässt, baut die Wallet keine Spark-Sitzung auf, schickt nichts und zeigt
**Lightning could not be started for this wallet.**

Mit `walletGlassDesign` zeigt **Receive** unter **Spark** die Spark-Adresse und unter **Lightning** die
Lightning-Adresse der Wallet, beide mit QR-Code, **Copy** und **Share**; eine Lightning-Rechnung erstellt die Wallet
dort nicht. Der QR-Code der Lightning-Adresse enthält ihren Zahlungslink (Abschnitt Expertenmodus).

Bietet wallet-api die Familie `evm` und das Netz `Ethereum` an, hat **Receive** auf Mainnet zusätzlich die Wahl
**EVM**, mit und ohne `walletGlassDesign` und ohne Schalter der App. Die Wallet hat auf allen EVM-Netzen dieselbe
Adresse. Sind in `networks` mehrere EVM-Netze an (Ethereum, BNB Smart Chain, Polygon, Arbitrum, Optimism, Base), wählt
man zuerst das Netz, danach stehen dessen Name, der QR-Code und die Adresse; **Change network** führt zur Wahl zurück.
Unter der Adresse nennt ein Hinweis alle EVM-Netze, die wallet-api als an meldet, und sagt, dass Assets auf anderen
Netzen und Assets, die DFX nicht führt, in dieser Wallet nicht erscheinen. Ist `Ethereum` aus, zeigt die Wallet nichts von
EVM: `@dfx.swiss/wallet` meldet die Adresse nur mit diesem Netz bei wallet-api an.

Schlägt die neueste Anfrage an `GET /v1/wallet/config` fehl, gilt EVM als aus, auch auf einer offenen Seite: Adresse,
QR-Code und Hinweis verschwinden, bis eine spätere Antwort EVM wieder anbietet. Eine Antwort ohne das Objekt `families`
oder mit einem `networks`, das kein Objekt ist, zählt wie eine fehlgeschlagene Anfrage. Bitcoin, Spark und Lightning
behalten dabei wie bisher die letzte Antwort. Auch die Startseite folgt dieser neuesten Antwort: Ohne EVM zeigt die
Wallet sie wie eine Wallet, der wallet-api kein EVM anbietet. **Receive** behält nach einer fehlgeschlagenen Anfrage
seine Seite und verliert nur EVM: Eine offene Bitcoin-Adresse oder Lightning-Rechnung bleibt stehen. Die Kopie für die
Offline-Ansicht hält den Stand der letzten Synchronisierung, eine fehlgeschlagene Anfrage entfernt sie nicht.

Die EVM-Adresse erscheint auf **Receive** und auf der Startseite erst, wenn die Wallet sie in dieser Sitzung bei
wallet-api angemeldet, danach die gespeicherten Adressen mit `GET /v1/wallet/addresses` gelesen und darin genau diese
Adresse gefunden hat; wallet-api zeigt nur Zahlungen an Adressen, die es gespeichert hat. Das Ergebnis von
`syncAddresses` aus `@dfx.swiss/wallet` genügt dafür nicht: Nennt die Antwort auf die Anmeldung keine Adresse, setzt das
Paket die angefragte ein. Schaltet wallet-api EVM erst nach der Anmeldung in der Wallet ein, meldet die Wallet die
Adresse dann an und liest sie ebenso zurück. Bis zur Bestätigung steht **Loading address …**, nach einem Fehler oder bei einer abweichenden Adresse **Your EVM
address could not be confirmed. It shows here once DFX has registered it.** mit **Try again**, nie die Adresse.

Nach jeder Anmeldung der EVM-Adresse und ihrem Zurücklesen liest die Wallet `GET /v1/wallet/config` noch einmal und
zeigt das Ergebnis erst danach: Die Adresse erscheint nur mit den Netzen dieser neuesten Antwort. Ist das gewählte Netz
darin aus, steht wieder die Wahl der übrigen Netze; ist EVM aus, schlägt die Anfrage fehl oder ist die Antwort
fehlerhaft, verschwindet EVM wie oben. Nur EVM folgt dieser Anfrage. Von selbst meldet die Wallet die Adresse an, wenn
wallet-api EVM zum ersten Mal oder nach einer Unterbrechung wieder anbietet; nach einem Fehler wiederholt es sonst nur
**Try again**, nicht jede neu geöffnete Seite. Das gilt auch, wenn das Angebot während einer laufenden Anmeldung endete
und vor ihrem Ende wiederkam.

Ausserhalb der Produktion sind die EVM-Netze simuliert (DFXswiss/wallet-api, `docs/evm-foundation.md`, Abschnitt 2),
tragen aber die Namen der echten. Der Hinweis sagt dort, dass die Netze simuliert sind, nur Testmünzen ohne Wert ankommen
und kein echtes Geld an die Adresse gehört; er steht auch auf der Startseite bei der Adresse. `GET /v1/wallet/config` und
die Registry der Vermögenswerte melden die Simulation nicht. Die App liest darum die Umgebung, die sie auch
`@dfx.swiss/wallet` übergibt (`walletEnvForHost`): Nur `prd` zeigt den Hinweis der echten Netze.

Ohne `walletGlassDesign` steht ohne Expertenmodus auf **Receive** neben Bitcoin die Wahl **Lightning**, solange
wallet-api die EVM-Adresse nicht anbietet. Bietet wallet-api sie an, ist **Receive** auch dort die Wahl der Netze: jedes
angebotene Netz von Mainnet einzeln, danach **EVM**. Ohne Expertenmodus nennt diese Wahl in beiden Designs **Spark** und
**Lightning** nur, wo die Wallet dort etwas zeigen kann: **Lightning** mit der Funktion `lightningAddress` von
wallet-api, ohne `walletGlassDesign` auch ohne sie, solange das Netz `Spark` aus ist, denn dann steht die
Lightning-Rechnung auf dieser Seite. Mit dem Schalter `walletExpertMode` (auf DEV an) ist **Receive** für jedes Konto die Wahl der Netze (Abschnitt Expertenmodus), und dieselbe Ansicht steht dort
unter der Wahl **Spark**. Das Gerät leitet nie eine Spark-Adresse aus dem Schlüsselbund ab. Diese Ansicht bietet
**Lightning invoice** und **Spark address**:

- **Lightning invoice**: Betrag in Sats und Beschreibung sind freiwillig. **Create invoice** bleibt deaktiviert,
  solange der Betrag keine ganze Zahl ist; ob ein Betrag empfangen werden kann, entscheidet wallet-api. Hat wallet-api
  einen Preis der Anzeigewährung (`GET /v1/wallet/prices`), steht über dem Feld die Wahl **sats** oder die Währung
  (wie beim Senden); ein Betrag in der Währung geht so, wie er getippt ist, als `amountFiat` an wallet-api, die ihn mit
  ihrem aktuellen Preis einmal in Sats umrechnet. Das Gerät zeigt die Rechnung nur, wenn die Antwort den getippten
  Betrag, einen Preis dieser Währung und dazu passende Sats nennt und die Rechnung genau diese Sats verlangt; die
  Rechnung zeigt dann die Sats, den Betrag und **1 BTC = …**. Die App rechnet nichts um. Während
  wallet-api die Rechnung erstellt, steht **Creating the invoice…**, danach der QR-Code der Rechnung mit Betrag,
  Beschreibung, **Copy**, **Share** (wenn der Browser teilen kann) und **New invoice**. Lehnt wallet-api ab, steht
  **The invoice could not be created** mit dem Satz von wallet-api (`userMessage`); **Try again** fragt dieselbe
  Rechnung noch einmal an und fehlt, wenn wallet-api die Ablehnung endgültig nennt (`retryable: false`); **Back**
  führt zum Formular zurück. Unter dem QR-Code steht **Expires** mit dem Ablauf der Rechnung aus der Antwort von
  wallet-api (`invoiceExpiresAt`); die App liest die Rechnung nicht selbst aus. Das Paket liest die Rechnung bei
  wallet-api nach, solange sie auf der Seite steht: Hat wallet-api ihre Zahlung gespeichert (`paid`), steht **Payment
  received** mit Betrag, Beschreibung und **Received** mit dem Zeitpunkt der Zahlung; ist sie unbezahlt abgelaufen
  (`expired`), steht **This invoice has expired.** In beiden Fällen bietet die Seite die Rechnung nicht mehr an,
  weder als QR-Code noch zum Kopieren oder Teilen, nur **New invoice**.
- **Spark address**: Die Wahl fragt wallet-api nach der Spark-Adresse (**Loading the Spark address…**) und zeigt sie
  als QR-Code mit **Copy** und **Share**. Das Gerät leitet keine Spark-Adresse mehr selbst ab; unter **Addresses**
  der aufgeklappten Wallet steht deshalb keine Lightning-Zeile.

Ohne `walletGlassDesign` steht über beiden die Zeile **Lightning (Spark)** mit dem Guthaben. Eine eingegangene Zahlung
zeigt sich dort, sobald wallet-api sie meldet
(nächster Abschnitt); eine Zahlung an die Spark-Adresse zeigt sich dort und in der Liste der Lightning-Zahlungen
(unten). Die Zeile **Bitcoin** der Vermögenswerte folgt nicht den Spark-Daten, sondern dem Portfolio von wallet-api: Sie
zeigt die gutgeschriebene Zahlung, sobald wallet-api sie dort eingerechnet hat und das als Ereignis meldet (Art
`portfolio`). Mit DFXswiss/wallet-api#444 beginnt diese Rechnung sofort, wenn sich die Spark-Wallet ändert: Dort kam
`portfolio` rund 100 Millisekunden nach `spark`; in der App ist das nicht gemessen. Eine ältere wallet-api rechnet alle
30 Sekunden. Läuft die Sitzung nicht, zeigt die Wahl **Lightning** nur die Zeile **Lightning (Spark)** mit dem Grund. Das
Bezahlen über Lightning steht unter «Zielprüfung und Lightning».

Bekannter Mangel: Neben der Liste der Vermögenswerte fehlt der Betrag einer Zahlung zwischen ihrer Gutschrift und dem
Ereignis `portfolio`, das sie bringt: **Incoming: … sats, not part of the balance yet.** ist dann schon weg, und die Zeile
**Bitcoin** enthält sie noch nicht; die Zahlung steht nur im Verlauf, sobald wallet-api sie dort nennt. Mit
DFXswiss/wallet-api#444 sind das die rund 100 Millisekunden bis zum Ereignis und die 250 Millisekunden, die die App
Ereignisse vor dem Neuladen des Portfolios sammelt (vom Ereignis bis zur Zeile im Browsertest mit nachgestellter
wallet-api 331,2 Millisekunden, Testlauf `tr-0fc346265a5f`), mit einer älteren wallet-api bis zu 30 Sekunden. Die App rechnet den Betrag nicht selbst
aus; schliessen kann die Lücke nur wallet-api.

### Live-Ereignisse und Abgleich mit dem Spark-Netzwerk

wallet-api meldet jede Änderung der Spark-Wallet über den Ereignis-Stream der offenen Wallet
(`GET /v1/wallet/events`, Schalter `walletLiveUpdates`, Art `spark`): eine eingetroffene oder gutgeschriebene
Überweisung, das Guthaben, eine neue Zahlung oder ihren neuen Status, auch wenn sie an einem anderen Ort mit denselben
12 Wörtern entstand, eine bezahlte Rechnung und einen Abgleich. Die Wallet liest darauf sofort die Spark-Daten neu, ohne
Wartezeit und ohne die übrigen Daten der Wallet. Reisst der Stream ab, verbindet sie sich neu (nach einem Stream, der
länger als 30 Sekunden lief, sofort) und liest beim ersten Ereignis des neuen Streams alles nach. Solange der Stream
steht, liest kein Takt mit. Nur ohne Stream oder mit einer älteren wallet-api, die keine Spark-Ereignisse kennt, liest
die Wallet alle 15 Sekunden und eine offene Rechnung alle 5 Sekunden. Eine ältere wallet-api erkennt sie an der
Konfiguration, an der fehlenden Route des Abgleichs (404) und an einem Stand ohne `refresh`, also auch, wenn wallet-api
bei offener Wallet auf eine ältere Version zurückgeht. Schlägt ein Lesen fehl, wiederholt sie es nach 1, 2, 4 bis 15
Sekunden, ohne es zu melden; was sie zuletzt las, bleibt stehen. Ein Lesen ohne Antwort gilt nach 15 Sekunden als
fehlgeschlagen, und seine spätere Antwort zählt nicht mehr: So hält es weder das nächste Ereignis noch den Zeitplan auf.
Das gilt auch für das erste Lesen einer offenen Rechnung: Kam es nicht an, fragt die Wallet beim nächsten Ereignis
und spätestens nach 5 Sekunden erneut und zeigt eine inzwischen bezahlte Rechnung als bezahlt.

Auf ein Ereignis wartet die Wallet nur auf die neueste Seite der Zahlungen. Ältere, schon gelesene Seiten zeigt sie
sofort so, wie sie sie zuletzt las, verschoben um das, was die neueste Seite brachte, und liest sie dahinter neu. Sagt
eine davon etwas anderes, liest die Wallet einmal mehr und zeigt es. So bleibt auch mit vielen geladenen Zahlungen ein
Eingang nicht hinter den älteren Seiten zurück.

Bekannter Mangel: Dieses Lesen nach Zeitplan verletzt die
[harte Regel zu Ereignissen](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based).
Ohne den Stream hängt die Wallet daran, und was es findet, wird nicht als Mangel protokolliert.

Eine eingetroffene Überweisung gehört erst zum Guthaben, wenn das Gerät ihre Gutschrift signiert hat. Bis dahin steht
**Incoming: … sats, not part of the balance yet.** mit dem Betrag, den wallet-api nennt (`wallet.incoming`): auf der
Startseite (unter der Liste der Vermögenswerte, ohne diese Liste an derselben Stelle, und auf der Willkommensansicht einer
leeren Wallet) und auf **Receive**, mit `walletGlassDesign` unter der Adresse, sonst unter der Zeile **Lightning
(Spark)**. Der Betrag gehört zur eintreffenden Zahlung; ein Lightning-Guthaben nennt die Startseite nie.

![Startseite ohne die Liste der Vermögenswerte mit einer eingetroffenen, noch nicht gutgeschriebenen Überweisung](../screenshots/baseline/passkey-spark-live.spec.ts-passkey-spark-incoming-chromium-linux.png)

Der Abgleich mit dem Spark-Netzwerk (`POST /v1/wallet/spark/refresh`) startet von selbst, sobald die Spark-Sitzung
läuft, also beim Öffnen und beim Entsperren, dazu bei der Rückkehr in den Vordergrund oder ins Netz, auch wenn die
Sitzung dabei weiterlief, und jederzeit auf Wunsch über **Reload data**, den Knopf **Reload wallet** oder den Zug nach unten. wallet-api führt ihn ausserhalb der Anfrage aus und
meldet sein Ende als Ereignis. Solange er läuft, steht **Comparing with the Spark network…** auf einer Startseite ohne
die Liste der Vermögenswerte im Hinweis **Lightning (Spark)**, ohne Betrag, und ohne `walletGlassDesign` in der Zeile
**Lightning (Spark)** auf **Receive**, bei **Reload data** auch in den Einstellungen; dort folgt **Data reloaded.** Neben
der Liste der Vermögenswerte sagt die Startseite davon nichts. Weitere Klicks und andere Geräte des Kontos
teilen den laufenden Abgleich. Von selbst startet er für ein Konto höchstens alle 10 Sekunden je offene Seite, und gar
nicht, solange der Stream steht und ein Abgleich läuft oder vor weniger als 10 Sekunden endete: wallet-api erlaubt einem
Konto zehn Starts pro Minute über alle Geräte, und die bleiben so für **Reload data** frei. Ein gewünschter Abgleich
startet immer. Bleibt die Antwort auf die Anfrage 95 Sekunden aus, gilt sie als gescheitert; der nächste Abgleich fragt
neu. Ohne Stream fragt die Wallet einmal pro Sekunde nur den Stand des Abgleichs ab und liest Guthaben,
Zahlungen und Sendungen nach seinem Ende einmal neu.

Scheitert ein gewünschter Abgleich, sagt die Wallet das: **The comparison with the Spark network failed. Please try
again in a moment.** (auch, wenn sie sein Ende nicht erfuhr, weil wallet-api schon einen neueren nennt), nach zu langer Dauer **The comparison with the Spark network took too long. Please try again in a
moment.** und beim Limit des Kontos **The wallet was compared with the Spark network too often. Try again in …
seconds.** Ein Abgleich, der von selbst startete, meldet keinen Fehler. Ohne `sparkRefresh` in
`features` der Konfiguration von wallet-api oder wenn die Route fehlt (404), lädt **Reload data** nur die gespeicherten
Daten, ohne Meldung.

![Startseite ohne die Liste der Vermögenswerte, während der Abgleich mit dem Spark-Netzwerk läuft](../screenshots/baseline/passkey-spark-live.spec.ts-passkey-spark-comparing-chromium-linux.png)

![Einstellungen, während der Abgleich mit dem Spark-Netzwerk läuft](../screenshots/baseline/passkey-spark-live.spec.ts-passkey-settings-comparing-chromium-linux.png)

### Lightning-Zahlungen im Verlauf

Zeigt **History** den zusammengeführten Verlauf von wallet-api (`GET /v1/wallet/history`, Schalter
`walletBusinessHistory`), stehen die Lightning- und Spark-Zahlungen darin, in derselben Liste wie Käufe, Verkäufe und
Bitcoin-Transaktionen, zeitlich geordnet von wallet-api: als **Received** oder **Sent** mit dem Betrag in BTC
(`Spark:BTC`). Ihre Detailseite zeigt dazu **Payment** (**Lightning** oder **Spark**), **Description**, **Lightning
invoice** und **Spark address**, soweit wallet-api sie nennt (`spark` der Antwort); eine fehlgeschlagene Zahlung zeigt
keinen Betrag. Die App führt nichts zusammen. Der eigene Abschnitt **Lightning payments** steht dann nicht da.

Zeigt **History** den Bitcoin-Verlauf (der zusammengeführte Verlauf ist aus oder nicht erreichbar), stehen empfangene
und gesendete Lightning-Zahlungen unter dieser Liste im eigenen Abschnitt **Lightning payments** (Entscheid vom
14.12.2026). Die Liste kommt allein von wallet-api
(`GET /v1/wallet/spark/payments`, gelesen vom Wallet-Paket: `payments` und `loadMorePayments()`), neueste zuerst; die
App zeigt jeden Eintrag so, wie wallet-api ihn nennt, leitet nichts ab, sortiert und mischt nichts und hält im Browser
nichts fest. Deshalb ist es ein eigener Abschnitt: Eine gemeinsame, zeitlich geordnete Liste mit den
Bitcoin-Einträgen müsste die App selbst zusammenführen, und diese Logik gehört zu wallet-api.

Jeder Eintrag zeigt die Richtung (**Received** oder **Sent**), die Gegenseite (die Beschreibung der Rechnung, sonst
die gekürzte Rechnung oder Spark-Adresse), die Zeit, den Status (**Pending**, **Completed** oder **Failed**), den
Betrag und die Gebühr in Sats. Ein Eintrag öffnet seine Detailansicht **Lightning payment** mit Status, Betrag,
Gebühr, Datum, Art (Lightning oder Spark), Beschreibung und der ganzen Rechnung oder Spark-Adresse, die **Copy
invoice** bzw. **Copy address** kopiert; was wallet-api nicht nennt, fehlt. Die Ansicht zeigt den Eintrag der Liste,
wie er gerade ist: Aus **Pending** wird **Completed**, sobald wallet-api das meldet.

Vor der ersten Antwort steht **Loading the Lightning payments…**, ohne Zahlungen **No Lightning payments yet.** Schlägt
das erste Lesen fehl, steht **The Lightning payments could not be updated.** mit **Try again**; schlägt **Show more**
fehl, steht dasselbe über den zuletzt gelesenen Einträgen. Ein späteres Lesen im Hintergrund, das fehlschlägt, meldet
nichts: Die Einträge bleiben, und die Wallet liest von selbst erneut. Kann wallet-api ältere Zahlungen haben, lädt **Show more** die nächste Seite (**Loading…**, solange sie
lädt oder auf ein laufendes Lesen wartet; ein Ereignis in dieser Zeit verwirft den Klick nicht). Läuft die Spark-Sitzung nicht und wurde noch nichts gelesen, fehlt der Abschnitt; **Lightning
(Spark)** nennt dann den Grund, ausser beim Start und während einer Pause. Die Bilder heissen `passkey-spark-history-*`.

Die Bilder dieser Zustände (`passkey-spark-home-*`, `passkey-spark-notice-*`, `passkey-spark-receive-*` unter «DFX Web
Wallet: alle Zustände») entstehen mit einer festen Spark-Sitzung des Handbuchs, nicht mit einer Sitzung des Geräts.

## Bitcoin senden oder auf das Bankkonto verkaufen

Mit `walletGlassDesign` öffnet **Scan** direkt die Kamera. Unterstützt das Netzwerk das Senden nicht, steht dort ein
Hinweis. **Back** führt zur Startseite und setzt den Fokus wieder auf **Scan**.
Bietet die Wallet den Bankverkauf an, öffnet **Send** die Auswahlseite `/wallet/send/choice`:

- **Send** (**Enter amount and address**) öffnet das Formular mit Betrag und Adresse.
- **Sell** (**To your bank account**) öffnet nach der DFX-Anmeldung den Verkauf.
- **Scan QR code** (**With the camera**) öffnet die Kamera.
- **Send to a contact** (**Available soon**) ist deaktiviert.

Sonst öffnet **Send** die Sendeseite direkt. Ist die Kamera aus, führt **Enter address** von dort zum Formular; bei
laufender Kamera führen **Back** und **Send** dorthin.

![Auswahl zwischen Send, Sell, Scan QR code und Send to a contact am Desktop](../screenshots/baseline/passkey-wallet.spec.ts-passkey-choice-send-desk-chromium-linux.png)

![Auswahl zwischen Send, Sell, Scan QR code und Send to a contact auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-choice-send-phone-chromium-linux.png)

**Sell** öffnet mit `walletTradePages` die Wallet-Seite /wallet/sell, ohne diesen Schalter die Verkaufsseite der App.
Schlägt die DFX-Anmeldung fehl, steht auf der Auswahlseite **DFX could not be reached** mit **Your wallet is fine. Try
again in a moment.**
Der Verkauf wird aus der Wallet bezahlt.
Einen Tausch bietet
die Wallet nicht an; auf dem Tausch-Bildschirm bietet sie keine Zahlung an, dort stehen die Einzahlungsadresse und,
wenn die DFX API eine Zahlungsanforderung liefert, deren QR-Code für die manuelle Überweisung.

Ohne `walletGlassDesign` öffnet **Send** die Kamera mit den Kacheln **Paste**, **Enter**, gegebenenfalls **Contacts**
(deaktiviert) und bei angebotenem Bankverkauf **To bank**. Nach dem Empfänger folgt der Betrag als eigener Schritt.
**To bank** öffnet den Verkauf. Während die DFX-Anmeldung läuft, zeigt die Kachel **Opening…**, **Paste** und **Enter**
sind deaktiviert, und ein gescannter QR-Code wird nicht übernommen. Schlägt die Anmeldung fehl, steht der Hinweis
zwischen Kamera und Kacheln.

### Empfänger wählen

Im Formular steht der Empfänger in der Karte **To** mit dem Feld **Bitcoin address** und den Schaltflächen **Paste** und
**Scan**. Du kannst eine Adresse eintippen, einfügen oder scannen. Sobald sie erkannt ist, steht ein Häkchen
(**Address recognised** für Screenreader) mit den ersten und letzten acht Zeichen da, und **Change** leert die Wahl.
Das Gerät erkennt eine Bitcoin-Adresse des eigenen Netzes und einen BIP-21-Link. Nimmt es einen Text nicht an, steht der
Grund in der Karte, etwa **This address belongs to another Bitcoin network.** oder **This is a Lightning payment request.
This wallet sends Bitcoin on-chain only.** Mit der Zielprüfung von wallet-api (nächster Abschnitt) entscheidet deren
Antwort.

![Leeres Formular am Desktop: Betrag, Adresse und deaktiviertes Continue to review](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-empty-chromium-linux.png)

![Leeres Formular auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-empty-chromium-linux.png)

**Paste** übernimmt den Text der Zwischenablage. Ist sie leer, steht **Clipboard is empty** in der Karte. Gibt der
Browser die Zwischenablage nicht frei, steht dort **Press and hold the field and choose Paste**, und das Feld hat den
Fokus.

![Formular am Desktop mit dem Hinweis Press and hold the field and choose Paste](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-paste-chromium-linux.png)

![Formular auf dem Telefon mit dem Hinweis Press and hold the field and choose Paste](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-paste-chromium-linux.png)

![Formular am Desktop mit dem Hinweis Clipboard is empty](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-paste-empty-chromium-linux.png)

![Formular auf dem Telefon mit dem Hinweis Clipboard is empty](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-paste-empty-chromium-linux.png)

**Scan** öffnet die Seite **Scan** mit der Kamera, ohne Kacheln. Ein gescannter Empfänger öffnet das Formular.

![Seite Scan mit aktiver Kamera am Desktop](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-camera-chromium-linux.png)

![Seite Scan mit aktiver Handykamera](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-chromium-linux.png)

![Seite Scan bei 390×667](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-h667-chromium-linux.png)

![Seite Scan bei 390×560](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-camera-h560-chromium-linux.png)

Ist die Kamera abgelehnt, steht in der Fläche **Camera access is off** mit **Allow the camera to scan a QR code,
or paste or enter the address below.** und der Schaltfläche **Allow camera**. Darunter führt **Enter address** zum
Formular.

![Desktop bei abgelehnter Kamera mit Allow camera und Enter address](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-denied-chromium-linux.png)

![Telefon bei abgelehnter Kamera mit Allow camera und Enter address](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-denied-chromium-linux.png)

Jeder Browser mit Kamera scannt: mit seinem eigenen `BarcodeDetector`, wo dieser QR-Codes liest (Chromium auf
Android, ChromeOS und macOS), sonst mit dem QR-Decoder der App (jsQR; Safari, Firefox, Chrome unter Windows und
Linux, Webviews). Beide lesen die Bilder der Kamera nur auf dem Gerät.

Kann die Seite gar keine Kamera öffnen, sagt die Fläche warum, ohne Schaltfläche **Allow camera**; **Enter address**
bleibt darunter:

- Die Seite läuft ohne sichere Verbindung (HTTP): **QR scanning needs a secure connection (HTTPS). Paste or enter
  the address below.**
- Das Gerät hat keine Kamera: **No camera was found. Paste or enter the address below.**
- Der Browser oder die Webview gibt Seiten keinen Zugriff auf die Kamera: **QR scanning is not available in this
  browser.**

![Desktop ohne QR-Scannen im Browser, mit Enter address](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-scan-unsupported-chromium-linux.png)

![Telefon ohne QR-Scannen im Browser, mit Enter address](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-scan-unsupported-chromium-linux.png)

Ohne `walletGlassDesign` stehen **Paste** und **Enter** als Kacheln unter der Kamera. **Enter** öffnet das Blatt **Enter
address**. Eine leere Zwischenablage zeigt **No Bitcoin address to paste**, eine nicht erreichbare **Paste is not
available in this browser.**

### Zielprüfung und Lightning

Meldet wallet-api in seiner Konfiguration den Schalter `features.destinationCheck` (sein Wert je Umgebung steht in
der Konfiguration von wallet-api), nimmt die Sendeseite den gescannten, eingefügten oder eingegebenen Text nicht mehr
unbesehen: Sie schickt ihn an
`POST /v1/wallet/destination` und zeigt solange **Checking the destination…**; Feld, **Paste** und **Scan** (ohne
`walletGlassDesign` **Paste** und **Enter**) sind dann
deaktiviert. Welchen Weg die Zahlung nimmt, entscheidet die Antwort von
wallet-api. Ist die Prüfung aus, bleibt alles wie oben beschrieben, und die Seite schickt keine
Anfrage an diese Route.

- Lehnt wallet-api den Text ab (nicht erkannt, nicht unterstützt, anderes Netz, abgelaufen, zu viele Anfragen), steht
  auf der Kameraseite **This destination cannot be used** mit dem Satz von wallet-api (`userMessage`), im Formular steht
  der Satz in der Karte **To**; einen Code zeigt die Seite nie. Die Kamera startet wieder.
- Nennt wallet-api eine Bitcoin-Adresse, läuft das Senden wie oben, mit der Adresse in der Form von wallet-api
  (`normalized`). Nennt die Antwort einen Betrag (ein BIP-21-Betrag), steht er im Betragsfeld, dazu **The amount
  comes from the scanned or pasted code.**, bis du den Betrag änderst. Kann die Wallet auch Lightning bezahlen, steht
  ohne `walletGlassDesign` unter der Adresse **Bitcoin (on-chain)** mit **This payment goes to the Bitcoin network, not over Lightning.**, damit
  niemand eine Bitcoin-Zahlung für eine Lightning-Zahlung hält; eine Wallet ohne Lightning zahlt ohnehin nur so.
- Hat ein BIP-21-Link einen `lightning=`-Teil, den die Wallet nicht bezahlt (abgelaufene Rechnung, anderes Netz, ein
  Server, der nicht auf der Liste steht, ein nicht unterstützter oder nicht lesbarer Teil), nennt wallet-api die
  Bitcoin-Adresse des Links als Ersatz (`fallback` mit dem Grund, Entscheid G1 vom 17.12.2026). Die Wallet zahlt dann
  nie stillschweigend on-chain: Beim Betrag steht **On-chain, not Lightning** mit dem
  Grund (etwa **The Lightning invoice of this code has expired.**) und **This payment goes to the Bitcoin address of the
  code, on-chain. Check the on-chain network fee before you confirm.**; die Prüfung zeigt die On-Chain-Netzwerkgebühr
  und noch einmal **On-chain, not Lightning** mit dem Grund. Einen Grund, den die App nicht kennt, zeigt sie als
  **The wallet cannot pay the Lightning part of this code.**

![Betrag einer Ersatzzahlung an die Bitcoin-Adresse eines Codes, mit «On-chain, not Lightning» und dem Grund](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-fallback-amount-chromium-linux.png)

![Prüfung derselben Zahlung mit Netzwerkgebühr und dem Hinweis «On-chain, not Lightning»](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-fallback-review-chromium-linux.png)

- Nennt wallet-api eine Lightning-Rechnung oder eine Spark-Adresse, öffnet sich die Lightning-Zahlung. Dasselbe gilt
  für ein LNURL-pay, eine Lightning-Adresse, einen OpenCryptoPay-Zahlungslink und einen BIP-21-Link mit
  `lightning=` (Rechnung, LNURL oder Lightning-Adresse; wallet-api nennt dann zuerst Lightning, sonst die Bitcoin-Adresse
  des Links), sobald wallet-api sie erkennt (nur, solange wallet-api ihren Lookup `walletLookups.lnurl` eingeschaltet hat). Sie braucht
  die Familie `spark` von wallet-api und eine laufende Spark-Sitzung; sonst steht **This destination
  cannot be paid from this wallet.**, und die App versucht nichts.

- Meldet wallet-api in seiner Konfiguration `features.openCryptoPay`, öffnet ein OpenCryptoPay-Zahlungslink eine eigene
  Ansicht mit allen Zahlungsarten, die der Link anbietet und die Wallet bezahlen kann. Sie zeigt Händler, Betrag und
  **Valid for** mit der Restzeit und fragt **How do you want to pay?**: **Lightning** oder **Bitcoin (on-chain)**. Eine
  Zahlungsart, die gerade nicht geht, ist deaktiviert und nennt den Grund. Lightning läuft weiter wie unten beschrieben.
  On-chain zeigt die Prüfung Betrag, Netzwerkgebühr, Gesamtbetrag und Adresse; **Confirm and send** signiert auf dem
  Gerät, und der Zahlungsanbieter des Händlers sendet die Transaktion ins Netzwerk. Ist das Angebot abgelaufen, holt
  **Get a new offer** ein neues; hat sich der Betrag geändert, steht das da, und du bestätigst neu. Nach dem Bestätigen
  steht **Your payment is being sent…**, bis wallet-api den Ausgang kennt. Kann die Seite den Stand nicht laden, sagt sie
  das und liest ihn von selbst erneut, bis wallet-api antwortet (nach 1 s, dann in wachsenden Abständen bis 30 s), und
  sofort mit **Try again** oder beim nächsten Ereignis von wallet-api. Lehnt wallet-api das Lesen endgültig ab, liest die
  Seite erst mit **Try again** oder dem nächsten Ereignis wieder. Ist der Ausgang unklar, bietet die Seite keine zweite
  Zahlung an, sondern ab dem genannten Zeitpunkt **Take the bitcoin back**. Dasselbe gilt für eine Zahlung, die der
  Händler angenommen hat und die das Bitcoin-Netzwerk trotzdem nicht erreicht hat, sobald wallet-api es erlaubt. Bleibt
  offen, ob das Zurückholen abgeschickt wurde, verweist die Seite auf den Verlauf und bietet weder ein zweites
  Zurückholen noch eine neue Zahlung an. Ist eine Zahlung fertig und scannst du denselben Code noch einmal, beginnt ein neuer Kauf. Eine On-chain-Zahlung, die
  noch unterwegs ist, findest du auch nach einem Neuladen im Verlauf: Auf ihrer Transaktionsseite öffnet **Show the
  state of this payment** dieselbe Ansicht wieder. Bis der Stand einer schon bestätigten Zahlung gelesen ist, steht **Checking the
  state of your payment…** und dass ihr Ausgang noch nicht bekannt ist. Ist die Funktion aus, zeigt die App nichts davon.

Mit `walletGlassDesign`, und ohne ihn, wenn beide Familien bezahlt werden können, nennt die Kameraseite kein Netz:
**Point the camera at a QR code**. Ohne `walletGlassDesign` heisst dann im Blatt **Enter address** das Feld **Address or invoice**, ohne den Hinweis
auf das Bitcoin-Präfix, und bei leerer Zwischenablage steht **Nothing to paste**.

Steht der Betrag fest (Rechnung mit Betrag, Betrag aus dem Code), beginnt die Lightning-Zahlung gleich auf der ruhigen
Seite des Vorbereitens: Ihre Zeilen beginnen mit **To** und **Amount** in Sats, und sie fragt nach nichts.

Fehlt der Betrag (Rechnung ohne Betrag, Spark-Adresse), zeigt die Zahlung zuerst **Payment** (Lightning invoice oder
Spark address), **To** und **Expires** mit dem Ablauf aus der Antwort von wallet-api, wenn sie einen nennt, und fragt
nach dem Betrag: in Sats oder, solange wallet-api einen Preis der
Anzeigewährung nennt (`GET /v1/wallet/prices`), in CHF, EUR oder USD. Einen Betrag in der Anzeigewährung schickt die
App so, wie du ihn eingibst (`amountFiat`); wallet-api rechnet um, die App rundet und rechnet nichts. Eine Obergrenze
gibst du nicht ein: Gebühr und Gesamtbetrag stehen in der vorbereiteten Zahlung, bevor du bestätigst.

Steht eine Rechnung ohne Betrag oder eine Spark-Adresse in einem Code, der einen Betrag nennt (BIP-21), meldet
wallet-api diesen Betrag mit der Herkunft `uri` (Entscheid vom 11.12.2026). Die Seite zeigt ihn dann als **Amount**
mit dem Satz **The amount comes from the scanned or pasted code.**, fragt nach keinem Betrag, und bezahlt wird dieser
Betrag; in der vorbereiteten Zahlung bestätigst du ihn mit Gebühr und Gesamtbetrag. Nennt der Code einen anderen
Betrag als die Rechnung selbst, steht der Hinweis **The code names another amount (… sats). The amount of the invoice
is paid.**, und bezahlt wird der Betrag der Rechnung.

Solange Lightning an ist, läuft die Zielprüfung über die Spark-Sitzung der Wallet (dieselbe Route von wallet-api),
und das Wallet-Paket bereitet genau diese Antwort vor (`sendDestination`): Welcher Betrag mitgeht, der der Rechnung,
der des Codes oder der eingegebene, entscheidet das Paket aus der Antwort von wallet-api, nicht die App. Steht der
Betrag fest (Rechnung mit Betrag, Betrag aus dem Code), beginnt das Vorbereiten von selbst, sobald die Zielprüfung geantwortet hat und die Antwort zum
gescannten Text passt, den das Gerät selbst liest, ohne **Continue** und einmal je Scan. Ein Konto mit Passwort geht
denselben Weg und bestätigt wie sonst mit seinem Passkey; ein Konto mit E-Mail und Passwort ebenso, es bestätigt mit
seinem Wallet-Passwort. Ein LNURL und eine Lightning-Adresse fragen wie bisher zuerst ihren Server. Fehlt der Betrag, gibst du ihn ein, und das Vorbereiten beginnt erst mit
**Continue**, nie beim Tippen. Scheitert das Vorbereiten, beginnt es nicht von selbst neu, sondern nur mit **Try again**.

Auch bei festem Betrag kann **Continue** erscheinen: wenn die unbestätigte Zahlung dieses Scans weg ist, ohne dass du die
Seite verlassen hast. Meldet wallet-api zum Beispiel das Netz der Zahlung kurz als nicht verfügbar, endet sie unsigniert.
Ist das Netz wieder da, zeigt die Seite Empfänger und Betrag des Codes, dazu **Expires**, wenn die Zielprüfung einen Ablauf
nennt. Eine neue Zahlung beginnt erst mit **Continue**, nicht von selbst. Hat die App inzwischen die Lightning-Sitzung der
Wallet neu aufgebaut, hält diese die Antwort der Zielprüfung nicht mehr: **To** bleibt leer, **Continue** ist gesperrt, und
du scannst den Code neu. Hast du den Code nicht gescannt, sondern auf der Seite mit dem Adressfeld eingegeben, beginnt diese
Seite von vorn, sobald sich die angebotenen Netze ändern: Dann gibst du den Code neu ein. Auch die Scan-Seite beginnt dann
von vorn, und du scannst den Code neu: immer mit `walletExpertMode` und immer, wenn ein Link mit einem Netz sie geöffnet hat
(`/wallet/send?network=bitcoin`); sonst, wenn wallet-api im Mainnet weniger als zwei Netze und keine EVM-Adresse anbietet,
auch wenn erst die Änderung dazu führt oder es beendet. Bleibt danach nur das Testnet, lässt
sich kein Lightning-Code bezahlen.

![Rechnung mit festem Betrag, deren Zahlung weg ist: Empfänger, Betrag, Ablauf und Continue](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-lightning-invoice-chromium-linux.png)

Während des Vorbereitens stehen Empfänger und Betrag der gescannten Rechnung oder Spark-Adresse schon auf der
Zahlungsseite, die weiter unten beschrieben ist, dazu der Ablauf, wenn die Zielprüfung einen nennt. Zurück führt der
Pfeil der Kopfzeile. Danach folgt die vorbereitete Zahlung: der Gesamtbetrag gross, darunter
**Amount**, **Network fee**, **Total**, bei einem Betrag in der Anzeigewährung **Amount you entered** und **Price of 1
BTC** mit dem Kurs und Zeitpunkt von wallet-api, **Expires** (fehlt der Ablauf in der vorbereiteten Zahlung, der, den das Gerät
selbst aus der gescannten Rechnung liest) und **Offer valid until**. Die Hinweise zum Betrag des Codes
stehen während des Vorbereitens, vor der Bestätigung und bis die Zahlung gesendet ist.

Verlässt du nach einem Scan die Seite vor deiner Bestätigung (**Back**, die Kopfzeile oder eine andere Seite der Wallet),
endet die unbestätigte Zahlung, auf der die Wallet gerade steht (`cancelSend` und `declineSend` von `@dfx.swiss/react`),
gleich wer sie begonnen hat: dieser Scan, **Try again**, **Show the new offer**, der Neustart für die Bestätigung mit
dem Passkey oder eine ältere offene Zahlung derselben Rechnung. Es wird nichts signiert, das Paket schliesst sie bei
wallet-api, sobald sie vorbereitet ist, und dieselbe Rechnung lässt sich wieder scannen. Eine Bestätigung, die noch
gilt, beendet das Verlassen nie. Ist sie abgelaufen und fragt die Wallet neu, lehnt das Verlassen dieses neue Angebot
ab.

Eine Zahlung, die du ohne Scan aus **Unfinished Lightning payments** fortsetzt, bleibt bestehen, wenn du die Seite während
des Vorbereitens verlässt; **Back** an ihrem Angebot lehnt sie ab. Eine Zahlung von vor dem Scan, die du mit **Show the
payment that is on its way** öffnest, zeigt nur die eigenen Angaben, nie Betrag, Hinweise oder Ablauf des gerade
gescannten Codes.

Scannst du dieselbe Rechnung wieder, während deine abgebrochene Zahlung noch geschlossen wird, wartet das Wallet-Paket
darauf und bereitet dann eine neue vor. Verlässt du die Seite vorher, entsteht keine. Einen anderen Code, den du
während des Schliessens scannst, bereitet das Paket sofort vor; das Schliessen läuft daneben weiter.

Hat die gescannte Rechnung schon eine andere offene, unsignierte Zahlung (etwa von vor einem Neuladen, aus einer früheren
Sitzung der Wallet oder weil das Schliessen einer abgebrochenen Zahlung scheiterte), legt wallet-api keine
zweite an, und das Wallet-Paket führt die ältere fort. Die Seite erkennt das nicht: Während des Vorbereitens zeigt sie
Betrag und Ablauf des Scans, und die Hinweise zum Betrag des Codes stehen auch bei der älteren Zahlung. Zur Bestätigung
zeigt sie die Beträge der Zahlung selbst; das Paket bietet sie nur an, wenn ihr Betrag dem des Scans gleicht, sonst
endet sie unsigniert. Verlässt du ihr Angebot, wird sie unsigniert geschlossen, und der
nächste Scan der Rechnung bekommt eine neue. Verlässt du die Seite, während das Paket noch klärt, ob eine ältere Zahlung
die Rechnung hält, kann diese geschlossen werden oder offen bleiben; bezahlt ist in beiden Fällen nichts.

Nach einem Neuladen mitten im Vorbereiten kann die Zahlung in dieser Liste stehen, nach dem Verlassen
nur, wenn wallet-api sie nicht innert fünf Minuten vorbereitet oder das Schliessen scheitert.
Sperrt oder schliesst sich die Wallet vor deiner Bestätigung oder schaltet wallet-api Lightning aus, wird die Zahlung nie
signiert; sie kann aber in dieser Liste stehen bleiben, bis sie abläuft, weil die Sitzung endet, bevor wallet-api sie
schliesst.

Nennt die vorbereitete Zahlung Betrag,
Gebühr oder Gesamtbetrag nicht, bleibt **Confirm and send** deaktiviert, und es steht **This payment cannot be
confirmed: its amount, fee or total is missing.** **Confirm and send** lässt das Gerät genau die gezeigten Sats
signieren und nichts darüber, **Refresh the offer** holt ein aktuelles Angebot, **Back** lehnt ab und führt zum Anfang
des Sendens zurück. Ist ein Angebot abgelaufen, erneuert das Paket es selbst und fragt nur dann noch einmal, wenn sich Betrag
oder Gebühr geändert haben; dann steht **The amount or the fee has changed. Please check the payment again.**
Während das Gerät signiert und die Zahlung verfolgt wird, steht **Sending…**

Die Zahlung steht dabei auf einer ruhigen Seite, vom ersten bekannten Wert bis zum Ende: Gesamtbetrag gross, darunter
**To**, **Amount**, **Network fee**, **Total** und die übrigen Zeilen der Bestätigung behalten ihren Platz beim Prüfen
und Vorbereiten, bei der Bestätigung, bei Passkey oder Passwort, beim Tausch, beim Signieren, beim Verfolgen und im
Endstatus. Was noch nicht bekannt ist (während der Vorbereitung Gebühr, Gesamtbetrag und Angebotsdauer), steht als
grauer Balken in der Höhe des Werts, ohne Ziffer; ein Screenreader liest **Not known yet**. Gezeigt wird nur, was das
Gerät gelesen oder wallet-api geantwortet hat: während der Vorbereitung der Empfänger der Anfrage (sonst der, den das
Gerät im gescannten Text las), der Betrag einer Rechnung, die ihn nennt, oder der in Sats eingegebene Betrag, und ein
in Fiat eingegebener Betrag unter **Amount you entered** so, wie du ihn eingegeben hast (seine Sats und **Price of 1
BTC** bleiben graue Balken, bis wallet-api sie nennt); nach der Bestätigung die bestätigten
Werte, die das Gerät genau so signiert; im Endstatus Betrag und Gebühr, wie wallet-api sie zur Zahlung gespeichert
hat, und den bestätigten Gesamtbetrag nur, solange beide gleich den bestätigten sind. Die App rechnet nichts um. Den
Fortschritt zeigt die Seite an der Stelle von **Confirm and send**: ein Drehsymbol mit dem Text der Stufe
(**Preparing the payment…**, **Confirm with your passkey…**, **Exchanging sats with the service provider…**,
**Sending…**), als Status angesagt. Die Sätze, die erst der Schritt der Bestätigung über der Schaltfläche zeigt (Passkey,
Wallet-Passwort, Tausch), können die Schaltfläche gegenüber dem Fortschritt der Vorbereitung noch nach unten
verschieben; nach deiner Bestätigung behalten sie ihren Platz. Ein E-Mail-Konto bekommt dieselbe Seite; an der Stelle von **Confirm with your
passkey…** steht dort **Enter the password of your wallet to confirm this payment.**, während der Passwortdialog
offen ist. Die Schaltfläche selbst erscheint im Schritt der Bestätigung und bleibt deaktiviert,
solange Betrag, Gebühr oder Gesamtbetrag fehlt oder, bei einer Abfrage oder einer vom Gerät geholten Rechnung, das Gerät
sie nicht geprüft hat. Dauert eine Stufe etwa 10 Sekunden, steht darunter **This is taking longer than usual.**, vor
deiner Bestätigung zusätzlich **Nothing has been sent.**; nach der Bestätigung nie. Endet die Zahlung, steht an
derselben Stelle **Payment sent** (nur für den Endstatus `published`) oder der Satz, warum nicht bezahlt wurde. Ist
das Ergebnis noch offen, ausstehend oder nicht bekannt, bleiben Empfänger und die von wallet-api gespeicherten Werte
stehen, mit dem Stand der Zahlung an derselben Stelle; eine offene Zahlung, die dieses Gerät nur ablehnen kann oder schon
signiert hat, zeigt nur ihre Warnung mit **Scan the code again**, **Decline this payment** und **Done**.
Scheitert eine Zahlung nach der Bestätigung des Angebots, das du eben angenommen hast, bleiben Empfänger und bestätigte
Werte stehen, mit dem Hinweis an der Stelle des Fortschritts. Ein erneuerter Bestätigungsschritt verwirft die früher
bestätigten Werte vor dem nächsten Ja, auch wenn das Aktualisieren danach scheitert; ebenso **Try again**, das das neue
Angebot zur Prüfung zeigt, bevor es bestätigt wird.

![Lightning-Zahlung während der Vorbereitung: Empfänger und Betrag der Rechnung als Werte, nur Gebühr, Gesamtbetrag und Angebotsdauer als graue Balken, der Fortschritt an der Stelle der Schaltfläche](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-lightning-preparing-chromium-linux.png)

![Dieselbe Vorbereitung nach etwa 10 Sekunden: «This is taking longer than usual. Nothing has been sent.»](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-lightning-preparing-long-chromium-linux.png)

![Die bestätigte Zahlung auf dem Weg: dieselben Werte an derselben Stelle, «Sending…» an der Stelle der Schaltfläche](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-lightning-sending-chromium-linux.png)

![Die bestätigte Zahlung nach etwa 10 Sekunden: «This is taking longer than usual.» ohne Satz, dass nichts gesendet wurde](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-lightning-sending-long-chromium-linux.png)

Bei Scan to pay gilt dasselbe auf der Seite der Händlerbestätigung: Während wallet-api oder das Gerät die
Zahlungsanforderung abfragt (**Looking up the payment request…**) und die Zahlung vorbereitet wird, stehen Empfänger,
Gesamtbetrag, **Amount (sats)**, **Network fee** und **Total** als graue Balken und **To** mit dem Link oder der
Lightning-Adresse, wie das Gerät sie las; wird die Zahlung einer Rechnung vorbereitet, die das Gerät selbst geholt und
geprüft hat, steht unter **Amount (sats)** schon deren Betrag; nach der Eingabe eines Betrags steht dort während der
Abfrage und der Vorbereitung der eingegebene Betrag, und holt das Gerät die Rechnung einer Zahlungsanforderung mit genau einem Betrag, steht
dort dieser Betrag schon vor der Prüfung der Rechnung. Zwischen den Zeilen und dem Fortschritt bleibt der Platz von **Valid for …** und des
Satzes zur geprüften Rechnung frei; Zeilen, die erst die geprüfte Rechnung nennt (Fiat-Betrag des Rechnungstexts,
Server), und die Sätze unter der Bestätigung können den Fortschritt noch verschieben. Nach der Bestätigung stehen die geprüfte Beschreibung, die bestätigten Werte,
der Fiat-Betrag des Rechnungstexts und der Server an ihrem Platz, mit **Paying …** an der Stelle der Schaltfläche und
am Ende **Paid to …**; scheitert sie nach der Bestätigung, bleiben Beschreibung und bestätigte Werte stehen, mit dem
Hinweis an der Stelle des Fortschritts. Endet sie unbezahlt, steht unter **To** der geprüfte Empfänger mit Betrag und
Gebühr, die wallet-api speicherte, und an der Stelle der Schaltfläche der Satz, warum nicht bezahlt wurde. Wartet die Ansicht eines neuen Codes darauf, dass eine frühere Zahlung geschlossen wird (**The
earlier payment is being closed.**) oder endet (**The earlier payment is on its way.**), steht das als Karte mit
Fortschritt und dem Satz, wie es weitergeht (**Then you can go on with this payment.** bzw. **Its result is shown here
first. Then you can go on with this payment.**).

![Scan to pay während der Abfrage: Empfänger und Werte als graue Balken, der Link wie gescannt, der Fortschritt an der Stelle der Schaltfläche](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-scan-looking-chromium-linux.png)

![Scan to pay einer Lightning-Adresse eines fremden Servers, während das Gerät die Zahlungsanforderung selbst holt: dieselbe Seite mit grauen Balken und dem Fortschritt an der Stelle der Schaltfläche](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-scan-address-fetching-chromium-linux.png)

![Scan to pay nach der Bestätigung: die geprüfte Beschreibung und die bestätigten Werte an ihrem Platz, «Paying …» an der Stelle der Schaltfläche](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-scan-paying-chromium-linux.png)

Unter der vorbereiteten Zahlung steht **This fee is binding: if the payment would cost more after you confirm,
nothing is sent.** Die gezeigte Gebühr ist verbindlich (Entscheid Q5 vom 14.12.2026): Das Paket signiert nur genau
Betrag und Gebühr, die du bestätigt hast.

Eine Lightning-Wallet hält ihre Sats in Leaves fester Werte. Passen sie nicht zu Betrag und Gebühr, tauscht die
Wallet zuerst Leaves mit dem Dienstleister, der denselben Wert in den Beträgen zurückschickt, die die Zahlung braucht.
Die vorbereitete Zahlung zeigt diesen Tausch vor der Bestätigung: **Exchanged first** mit dem Wert in Sats (und, solange
der Schalter `walletFiatValues` an ist und wallet-api einen Wert nennt, in der Anzeigewährung, berechnet von wallet-api),
darunter **Before this payment, … sats of your Lightning balance are exchanged with the service provider, …** und die
Grenze **At most 1,000,000 sats can be exchanged for one payment. A payment that needs more cannot be made; try a
smaller amount.** Mit deiner Bestätigung vertraust du dem Dienstleister diesen Wert an; Gesamtbetrag und Gebühr
bleiben die der Zahlung. Nach **Confirm and send** läuft der Tausch, und es steht **Exchanging sats with the service
provider…**; das Paket nach dem Tausch signiert das Gerät ohne zweite Frage, wenn Betrag und Gebühr die bestätigten
sind. Bräuchte die Zahlung einen Tausch über 1’000’000 Sats (Entscheid vom 15.12.2026), lehnt das Gerät sie ab, bevor
du gefragt wirst, und es steht **This payment cannot be made right now: the wallet would have to exchange more than
1,000,000 sats with the service provider in one step. Try a smaller amount.** Dieselbe Zahlung bräuchte denselben
Tausch wieder, darum fehlt **Try again**; **Back** führt zum Betrag zurück. Ist das Paket nach dem Tausch nicht die
bestätigte Zahlung, wird nichts signiert: **The payment no longer matches what you confirmed. Nothing was sent. Please
start the payment again.** mit **Show the new offer**.

Am Ende steht der Status von wallet-api: **Payment sent** für eine bezahlte Zahlung; **The payment failed. Nothing
was sent.**, **The payment was refused. Nothing was sent.** oder **The payment expired. Nothing was sent.** mit **New
payment**; oder **The result of this payment is not known yet. Do not pay it again.** mit **Check again**, solange
wallet-api den Ausgang nicht kennt oder die Zahlung noch unterwegs ist. In diesem Fall bietet die Seite keine neue
Zahlung an. Während **Check again** läuft, bleibt der Empfänger stehen (bei Scan to Pay die geprüften Angaben des
Händlers). Hat wallet-api genau den bestätigten Betrag und die bestätigte Gebühr gespeichert, bleiben auch diese und das
Total; sonst stehen Betrag und Gebühr, wie wallet-api sie gespeichert hat, und ein nicht gespeicherter Wert und das Total
als grauer Balken; die Ablaufzeilen des bestätigten Angebots bleiben an ihrem Platz. Eine Zahlung, die nicht in dieser
Ansicht bestätigt wurde, zeigt Empfänger und alle Beträge als
grauen Balken. Endet eine Zahlung ohne Zahlung mit einem Code von wallet-api, steht unter dem Status sein Satz, nie der
Code: für den Tausch über der Grenze (`swap-cap`) der Satz der Grenze oben; **The exchange with the service provider
was larger than this payment needs. …** (`swap-not-minimal`); **The payment no longer matches what you confirmed. …**
(`swap-changed`); **After the exchange with the service provider your balance still did not fit this payment. …**
(`swap-incomplete`); **The exchange with the service provider was interrupted. The payment was not sent. Your balance
may show less until the next update.** (`swap-interrupted`); **Your wallet could not check what it was asked to sign.
…** (`sign-context`); **The prepared payment does not match your request. Nothing was signed.** (`package-value`);
**Your wallet refused a signature it does not give. …** (`signer-refused`, aus den Ablehnungen `never-signed`,
`renew-context` und `renew-job` des Signers von wallet-api); **This amount is too large to send in one payment. …**
(`leaf-limit`, `answer-too-large`). Scheitert die Anfrage selbst, steht **The payment could not be completed** mit dem Satz von wallet-api;
**Try again** wiederholt dieselbe Zahlung mit derselben Anfragekennung und fehlt, wenn wallet-api die Ablehnung
endgültig nennt. Ist zu einer Rechnung schon eine Zahlung unterwegs, führt **Show the payment that is on its way**
zu ihr, statt noch einmal zu bezahlen.

Welche Lightning-Zahlungen noch nicht zu Ende sind, sagt allein wallet-api (Entscheid vom 11.12.2026): Die Wallet
liest die Liste der offenen Zahlungen des Kontos (`GET /v1/wallet/spark/sends`) beim Start der Spark-Sitzung und mit
jeder Aktualisierung; nach einem Neuladen, in einem anderen Tab und auf einem anderen Gerät steht dasselbe. Auf dem
Gerät hält die App dazu nur, was das Wallet-Paket von einer hier begonnenen Zahlung festhält (IndexedDB `dfx-wallet`,
`spark-send-records:<Identität>`): was gescannt oder eingegeben wurde, Ziel und bestätigter Betrag, die letzte
Aktivität und, sobald dieses Gerät ein Paket signiert hat, wann und für welche Zahlung (CONTRIBUTING.md, «The device
never stores wallet data», Punkt 4). Nur mit diesem Datensatz lässt sich eine Zahlung hier fortsetzen. Er geht, wenn die
Zahlung zu Ende, abgelehnt oder zurückgewiesen ist, beim Abmelden, bei «Use another passkey», wenn der Passkey gesperrt
wird, und spätestens sieben Tage nach der letzten Aktivität. Nennt die Liste eine offene Zahlung,
steht auf der Startseite über dem Verlauf, unter den Vermögenswerten und, wo sie gerade steht, unter der Zeile
**Lightning (Spark)**, und auf der Kameraseite von **Send** der Hinweis **A Lightning payment is unfinished** mit
**Show**. **Show** öffnet **Unfinished Lightning payments** mit einer Karte
je Zahlung (Ziel, Betrag wie eingegeben, Beginn) und genau dem, was das Wallet-Paket für diese Zeile vorsieht:

- Eine signierte Zahlung: **This payment is on its way. It is only checked, never paid again.** mit **Check this
  payment**. Sie wird nur gelesen, nie erneut signiert, erneuert, abgelehnt oder bezahlt.
- Eine noch nicht signierte Zahlung mit Anfragekennung: **This payment was started but not confirmed yet.** mit
  **Continue this payment**. Sie wird mit derselben Anfragekennung wieder aufgenommen, sodass wallet-api dieselbe
  Zahlung beantwortet und nie eine zweite anlegt, und du bestätigst Betrag, Gebühr und Gesamtbetrag erneut.
- Eine noch nicht signierte Zahlung, zu der dieses Gerät keinen Datensatz hält (auf einem anderen Gerät oder in einem
  gelöschten Browserprofil begonnen, oder ohne Anfragekennung): **This payment cannot be continued here: this device
  does not hold the code it was started with. Decline it, or scan the code again to pay.** mit **Decline this payment**
  und **Scan the code again**.
- Eine Zahlung, von der dieses Gerät schon ein Paket signiert hat, die wallet-api aber noch als nicht signiert nennt:
  **This device already signed this payment, and it may still complete. Do not pay it again. Scan the code again only
  if you want to make a new payment: the earlier one may still complete as well.** Sie wird nie erneut signiert.
- Eine noch nicht signierte Zahlung, deren Netz wallet-api nicht (mehr) anbietet (`networks`: eine Spark-Adresse
  braucht `Spark`, jede andere Zahlung `Lightning`; auch in einer Liste, die vor dem Umschalten gelesen wurde): **Spark
  is not available for this wallet right now.** bzw. **Lightning is not available for this wallet right now.** ohne
  **Continue this payment**; **Decline this payment** bleibt bei einer vorbereiteten Zahlung. Dasselbe gilt am Ende
  einer Zahlung, die offen blieb: ohne ihr Netz steht derselbe Satz mit **Check again**. wallet-api lehnt Signatur, Erneuerung und
  Bestätigung einer solchen Zahlung ohnehin ab (403).

**Decline this payment** steht nur bei einer vorbereiteten, nicht signierten Zahlung: wallet-api lehnt nur eine
vorbereitete ab, eine erst angefragte nicht. Scheitert das Ablehnen oder das erste Lesen der Liste, steht
**The unfinished payments could not be updated.**, nach dem Ablehnen über den zuletzt gelesenen Zeilen. Ein späteres
Lesen im Hintergrund, das fehlschlägt, meldet nichts und wird wiederholt. Ist keine Zahlung mehr
offen, steht **No Lightning payment is unfinished.**

### Betrag

Im Formular steht der Betrag in der Karte **You send**. **Back** in der Kopfzeile führt dorthin zurück, wo du das
Formular geöffnet hast: zur Auswahl oder zur Kamera. **Continue to review** bleibt deaktiviert, bis ein gültiger Betrag
und eine erkannte Adresse da sind.

Rechts vom Betrag steht seine Einheit, darunter der Gegenwert, soweit wallet-api ihn nennt, und **Available …**, das
verfügbare Guthaben auf dem Bitcoin-Netzwerk (die Zeile **Bitcoin** der Startseite zählt auch das Lightning-Guthaben
mit). Mit dem Schalter `walletFiatAmount` wählst du unter dem Betrag zwischen **BTC**
und der Anzeigewährung. Passt der Betrag nicht, steht der Grund neben **You send**:

- **Enter an amount**, wenn im Feld kein gültiger Betrag oder 0 steht;
- **You don't have that much available**, wenn der Betrag über dem Guthaben liegt (nur mit `walletFiatAmount`; ohne ihn
  antwortet wallet-api beim Vorbereiten);
- der kleinste mögliche Betrag, wenn deiner unter der Staubgrenze der Empfängeradresse liegt;
- **You have no balance yet** mit dem Link **Receive or buy**, wenn die Wallet leer ist.

**Send everything** setzt das ganze Guthaben ins Feld und bleibt gedrückt. Über dem Hauptknopf steht dann **The network
fee is taken from the amount.** Änderst du den Betrag, ist der Modus wieder aus. Eine Summe aus Betrag und Gebühr rechnet
die App nicht aus.

![Formular am Desktop mit 0.00015 BTC und erkannter Adresse](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-chromium-linux.png)

![Formular auf dem Telefon mit 0.00015 BTC und erkannter Adresse](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-chromium-linux.png)

![Formular bei 390×667 mit 0.00015 BTC](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-h667-chromium-linux.png)

![Formular bei 390×560 mit 0.00015 BTC](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-h560-chromium-linux.png)

![Betragsfeld am Desktop mit 21 Ziffern](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-amount-21-chromium-linux.png)

![Betragsfeld auf dem Telefon mit 21 Ziffern](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-amount-21-chromium-linux.png)

![Formular am Desktop mit Send everything und The network fee is taken from the amount](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-all-chromium-linux.png)

![Formular auf dem Telefon mit Send everything](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-all-chromium-linux.png)

Ohne den Schalter `walletBtcAmount` (sein Wert je Umgebung steht in `src/config/features/`) gibst du den Betrag in Sats
ein, mit ihm in BTC (die Bilder entstehen mit dem Testschaltersatz `src/config/features/test.json`, in dem jeder Schalter
an ist). Das Feld heisst **Amount (BTC)** bzw. **Amount (sats)**. Bei BTC zeigt die Tastatur des Telefons Ziffern mit
Dezimaltrennzeichen, bei Sats nur Ziffern. In BTC gelten Ziffern mit höchstens einem Dezimaltrennzeichen und höchstens 8
Nachkommastellen, auch
`.5`. Der Punkt gilt immer, das Komma nur als Dezimaltrennzeichen und nur, wenn die Sprache der App oder eine der
Sprachen des Browsers (`navigator.languages`) es so schreibt (etwa Deutsch, Französisch, Italienisch): die Tastatur
eines Telefons zeigt das Trennzeichen der Region des Geräts, nicht das der App, so dass eine App auf Englisch auf
einem deutsch eingestellten iPhone nur `,` anbietet. Die App selbst schreibt umgerechnete und angezeigte Beträge mit
dem Trennzeichen ihrer Sprache. Tausendertrennzeichen, Vorzeichen, Exponenten und Buchstaben sind kein Betrag; dann
bleibt der Hauptknopf deaktiviert. Die App rundet und kürzt nichts: `0.123456789` bleibt im Feld und bleibt ungültig. Die
Umrechnung in Sats rechnet nur mit den Ziffern, nie mit Gleitkommazahlen (`0.0015` BTC sind `150000` Sats,
`0.00000001` ist `1`). wallet-api bekommt in jeder Einheit nur die ganzen Sats (oder `max`), nie die Einheit. Ob die
Zahlung samt Gebühr bezahlt werden kann, entscheidet wallet-api.

Ohne `walletGlassDesign` folgt der Betrag als eigener Schritt nach dem Empfänger, mit der Zeile **To**, **Change** und
dem Hauptknopf **Continue**. Rechts im Feld wechselt dort eine Schaltfläche die Einheit (für Screenreader **BTC, switch
to sats** bzw. **sats, switch to BTC**); ein Wechsel rechnet den Text genau um, ein ungültiger Text wird geleert. Bei
**Send everything** steht der Satz zur Netzwerkgebühr statt einer Zahl.

Mit dem Schalter `walletFiatValues` (sein Wert je Umgebung steht in `src/config/features/`) steht unter dem Betrag
sein Wert in der Anzeigewährung (Settings → Display: CHF, EUR oder USD), etwa **≈ CHF 108.77**, im
selben Format wie die übrigen Geldbeträge der Wallet. Den Wert berechnet wallet-api aus den Sats und ihrem
gespeicherten Kurs (`GET /v1/wallet/prices/btc/value`, ihre Funktion `fiatValues`); die App rechnet nichts um.
Sie fragt erst 300 ms nach der letzten Eingabe und nur für einen gültigen Betrag, immer mit seinen ganzen Sats (ein
Betrag in BTC genau umgerechnet, wie oben); welche Beträge wallet-api
bewertet (etwa höchstens 21 Millionen BTC), entscheidet wallet-api. Eine Antwort zu einem älteren Betrag zeigt sie
nicht. Der Testwert-Hinweis steht darunter. Bei **Send everything** zeigt das Formular den Wert des ganzen Guthabens
(ohne `walletGlassDesign` keinen). Liefert wallet-api keinen Wert (Funktion aus, kein Kurs, Ablehnung, Fehler), steht
dort nichts, auch keine Fehlermeldung. Ist der gespeicherte Kurs älter als die Frist von wallet-api (60 Sekunden),
antwortet wallet-api mit `stale`; dann steht unter dem Wert derselbe Hinweis wie im Kursverlauf der Wallet-Karte:
**Prices are not current.** (DFXswiss/app#2106). Bezahlt wird trotzdem in Sats. Ohne den Schalter sieht der Schritt
aus wie oben, und die App fragt wallet-api nach keinem Wert.

Mit dem Schalter `walletFiatAmount` lässt sich der Betrag auch in CHF, EUR oder USD eingeben; die App rechnet ihn mit
dem Kurs eines ganzen Bitcoins von derselben Route einmal in ganze Sats um und zeigt darunter die BTC, die sie sendet,
und das Guthaben in dieser Währung (**Available ≈ CHF …**). Hat wallet-api diesen Kurs als `stale` beantwortet, steht
unter den BTC derselbe Hinweis **Prices are not current.**, auch bei leerem Feld über dem Guthaben.

Die App nennt wallet-api dabei die Blockchain der Wallet (dieselbe wie für Gebühren und Vorbereitung). Antwortet
wallet-api mit `testValue` (Münzen eines Testnetzes, `BitcoinTestnet4` oder `BitcoinRegtest`, zum Bitcoin-Kurs
bewertet), steht unter dem Wert derselbe Hinweis wie auf der Wallet-Karte: **Test value at the Bitcoin price**. Das
gilt auch für **Check the payment** und **Payment sent** (`testValue` in `fiat` der Vorbereitung). Ob ein Wert ein
Testwert ist, entscheidet wallet-api, nicht die App nach dem Namen der Blockchain. Ebenso trägt `stale` in `fiat` der
Vorbereitung (der älteste der verwendeten Kurse) den Hinweis **Prices are not current.** auf **Check the payment**
unter den Werten von Betrag und Gebühr und auf **Payment sent** unter dem Wert des Betrags.

![Formular mit dem Wert in CHF](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-send-amount-fiat-chromium-linux.png)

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
again.** noch **Try again**: dieselbe Anfrage kann nicht gelingen, der Satz von wallet-api sagt, was zu
tun ist. **Back** in der Kopfzeile und **Change amount** führen zum Betrag zurück, der eingegebene Betrag bleibt im
Feld, in der Einheit, in der du ihn eingegeben hast. Eine Höchstzahl gibt es nicht.

![Desktop: wallet-api lehnt den Betrag ab](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-error-chromium-linux.png)

![Telefon: wallet-api lehnt den Betrag ab](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-insufficient-funds-chromium-linux.png)

![Desktop: die vorgewählte Gebühr kann den Betrag nicht bezahlen, Normal ist gewählt](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-fee-fallback-chromium-linux.png)

![Desktop: nur ein anderer Betrag löst die Ablehnung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-change-amount-chromium-linux.png)

### Zahlung prüfen

**Check the payment** zeigt oben die Karten **You send** mit dem Betrag und **To** mit der ganzen Adresse in
Vierergruppen, darunter die Wahl der Netzwerkgebühr, die Zeile **Network fee** und **Confirm and send**. **Back** in der
Kopfzeile führt zum Betrag zurück, mit deinem Text und deiner Einheit; eine zweite Schaltfläche **Back** gibt es nur ohne
`walletGlassDesign`. Betrag und Gebühr stehen in Sats, mit dem Schalter
`walletBtcAmount` in der Einheit, die du beim Betrag gewählt hast (in BTC genau aus den Sats von wallet-api, etwa
**0.00015 BTC**; nennt wallet-api keine ganze Zahl von Sats, steht ihr Wert in Sats). Die Wahl ist **Fast**, **Normal** und **Slow**
mit dem sat/vB von wallet-api, mit dem Schalter `walletUltraFee` **Ultra**, **Fast**, **Normal** und **Custom** (siehe
unten). Die Netzwerkgebühr steht so da, wie wallet-api sie zurückgibt; eine Summe rechnet die App nicht selbst aus.
Ohne `walletGlassDesign` ist der Betrag die grosse Zahl, und **To** und **Network fee** stehen in einer Liste darunter;
bei einer Viewport-Höhe von 700 px oder weniger ersetzt dort die Kurzform die Adresse, der zugängliche Name bleibt die
volle.

Mit dem Schalter `walletFiatValues` steht unter dem Betrag sein Wert in der Anzeigewährung, und unter der
Netzwerkgebühr deren Wert, etwa **≈ CHF 108.77** und **≈ CHF 0.32**. Beide Werte kommen aus `fiat` der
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
wie ein Wechsel der Gebühr; danach steht die Rate unter **Custom** und die Gebühr unter **Network fee**, so wie wallet-api und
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
Titel, nie die technische Meldung. Es gibt keinen Hinweis und kein **Try again**. **Back** in der Kopfzeile führt zum
Betrag zurück.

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
bietet kein **Try again**. **Back** führt nach einer Ablehnung zum Betrag zurück; kehrst du über den Browserverlauf zur
Seite zurück, steht nur noch die Meldung, und **Send** auf der Startseite beginnt eine neue Zahlung. Bei
`submit-unknown` verlässt **Back** die Seite, ohne das ausgefüllte Formular zu zeigen, denn die Zahlung kann schon
unterwegs sein: Die App hält die signierte Zahlung für diese Sitzung fest, und **Send** zeigt sie wieder mit **Try
again**, auch wenn ein neuer Versuch schon auf dem Gerät scheitert. Sie liegt nur im Speicher des Tabs, nicht im
Browserspeicher; nach einem Neuladen ist sie weg. Ein Verkauf dazwischen lässt sie stehen. Lightning gibt kein Bitcoin
dieser Zahlung aus und bleibt erreichbar: Ist es verfügbar, steht unter **Try again** auch **Pay with Lightning**, und
der Hinweis auf eine nicht abgeschlossene Lightning-Zahlung führt zu ihrer Liste. Ein Bitcoin-Ziel nimmt die Kamera dort
nicht an (**Your last Bitcoin payment may have been sent. Go back and submit it again before you make another Bitcoin
payment.**), und **Back** führt zur festgehaltenen Zahlung zurück. Ob eine zweite Zahlung abgelehnt
wird, solange eine eingereichte offen ist, entscheidet nicht die App, sondern wallet-api (CONTRIBUTING.md, «Where
the logic lives»): sie antwortet dann mit ihrem Satz, und die offene Zahlung steht im Verlauf der Startseite. Nach einer
fehlgeschlagenen Zahlung lädt die Startseite die Kontoantwort neu.

![submit-unknown am Desktop mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-unknown-chromium-linux.png)

![submit-unknown auf dem Telefon mit Try again](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-unknown-chromium-linux.png)

![submit-unknown auf dem Telefon in einer Wallet mit Lightning: Try again und Pay with Lightning](../screenshots/baseline/passkey-payment-open.spec.ts-passkey-phone-send-kept-lightning-chromium-linux.png)

![submit-refused am Desktop mit der Antwort von wallet-api](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-refused-chromium-linux.png)

![submit-refused auf dem Telefon mit der Antwort von wallet-api](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-refused-chromium-linux.png)

![submit-refused am Desktop ohne Satz von wallet-api, mit dem Grund der Ablehnung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-send-submit-refused-reason-chromium-linux.png)

![submit-refused auf dem Telefon ohne Satz von wallet-api, mit dem Grund der Ablehnung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-phone-send-submit-refused-reason-chromium-linux.png)

### Zahlungsbestätigung

**Payment sent** mit einem Häkchen, der Betrag in Sats (mit dem Schalter `walletBtcAmount` in der Einheit, die du beim
Betrag gewählt
hast, wie auf der Prüfung), **To** mit der ganzen Adresse in Vierergruppen, **Network fee**, **Status** **Waiting for
confirmation**, **Transaction** (mit `walletGlassDesign` **Transaction ID**) mit der ganzen Kennung und dem Kopier-Symbol; mit `walletGlassDesign` hat auch die
Adresse ein Kopier-Symbol. Ohne diesen Schalter fehlt die Zeile **Network fee**. Alles steht in derselben Gruppe wie die Fakten der
Zahlungsprüfung. Adresse und Kennung werden nie gekürzt: sie brechen in ihrer Spalte um, die Adresse zwischen den
Gruppen, die Kennung an jeder Stelle. Jedes Netz zeigt sein Ergebnis so (auch Waystone im Testnet des Expertenmodus,
dort mit dem Namen des Netzes über dem Haken, mit dem Abstand zum oberen Rand, den sonst die Kopfzeile gibt). Das Symbol heisst für Screenreader **Copy transaction ID**. Nach dem Kopieren wird es vier Sekunden
lang zum Haken, und eine Zeile unter der Gruppe sagt **Transaction ID copied**, sichtbar und für Screenreader; lehnt
der Browser das Kopieren ab, sagt sie **Clipboard is not available.** **Done** führt zur Wallet-Startseite zurück.

wallet-api nimmt eine Zahlung an, bevor das Bitcoin-Netz sie annimmt. Solange **Payment sent** offen ist, folgt die Seite
deshalb dem Stand der Zahlung: wallet-api meldet jede Änderung über seinen Ereignisstrom, und die Seite liest den neuen
Stand sofort. Ein Lesen nach Zeitplan gibt es nicht. Bricht der Strom ab, öffnet ihn die App von selbst wieder und holt
nach, was sie verpasst hat, ebenso wenn das Gerät wieder online ist oder der Tab wieder sichtbar wird. Schlägt das Lesen
einer gemeldeten Änderung fehl, wiederholt die Seite es, bis es gelingt. Ist die Zahlung bestätigt oder ersetzt, steht
unter **Status** ihr Stand wie im Verlauf, zum Beispiel **Confirmed**. Genauso folgen der
Verkauf von Bitcoin (auch ausserhalb der Wallet unter `/sell` und `/sell/info`), der Verkauf auf das Guthaben und die
Zahlung aus einer importierten Wallet. Dem Verkauf eines Werts aus einem EVM-Netz folgt die Bestätigung nicht: Sie fragt
seinen Stand nur einmal ab, wenn sie sich öffnet. Bietet wallet-api den Ereignisstrom nicht an, lesen die Seiten nur beim Öffnen und bei einer
Rückkehr zum Fenster.

Lehnt das Netz die Zahlung ab, gleich beim Senden oder später, kann sie trotzdem noch bestätigt werden: Ein früherer
Versuch kann das Netz erreicht haben, auch wenn wallet-api darauf keine Antwort bekam (`broadcastAt` ist dann leer).
wallet-api nennt bisher kein Merkmal, das dies ausschliesst. Deshalb sagt keine dieser Seiten, dass nichts die Wallet
verlassen hat, und keine bietet eine neue Zahlung an: Sie zeigen **Payment sent, outcome open** (beim Verkauf **Sale
sent, outcome open**) und verweisen auf den Verlauf. Unter **Status** steht nach dem Senden **Outcome open**. Der Verlauf
und die Transaktionsseite nennen denselben Stand und folgen ihm über den Ereignisstrom; die Transaktionsseite bittet
ebenfalls, nicht noch einmal zu zahlen. Eine abgelehnte Stornierung oder
Beschleunigung und eine Zahlung an die eigene Wallet, die eine eingehende beschleunigt, heissen weiter **Refused by the
Bitcoin network** oder **Could not be sent**: Sie führen zu keiner zweiten Zahlung. Der Verlauf
einer importierten Wallet zeigt keinen Stand einer Zahlung; dort sagt die Seite, dass die Zahlung im Verlauf steht, wenn
sie bestätigt ist und du die Wallet erneut öffnest.

Wird eine Zahlung storniert, zählt die Stornierung, auch wenn wallet-api die Zahlung selbst noch als gesendet führt:
Unter **Status** steht **Cancelling…** und danach **Cancelled**. Bei einem Verkauf zeigen die Seiten statt der
Bestätigung **Sale is being cancelled…** und danach **Sale cancelled**, ohne Häkchen und ohne Zusage einer Auszahlung,
denn DFX erhält aus einer stornierten Zahlung nichts. Das gilt auch, wenn die Antwort auf das Senden verloren ging und
die Seite den Stand erst danach von wallet-api erfährt.

![Zahlung gesendet, Ausgang offen](../screenshots/baseline/passkey-payment-open.spec.ts-passkey-phone-send-not-final-chromium-linux.png)

![Transaktionsseite einer Zahlung mit offenem Ausgang](../screenshots/baseline/passkey-payment-open.spec.ts-passkey-tx-open-chromium-linux.png)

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
**Receive** und **Send** gesperrt, ebenso die Zeilen der Auswahlseiten (ohne `walletGlassDesign` die Kacheln **Bank
purchase** und **To bank**); ein Verkauf an
die Bank wird in dieser Zeit mit dem Satz abgelehnt, den wallet-api dafür verwendet. Danach entscheidet wallet-api. Einen Tausch der
App-Seite `/swap` bezahlt die DFX Web Wallet nicht; ihren eigenen hat sie auf der Seite **Swap**.

### Tauschen (`/wallet/swap`)

Die Seite **Swap** tauscht ein Asset der Wallet über DFX in ein anderes. Es gibt sie nur, solange wallet-api das Merkmal
`dfxSwap` in `GET /v1/wallet/config` meldet und `GET /v1/wallet/swap/assets` mindestens ein Paar nennt, das diese Wallet
bezahlen und empfangen kann. Dazu muss auch das Merkmal `assetList` an sein: Ohne das Verzeichnis der Assets
(`GET /v1/wallet/assets`) hat kein Asset eines Paares einen Namen, also gibt es dann keinen Tausch. Sonst zeigt die
Startseite keinen Eintrag, und der Link `/wallet/swap` führt auf die Startseite, ohne Anmeldung bei DFX. Ist eines der
beiden Merkmale aus, fragt die App auch die Paare nicht ab. Die App hat keinen eigenen Schalter dafür.

Getauscht wird von Bitcoin in das Lightning-Guthaben. Ein Tausch, den die Wallet aus dem Lightning-Guthaben bezahlen
müsste, wird noch nicht angeboten: wallet-api meldet den Stand einer solchen Zahlung nicht mit einem Live-Ereignis. DFX
zahlt an die Adresse aus, mit der sich die Wallet für den Auftrag angemeldet hat. Für einen
Tausch in das Lightning-Guthaben meldet die Wallet deshalb zusätzlich ihre Spark-Adresse bei DFX an, über dieselbe
Anmeldung und im selben DFX-Konto, mit dessen Verifizierung und Limits. Du musst dafür nichts tun. Diese Anmeldung dient
nur solchen Aufträgen, bleibt im Arbeitsspeicher und ersetzt die Sitzung von Kauf und Verkauf nicht. Gehört die
Spark-Adresse schon zu einem anderen DFX-Konto, sagt die Seite das und legt keinen Auftrag an.

1. **Betrag:** Du wählst, was du tauschst und was du bekommst, und gibst den Betrag ein. Die Wallet meldet sich mit ihrer
   eigenen Adresse bei DFX an und legt mit `PUT /v1/swap/paymentInfos` einen Auftrag über genau diesen Betrag an. Aus
   der Antwort kommen der Kurs, alle Gebühren und die Grenzen. Fehlt eine Angabe zu deiner Person, führt der Knopf auf
   **Verify identity** (`/wallet/kyc`) und von dort zurück. Läuft das Angebot ab, holt **New offer** ein neues.
2. **Check the swap:** was du sendest, was du ungefähr bekommst, der Kurs und jede Gebühr.
3. **Bezahlen:** wallet-api bereitet die Zahlung an DFX vor und schickt sie ab. Das Gerät prüft, dass Empfänger und
   Betrag genau dem Auftrag entsprechen, und nach deiner Bestätigung, unmittelbar vor der Signatur, noch einmal, dass
   der Auftrag noch gilt; sonst wird nichts signiert. Mit einer Passwort-Wallet bestätigst du mit dem Passwort statt mit
   dem Passkey.
4. **Ergebnis:** **Sent to DFX**. DFX zahlt an die eigene Adresse der Wallet aus. Den weiteren Verlauf, auch eine
   Rückzahlung, zeigt der eine Eintrag im Verlauf der Wallet (wallet-api), nie eine Abfrage bei DFX. Die Seite liest den
   Stand der Zahlung bei wallet-api: **The payment to DFX did not go out** steht dort nur, wenn die Zahlung ausdrücklich
   storniert wurde. Eine Zahlung, die mit **Speed up** durch ihre schnellere Fassung bestätigt
   wurde, gilt als gesendet, auch wenn wallet-api die schnellere Fassung nicht nennt: Eine ersetzte Zahlung ohne
   abgeschlossene Stornierung wurde durch ihre schnellere Fassung ersetzt. Nennt wallet-api eine Zahlung ersetzt,
   während ihre Stornierung noch auf ihren Block wartet, oder nennt es sie abgelehnt (`rejected`) oder fehlgeschlagen
   (`failed`), steht dort **The payment may have been sent** mit dem Verweis auf den Verlauf: Das Netzwerk hat den
   letzten Sendeversuch nicht angenommen, was nie beweist, dass kein Knoten die Transaktion hat. Sie kann noch
   bestätigt werden, und die Seite bietet dafür keine zweite Zahlung an, wie überall in der Wallet (**Payment sent,
   outcome open**). Bekommt die Seite auf das Lesen nach einem Ereignis keine Antwort, wiederholt sie genau dieses
   Lesen, bis wallet-api antwortet (nach 1 Sekunde, dann verdoppelt bis 30 Sekunden); Neuigkeiten kommen weiterhin
   nur mit den Ereignissen. Dasselbe gilt für das Lesen des Bitcoin-Guthabens und der Paare: Ein Lesen ohne Antwort
   wird wiederholt, bis wallet-api antwortet oder ein neues Ereignis es ablöst; lehnt wallet-api die Paare ab (403),
   wird nicht wiederholt. Findet der Sicherheitsabgleich der offenen Wallet eine Änderung, die kein Ereignis gemeldet
   hat (Stand der Zahlung, Guthaben oder Paare), schreibt die Seite das als Fehler des Ereignispfads in die Konsole,
   ohne Daten der Wallet.

Ein Auftrag wird nur angeboten, wenn die Antwort von DFX alles nennt, was die Seite zeigt: die Grenzen, den Betrag, den
du bekommst, den Kurs und die Gebühren (Satz, DFX-Gebühr, Netzwerkgebühr und Summe als Zahlen). Fehlt etwas davon, steht
**This offer is not available. Please try again.**, und nichts vom Auftrag wird angezeigt.

Eine signierte Zahlung, deren Absenden keine Antwort bekam, bleibt auf der Seite und wird mit **Try again** noch einmal
abgeschickt, nie neu erstellt. Solange sie dort wartet, liest die Seite ihren Stand bei wallet-api sofort und nach jedem
Ereignis der offenen Wallet: Ist sie gesendet oder bestätigt, zeigt die Seite das Ergebnis ohne Klick; ist sie
storniert, endet sie mit dem Satz, dass nichts gesendet wurde; nennt wallet-api sie abgelehnt oder fehlgeschlagen,
zeigt die Seite das Ergebnis mit offenem Ausgang. Nimmt wallet-api sie beim
erneuten Absenden nicht mehr an, ohne zu sagen, dass sie nie hinausging, folgt die Seite genau dieser Zahlung unter
ihrer eigenen Transaktion, bis die Kette sie bestätigt oder wallet-api ihr Ende meldet. Nennt das Konto die Zahlung
dabei nicht, fragt die Seite wallet-api nach dem gespeicherten Ausgang genau dieser Vorbereitung. Bis dahin bietet die
Seite keine zweite Zahlung an und verweist auf den Verlauf. Antwortet wallet-api mit `BroadcastRejected` oder
`BroadcastFailed`, hatte es die Zahlung angenommen: Die Wallet liest ihre Zeile im Konto und folgt ihr als gesendeter
Zahlung, deren Ausgang offen bleibt, bis die Kette sie doch bestätigt; ohne diese Zeile bleibt die signierte Zahlung
für **Try again** erhalten. Antwortet es mit `PaymentSpedUp`, ist sie durch ihre schnellere Fassung bezahlt und gilt
als gesendet.

Diese Sperre überlebt das Neuladen des Tabs, ohne dass das Gerät etwas über die Zahlung speichert: Die festgehaltene
Zahlung liegt nur im Arbeitsspeicher des Tabs. Nach einem Neuladen fragt die Seite beim Öffnen, und noch einmal bevor
sie eine Zahlung vorbereitet, die Kontoantwort von wallet-api ab. Diese nennt jede Zahlung, die die Wallet für einen
Tausch gesendet hat (`swap` an der Zeile: Auftrag, Ziel und geschätzter Betrag). Ist eine solche Zahlung unterwegs
(in der Warteschlange, gesendet, oder ersetzt mit einer Stornierung, die noch auf ihren Block wartet), legt die Seite
keinen zweiten Auftrag an: Sie zeigt das Ergebnis dieser Zahlung und folgt ihr über ihre Zeile im Konto und den
gespeicherten Ausgang ihrer Vorbereitung, bis sie bestätigt ist oder wallet-api ihr Ende meldet. Antwortet wallet-api
auf diese Abfrage nicht, wird sie wiederholt, und bis zur Antwort wird keine Zahlung vorbereitet. Eine Zahlung, die
wallet-api nie erhalten hat, steht in keiner Zeile: Es wurde nichts gesendet, und das Formular ist frei. Eine Zahlung,
die derselbe Tab selbst als gesendet gezeigt hat, sperrt das Formular nicht; nach einem Neuladen weiss der Tab das
nicht mehr, und die Seite folgt ihr, bis sie in einem Block ist. Eine Zahlung, die wallet-api abgelehnt oder
fehlgeschlagen nennt, sperrt das Formular nach einem Neuladen nicht: Ihre Zeile bleibt so, solange die Kette sie nicht
doch bestätigt, und der Verlauf zeigt sie mit offenem Ausgang und der Bitte, nicht noch einmal zu zahlen.

### Prüfung vor der Signatur

Zwischen deiner Bestätigung (der Prüfung und, mit `transactionPasskeyConfirmation`, dem Passkey oder dem Passwort) und
der Signatur prüft das Gerät die vorbereitete Transaktion noch einmal (seit `@dfx.swiss/wallet`
2.0.0-beta.10, DFXswiss/packages#405): nach der Prüfung und erneut unmittelbar vor der Signatur. Das gilt für jede Bitcoin-Transaktion
der Wallet: eine Zahlung vom Desk, einen Verkauf an DFX (auch auf der Seite **/sell-info**), eine Zahlung einer
importierten Wallet, die Stornierung einer Zahlung und ihre Beschleunigung, für eine PRF- und eine Passwort-Wallet
gleich. Signiert wird nichts, und die vorbereitete Transaktion wird
bei wallet-api freigegeben, wenn

- sie sich nach deiner Prüfung geändert hat: **The payment no longer matches what you confirmed. Nothing was sent.
  Please start the payment again.**;
- die Prüfung der App ablehnt: Die App fragt nichts bei wallet-api nach und entscheidet nichts von wallet-api. Sie
  prüft nur, was das Gerät selbst weiss: dass die Sitzung, für die die Zahlung gebaut wurde, in diesem Tab noch offen
  ist und ihr Schlüsselbund nicht gelöscht wurde. Wurde die Wallet während der Passkey-Abfrage gesperrt oder
  abgemeldet, zeigt die Wallet ihre Anmeldung statt des Desks; eine Seite, die dann noch offen ist (die Aufträge der
  EUR- und CHF-Guthaben, die Seite **/sell-info** eines Verkaufs), sagt **This payment can no longer be signed. Nothing
  was sent. Please start it again.**

Eine vorbereitete Zahlung hat kein Zeitlimit: Du kannst sie bestätigen, egal wie lange die Prüfung schon offen ist, und
die Uhr des Geräts entscheidet nichts darüber. Nur wallet-api sagt, dass sie nicht mehr gesendet werden kann, etwa weil
eine neuere Zahlung (auch auf einem zweiten Gerät) sie abgelöst hat, ihr Betrag schon ausgegeben ist oder ihre Gebühr
nicht mehr reicht. Dann wurde nichts gesendet, und die Seite bereitet dieselbe Zahlung einmal neu vor, mit demselben
Betrag, Empfänger und derselben Wahl der Gebühr, und zeigt sie zur neuen Bestätigung: **This payment had to be prepared
again. Nothing was sent. Check it and confirm again.**, mit der alten und der neuen Gebühr und dem Betrag, wo sie sich
geändert haben. Nennt wallet-api die Ursache, steht sie dabei: **A newer payment was prepared in this wallet, for example
on another device.**, **Another payment already used the Bitcoin chosen for it.** oder **The Bitcoin network no longer
accepts the previous network fee.** Diese Sätze stehen auch bei einer Stornierung, einer Beschleunigung, einer Zahlung
aus einer importierten Wallet und einem Verkauf. Lehnt das Bitcoin-Netzwerk eine Stornierung oder eine Beschleunigung beim
ersten Absenden wegen der Gebühr oder wegen schon ausgegebener Bitcoin ab, wird sie ebenso neu vorbereitet, denn sie gibt
dieselben Bitcoin aus wie die Zahlung, die sie ersetzt. Eine Zahlung, einen Verkauf und eine Zahlung aus einer importierten
Wallet bereitet die App nach einer Ablehnung des Netzwerks nie neu vor: ihr Ausgang bleibt offen (oben). Gesendet wird die
neue erst nach deiner neuen Bestätigung. Endet auch sie
sofort wieder so, steht **This payment can no longer be sent. Nothing was sent. Please start it again.** Ist unklar, ob eine Zahlung gesendet wurde,
wird nie eine neue vorbereitet. Wird gerade noch eine andere Zahlung deines Kontos gesendet, wird diese nicht signiert und
aufgegeben, und es steht **Another payment from your account is still being sent. Please wait until it is sent or has
failed.** Wurde genau dieselbe Zahlung schon gesendet, sagt wallet-api das mit einem eigenen Satz (er beginnt mit
**This payment is already on its way, so it is not sent a second time.**), und keine Seite bereitet sie von selbst neu vor;
die Seite zum Senden bietet dann weder eine andere Gebühr noch einen anderen Betrag an, denn das wäre eine zweite Zahlung
(ändern lässt sich die gesendete nur durch Beschleunigen oder Stornieren), und
ein Verkauf bietet dann weder eine zweite Zahlung noch die Einzahlungsadresse an. Dasselbe gilt, wenn das Bitcoin-Netzwerk
eine Zahlung schon angenommen hatte und sie jetzt ablehnt, denn sie kann trotzdem noch bestätigt werden: **The Bitcoin
network had accepted this payment and now refuses it. It may still be confirmed. Please check your history and your
balance before you pay again.**

Vor der Signatur fragt die Wallet wallet-api, ob die Zahlung noch gesendet werden kann (`@dfx.swiss/wallet`
2.0.0-beta.48, DFXswiss/packages#451). Sie fragt dich ein zweites Mal nach der Bestätigung, wenn wallet-api die erste
nicht mehr annimmt, etwa weil sie während der Signatur abgelaufen ist. Lehnst du die zweite ab, wird nichts gesendet, die
vorbereitete Zahlung wird aufgegeben, und es steht derselbe Satz wie nach einer abgelehnten ersten Bestätigung.

Bei einem Verkauf gilt zusätzlich das Angebot von DFX. Beim Klick auf den Verkauf fragt die Wallet DFX nach dem
aktuellen Angebot, mit genau der Angabe, mit der du den Verkauf eingegeben hast: dem Betrag, den du verkaufst, oder dem,
den du erhalten willst. Bezahlt wird nur, wenn es in allem dem entspricht, was die Seite dir beim Klick zeigt: Asset,
Netz, Betrag, Einzahlungsadresse, Auszahlung mit Währung und Empfängerkonto. Ändert sich der Betrag oder die Auszahlung,
auch zu deinen Gunsten, wird nichts gesendet, und das neue Angebot steht zur Bestätigung da: **The offer for this
sale changed. Nothing was sent. Check it and confirm again.** Weicht es in etwas anderem ab, übernimmt die Seite es
nicht: es wird nichts gesendet, und du beginnst wieder bei der Eingabe. Kann die Zahlung eines Verkaufs nicht mehr gesendet
werden, steht **The payment for this sale had to be stopped. Nothing was sent. Check the sale and confirm it again.**

Der Satz von `@dfx.swiss/wallet` selbst erscheint nie: Desk, **/wallet/sell**, **/sell-info**, die importierte Wallet
und die Aufträge der EUR- und CHF-Guthaben zeigen den übersetzten Satz der App (die Aufträge der Guthaben für eine in der
Zwischenzeit freigegebene Zahlung **The payment was cancelled. Nothing was sent.**). Auf **/sell-info** steht er unter
dem Button, der Auftrag und sein Kurs bleiben; ein neuer Klick bereitet eine neue Zahlung vor. Blieb das Einreichen
einer signierten Zahlung dort ohne Antwort, steht **The payment may have been sent.**, und der Button und die Angaben zur manuellen Überweisung bleiben weg, damit
keine zweite Zahlung entsteht, und der Auftrag bleibt ohne neuen Kurs. Die Seite folgt von da an der vorbereiteten
Transaktion bei wallet-api und fragt ausserdem bei DFX, ob der Verkauf eingegangen ist: je einmal sofort, bei jeder
Meldung von wallet-api, bei jeder Rückkehr zur Seite und beim Klick auf **Check again**, nie nach eigenem Zeitplan. Kann
sie die Transaktion nicht lesen, weil ihre Kennung unbekannt oder die Wallet gesperrt ist, bleibt die Frage bei DFX. Nennt
wallet-api die Transaktion oder DFX den Verkauf, zeigt die Seite den Abschluss, bei einer abgelehnten Zahlung **Sale sent, outcome open**, bei einer stornierten **Sale
cancelled** ohne Erfolg; **Close** meldet der aufrufenden Seite eine abgelehnte oder stornierte Zahlung als
Abbruch, nie als ausgeführten Verkauf und nie als Auftrag, noch zu zahlen. Eine andere Wallet als die DFX Web Wallet zeigt dort nach einem Fehler **Transaction failed. Click Retry to
see the deposit address for manual transfer.** mit **Retry**, wie **/sell**.

Bei **Cancel payment** stehen dieselben Fälle in den Worten der Stornierung: **This cancellation had to be prepared
again. Nothing was sent. Check it and confirm again.**, **This cancellation can no longer be sent. Nothing
was sent. Cancel payment prepares a new one.**, **This cancellation no longer matches what you confirmed. Nothing was
sent. Cancel payment prepares a new one.** und **The cancellation was not sent. The payment is still waiting for
confirmation.**; bei einem Verkauf mit **Cancel sale** statt **Cancel payment** und **The sale is still waiting for
confirmation.** In keinem dieser Fälle gibt es **Try again**: nichts wurde signiert.

Bei **Speed up** stehen sie in den Worten der Beschleunigung: **This speed-up had to be prepared again. Nothing was sent.
Check it and confirm again.**; kann auch die neue nicht mehr gesendet werden, endet die Prüfung mit
**This speed-up can no longer be sent. Nothing was sent.** (darunter **Speed up prepares a new one.**, solange die Seite
**Speed up** anbietet); hat sie sich geändert, bereitet die Prüfung die Beschleunigung zur selben Rate neu vor und zeigt sie mit
**The details of the speed-up changed. Check them and confirm again.**, signiert wird erst nach deiner neuen Bestätigung;
lehnt die Prüfung der App ab, steht **This speed-up can no longer be signed. Nothing was sent, and this transaction stays
as it is. Please start the speed-up again.** Auch hier gibt es kein **Try again**.

## Waystone (nur DEV)

Testnet zeigt die Testmünzen aller Netze in einer Zeile der gemeinsamen Anlagenliste und ihre Transaktionen im gemeinsamen
Verlauf mit Links zu waystone.info. **Receive** und **Send** verwenden dieselben Seiten wie die anderen Netze.
Ist Waystone das einzige aktive Netz des angezeigten Modus, öffnet Receive Waystone direkt ohne Netzwahl. Send zeigt
nie eine Netzwahl: auf Testnet öffnet es Waystone, wo wallet-api Waystone anbietet; bietet wallet-api auf Testnet nur
andere Netze an, sagt es, dass Waystone nicht verfügbar ist. Bietet wallet-api im Modus gar kein Netz an, oder nennt
ein Link (`?network=`) ein Netz, das wallet-api im Modus nicht anbietet, zeigt Send stattdessen den allgemeinen Hinweis
(`NoChoice` in `PasskeyNetworkSend`): dass kein Netz verfügbar ist, oder dass das verlinkte Netz nicht verfügbar ist.
Bietet wallet-api insgesamt nur Waystone an, öffnet sich Testnet auch bei ausgeschaltetem Expertenmodus und
bei gespeicherter Mainnet-Einstellung. Die gespeicherte Einstellung bleibt erhalten.

Massgeblich ist `networks.Waystone` in `GET /v1/wallet/config`. Für den Betrieb auf dev-app.dfx.swiss braucht
Waystone ausserdem die bestehende Freigabe `waystoneRegtest` der API und den passenden Host. Die Schalter
für `BitcoinRegtest` und `BitcoinMutinynet` sind unabhängig davon. Auf Mainnet liest die Wallet keine
Waystone-Daten. Die frühere Offline-Demo und die separate Seite `/wallet/waystone` sind entfallen.

Die Anlage auf Waystone ist Bitcoin; Waystone ist nur ihr Netz (Entscheid des Owners vom 2026-12-21). Guthaben stehen je
Vermögenswert und nie je Netz: Testnet zeigt genau die `holdings` von wallet-api, die Testmünzen sind (`testValue`), also
eine Zeile **Test Bitcoin** mit dem Bitcoin-Symbol, dem Guthaben über alle Testnetze und ohne Wert in Franken. Welche
Netze dahinter stehen, sagt nur die aufgeklappte Zeile, mit dem Guthaben und der Adresse je Netz.

Noch nennt wallet-api die Münzen auf Waystone nicht in `holdings`: Ihr Verzeichnis führt sie als Test-Bitcoin
(`Waystone:BTC` ist `test:BTC`), doch das Portfolio hat für Waystone noch keine Quelle, die das Guthaben speichert. Bis
dahin erscheint kein Betrag von Waystone in der Liste: Hält die Wallet nur dort Testmünzen, steht **Assets not
available**; stehen andere Testmünzen in der Liste, sagt eine Zeile darunter **Some of your test coins are not in this
list yet.** Das bestätigte Guthaben auf Waystone nennt der Betragsschritt von **Send**. Sobald wallet-api die Münzen in
`holdings` nennt, stehen sie ohne Änderung der App in der Zeile. Solange ein Testnetz nicht verfügbar ist oder sein Lesen
fehlschlägt, steht unter der Liste ein Hinweis mit seinem Namen, ohne Betrag, nach einem Fehler mit **Try again**.

Im gemeinsamen Verlauf steht vor dem Datum jeder Waystone-Zeile **Bitcoin (Waystone)**, so wie dort **Bitcoin
Testnet (Mutinynet)** steht. Nur wo die Wallet ein Netz nennt (Netzwahl und Netzname von **Receive** und **Send**, die
Adresse der aufgeklappten Zeile, die Sätze zum Netz), steht Waystone allein. Die Startseite liest zuerst das Waystone-Konto bei wallet-api.
Erst wenn die Antwort den gemeinsamen Modus nennt (`mode: 'shared'`), registriert die Wallet ihre feste Waystone-Adresse
und Waystone ist bereit; in jedem anderen Modus, ohne Modus, gesperrt und ohne Internet ist es nicht verfügbar. Das Wort
Regtest steht auf keinem Waystone-Text.

**Regeln:** Den Standard und alle seine Einzelheiten legt allein waystone.info fest: https://waystone.info/standard/,
maschinenlesbar in `harness/sources.json` von waystoneinfo/waystone.info. Dort stehen die BIP-Entwürfe mit ihren
Ständen, die Regeln und die Kette. Dieses Repository folgt ihnen und legt selbst nichts davon fest. Die Entwürfe gelten
auf keinem Bitcoin-Netz als Konsens, und die Test-Coins haben keinen Wert.

**Verfügbarkeit:** wallet-api nennt die Generation in jeder erfolgreichen Antwort des Live-Pfads (`rulesVersion: 3`,
Vertrag in `docs/waystone-rules.md` von DFXswiss/wallet-api). Fehlt die Angabe oder ist sie eine andere, kennt diese
wallet-api die Generation noch nicht: Waystone ist dann nicht verfügbar, ohne Fehlermeldung, und nichts wird registriert,
vorbereitet oder signiert (`ofGeneration` in `src/util/waystone-wallet.ts`). Beim nächsten Öffnen liest die Wallet neu.
App und wallet-api lassen sich deshalb in jeder Reihenfolge ausliefern; einen eigenen Schalter der App gibt es nicht.

- **Schlüssel:** Die Adresse kommt aus dem Schlüsselbund der entsperrten Wallet (`WaystoneTripleWallet` von
  `@dfx.swiss/wallet`), der Dreifach-Schlüssel des Wallet-Profils von
  [waystone.info](https://waystone.info/standard/); jede Zahlung signieren alle drei Schlüssel. Andere Schlüsseltypen des
  Standards verwendet die Wallet nie. Das
  Paket erzeugt die Schlüssel beim Öffnen, was einen Moment dauern kann; solange lädt Waystone, und wer
  die Sitzung vorher verlässt oder sperrt, bricht die Erzeugung ab, ohne dass eine Adresse oder ein Guthaben einer
  anderen Sitzung erscheint. Die Adresse bleibt nach Navigation, Neuladen und Wiederherstellung gleich. Die App sieht
  keinen Schlüssel und rechnet keine Kryptografie selbst. Es gibt nur diese eine Identität: keine Schlüsselwahl, keine
  Einstellung, keinen Rückfall auf die frühere Ein-Schlüssel-Identität (`WaystoneSharedWallet`) oder auf
  Wegwerf-Schlüssel.
- **Wechsel der Generation (nur DEV):** Mit der Generation 3 beginnt eine neue Kette, und die Adresse der Wallet ändert
  sich einmal. Guthaben der früheren Kette gehen nicht über: Die Wallet migriert nichts und zeigt sie nicht mehr an.
  Guthaben, Coins und Empfangenes gelten nur für die heutige Adresse. Zahlungen einer früheren Generation bleiben im
  Verlauf, wie wallet-api sie führt (`rulesVersion` 2 am Eintrag): mit ihrem Tag und dem Satz, dass sie auf einem früheren
  Testnetz liegen, ohne Block, nie als ausstehend und ohne Link, weil der Explorer die beendete Kette nicht zeigt. Eine
  dort abgelehnte Zahlung nennt beides (**Rejected, on an earlier test network**). Ein
  früherer Schlüssel oder eine frühere Empfangsadresse wird nie angeboten.
- **Registrierung:** jedes Mal, wenn eine Ansicht von Testnet mit Waystone öffnet (die Startseite auf Testnet, die
  Einzahlungsansicht oder die Send-Schritte von Waystone), in einer entsperrten Sitzung, auch nach Anmeldung,
  Entsperrung und Neuladen. Hat die Seite dieselbe Adresse in der letzten Stunde schon registriert und nennt wallet-api
  sie im Konto, gilt diese Registrierung weiter. Ein neues Konto bekommt von
  wallet-api einmal 10'000 Test-Sats als echte Zahlung auf der Kette (DFXswiss/wallet-api#224); auf der neuen Generation
  bekommt ein berechtigtes Konto sie einmal neu, auch wenn es auf der früheren Kette schon eine hatte. Die Wallet zeigt nur ihren Zustand (**Starting test coins**) und zählt
  sie erst, wenn sie als Coin des Kontos dasteht. Hält das Konto noch eine frühere Adresse (eine Wegwerf-Adresse oder
  die feste Adresse einer früheren Generation), wird zuerst die heutige Adresse registriert, und wallet-api ersetzt die
  frühere einmal damit. Führt wallet-api für das Konto eine andere feste Adresse, die es nicht
  ersetzt (409 `WaystoneStableAddressLocked`), hört Waystone mit diesem Satz auf, statt endlos „Try again“ anzubieten.
  Lehnt das Paket den Schlüsseltyp ab oder lehnt wallet-api den Schlüssel der Wallet ab (`WaystoneKeyTypeRetired`,
  `WaystoneStableAddressRequired`), hört Waystone ebenfalls auf; eine andere Identität gibt es nicht. Eine
  Startgutschrift, die wallet-api als die einer früheren Adresse nennt (`welcomeGrant.retired`, unabhängig von ihrem
  Status), solange es keine neue gibt, zeigt der Verlauf nur als Zeile mit dem Satz, dass die einmalige Startgutschrift
  zu einer früheren Adresse gehört und es keine neue gibt, ohne Status, Betrag und Link: Sie ist kein Eingang der
  heutigen Adresse und zählt nie zum Guthaben. Eine
  Startgutschrift, die wallet-api nicht senden konnte (`failed`), hat nichts bezahlt: Der Verlauf zeigt sie als Fehler
  mit dem Fehlersymbol statt des Empfangssymbols und dem roten Satz, dass die Start-Test-Coins nicht gesendet werden
  konnten (als Meldung für Screenreader), ohne Betrag, ohne Vorzeichen, ohne Grün und ohne Link. Scheitert ein Lesen oder die Registrierung vorübergehend, auch
  schon beim ersten Öffnen, bleibt der Hinweis mit **Try again** stehen, und die Wallet führt den ganzen Start (Lesen,
  Registrierung derselben Adresse, Lesen) von selbst erneut aus, solange die Seite sichtbar ist und nicht vor der
  Wartezeit, die wallet-api nennt: nach 15 s, 30 s, 1 min, 2 min und danach alle 5 min, damit die Registrierungen das
  Schreibbudget von wallet-api für Zahlungen nicht aufbrauchen; **Try again** tut dasselbe sofort. Dabei wird nur gelesen und
  registriert, nie etwas vorbereitet, signiert oder gesendet. Ist Waystone bereit, liest die Wallet das Konto
  bei jedem Ereignis von wallet-api neu (`GET /v1/wallet/events`, Art `chain`, DFXswiss/wallet-api#450): Adresse, Zahlung,
  Startgutschrift, Coins, Eingänge und Zustand des Knotens kommen so ohne Zeitplan an
  ([harte Regel zu Ereignissen](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)).
  Kommt ein Ereignis oder eine eigene Zahlung während eines Lesens, folgt danach genau ein weiteres. Wurde der
  Start abgelehnt (neue Wallet oder eine des früheren Netzes), führt ein Ereignis ihn sofort neu aus, auch wenn der Knoten
  eine Wartezeit nannte: Es kann das Ereignis sein, dass er wieder antwortet. Nur die Wartezeit für zu viele Aufrufe hält
  die Wallet ein und startet gleich danach. Jedem Ereignis folgt sofort ein Lesen, zwischen zweien liegen mindestens
  500 ms: Mit dem Sammeln der Ereignisse (250 ms) hält die Wallet keines länger als 750 ms zurück. Scheitert das Lesen
  oder der Start, den ein Ereignis oder eine eigene Zahlung ausgelöst hat, wiederholt die Wallet ihn von selbst, ohne
  weiteres Ereignis und ohne auf den Zeitplan zu warten: sobald die Wartezeit von wallet-api (`retryAfter`) vorbei ist,
  ohne Wartezeit (5xx) nach rund 1 s, 2 s, 4 s und so weiter bis höchstens 30 s, wie die Bitcoin-Ansichten; blieb das
  Lesen für eine gemeldete Änderung ohne Antwort, nach 1 s.
  Nach fünf solchen Starts, die die Adresse registriert haben, gelten die Abstände von oben (15 s bis 5 min), damit das
  Schreibbudget reicht. Eine endgültige Ablehnung (4xx ausser 408 und 429) wiederholt nur noch der Zeitplan. Ereignisse, deren Art
  Waystone nie betrifft (`history`, `fiat`, `portfolio`, `contacts`, `deuroFrankencoin`, `swapAssets`, `spark`, `evmHead`),
  lösen kein Lesen aus. wallet-api lässt je Konto in einer gleitenden Stunde 600 Lesungen und 120 Schreibaufrufe zu
  (`waystone-regtest.limiter.ts` von DFXswiss/wallet-api), über alle Fenster und Geräte zusammen, meldet aber auch jede
  neue Blockhöhe. Wie die App diese Aufrufe einteilt, sagt genau eine Tabelle (sie steht auch bei `WAYSTONE_CALL_BUDGET`
  in `src/util/waystone-wallet.ts`). Dort entscheidet `holdOf`, ob Platz für einen Aufruf ist, `repeatDue`, wann ein
  abgelehnter Start wieder fällig ist, und nur `whenWaystoneRoom` wartet auf das eine oder andere:

  | Aufruf                                                         | Ausgelöst durch | Aufrufe                      | Geht hinaus bis                                  | Versuche und Abstände                                    | Zurückgehalten sieht der Nutzer                     |
  | -------------------------------------------------------------- | --------------- | ---------------------------- | ------------------------------------------------ | -------------------------------------------------------- | --------------------------------------------------- |
  | `push`: Lesen für eine gemeldete Änderung                      | Ereignis        | 1 Lesung                     | 590 belegte Lesungen                             | 1 in der Sekunde, solange Lesungen ohne Antwort bleiben  | letzter Stand, Aktualisierung verzögert             |
  | `pushStart`: Start, solange eine gemeldete Änderung offen ist  | Ereignis        | 3 Lesungen, 1 Schreibaufruf  | 590 belegte Lesungen, 113 belegte Schreibaufrufe | wie `push`, sonst Startabstände                          | Aktualisierung verzögert, **Try again**             |
  | `open`: Ansicht öffnen, **Send**, **Try again**                | Nutzer          | 3 Lesungen, 1 Schreibaufruf  | 600 belegte Lesungen, 120 belegte Schreibaufrufe | keine Grenze, Startabstände für die eine Wiederholung    | zu oft abgefragt, mit der Wartezeit                 |
  | `user`: **Try again** der bereiten Wallet                      | Nutzer          | 1 Lesung                     | 600 belegte Lesungen                             | keine Grenze                                             | letzter Stand, Aktualisierung verzögert             |
  | `payment`: Lesen nach einer Zahlung                            | Nutzer          | 1 Lesung                     | 600 belegte Lesungen                             | keine Grenze                                             | letzter Stand, Aktualisierung verzögert             |
  | in einer Zahlung: Vorbereiten, 2 Lesungen, Einreichen          | Nutzer          | 2 Lesungen, 2 Schreibaufrufe | von der App nie zurückgehalten                   | keine Grenze                                             | die Ablehnung von wallet-api (429), falls sie kommt |
  | `startEnd`: letztes Lesen eines Starts                         | wie der Start   | in den 3 Lesungen des Starts | von der App nie zurückgehalten                   | wie der Start                                            | die Ablehnung von wallet-api (429), falls sie kommt |
  | `focus`: Fokus oder Rückkehr des Tabs                          | App selbst      | 1 Lesung                     | 590 belegte Lesungen                             | 350 belegte eigene Lesungen, 1 in der Sekunde wie `push` | letzter Stand, Aktualisierung verzögert             |
  | `timer`: Zeitplan (15 s, 60 s)                                 | App selbst      | 1 Lesung                     | 590 belegte Lesungen                             | 350 belegte eigene Lesungen, 1 in der Sekunde wie `push` | letzter Stand, Aktualisierung verzögert             |
  | `repeat`: die App wiederholt einen Start, ohne offene Änderung | App selbst      | 3 Lesungen, 1 Schreibaufruf  | 590 belegte Lesungen, 113 belegte Schreibaufrufe | Startabstände, 20 in der Stunde, danach alle 5 min       | Aktualisierung verzögert, **Try again**             |

  «Belegt» sind Aufrufe, die wallet-api gezählt haben kann: die beantworteten und die noch laufenden. Ein Aufruf ohne
  Antwort von wallet-api (kein Netz, Zeitüberschreitung, nur ein Fehler des Gateways) zählt nicht: Ob er ankam, weiss die
  App nicht; kam er an, gilt die Ablehnung von wallet-api (429), und die App zeigt sie als solche. Auch was wallet-api vor
  oder mit seiner Zählung ablehnt, zählt nicht: 401, 429, 400 `BadRequest` (falsche JSON-Typen) und jedes 403 ausser
  `WaystoneRegtestUnavailable`, das wallet-api erst nach dem Zählen antwortet. Läuft ein Aufruf länger als eine Minute,
  zählt er erst wieder, wenn er beantwortet ist; so lange zählt auch der laufende Aufruf eines geschlossenen Fensters.

  Jeder Aufruf hat genau einen Eintrag mit eigener Kennung und einem Zustand, der nur vorwärts geht: laufend, dann genau
  einmal gezählt, beantwortet ohne zu zählen oder verloren. Die Fenster desselben Browsers teilen sich jeden Eintrag mit
  (`BroadcastChannel`); eine späte, doppelte oder vertauschte Nachricht nimmt darum nie etwas zurück, und keine ersetzt
  den ganzen Stand. Ein Start der App (`pushStart`, `repeat`) belegt seine noch nicht abgeschickten Aufrufe von Anfang an,
  höchstens eine Minute, und gibt sie frei, sobald er endet, wie auch immer. Das hält nur andere Arbeit der App zurück,
  nie den Nutzer.

  590 und 113 lassen immer einen Start des Nutzers und eine Zahlung frei (6 Lesungen, 3 Schreibaufrufe) und je vier
  weitere Lesungen und Schreibaufrufe. Diese vier decken eine Lesung und eine Registrierung in jedem der vier weiteren
  Fenster, für die wallet-api einen Ereignis-Strom hält: in Fenstern eines anderen Geräts oder Browsers, von denen diese
  Zählung nichts weiss, und in Fenstern desselben Browsers, deren Nachricht noch unterwegs ist. Nahe der Grenze beginnt
  ein Fenster darum nur alle 100 ms einen Aufruf oder Start der App, und ein Start prüft vor seinem zweiten Aufruf, ob
  eine frühere Belegung seinen Platz genommen hat. Fenster, die im selben Moment hinausgehen, überschreiten 590 so um je
  eine Lesung, zusammen höchstens bis 594.

  Solange Lesungen ohne Antwort bleiben, liest jede Ansicht für eine offene gemeldete Änderung einmal in der Sekunde,
  gleich wie viele Ereignisse kommen, und die eigenen Lesungen der App halten denselben Abstand. Jede Antwort von
  wallet-api, auf welchen Aufruf in welchem Fenster auch immer, beendet das sofort: Die Änderung zeigt sich innerhalb
  einer Sekunde, nachdem wallet-api wieder antwortet. Ohne offene Änderung und ohne Wunsch des Nutzers wird nichts
  geschickt. Was der Nutzer verlangt, hat keine Grenze der Versuche.

  Startabstände: Ein abgelehnter Start wird 15 s, 30 s, 1, 2 und dann 5 Minuten nach seinem Ende wiederholt. Ist noch eine
  Antwort offen (eine Änderung, der Fokus, **Try again**), gelten die Abstände jedes Lesens der Live-Updates (1 s bis
  30 s) und nach fünf Starts, die registriert haben, dieselben Startabstände. Eine Ansicht, in der keine
  Antwort offen ist, wiederholt so 15 Starts in der ersten Stunde und 12 in jeder weiteren. Über alle Ansichten und Fenster laufen 20 der Zeile `repeat` in der Stunde, weitere
  5 min nach dem letzten, damit keine Ansicht ohne Start bleibt: höchstens 32. Allein macht die App so höchstens 446
  Lesungen und 32 Schreibaufrufe in der Stunde und löst nie eine Ablehnung aus. Auch mit Ereignis-Strom ist ein
  wiederholter Start nur so lange ein `repeat`, wie keine gemeldete Änderung offen ist; ab dem ersten Ereignis ist er ein
  `pushStart`.

  Was zurückgehalten ist, geht von selbst hinaus, sobald Platz ist (`whenWaystoneRoom`): Jede Änderung der Zählung, hier
  oder in einem anderen Fenster, prüft alles Wartende neu (`wakeHeld`). Änderungen, die inzwischen kamen, teilen sich
  dieses eine Lesen. Das Ereignis nennt nur seine Art und keine Daten, darum erspart es kein Lesen. Solange wallet-api
  seinen Knoten als nicht erreichbar nennt, schickt die App keine Registrierung, die nur abgelehnt und gezählt würde. Ein
  Start, der mit der behaltenen Registrierung rechnete und doch neu registrieren muss, prüft die Grenze der
  Schreibaufrufe unmittelbar davor noch einmal. Gezählt wird nur im Speicher der Seite, mit einer Zeit, die
  eine zurückgestellte Uhr des Geräts ausgleicht (`waystoneNow`); schläft das Gerät gleich nach dem Zurückstellen ein,
  bevor die App die Zeit wieder gelesen hat, zählen die Aufrufe um diese Zeit länger. Andere Geräte und ein Neuladen ohne
  zweites Fenster kennt die App nicht; dann gilt die Ablehnung von wallet-api (429) mit ihrer Wartezeit.

  Nach Zeitplan (15 s) liest sie nur, wenn die
  Sitzung keinen Ereignis-Strom hat (`liveUpdates` aus oder abgelehnt) oder um ein abgelehntes Lesen zu wiederholen; ist der
  Strom unterbrochen, lädt die Wallet wie überall alle 60 s. Findet nur ein solches Laden nach Zeitplan (15 s oder 60 s)
  etwas Neues, das kein Ereignis angekündigt hat, schreibt sie das als
  Fehler des Ereignisweges in die Konsole, ohne Daten der Wallet (`noteNews` von `passkey-live.ts`).
  Eine erneute Registrierung derselben Adresse ändert bei wallet-api nichts und löst keine zweite Startgutschrift aus.

- **Guthaben und Verlauf:** Der Betragsschritt von **Send** nennt das bestätigte Guthaben auf Waystone. Der gemeinsame Verlauf zeigt die Startgutschrift mit ihrem Zustand, die empfangenen Beträge
  (**Received**, auch nach dem Ausgeben) und die eigenen Zahlungen mit ihrem Status. Links gehen nur zum Explorer
  https://waystone.info/.
- **Empfangen und Senden:** **Receive** führt über die Wahl der Netze zur Einzahlungsansicht jedes Netzes mit
  QR-Code, Adresse, **Copy** und **Share**. **Send** zeigt keine Wahl, sondern gleich die Schritte von Waystone auf
  der Seite selbst: der Empfänger getippt, eingefügt oder gescannt, dann der Betrag. Ab dem Betrag steht der Hinweis
  nicht mehr da, und solange die Zahlung geprüft oder bestätigt wird, hält die Seite ihren Weg zurück an.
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
  Bestätigung, Ergebnis) stehen, auch wenn ein Lesen dazwischen das Netz als nicht erreichbar meldet. Von der Bestätigung
  an bleiben sie auch stehen, wenn ein Lesen Waystone beendet (zum Beispiel, weil es ausgeschaltet wurde): Was aus der
  Zahlung wurde, steht da, bis der Nutzer **Done** wählt. Dass nichts gesendet wurde, sagt die Wallet nur als Antwort auf
  eine Zahlung, die nicht eingereicht wurde, nie zu einem abgelehnten Lesen oder Start (`WAYSTONE_ERROR_TEXT`). Scheitert
  das Lesen der Konfiguration, bleibt alles, wie es ist, und die nächste
  Zahlung fragt erneut. Die Zahlung wird nicht von selbst wiederholt, der Nutzer sendet sie erneut.
- **Offener Ausgang:** Nur eine klare Ablehnung von wallet-api heisst, dass nichts gesendet wurde. Endet das Einreichen
  der signierten Zahlung anders (keine Antwort, ein Fehler des Servers oder eine andere Transaktions-ID als die
  signierte, `waystone-live-submit-unknown`), kann die Zahlung gesendet sein. Die Wallet zeigt sie dann als offene Zahlung:
  **The payment may have been sent.** mit Betrag, Empfänger, dem Status **Not confirmed yet** und der Transaktions-ID,
  ohne Haken, ohne **Try again** und ohne den Satz, dass nichts gesendet wurde. Sie liest das Konto sofort neu, und der
  Verlauf klärt den Zustand; **Done** führt zurück.
- **Knoten nicht bereit:** Meldet wallet-api den Knoten der Kette nicht als `ok` (`node.status` der Kontoantwort), ist
  Waystone nicht erreichbar; eine Antwort ohne Knoten zählt gleich. Die Wallet prüft das vor der Bestätigung an der
  neuesten Kontoantwort und danach an einer, die sie erst dann liest (`requireNode` in `src/util/waystone-wallet.ts`); in beiden Fällen wird nichts signiert und nichts
  gesendet. Ein gescheitertes Lesen des Kontos (503 `WaystoneNodeUnavailable`, kein Netz) zählt gleich, und auf ein noch
  laufendes Lesen wartet die Prüfung.
- **Abnahme:** `e2e-stack/specs/waystone-dev.acceptance.ts` prüft das alles mit zwei echten Wallets auf DEV, nur
  auf ausdrücklichen Aufruf (siehe `e2e-stack/README.md`, „The Waystone acceptance on DEV“). Sie liest jede
  Startgutschrift und jede Zahlung zusätzlich aus der API des öffentlichen Explorers und prüft dort, dass jeder Input in
  beide Richtungen und bei zwei Inputs genau den Witness des Wallet-Profils von
  [waystone.info](https://waystone.info/standard/) trägt und von der Adresse festgelegt ist, dass die Gebühr auf der Kette der geprüften
  Gebühr entspricht und dass jede Adresse genau eine Startgutschrift hat, auch nach dem Neuladen.
- **Kein Faucet:** Test-Coins gibt es nur vom Betreiber des Netzes; sie haben keinen Wert.

Die App pinnt `@dfx.swiss/wallet` 2.0.0-beta.51 mit `WaystoneTripleWallet` und dessen Abhängigkeit
`@dfx.swiss/waystone` 1.0.0-beta.0 (DFXswiss/packages#459, siehe `src/__tests__/waystone-package-pins.test.ts`) und nimmt
die Klasse und ihre Typen über den benannten Import. Das Paket nennt die Stände der Entwürfe, denen es folgt, selbst
(`WAYSTONE_SPECS`). `src/__tests__/waystone-standard.test.ts` hält sie und die Werte, die die App selbst führt, gegen die
Kopie von `sources.json` in `src/__fixtures__/waystone-standard` (Commit und SHA-256 in `pin.json`).

**Visuelle Abdeckung:** Der visuelle Gate läuft auf localhost, wo Waystone wegen der strengen Prüfung auf den DEV-Host
nie erscheint; eine Ausnahme für die Baselines gibt es nicht. `e2e/passkey-expert-mode.spec.ts` öffnet die Seite für
Waystone deshalb unter `https://dev-app.dfx.swiss` und beantwortet jede Anfrage an diesen Host im Test aus dem eigenen
Dev-Server des Gates (`e2e/helpers/passkey-waystone.ts`, `serveDevHost`): Die App läuft mit ihrem Test-Build unter dem
DEV-Hostnamen, die Prüfung bleibt unverändert, und keine Anfrage erreicht eine bereitgestellte Umgebung. Die Antworten
von wallet-api baut der Test aus der Adresse, die das Gerät registriert; eine Zahlung prüft und signiert das Paket auf
dem Gerät. Das Dreifach-Blatt rechnet der Test-Helper selbst nach dem Standard von waystone.info; dafür, für Adresse und
Transaktion, importiert er `@dfx.swiss/waystone` (Kodierung, wie wallet-api sie baut): eine bewusste Ausnahme von der Regel, dass die App dieses Paket nie importiert und nicht in
`package.json` führt. Sie gilt nur für Testcode, der an Stelle von wallet-api antwortet, nicht für die App; das Paket
kommt als Abhängigkeit von `@dfx.swiss/wallet` aus der Lock-Datei und bleibt ausserhalb von `package.json`. Der Katalog
`e2e/visual/passkey-catalog.json` führt die Zustände des Expertenmodus (Startseite von Testnet mit der Zeile der
Testmünzen, aufgeklappt, mit verzögerter Aktualisierung, ohne die Münzen auf Waystone, Verlauf, Wahl auf Receive, Einzahlungsansicht, Senden, Prüfung,
Ergebnis und offener Ausgang) mit ihren Baselines, das
Handbuch die Gruppe «DFX Web Wallet: Expertenmodus mit Mainnet und Testnet». Die Abschnitt-, Fenster- und
Netzwahl-Zustände der früheren `e2e/passkey-waystone.spec.ts` gibt es mit DFXswiss/app#2315 nicht mehr.

## Kaufen und Verkaufen in der Wallet

Diese Seiten stehen hinter dem Schalter `walletTradePages` (sein Wert je Umgebung steht in `src/config/features/`).
Solange er aus ist, führen **Buy** und **Sell** (ohne `walletGlassDesign` die Kacheln **Bank purchase** und **To bank**)
nach der DFX-Anmeldung auf /buy bzw. /sell der
App, und /wallet/buy und /wallet/sell ersetzen sich nach ihrer Anmeldung durch diese Seiten.

**Buy** (/wallet/buy) und **Sell** (/wallet/sell) sind eigene Seiten der Wallet, mit der Kopfzeile der Wallet und
**Back** dorthin, wo du sie geöffnet hast: zur Auswahlseite, zur Startseite oder, ohne `walletGlassDesign`, zu **Receive**
bzw. **Send**.
Kauf und Verkauf selbst führen nicht in die DFX-App. Ausnahmen sind die Wege,
die das Formular der App auch hat: Hinweise auf eine nötige Identifizierung (KYC) und fehlende Personendaten führen
auf die KYC- bzw. Profilseite der App, ebenso die persönliche IBAN beim Kauf, eine abgelaufene DFX-Anmeldung,
«I am already verified with DFX» (/link), die Support-Anfrage aus einem Kursfehler und beim Hinzufügen einer IBAN
sowie /connect beim Hinzufügen einer IBAN.
Inhaltlich sind es dieselben Formulare wie unter /buy und /sell der App (Betrag, Währung, Wechselkurs und Gebühren,
beim Verkauf die IBAN), mit einem Unterschied: Die Seiten zeigen keine Blockchain-Adresse und fragen nach keiner.
Bietet DFX für die Blockchain des Wallet-Netzes nichts zum Kaufen bzw. Verkaufen an (so auf DEV der Verkauf von
Bitcoin Regtest), zeigt die Seite statt eines leeren Formulars **Buying into this wallet is not available yet.** bzw.
**Selling from this wallet is not available yet.**

Für **Buy** gilt dieser Abschnitt, solange der Schalter `walletBuyFlow` aus ist. Ist er an, ist /wallet/buy der eigene
Ablauf der Wallet, beschrieben unter [Buy mit dem Schalter walletBuyFlow](#buy-mit-dem-schalter-walletbuyflow). Seine
Stellung je Umgebung steht in `src/config/features/`.

Für **Sell** gilt dasselbe mit dem Schalter `walletSellFlow`: Solange er aus ist, gilt dieser Abschnitt; ist er an, ist
/wallet/sell der eigene Ablauf der Wallet, beschrieben unter
[Sell mit dem Schalter walletSellFlow](#sell-mit-dem-schalter-walletsellflow).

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

### Buy mit dem Schalter walletBuyFlow

Mit `walletBuyFlow` an ist /wallet/buy nicht das Formular der App, sondern ein eigener Ablauf in zwei Schritten und
einer Bestätigung (`src/components/home/wallet-buy/`). Er öffnet keine Seite der App: kein KYC, kein Profil, kein
Support. Der einzige Weg zurück ist der Pfeil oben links in der Kopfzeile.

- **Schritt 1, der Betrag:** der Betrag in einer der Währungen, die die DFX API für den Kauf anbietet (Auswahl unter
  dem Betrag, zum Beispiel CHF, EUR und GBP), darunter die geschätzte Menge
  Bitcoin und die Kurszeile; ihre Details klappen an Ort und Stelle auf und zeigen die Gebühren. **Continue to
  transfer** führt nur mit einem gültigen Angebot weiter. Mit `walletGlassDesign` steht neben **You spend**, was am Betrag
  nicht passt: **At least …**, **At most …**, **At most 2 decimals**, **Digits only, for example 1000.50** oder **Enter an
  amount**; **Continue to transfer** bleibt dann bedienbar, nennt den Grund und setzt den Fokus ins Betragsfeld. Ohne
  diesen Schalter nennt die Seite die Grenze unter dem Betrag, und der Knopf ist gesperrt.
  Braucht der Kauf eine Identifizierung, Personendaten, ein höheres Limit oder Ähnliches, erklärt ein Hinweis
  das ohne Knopf, und **Continue to transfer** bleibt gesperrt. Antwortet DFX auf eine Anfrage nach einem Angebot nicht
  innert 30 Sekunden, steht dort **DFX could not be reached** mit **Try again**. Die eine Ausnahme ist die Schätzung,
  die ein Angebot zeigt, das erst nach einer Identifizierung möglich ist: kommt sie nicht innert dieser Frist, bleibt der
  Hinweis zur Identifizierung ohne Kurs und Gebühren stehen, ohne **DFX could not be reached**. Ohne Betrag steht in der
  Kurszeile **Enter an amount**.
- **Schritt 2, die Überweisung:** Betrag, Verwendungszweck, IBAN und BIC und der Empfänger in fünf Zeilen (Name,
  Strasse und Nummer, Postleitzahl, Ort, Land), jede Zeile einzeln kopierbar. Mit `walletGlassDesign` stehen sie unter
  **Payment** und **Recipient**, und vor den Angaben steht **Transfer the amount with these details through your bank. The
  remittance info is important!** Ohne diesen Schalter heisst der Hinweis **The remittance info is important.** Er und die
  Zeile **Remittance info** stehen nur, wenn das Angebot einen Verwendungszweck nennt. Eine
  Überweisung auf eine persönliche IBAN kann ohne Verwendungszweck kommen, weil die IBAN die Zahlung selbst zuordnet;
  dann fehlt diese Zeile, und der Hinweis sagt, dass für diese IBAN kein Verwendungszweck nötig ist (**This IBAN is
  unique to this asset, no remittance info is required.**). Ohne Verwendungszweck zahlbar ist ein Angebot nur, wenn die
  API es ausdrücklich als persönliche IBAN kennzeichnet. Hat das Konto die Berechtigung der API für Bank Frick, fragt
  der Kauf Bank Frick nur in den Währungen an, für die `GET /v1/fiat` `personalIbanAvailable` meldet, wie die Kaufseite
  der App (`personalIbanCurrencies`). Lehnt die API das trotzdem ab, fragt der Kauf einmal ohne persönliche IBAN; der Hinweis **Your personal IBAN cannot be used for this purchase
  right now** steht nur, wenn diese Antwort keine persönliche IBAN ist. Statt
  der Angaben zeigt **QR Code** die Swiss-QR-Rechnung (CHF) bzw. den GiroCode (EUR und jede andere Währung) mit dem Betrag, so wie die DFX API
  ihn zum Angebot liefert, mit `walletGlassDesign` dazu **Scan the code with your banking app. Check the remittance info,
  it is important!** **I have
  transferred** bestätigt den Kauf. Kommt darauf keine eindeutige Antwort (keine Antwort in der Frist, die Antwort eines
  Gateways oder die Antwort der API, dass sie nichts geändert hat), steht dort **Result unknown** mit **Check again**, bis
  DFX für dieses Angebot eindeutig antwortet. Bis dahin zeigt Schritt 1 nach Zurück genau diese Überweisung: ihren
  Betrag, ihre Währung, ihr Asset und ihre Kurszeile, die Eingaben gesperrt, dazu den Hinweis **The result of your
  confirmation is not known yet. Continue to check it on the transfer.** und als einzigen Knopf **Continue to
  transfer**, der diese Überweisung mit derselben IBAN wieder öffnet. Ein neues Angebot, sein Fehler oder eine Grenze
  erscheinen in dieser Zeit nicht; einen neuen Kauf beginnt erst, wer die Seite mit dem Pfeil oben links verlässt.
  Kommt die Antwort auf eine Bestätigung erst nach der Frist, zählt sie trotzdem: eine Bestätigung führt zu **Purchase
  confirmed** bzw. **Purchase confirmed before**, auf Schritt 2 wie auf Schritt 1 nach Zurück; ein nicht mehr gültiges
  Angebot zeigt auf Schritt 2 seinen Hinweis mit **New offer** und gibt auf Schritt 1 den gewöhnlichen Schritt 1 frei.
  Läuft gerade **Check again**, wartet die Seite dessen Ende ab und zeigt dann die zuerst eingegangene eindeutige
  Antwort; die Bestätigung mit **Done** erscheint nie, solange eine Anfrage läuft. Ein Angebot mit eindeutigem Ergebnis öffnet
  nie wieder eine Überweisung.
- **Bestätigung:** **Purchase confirmed** (der Auftrag wartet auf den Zahlungseingang; mit `walletGlassDesign` steht dort
  **Transfer on its way** mit einer Uhr) bzw. **Purchase confirmed before**. **Done** (ohne `walletGlassDesign` **To the wallet**) führt zur Wallet-Startseite.

Der Ablauf scrollt nicht. Nur wo selbst die dichteste Darstellung nicht passt, scrollt der Inhaltsbereich, bei jeder
Fenstergrösse und Ausrichtung; Kopfzeile und Hauptknopf bleiben sichtbar, die Seite selbst scrollt nie.

Das Formular erscheint nur, solange die DFX-Sitzung die eigene der Wallet ist (angemeldet über die DFX Web Wallet mit
ihrer DFX-Anmeldeadresse). Wird die Seite direkt geöffnet (Neuladen, Lesezeichen, Verlauf), meldet sie sich nach dem
Entsperren selbst bei DFX an und bleibt auf derselben Adresse. Ohne `walletGlassDesign` zeigt sie bis dahin eine
Ladeanzeige, ebenso beim Wechsel auf eine andere IBAN. Mit dem Schalter steht das Formular schon an seinem Platz: die
Überschriften stehen, jeder Wert (Betrag, Kurs, Guthaben, Auszahlungskonto) ist ein ruhiger Platzhalter gleicher Höhe,
der Hauptknopf ist gesperrt, und ein Screenreader hört **Connecting to your DFX account…** bzw. **Loading offer**.
Eingeben lässt sich der Betrag erst mit der DFX-Sitzung, weil er zum Angebot gehört. Beim Eintreffen der Werte
verschiebt sich nichts. Fordert der Kunde auf Schritt 2 eine andere IBAN an, bleiben Betrag, Ansicht und
Beschriftungen stehen; IBAN, Empfänger, Zahlungsreferenz und QR-Code der alten sind sofort aus der Seite entfernt, und
bis die neuen da sind, lässt sich nichts kopieren und nichts bestätigen (**Updating the bank details…** für
Screenreader). Hat die neue IBAN andere Zeilen (etwa keine Zahlungsreferenz), ändern sich die Zeilen erst dann.
Schlägt die Anmeldung fehl, zeigt die Seite **DFX could not be reached** mit **Your wallet is fine. Try again in a
moment.** und **Try again**. Konnte die Wallet ihre Konfiguration nicht laden, steht im selben Rahmen **This wallet
could not be loaded. Please try again.** mit **Try again** als Hauptknopf. Solange eine bestätigte Zahlung der Wallet läuft, meldet sich die Seite nicht an und
**Back** ist gesperrt; danach meldet sie sich von selbst an.

### Sell mit dem Schalter walletSellFlow

Mit `walletSellFlow` an ist /wallet/sell nicht das Formular der App, sondern ein eigener Ablauf in zwei Schritten und
einer Bestätigung (`src/components/home/wallet-sell/`), mit denselben Bausteinen wie der Kauf
(`src/components/home/wallet-trade-kit/`). Der Schalter zählt nur zusammen mit `walletTradePages`. Der Ablauf öffnet
keine Seite der App: kein KYC, kein Profil, kein Support. Der einzige Weg zurück ist der Pfeil oben links in der
Kopfzeile. Angebot, Zahlung und der behaltene Auftrag kommen aus derselben Logik wie im Formular der App
(`src/hooks/sell-shared.hook.ts`).

- **Schritt 1, der Betrag (Sell):** der Betrag in Bitcoin unter **You sell**, darunter **You get about** mit dem
  geschätzten Erlös in der Auszahlungswährung, die die DFX API für den Verkauf anbietet, das Auszahlungskonto und die
  Kurszeile; ihre Details klappen an Ort und Stelle auf und zeigen die Gebühren. Ohne verkaufbaren Betrag steht in
  der Kurszeile **Enter an amount**. Das Betragsfeld nimmt nur Ziffern mit
  einem Dezimalpunkt oder Komma und höchstens acht Nachkommastellen. Unter dem Betrag steht das verfügbare Guthaben
  (**Available … BTC**). Liegt der Betrag darüber oder ausserhalb der Grenzen, steht mit `walletGlassDesign` neben **You
  sell** **You don't have that much available**, **At least …** oder **At most …**, ohne Betrag **Enter an amount**;
  **Continue to review** bleibt dafür bedienbar, nennt den Grund und setzt den Fokus ins Betragsfeld. Ohne diesen Schalter
  steht der Grund unter dem Betrag (**More than your balance of … BTC**), und **Continue to review** ist gesperrt.
  Rundet DFX einen langen Betrag ab, steht dort **DFX can quote … BTC for this sale.**, und der Knopf **Use … BTC**
  übernimmt den gerundeten Betrag ins Feld; die Wallet verkauft nie einen anderen Betrag als den im Feld. Das
  Auszahlungskonto (**Payout to**) wählt eine Liste an Ort und Stelle (**Payout
  account**), die ein Klick daneben oder Escape schliesst; sie zeigt nur die Bankkonten des eigenen DFX-Kontos der
  Wallet. **Add bank account** fügt eine IBAN hinzu, ohne die Seite zu verlassen. Ohne Bankkonto steht dort **No bank
  account yet** mit **Add bank account**. Braucht der Verkauf eine Identifizierung, Personendaten, ein höheres Limit
  oder Ähnliches, erklärt ein Hinweis das ohne Knopf, und **Continue to review** bleibt gesperrt. Antwortet DFX auf
  eine Anfrage nach einem Angebot nicht innert 30 Sekunden, steht dort **DFX could not be reached** mit **Try again**. Ist die
  DFX-Anmeldung abgelaufen, steht dort **Your login has expired. Please sign in again.** mit **Back to wallet**.
- **Schritt 2, die Prüfung (Check the sale):** was die Wallet an DFX sendet, das Auszahlungskonto, der Kurs, die
  Gebühren, die DFX vom Erlös abzieht (**Total fee** mit ihren Teilen), und getrennt davon die Netzwerkgebühr der
  eigenen Zahlung (**Network fee of your wallet**), die die Wallet zusätzlich zahlt. **Sell now** zahlt aus der Wallet über dieselbe
  Zahlungsstrecke wie ein Senden, bestätigt mit dem Passkey bzw. dem Passwort der Wallet. Schlägt die Zahlung fehl,
  steht der Grund auf diesem Schritt; eine manuelle Überweisung, eine Einzahlungsadresse oder einen QR-Code zeigt der
  Ablauf nie. Scheitert eine schon unterschriebene Zahlung beim Einreichen, zeigt die Seite nur noch diesen Auftrag
  (**You send to DFX**) mit **The payment may have been sent.** bzw. **The payment was refused.** und **Try again**,
  das genau diese Zahlung erneut einreicht; das gilt auch nach dem Verlassen und erneuten Öffnen der Seite, solange
  die Wallet offen bleibt.
- **Bestätigung:** der Titel nennt den Stand der Zahlung bei wallet-api, darunter der geschätzte Erlös, **Payout in
  preparation** und der Satz, dass DFX nach dem Eingang auf das gewählte Konto auszahlt. Mit `walletGlassDesign` stehen
  gleich nach dem Senden **Bitcoin sent to DFX** und **Waiting for the Bitcoin network**. Der Hinweis auf eine
  Benachrichtigung per E-Mail steht nur, wenn das Konto eine E-Mail-Adresse hat. Meldet wallet-api die Zahlung als
  storniert, steht nur dieser Stand dort, ohne Haken, Erlös und Auszahlungssatz; meldet es sie als abgelehnt oder nicht
  gesendet, bleibt der Ausgang offen («Zahlungsbestätigung»).
  **Done** (ohne `walletGlassDesign` **To the wallet**) führt zurück zur Wallet-Startseite.

Bietet DFX für die Blockchain des Wallet-Netzes nichts zum Verkaufen an, steht dort wie ohne den Schalter **Selling
from this wallet is not available yet.** Für das Scrollen, die Anmeldung bei DFX beim direkten Öffnen der Seite und
eine nicht geladene Konfiguration gilt dasselbe wie beim Kauf.

### EVM-Assets kaufen und verkaufen

Schaltet wallet-api die Familie `evm` ein (`families.evm` von `GET /v1/wallet/config`), bieten die eigenen Abläufe der
Wallet (`walletBuyFlow`, `walletSellFlow`) neben Bitcoin auch EVM-Assets an; einen eigenen Schalter der App gibt es
dafür nicht. Ist die Familie aus, bleibt alles wie oben beschrieben. Zeigt die Wallet Testnet oder läuft ihr Bitcoin auf
einem Testnetz, bietet sie kein EVM-Asset an, denn die angebotenen EVM-Netze sind Hauptnetze. Die Formulare der App unter /wallet/buy und
/wallet/sell (beide Schalter aus) handeln weiterhin nur Bitcoin.

- **Asset und Netz:** Zur Wahl stehen die öffentlichen Assets, die DFX als kaufbar bzw. verkaufbar führt, auf den Netzen,
  die wallet-api anbietet. Jedes Asset steht einmal in der Liste; unter dem Betrag steht das Netz (**Network**), als Auswahl,
  wenn DFX das Asset auf mehreren Netzen führt.
- **Ein DFX-Konto:** Die Wallet meldet sich bei DFX mit ihrer Bitcoin-Adresse an, und das bleibt so. Beim ersten Angebot
  für ein EVM-Asset fügt sie ihre EVM-Adresse demselben Konto hinzu: `POST /v1/auth` der DFX API mit der Signatur der
  EVM-Adresse und dem Token der laufenden Sitzung. Eine unbekannte Adresse kommt so in dieses Konto, eine Adresse dieses
  Kontos meldet sich nur an. Das Token der EVM-Adresse bleibt im Speicher der Seite und dient nur diesen Aufträgen,
  denn DFX bindet einen Auftrag an die Adresse, mit der er angefragt wird, und zahlt einen Kauf an sie aus. Beide
  Anmeldungen nennen der DFX API den Wallet-Typ `WebWallet`, sofern `walletTypes` von `GET /v1/auth/signMessage` ihn
  aufführt; sonst melden sie sich ohne Wallet-Typ an (`src/util/wallet-type-capability.util.ts`). Als Wallet nennt die
  Bitcoin-Adresse die des Links, ohne Einladungs- oder Wallet-Link `WebWallet`, wenn sie auch den Wallet-Typ nennt, sonst
  keine; die EVM-Adresse übernimmt die Wallet der Bitcoin-Adresse (`walletId` aus dem Token der Sitzung).
- **Die EVM-Adresse gehört schon zu einem anderen DFX-Konto:** Die DFX API lehnt mit 409 ab und führt nichts zusammen. Die
  Seite zeigt **The EVM address of this wallet already belongs to another DFX account. Nothing was changed. Choose
  Bitcoin, or contact DFX support.** Bitcoin lässt sich weiter handeln. Die Wallet meldet sich nie von selbst am
  anderen Konto an und verlangt keine Zusammenführung.
- **Genau dieses Konto (`accountId`):** Meldet `GET /v2/user` `capabilities.canAddLoginAddress` als `true`, schickt die
  Wallet bei `POST /v1/auth` die Nummer des Kontos ihrer Sitzung als `accountId` mit. Die DFX API prüft dann Sitzung,
  Konto und Adresse in einem Schritt: Sie fügt die Adresse genau diesem Konto hinzu oder lehnt mit einem Code ab und legt
  nichts an. Endet die Sitzung zwischen den beiden Anfragen, entsteht so weder ein zweites Konto noch ein Auftrag. Jede
  Ablehnung hat ihren eigenen Text, und auf keine folgt eine Anmeldung ohne die Sitzung:

  | Code der DFX API                                                | Die Seite zeigt                                                                                                                                                       | Weiter mit         |
  | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
  | `ADDRESS_LINKED_TO_OTHER_ACCOUNT` (409)                         | den Text oben zum anderen DFX-Konto                                                                                                                                   | Bitcoin            |
  | `ACCOUNT_CANNOT_ADD_ADDRESS` (403)                              | **The EVM address of this wallet cannot be added to your DFX account. Nothing was changed. Choose Bitcoin, or contact DFX support.**                                  | Bitcoin            |
  | `SESSION_ACCOUNT_MISMATCH` (401)                                | **Your DFX login ended before the EVM address of this wallet was added. Nothing was ordered. Go back to the wallet to sign in again.**                                | **Back to wallet** |
  | `ACCOUNT_MERGED` (401)                                          | **Your DFX account was merged with another one. Nothing was ordered. Go back to the wallet to sign in again.**                                                        | **Back to wallet** |
  | `ACCOUNT_UPDATE_IN_PROGRESS` (409)                              | **Your DFX account is being updated, so the EVM address of this wallet was not added yet. Nothing was ordered. Please try again.**                                    | **Try again**      |
  | `INVALID_SIGNATURE` (400), `INVALID_CREDENTIALS` (401)          | **DFX did not accept the signature of the EVM address of this wallet. Nothing was ordered. Please try again.**                                                        | **Try again**      |
  | `IP_COUNTRY_NOT_ALLOWED` (403)                                  | **DFX does not allow a sign-in from the country of your internet connection, so the EVM address of this wallet cannot be used.** mit dem Hinweis auf den DFX-Support  | nichts             |
  | `LOGIN_DENIED` (403)                                            | **DFX does not allow a sign-in with the EVM address of this wallet. Nothing was ordered. If you have questions, contact DFX support.**                                | nichts             |
  | jede andere Ablehnung, auch ohne Code (zum Beispiel 401 allein) | **The EVM address of this wallet could not be added to your DFX account.** mit dem Rest dieses allgemeinen Textes; die Anmeldung der Wallet gilt nicht als abgelaufen | **Try again**      |

  Meldet die DFX API `false`, schickt die Wallet nichts und zeigt den Text von `ACCOUNT_CANNOT_ADD_ADDRESS`. Hat das
  Konto die EVM-Adresse schon, meldet sie sich damit an, ohne `accountId`, denn dabei wird nichts hinzugefügt.

  `IP_COUNTRY_NOT_ALLOWED` und `LOGIN_DENIED` gelten für jede Anmeldung, auch ohne `accountId`. Die DFX API schickt sie nur,
  solange ihr Schalter `signInErrorCodes` an ist; ohne Code zeigt die Seite den allgemeinen Text.

- **Nach `SESSION_ACCOUNT_MISMATCH` und `ACCOUNT_MERGED` meldet sich die Wallet wirklich neu an:** Das Token der beendeten
  Sitzung nennt noch immer die eigene Bitcoin-Adresse und ist noch nicht abgelaufen, deshalb merkt sich die Wallet genau
  dieses Token. Die Seite mit der Meldung bleibt stehen, auch mit einer schon gezeigten Überweisung. Erst die nächste Seite,
  die DFX braucht, meldet die Wallet neu an, und zwar ohne die alte Sitzung, wie die Support-Seiten nach einer
  Zusammenführung. Hat inzwischen ein anderer Tab ein anderes DFX-Konto angemeldet, fragt sie vorher wie immer. Gemerkt
  wird das Token nur, bis die App neu geladen wird; danach meldet erst die nächste Ablehnung die Sitzung wieder als
  beendet. Kommt die Ablehnung erst, wenn die Seite schon verlassen ist, bleibt sie ohne Folge: Die jetzt offene Seite
  ändert sich nicht und meldet sich nicht neu an, und erst der nächste EVM-Auftrag trifft wieder auf die Ablehnung.

- **Eine DFX API ohne `canAddLoginAddress`:** Sie kennt `accountId` nicht, behandelt ein ungültiges Token bei
  `POST /v1/auth` wie keine Anmeldung und würde ein zweites Konto anlegen. Dort gilt der eigene Schutz der Wallet: Die
  Sitzung muss noch mindestens eine Minute gelten, und die Wallet prüft sie als letzte Anfrage davor (`GET /v2/user`,
  höchstens zehn Sekunden). Eine Lücke von Sekunden bleibt dabei, etwa wenn das Konto genau dazwischen gesperrt wird. Sie
  schliesst sich erst mit einer DFX API, die das Feld meldet; bis sie überall ausgeliefert ist, bleibt dieser Schutz im
  Code. Mit dem Feld entscheidet die DFX API, und die beiden Fristen halten nichts auf.
- **In beiden Fällen:** Die Sitzung muss mit der eigenen Bitcoin-Adresse der Wallet angemeldet sein. Die Wallet holt den
  Anmeldetext, signiert ihn und liest danach `GET /v2/user`. Sie prüft, dass das neue Token zum selben Konto und zur
  eigenen EVM-Adresse gehört; sonst fragt sie keinen Auftrag an. Ein Auftrag gehört zu der Seite, der Sitzung und der
  Wallet, mit denen er begann: Wird die Seite verlassen oder wechselt eine der beiden anderen, wird nichts mehr signiert,
  hinzugefügt oder angefragt, auch nicht im zweiten Versuch nach einem abgelehnten Token.
- **DFX nimmt das neue Token der EVM-Adresse nicht an (401):** Die Seite zeigt **DFX did not accept the EVM address of
  this wallet for this order. Nothing was ordered. Please try again.** Die Anmeldung der Wallet gilt nur dann als
  abgelaufen, wenn DFX ihre eigene Sitzung bei `GET /v2/user` ablehnt oder diese, bei einer DFX API ohne
  `canAddLoginAddress`, in weniger als einer Minute endet. Scheitert die Anmeldung
  der EVM-Adresse bei **I have transferred**, steht dort, dass diese Bestätigung nicht ausgeführt wurde, statt eines
  unbekannten Ergebnisses.
- **Verkauf:** EVM-Assets erscheinen erst, wenn die Wallet sie auch bezahlen kann (`payments` von `WalletTradeEvm` in
  `passkey-desk.tsx`). Vor dem Signieren vergleicht die Wallet den Auftrag mit dem, was geprüft wurde: Asset, Vertrag,
  Netz, Betrag und eine gültige Einzahlungsadresse, die weder die eigene noch die des Token-Vertrags ist
  (`checkEvmSale` in `wallet-trade-kit/evm-trade.ts`). Passt etwas nicht, wird nichts signiert. Fehlt die Münze des
  Netzes für die Gebühr, steht dort **This sale needs … on … for the network fee, and this wallet does not hold enough
  of it.** Die Prüfung öffnet sich erst, wenn die Wallet das beantwortet hat; kann sie es nicht, steht dort **This wallet
  could not check the network fee for this sale. Please try again.** mit **Try again**. Die Wallet wird bei jedem neuen
  Betrag, sobald die Eingabe ruht, und bei jeder Wahl eines Assets neu gefragt; bis zur Antwort öffnet sich die Prüfung
  nicht. Ihre Antwort hängt noch nicht vom Betrag ab, denn `spendable` von `WalletEvmPayments` nennt ihn nicht. Die Wahl
  von Bitcoin fragt ebenso neu nach dem Guthaben, weil die Seite nur die Antwort zum zuletzt gewählten Asset behält; die
  Prüfung wartet dort nicht darauf. Bietet die Seite nur Bitcoin an, gibt es keine Wahl und damit keine zweite Frage.
  Verglichen wird mit dem eingegebenen Betrag, nicht mit dem Betrag, den der Auftrag nennt. Einen Betrag, den eine Zahl
  nicht genau trägt (`999999999.99999999` würde zu `1000000000`), nimmt das Feld nicht an, auch nicht bei Bitcoin. Rundet
  DFX den Betrag ab, bietet die Seite den gerundeten Betrag an (**Use …**).

Die Aufnahmen von Kamera, Betrag, Prüfung, Abschluss und Empfangen stehen bei 1280×720 und 390×844, dieselben
Schritte zusätzlich bei 390×667 und 390×560.

## Einstellungen und Wiederherstellung

Öffne **Settings** über das Zahnrad auf der Wallet-Karte. Unter **Display** wählst du die Währung für das
angezeigte Guthaben und die Sprache der App. Die jeweils hervorgehobene Schaltfläche zeigt die aktuelle Auswahl und
wird von Screenreadern als gedrückt angesagt. Mit `walletGlassDesign` ist **Display** eine Zeile, die du aufklappst, und
am Ende steht **Glass effect**.
Mit **Off** bleiben die Bedienelemente deckend, mit **On** erscheint der Glaseffekt, sofern das Gerät ihn unterstützt.

![Einstellungen mit Anzeige in CHF und ausgewählter Sprache Englisch](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-settings-display-chromium-linux.png)

Mit `walletGlassDesign` steht oben die Karte **Your account** mit **Unlocked**. Hat die App schon eine eigene
DFX-Sitzung dieser Wallet, zeigt sie auch das **KYC level** oder **Not verified yet**; sie meldet dafür niemanden an und
fragt nichts zusätzlich ab. Darunter stehen die Einträge in diesen Gruppen:

- **Display**: Währung, Sprache und **Glass effect**, in einer Zeile, die du aufklappst.
- **Advanced**: die Zeile **Expert mode** (Schalter `walletExpertMode`). Darunter steht, was gilt: **Off**,
  **On · Mainnet** oder **On · Testnet**. Aufgeklappt zeigt sie die Wahl **Additional features** und, solange sie auf
  **On** steht, **Network**.
- **Wallet and support**: **Manage wallets** (**Add addresses and keys**) und **Contact support**.
- **Security and help**: die Zeilen **Security**, **Export** und **Help**, die du einzeln aufklappst. Unter jeder steht,
  was sie enthält.
- **Danger zone**: eine eigene Karte mit **Block passkey**. Eine Wallet mit E-Mail und Passwort hat sie nicht.

**Display**, **Expert mode**, **Security**, **Export**, **Help** und **Danger zone** sind bei jedem Öffnen der
Einstellungen zu. Ohne `walletGlassDesign` ist **Display** immer offen, und die übrigen sind Gruppen mit eigener Überschrift; **Security** und **Help** sind dann nur mit dem Schalter
`walletSettingsGroups` (Werte je Umgebung in `src/config/features/`) zu, sonst offen. Mit dem
Schalter `walletSupport` (Werte je Umgebung in `src/config/features/`) öffnet **Contact support** (**Write us a ticket**)
die Support-Tickets der Wallet unter `/wallet/support`. Ohne `walletSupport` öffnet dort, nur mit
`walletSettingsGroups`, **Support for your questions** die FAQ von DFX auf docs.dfx.swiss in deiner Sprache, in einem
neuen Tab; ohne beide Schalter gibt es keine Support-Zeile. **Security** zeigt
sich nur, wenn sie einen Eintrag hat, etwa **Change password** einer Passwort-Wallet, **Imported wallets**, **DFX
Ultra** oder **Hardware wallets**.

Unter **Help** lädt **Reload data** Guthaben und Verlauf neu und vergleicht, wenn Lightning an ist, die Spark-Wallet mit
dem Spark-Netzwerk (Abschnitt «Live-Ereignisse und Abgleich mit dem Spark-Netzwerk»). Mit **Check passkey status**
siehst du, wie viele Passkeys zum Konto gehören. Über **Use another passkey** kommst du zurück zur Passkey-Anmeldung.

**Sign out** steht ganz unten in den Einstellungen, ausserhalb jeder Gruppe, und sperrt die Wallet.

Unter **Export** liegt alles, was die Daten deiner Wallet nach aussen bringt: **Recovery words**, **Open in another
app** (**With your 12 words, also without DFX**) und, wenn die Wallet den Geschäftsverlauf zeigt, die beiden CSV-Exporte
für CoinTracking. Ohne `walletGlassDesign` heissen die beiden ersten Zeilen **Export recovery phrase** und **Open your
wallet outside DFX**.

### Wiederherstellungswörter

Öffne **Export** und wähle **Recovery words**. Mit `walletGlassDesign` öffnet sich die Seite dieses Namens
(`/wallet/words`): **These 12 words are the master key to your wallet. Confirm each point.** Hake die fünf Zeilen
einzeln an; der Pfeil einer Zeile (**More about this**) klappt ihre Erklärung auf:

- **Who has them has my Bitcoin**
- **I give them to nobody**
- **I never enter them online**
- **Nobody is watching right now**
- **DFX cannot replace them**

**Show words** ist erst frei, wenn alle fünf angehakt sind und bei einer Wallet mit Passwort das Passwort eingegeben ist.
Eine Wallet ohne Passwort bestätigst du danach mit deinem Passkey. Die Wörter liegen zuerst unter der Abdeckung **Tap to show**. Schreibe sie in ihrer
Reihenfolge auf Papier (**Write the words on paper in this order. No photo, no copy.**). **Check my words** fragt drei
Wörter ab, **Show the words again** und **Back** zeigen sie wieder, **Done** schliesst die Seite. **Back** von der ersten
Ansicht führt zu den Einstellungen oder, wenn du von dort kommst, zu **Block passkey**.

Ohne `walletGlassDesign` öffnet **Export recovery phrase** einen Dialog mit sechs Hinweisen und **Show recovery phrase**.

![Seite Recovery words am Desktop mit den fünf Zeilen vor der Anzeige der Wörter](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-recovery-warnings-chromium-linux.png)

![Seite Recovery words mit den fünf Zeilen auf dem Telefon](../screenshots/baseline/passkey-wallet.spec.ts-passkey-wallet-words-warnings-chromium-linux.png)

### Wallet in einer anderen App öffnen

**Open in another app** (nur mit dem Schalter `walletExit`) öffnet mit `walletGlassDesign` die Seite
`/wallet/other-app`: **Your Bitcoin does not depend on DFX. With your 12 words you can also open your wallet in another
app.** **How it works** nennt drei Schritte:

1. **Have your words ready**. **You can show them here** führt zu den Wörtern.
2. **Enter them in the other app**, etwa in Sparrow, BlueWallet, Electrum oder der Blockstream App, nie auf einer
   Website.
3. **Compare the first address**. Die Seite zeigt sie mit Kopier-Symbol; sie muss in beiden Apps gleich sein.

**Technical details** klappt den Typ der Wallet (Native SegWit, BIP84), den Ableitungspfad und die Passphrase (keine) auf,
**Only view the balance** die öffentlichen Daten für eine Wallet nur zum Ansehen, je mit **Copy** und **Show QR code** (**Master fingerprint** nur
mit **Copy**).
**Open the guide** öffnet die Anleitung in einem neuen Tab. Ein Geheimnis zeigt die Seite nicht. Ohne
`walletGlassDesign` stehen dieselben Angaben im Dialog **Open your wallet outside DFX**.

### Passkey sperren

Klappe **Danger zone** auf und wähle **Block passkey**. Mit `walletGlassDesign` öffnet sich die Seite
`/wallet/block-passkey`, sonst ein Dialog. Lies **This passkey will no longer open the wallet. This cannot be undone.**,
hake **I understand that this cannot be undone.** an und wähle **Block passkey** (im Dialog **Block**). Dafür bestätigst
du ein letztes Mal mit deinem Passkey. Ist es dein letzter, steht darüber ein Hinweis mit **Show recovery words now**.
**Cancel** lässt den Passkey, wie er ist. Danach steht
wieder die Passkey-Anmeldung mit **The DFX Web Wallet was revoked.**
Erscheint eine Fehlermeldung, bleibt sie zusammen mit den Aktionen sichtbar.

![Block passkey mit angehakter Bestätigung und Fehlermeldung](../screenshots/baseline/passkey-wallet.spec.ts-passkey-desk-revoke-active-chromium-linux.png)

### Weitere Wallets verwalten

**Manage wallets** (nur mit dem Schalter `walletManagement`) öffnet mit `walletGlassDesign` die Seite `/wallet/wallets`
mit der Liste **Wallets**. Jede Zeile nennt Name, Art und Guthaben. Eine Zeile öffnet die Wallet; dort kannst du sie
umbenennen oder entfernen.

![Liste der Wallets mit Art und Guthaben](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-wallets-list-chromium-linux.png)

**Add wallet** öffnet **Add a wallet you already have.** Die Kamera startet erst mit **Scan QR code**. **Paste** nimmt den
Text der Zwischenablage, **Enter** öffnet das Eingabefeld, und unter **By kind** wählst du die Art selbst: **Recovery
words** oder **Private key** (voller Zugriff), **Extended public key**, **Descriptor** oder **Addresses** (nur ansehen).

![Add wallet mit Scan QR code, Paste, Enter und der Wahl nach Art](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-wallets-add-chromium-linux.png)

Beim Eingeben erkennt das Gerät die Art, während du tippst, und zeigt **Recognised** mit **Full access** oder
**Watch-only**. **Continue** ist erst frei, wenn der Text erkannt ist. Danach prüfst du die Angaben und fügst die Wallet
hinzu. Schlüssel und Wörter verlassen das Gerät nie unverschlüsselt.

![Eingabe einer Wallet mit dem Feld Words, key or address](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-wallets-add-enter-chromium-linux.png)

### Hardware-Wallets

**Hardware wallets** unter **Security** (nur mit dem Schalter `hardwareWallets`) öffnet `/wallet/hardware`. Wähle unter
**Choose your hardware wallet** Ledger, Trezor oder BitBox02 und folge den Schritten. Kann der Browser ein Gerät nicht
verbinden, steht dort **Not available in this browser**. Die Zeile eines Kontos klappt seine Adresse auf, mit
`walletGlassDesign` ganz in Vierergruppen; **Check the address on the device** zeigt sie auf dem verbundenen Gerät zum
Vergleich, und das Ergebnis steht darunter. **Back** führt zu den Einstellungen, wenn eine Wallet offen ist.

![Wahl der Hardware-Wallet und Konten](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-hardware-open-chromium-linux.png)

![Anleitung für Ledger](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-hardware-guide-ledger-chromium-linux.png)

![Adresse eines Kontos der Hardware-Wallet](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-hardware-receive-chromium-linux.png)

### Passkey-Bestätigung einer Lightning-Zahlung

Meldet wallet-api in seiner Konfiguration `features.transactionPasskeyConfirmation`, verlangt es für jede Zahlung den
Passkey: für Bitcoin mit dem `TransactionConfirmer` des Pakets wie bisher (unverändert), und für Lightning ebenso. Die
App hat dafür keinen eigenen Schalter und keine eigene Einstellung. Ist die Funktion aus, fragt die Wallet nichts, und
die Seite ruft keine Bestätigungsroute auf.

Bei einer Lightning-Zahlung steht auf der Prüfseite **Your passkey is asked when you confirm.** Der Klick auf **Confirm
and send** öffnet die Passkey-Abfrage des Browsers sofort, ohne dass vorher etwas abgewartet wird; die Challenge hat
wallet-api vorher an Ziel, Betrag, Gebühr und Anfragekennung dieser Zahlung gebunden. Währenddessen steht **Confirm
with your passkey…** (Stufe `verifying` des Pakets), danach **Sending…** wallet-api prüft die Antwort und gibt die
Signatur der Zahlung erst danach frei; das Gerät signiert vorher nichts. Gibt die Abfrage nichts her, ist nichts
signiert, und das Paket schliesst die Zahlung bei wallet-api; die Seite zeigt **The passkey was not confirmed** mit
**The passkey was not confirmed. Nothing was sent.**, und **Try again** beginnt dieselbe Zahlung mit derselben
Anfragekennung neu. Lehnt wallet-api die Antwort ab (ein anderer Passkey, eine abgelaufene oder schon verwendete
Challenge), steht **Your passkey could not be verified. Nothing was sent or changed. Please try again with the passkey
of this wallet.** Wurde die Funktion eingeschaltet, während eine Zahlung schon vorbereitet war, schliesst wallet-api
diese Zahlung, ohne dass etwas gesendet wird; die Wallet bereitet sie einmal neu vor und zeigt **Nothing was sent yet.
Confirm this payment with your passkey.** Ein Konto mit E-Mail und Passwort hat keinen Passkey: Es bestätigt eine
Lightning-Zahlung wie eine Bitcoin-Zahlung mit seinem Wallet-Passwort, das das Gerät prüft; ein falsches Passwort wird
mit dem Hinweis noch einmal abgefragt. Ein solches Konto liest nie von einem Passkey: Auf der Prüfseite und hinter der
offenen Passwortabfrage steht **Enter the password of your wallet to confirm this payment.**, und verlangt wallet-api
die Bestätigung neu, steht **Please confirm this payment. Nothing was sent.** Auch die Sätze eines Fehlers, die sonst
den Passkey nennen, liest es in den Worten seiner Passwortbestätigung.

Verlässt **Back** im Kopf eine Lightning-Zahlung, die du schon bestätigt hast, und gibst du einen anderen Code ein, wird
diese frühere Zahlung nicht geschlossen, sondern bis zu ihrem Ende verfolgt (**The earlier payment is on its way.**).
Wie sie endete, zeigt die Ansicht des neuen Codes vor dessen Zahlung mit **Continue** und **Back**, auch wenn sie schon
endete, bevor die Ansicht sie unterwegs sah: **The earlier payment was sent.** mit Betrag und Gebühr, nicht bezahlt mit
dem Grund, noch nicht bekannt oder fehlgeschlagen mit dem Satz des Fehlers. Hat wallet-api sie geschlossen, weil sie
eine neue Bestätigung braucht, startet die Ansicht des anderen Codes sie nie neu und zeigt **The earlier payment was
not sent: it needs a new confirmation. Scan its code again to pay it.** Als gesehen gilt ein solches Ende erst, wenn
du es mit **Continue** oder **Back** verlassen hast.

Hat sich die Gebühr einer Lightning-Zahlung nach deiner Bestätigung erhöht, wird nichts signiert: Es steht **The fee
changed. Nothing was sent. Check the new offer.** mit **Show the new offer**. Ist ein Betrag für eine einzelne
Lightning-Zahlung zu gross, steht **This amount is too large to send in one payment. Enter a smaller amount.**; kann
eine eingehende Zahlung noch nicht gutgeschrieben werden, steht auf der Startseite unter den Vermögenswerten und auf
**Receive** unter der Zeile **Lightning (Spark)**, wo sie dort steht: **An incoming payment is too large to be added to
your balance right now.**, oder, solange wallet-api dem Gerät die Daten der Leaves noch nicht übergeben konnte (`claim-sign-context`), **An incoming payment could not be added to your balance yet. It is added
with a later update.** Lehnt das Gerät ab, was es signieren soll, weil es die Anfrage nicht selbst nachbauen oder
lesen kann, steht **Your wallet could not check what it was asked to sign. Nothing was signed. Please try again.**;
ohne deine gültige Bestätigung des Angebots **This payment is not confirmed by you. Nothing was sent. Please try again.**; und
für eine Lightning-Empfangsanfrage, die nicht die eigene der Wallet ist, **This payment request is not your wallet's
own. Do not use it. Please create a new one.**

### Empfehlungen

Mit dem Schalter `walletReferral` (Werte je Umgebung in `src/config/features/`) steht direkt unter der Passkey-Kachel
(mit `walletGlassDesign` unter der Karte des Kontos), vor **Display** und ohne Gruppentitel, die Zeile **Recommendations** mit **Referral link and invitations**, für
Passkey-, Passwort- und E-Mail-Konten gleich. Sie öffnet die Wallet-Seite `/wallet/referral`, das Empfehlungssystem der
Kontoseite `/account` in der Wallet: dieselben Felder, Wörter, Links und Anfragen an die DFX API. Die Seite meldet sich
wie Kaufen und Verkaufen mit der eigenen DFX-Anmeldung der Wallet an (bei der DFX-Sitzung eines anderen Kontos fragt
sie zuerst) und zeigt ihre Daten erst, wenn die DFX-Sitzung zur offenen Wallet gehört. Anders als Kaufen und Verkaufen
bewegt sie keine Coins: Sie meldet sich mit dem Schalter `walletExpertMode` auf Mainnet und Testnet gleich an, auch
während der Modus gelesen wird und auf der Testkette einer gehosteten Umgebung.

Oben steht **Referral** mit dem Ref-Code und Kopieren des Referral-Links, der Provision und den aufklappbaren
Statistiken, dann die ausstehenden Anfragen mit **Confirm** und **Reject**, dann der Knopf **Create Invitation** und
darunter **Your Invitations** mit dem Status jeder Einladung als Farbfeld; eine Einladung klappt mit E-Mail, Code, Link
und Ablaufdatum auf. Der Knopf steht über den Einladungen, damit er auch bei vielen Einladungen ohne Scrollen erreichbar
bleibt. **Create Invitation** öffnet mit `walletGlassDesign` eine eigene Seite mit **Back** oben und dem Hauptknopf unten,
sonst ein Fenster, mit der Frage **Who would you like to invite?** und den Feldern **Name**
und **Email (optional)** (ohne `walletGlassDesign` heisst es **Email**); der Knopf ist erst frei, wenn die Angaben
gültig sind. Einen Abbrechen-Knopf gibt es nicht. Das Fenster
schliesst mit dem X, mit Escape oder einem Tipp daneben, ausser während die Einladung erstellt
wird: dann bleibt es offen, damit eine Ablehnung darin erscheint. Eine Ablehnung der DFX API steht bei den Feldern,
bei einem «Confirm» oder «Reject» bei der Anfrage: eine bekannte übersetzt, jede andere so, wie die DFX API sie sendet.
Nach einer neuen Einladung steht sie in der Liste, und der Fokus liegt wieder auf dem Knopf. Hat das
Konto noch keinen Ref-Code und KYC-Stufe 50 nicht erreicht, steht nur der Hinweis, dass Einladungen und Referral-Link
nach der Verifizierung kommen. Lädt etwas nicht, steht **DFX could not be reached** mit **Try again**. **Back** führt
mit `walletGlassDesign` zu den Einstellungen zurück, sonst zur Wallet, wie bei DFX Ultra. Auf dem Telefon hält die Titelleiste in jedem Zustand der Seite Abstand zum
oberen Rand, wie die Banküberweisung beim Kauf. Die Seite speichert nichts auf dem Gerät.

![Empfehlungen in der Wallet auf dem Telefon](../screenshots/baseline/passkey-wallet-states.spec.ts-passkey-referral-page-chromium-linux.png)

### Support-Tickets

Mit dem Schalter `walletSupport` (Werte je Umgebung in `src/config/features/`) öffnet **Contact support** in den
Einstellungen (Bild `passkey-support-settings`) die Support-Tickets des DFX-Kontos der Wallet, auf drei
Seiten der Wallet. Ohne den Schalter gibt es die drei Seiten nicht (sie antworten wie ein unbekannter Pfad), und mit
`walletSettingsGroups` steht an ihrer Stelle wieder die FAQ-Zeile (Bild `passkey-support-off-settings`). Jede
Support-Seite meldet sich beim Öffnen wie Kaufen und Verkaufen mit der eigenen DFX-Anmeldung der Wallet an: solange
steht **Connecting to your DFX account…** (Bild `passkey-support-connecting`), scheitert sie, **DFX could not be
reached** mit **Try again** (Bild `passkey-support-dfx-error`), und über der DFX-Sitzung eines anderen Kontos fragt sie
zuerst (**Switch your DFX login?**; **Cancel** führt zur Wallet). Kennt DFX die Wallet noch nicht und erlaubt die DFX API
dem angemeldeten Konto eine weitere Anmeldeadresse, wählt der Kunde dort stattdessen das Konto (**Which DFX account
should this wallet use?** mit **Add to this account** und **Open a separate account**, Bild `passkey-account-choice`);
das gilt für jede DFX-Anmeldung der Wallet ausser bei einem Einladungslink und der Erneuerung nach einer
Kontozusammenführung. Nimmt das gewählte Konto die Wallet nicht auf, nennt sie den Grund, und ein eigenes Konto eröffnet
erst ein Klick auf **Open a separate account** (Bild `login-passkey-separate-account`). Die Seiten speichern nichts auf dem Gerät; welches
Ticket der Chat zeigt, hält nur der Speicher der Seite. Lädt der Code der Support-Seiten nicht (etwa bei einer
unterbrochenen Verbindung), steht in der Seite der Wallet, deren Titel und **Back** bleiben, **The support could not be
loaded.** mit **Try again**, das den Code erneut lädt. Für diesen Zustand gibt es kein Bild (eine erklärte Abweichung),
ebenso nicht (erklärte Abweichungen) für den Ladekreis, solange der Code der Support-Seiten lädt; die Seite eines neuen
Tickets, solange sie das Konto liest; ihr Hinweis **This account cannot get an e-mail address, so no ticket can be sent
from here.**; **That did not work. Please try again.** in den Schritten der E-Mail-Adresse und
diese Schritte, solange die Adresse gespeichert oder die Zusammenführungs-Mail geprüft wird; und im Chat eine gewählte
Datei in der Eingabezeile, eine abgelehnte Datei, einen Anhang beim Laden, nach **Download failed** und geladen, eine
Nachricht auf dem Weg, die Eingabezeile, solange die Datei einer Nachricht gelesen wird, sowie **That did not work. Your
message is still here, please try again.** nach einer Datei, die sich nicht lesen ließ; die Eingabezeile des Chats mit
getipptem Text (**Send** aktiv); ein geschlossenes Ticket, das eine Nachricht des Kunden wieder geöffnet hat (das
Abzeichen wird **Open**, der Hinweis des geschlossenen Tickets geht); jede Support-Seite ab 640 px Breite (die
zentrierte Spalte von 560 px von `main.passkey-support-main`); **Open your DFX Web Wallet first.** auf einer
Support-Seite; und die Einstellungen ohne `walletSettingsGroups` mit der Zeile **Contact support**. Geht der Browser offline (mit `walletOfflineView`), bleibt eine Support-Seite, die gerade
ihr **Back** hält, statt der Offline-Ansicht stehen und zeigt ihr Ergebnis, bis sie verlassen wird; eine Support-Seite,
die nichts hält, macht der Offline-Ansicht Platz.

- **Liste (`/wallet/support`):** oben **Create ticket** und **Frequently asked questions** (die FAQ von DFX auf
  docs.dfx.swiss in deiner Sprache, in einem neuen Tab), darunter **Your tickets**, das neueste zuerst, mit Art,
  Erstelldatum und **Open** oder **Completed** (auch ein abgebrochenes Ticket zeigt **Completed**; Bilder
  `passkey-support-list` auf 390×844 und `passkey-support-list-small` auf 320×568). Die Liste wird bei jedem Besuch
  gelesen: während sie lädt, stehen ruhige Platzhalter (Bild `passkey-support-loading`), ohne Tickets
  **No tickets yet. …** (Bild `passkey-support-empty`), und lädt sie nicht, **Your tickets could not be loaded.** mit
  **Try again** (Bild `passkey-support-load-error`). **Back** öffnet die Einstellungen wieder, wenn die Liste aus ihnen
  geöffnet wurde, sonst führt es zur Wallet.
- **Neues Ticket (`/wallet/support/new`):** Die Seite liest beim Öffnen das Konto und seine Tickets nebeneinander.
  Lädt das Konto nicht, steht **Your account could not be loaded.** mit **Try again** (Bild
  `passkey-support-account-error`). Was folgt, entscheidet die DFX API in derselben Antwort des Kontos
  (`capabilities.createSupportTicket` und `capabilities.canEditMail`), nicht die Seite: nimmt sie ein Ticket an, steht
  das Formular; fehlt ihr dafür die E-Mail-Adresse, fragt die Seite zuerst danach, denn die Antwort des Supports kommt
  per Mail; darf das Konto keine Adresse setzen, steht statt der Schritte **This account cannot get an e-mail address,
  so no ticket can be sent from here.**; jede andere Antwort gilt als nicht geladenes Konto. Der Schritt der Adresse: das
  Feld **E-mail address** (Bild `passkey-support-mail`), eine ungültige Adresse
  (Bild `passkey-support-mail-invalid`), die Prüfung **Is this email address correct?** mit **Change** und **Confirm**
  (Bild `passkey-support-mail-check`); gehört die Adresse einem anderen DFX-Konto, der Schritt **Confirm e-mail** mit der
  Zusammenführungs-Mail und **I have confirmed** (Bild `passkey-support-mail-merge`), vor der Bestätigung **Your e-mail
  address is not confirmed yet. …** (Bild `passkey-support-mail-unconfirmed`), und kann die DFX API die Konten nicht
  zusammenführen, **This address belongs to another DFX account. Please use another address.** (Bild
  `passkey-support-mail-taken`). Innerhalb von etwa 10 s nach der Bestätigung der Zusammenführung gibt die DFX API
  (ihr Cache der Anmeldung) **I have confirmed** noch die Sitzung des zusammengeführten Kontos: die Wallet sperrt
  dann, und nach dem Passkey folgt das Formular. **Back** führt vom Adressfeld zur Liste und von jedem späteren Schritt zum Schritt
  davor. Danach das Formular: die Art (**Generic issue**, **Bug report**, **KYC issue**) als eine Auswahl, **Your
  message** (höchstens 4000 Zeichen) mit dem Hinweis, nie die 12 Wörter zu schreiben, und **Attach file** für ein PDF,
  JPG oder PNG (Bilder `passkey-support-new`, `passkey-support-new-small` und ausgefüllt `passkey-support-filled`). Hat
  das Konto ein Ticket derselben Art ohne Transaktion, sagt die Seite, dass die Nachricht dazukommt (Bild
  `passkey-support-join`); eine andere Datei lehnt sie ab (Bild `passkey-support-file-type`). Während das Ticket
  gesendet wird, warten Knopf, Formular und **Back** (Bild `passkey-support-sending-small`); scheitert es, bleiben Text
  und Datei mit **That did not work. Your message is still here, please try again.** (Bild
  `passkey-support-send-error`).
- **Chat (`/wallet/support/ticket`):** der Chat des gewählten Tickets, im Titel nach seiner Art benannt, mit **Open**
  oder **Completed**. Gleich nach dem Senden sagt er, dass die Nachricht angekommen ist und an welche Adresse die Antwort
  geht (Bild `passkey-support-sent`); sonst zeigt er das Gespräch nach Tagen, mit **Support** über den Antworten und den
  Anhängen zum Laden (Bilder `passkey-support-chat` und `passkey-support-chat-small`). Ein geschlossenes Ticket sagt,
  dass es mit der nächsten Nachricht wieder aufgeht (Bild `passkey-support-closed`); eine Nachricht, die die DFX API
  ablehnt, steht als **Not sent** mit **Try again** (Bild `passkey-support-not-sent`). Während die Datei einer Nachricht
  gelesen wird, warten Eingabefeld, **Attach file** und **Send**; lässt sie sich nicht mehr lesen, bleiben Text und Datei
  mit **That did not work. Your message is still here, please try again.**. Während das Ticket lädt, stehen
  Platzhalter (Bild `passkey-support-chat-loading`), lädt es nicht, **The ticket could not be loaded.** mit **Try
  again** (Bild `passkey-support-chat-error`). Nach dem Neuladen der Seite kennt die Wallet das Ticket nicht mehr, und
  die Liste tritt an seine Stelle. **Back** führt zur Liste.

![Support-Tickets in der Wallet auf dem Telefon](../screenshots/baseline/passkey-wallet-support.spec.ts-passkey-support-list-chromium-linux.png)

## Expertenmodus: Mainnet und Testnet

Mit dem Schalter `walletExpertMode` (Wert je Umgebung in `src/config/features/`) zeigt **Settings** unter **Advanced**
die Zeile **Expert mode** (deutsch **Expertenmodus**), die sich aufklappen lässt. Unter ihrem Titel steht, was gilt:
**Off**, **On · Mainnet** oder **On · Testnet**; solange der Modus geladen wird oder nicht geladen werden konnte, steht
das dort. Aufgeklappt zeigt sie zuerst **Additional features** mit **Off** und **On** (**For experienced users**).
Nur solange der Expertenmodus an ist, folgen seine Funktionen, jede als eigener Block mit Name, Wahl und einer kurzen
Zeile: **Network** mit **Mainnet** (**Real bitcoin**) und **Testnet** (**Test coins have no value**). Ausgeschaltet sind
sie auch mit der Tastatur nicht erreichbar. Ohne `walletGlassDesign` steht **Expert mode** unter **Display** als Wahl
mit **Off** und **On**, darunter **Network**. Ohne Expertenmodus wählt das Konto Mainnet; wer ihn
ausschaltet, wählt wieder Mainnet, und die Netzwahl verschwindet. Gezeigt wird der gewählte Modus, ausser wallet-api
bietet nur im anderen Modus Netze an (unten, «Welche Netze angeboten werden»).

- **Gespeichert beim Konto, nicht auf dem Gerät:** Beides liest die Wallet mit `GET /v1/wallet/settings` und speichert
  es mit `POST /v1/wallet/settings` (Felder `expertMode` und `networkMode`, DFXswiss/wallet-api#232). Jede Wahl schickt
  nur das eine geänderte Feld, nie die ganzen Einstellungen, damit die Währung und eine gleichzeitige Änderung erhalten
  bleiben. Eine Wahl gilt erst als getroffen, wenn wallet-api sie gespeichert hat; bis dahin warten die Schaltflächen.
  Nach dem Neuladen und auf einem anderen Gerät liest die Wallet den Modus erneut. Antwortet wallet-api ohne das Feld
  `expertMode` (ein älteres wallet-api vor #232, das nur die Währung kennt und ein Speichern ohne Währung mit 400
  `CurrencyInvalid` ablehnt), mit 403 `WalletFeatureDisabled` (Schalter `walletSettings` aus) oder 404 (kein
  Einstellungsweg), oder speichert es die Felder nicht, bleibt der Expertenmodus aus und die Einstellungen erklären
  den Grund. Bei `NetworkModeRequiresExpertMode` zeigt die Wallet an, dass der Expertenmodus ausgeschaltet wurde.
  Bei 429 `WalletSettingsRateLimited` bittet sie um eine Minute Geduld. Bei anderen Lesefehlern liest **Try again**
  nur den Modus erneut und behält die gewählte Währung bei. In allen Fällen bleibt Mainnet die Vorgabe, soweit
  dort Netze verfügbar sind. Während die Wallet den Modus lädt, zeigt sie noch keine Daten eines Netzes.
- **Netze je Modus:** Mainnet kann **Bitcoin Onchain**, **Spark** und **Lightning** (die Lightning-Adresse der Wallet)
  enthalten, Testnet **Bitcoin Testnet (Mutinynet)** und **Waystone**, je als gleichwertige Wahl in dieser Reihenfolge;
  welche davon angeboten werden, sagt wallet-api (nächster Punkt). Was eine Umgebung nicht anbieten kann, zeigt denselben Zustand **… is not
  available for this wallet right now.**, nie ein anderes Netz an seiner Stelle. Mit `walletGlassDesign` heissen die drei
  Netze von Mainnet in der Wahl auf Receive **On-Chain**, **Spark** und **Lightning**, das erste ist gleich geöffnet, und
  Spark und Lightning zeigen nur ihre Adresse. Ohne diesen Schalter zeigen **Spark** und **Lightning** auf Receive den Lightning-Empfang von
  wallet-api (Abschnitt Lightning (Spark) empfangen) über die eine Spark-Sitzung, die beide Netze bedient: eine
  **Lightning invoice** nur, wo wallet-api das Netz `Lightning` anbietet, die **Spark address** nur, wo es `Spark`
  anbietet; bietet es nur eines davon an, zeigt die Seite diese eine Art ohne Wahl (die Spark-Adresse wird dann gleich
  angefragt), und ohne `Spark` bietet die Seite von Lightning die Rechnung neben der Lightning-Adresse an. Das Gerät
  leitet keine Spark-Adresse aus dem Schlüsselbund ab: sie kommt aus der Empfangsantwort von wallet-api. Regtest gibt
  es nur in Builds, die nie
  ausgeliefert werden (lokale Entwicklung und Jest `loc`, die Test-Builds `test`), dort mit seinem Namen **Bitcoin
  Regtest**; eine Testkette eines ausgelieferten Builds erscheint nie unter dem Namen von Mainnet, auch nicht auf der
  Startseite: dort steht dann nur, dass Bitcoin Onchain nicht verfügbar ist, ohne Summe, Diagramm, Anlagen und Verlauf. Seit
  den DFX-Paketen mit Mutinynet (DFXswiss/packages#393) nutzt Bitcoin Onchain auf DEV, STG und PRD die Bitcoin-Hauptkette.
  **Bitcoin Testnet (Mutinynet)** ist derselbe Seed auf
  Mutinynet (ein Schwester-Schlüsselbund, den das Sperren der Wallet mitlöscht): die Wallet meldet seine
  Bitcoin-Adressen bei wallet-api an und liest das Konto auf `BitcoinMutinynet`. Bietet wallet-api Mutinynet nicht an
  (404 `EsploraNotConfigured`, 403 `WalletFamilyDisabled`) oder ist die Wallet gesperrt, ist es nicht verfügbar.
- **Welche Netze angeboten werden, entscheidet allein wallet-api:** `GET /v1/wallet/config` nennt in `networks` jedes
  Netz der Registry mit seinem Bezeichner (`Bitcoin`, `BitcoinMutinynet`, `BitcoinTestnet4`, `BitcoinRegtest`, `Spark`,
  `Lightning`, `Ethereum`, `BinanceSmartChain`, `Polygon`, `Arbitrum`, `Optimism`, `Base`, `Waystone`) und seinem
  wirksamen Zustand; die App liest ihn nur mit den Prüfungen von
  `@dfx.swiss/core` (`walletNetworkAvailability`, `isWalletNetworkEnabled`, DFXswiss/packages#398), und
  `@dfx.swiss/wallet` meldet bei wallet-api Adressen nur für die Netze an, deren Eintrag `true` ist, sobald die Antwort
  `networks` enthält; ohne Tabelle (eine wallet-api vor DFXswiss/wallet-api#233) meldet das Paket wie zuvor nach
  `families` an, und die App bietet trotzdem kein Netz an. Die App hat dafür keinen Schalter, keine Liste und keinen Vorgabewert: ein fehlender, ungültiger, unbekannter oder falscher Eintrag gibt
  keinen Zugang, und eine wallet-api ohne `networks` bietet kein Netz an. Bitcoin Onchain gilt mit dem Eintrag der Kette,
  auf der die Sitzung läuft (`Bitcoin`, auf einer Regtest-Sitzung `BitcoinRegtest`), Spark und Lightning je mit ihrem
  eigenen Eintrag, die EVM-Adresse mit `Ethereum` (Receive nennt dazu jedes EVM-Netz, dessen Eintrag `true` ist), Waystone mit `Waystone` (zusätzlich zu `waystoneRegtest` und dem
  DEV-Host). `families` und `features` behalten ihre Bedeutung: ein Netz braucht seinen Eintrag zusätzlich. Ein Netz,
  das nicht angeboten wird, hat keine Wahl, keine Zeile, kein Guthaben, keinen Verlauf, kein Linkziel und keine Anfrage
  (kein Konto von Bitcoin beim Start und bei jedem Neuladen, kein Mutinynet-Konto, kein Waystone-Konto, keine
  Transaktionsseite). Bleibt einem Modus genau ein Netz, zeigt Receive keine Wahl, sondern gleich dessen gewöhnliche
  Ansicht (Send zeigt nie eine Wahl, siehe unten); ohne Netz sagen beide **No network is available for this wallet right now.** Bietet nur der
  andere Modus Netze an, zeigt die Wallet diesen, auch einem Konto ohne Expertenmodus; der gespeicherte Modus des
  Kontos bleibt dabei unverändert, und bieten beide Modi Netze an, gilt er. Ein Link (`?network=`, die
  Bitcoin-Adressseiten) auf ein Netz, das nicht angeboten wird, sagt, dass es nicht verfügbar ist, und öffnet nie ein
  anderes Netz an seiner Stelle. Der Schalter `walletExpertMode` entscheidet nur, ob das Konto in den Einstellungen
  einen Modus wählen kann: auch ohne ihn zeigt die Wallet ein einziges angebotenes Netz sofort und ohne Wahl (etwa nur
  Waystone, nur Lightning ohne Spark), und Receive und Send sind die Netzseiten, sobald wallet-api dem gezeigten Modus
  höchstens ein Netz lässt oder Testnet zeigt; Receive ist es mit `walletGlassDesign` oder mit der EVM-Adresse auch bei
  mehreren Netzen. Wird Bitcoin Onchain nicht (mehr) angeboten, auch bei einem Neuladen
  oder einem Live-Ereignis, verschwinden das Bitcoin-Konto, seine Zahlungen, sein Saldo-Diagramm und der Verlauf; die
  Seiten für Kaufen und Verkaufen mit der Bank sagen, dass Bitcoin Onchain nicht verfügbar ist. Summe und Diagramm des
  Portfolios bleiben, wie wallet-api sie für seine wirksamen Netze antwortet (DFXswiss/wallet-api#233: nur deren
  Bestände und ihre Summe, keine Punkte des Diagramms, solange ein Bestand zurückgehalten wird), und die Anlagenliste
  zeigt die Vermögenswerte dieser Antwort; ist im Modus kein Netz angeboten, fehlt sie ganz. Schlägt das Lesen von `GET /v1/wallet/config` fehl, öffnen Receive, Send und
  die Seiten für Kaufen und Verkaufen kein Netz, sondern sagen **This wallet could not be loaded. Please try again.** mit
  **Try again**, das die Daten der Wallet neu lädt wie «Reload data». Schlägt es erst bei einem späteren Lesen fehl, ist
  allein EVM bis zur nächsten Antwort aus (Abschnitt zu Receive oben). Lehnt wallet-api eine Anfrage an ein abgeschaltetes
  Netz mit 403 `WalletNetworkDisabled` ab (etwa, weil es nach der letzten Antwort abgeschaltet wurde), gilt das Netz als
  nicht verfügbar, wie bei `WalletFamilyDisabled`: Mutinynet und die Lightning-Adresse zeigen den Zustand «nicht
  verfügbar», jede andere Anfrage den Text, dass es nicht verfügbar ist.
- **Ein Hinweis auf Testnet:** Auf jedem Bildschirm des Modus Testnet (Startseite, Receive, Send) steht einmal
  **Testnet: test coins have no value and cannot be exchanged for money.** Bietet wallet-api Waystone an, sagt derselbe
  Hinweis auch **The rules of Waystone are drafts and not active Bitcoin consensus.** Mit `walletGlassDesign` steht auf der
  Startseite statt des ganzen Hinweises die kurze Marke **Testnet · coins without value** unter der Karte. Kein Netz hat
  einen Hinweis oder eine Kennzeichnung eigener Art.
- **Ein Empfangsweg für alle fünf Netze:** **Receive** öffnet die Wahl der angebotenen Netze des Modus (bei einem
  einzigen Netz gleich dessen Ansicht, ohne Wahl), danach dieselbe Ansicht für
  jedes Netz außer Spark (dessen Lightning-Empfang von wallet-api, oben): der Name des Netzes, der QR-Code genau des Textes, den
  **Copy** und **Share** weitergeben (bei einer Lightning-Adresse stattdessen der https-Zahlungslink ihrer LNURL,
  `https://<App-Host>/pl?lightning=LNURL1…`, während Text, Copy und Share die Adresse selbst behalten), dieser Text
  (eine Adresse mit `walletGlassDesign` gekürzt und nach einem Tipp ganz in Vierergruppen, eine Lightning-Adresse am
  Stück), Copy, Share und der Weg zurück oben links. Ein
  Lightning-Wallet liest aus diesem Link den Parameter `lightning`; eine gewöhnliche Handykamera öffnet die Seite `/pl`,
  die dann die Adresse `name@domain` zeigt, mit **Open in a Lightning wallet** (die URI `lightning:` der LNURL),
  **Copy address** und dem Satz, die Adresse in einem Lightning-Wallet zu öffnen oder einzufügen, wo der Betrag
  eingegeben wird. Das gilt nur, wenn die LNURL genau `https://<Adress-Domain>/.well-known/lnurlp/<Name>` ergibt: https,
  genau die Lightning-Adress-Domain dieses Builds (`LIGHTNING_ADDRESS_DOMAINS` von `@dfx.swiss/wallet` für die
  Umgebung des Seiten-Hosts, dieselbe Quelle wie Receive; `dfx.swiss` auf PRD, `dev.dfx.swiss` auf DEV), ohne Port,
  Zugangsdaten, Query oder Fragment, und ein Name aus 16 Hex-Zeichen wie bei einer registrierten Adresse. Die Seite
  fragt die Adress-Domain nichts, prüft nicht, ob die Adresse existiert, lädt keinen Zahlungslink und schreibt nichts in
  den Sitzungsspeicher der Zahlungslinks; ein dort gespeicherter älterer Zahlungslink erscheint nicht an ihrer Stelle.
  Jeder andere fremde oder fehlerhafte Link und jeder solche Link auf einem Build ohne Adress-Domain (STG, lokal) endet
  wie bisher in «Invalid payment link», ohne geladen zu werden (`isDfxPaymentUrl` bleibt unverändert). Betrag,
  Rechnung und Bezahlen aus der DFX Web Wallet gibt es auf dieser Seite nicht. Laden, Nicht verfügbar und Fehler mit **Try again** sehen für jedes Netz
  gleich aus. Mainnet bietet zusätzlich den Kauf per Bank (**Buy** auf der Auswahlseite, ohne `walletGlassDesign` die Kachel
  **Bank purchase**), wo wallet-api Bitcoin Onchain anbietet (nicht auf einer
  Testkette eines ausgelieferten Builds), Testnet nicht. Ein Link mit `?network=` wählt das Netz gleich,
  aber nur, wenn wallet-api es im gezeigten Modus anbietet; sonst sagt die Seite, dass es nicht verfügbar ist. **Send**
  zeigt keine Wahl der Netze, sondern das Netz, das im Modus sendet: auf Mainnet Bitcoin Onchain mit seinem Sendefenster (bietet
  wallet-api Bitcoin Onchain nicht an, steht **Bitcoin Onchain is not available for this wallet right now.**), das auch eine Lightning-Rechnung, einen Zahlungscode oder eine Spark-Adresse annimmt und über die
  Spark-Sitzung bezahlt, solange wallet-api die Familie `spark` und das Netz des Ziels anbietet (eine Spark-Adresse
  braucht `Spark`, eine Rechnung, LNURL oder Lightning-Adresse `Lightning`; sonst sagt die Seite, dass dieses Netz
  nicht verfügbar ist, und bezahlt nichts); auf Testnet zeigt Waystone seine Schritte auf der Seite selbst, mit
  derselben Prüfung und demselben Ergebnis wie Bitcoin. Ein Link zu einem Netz, das wallet-api im Modus nicht anbietet,
  sagt, dass es nicht verfügbar ist; ein Link zu einem angebotenen Netz öffnet dasselbe Feld.
- **Kein Mischen der Modi:** Die Startseite zeigt auf Testnet dieselbe Anlagenliste und denselben Verlauf wie Mainnet,
  mit einer Zeile je Testmünze, wie wallet-api sie in `holdings` summiert (heute **Test Bitcoin**; die Netze und ihre
  Adressen stehen nur in der aufgeklappten Zeile), darunter je angebotenem Testnetz, Bitcoin Testnet (Mutinynet) und
  Waystone, einen Hinweis ohne Betrag, solange es nicht verfügbar ist oder sein Lesen fehlschlug (dann mit **Try
  again**), und einen Hinweis auf Testnet; keine Summe, kein Diagramm, keine Anlagen von Mainnet, keine Bankguthaben und
  keinen Mainnet-Verlauf; offline
  zeigt sie auf Testnet nicht die gespeicherte Mainnet-Ansicht. Receive und Send entstehen für jeden Modus und jede
  Sitzung neu, eine späte Antwort nach einem Wechsel wird verworfen, und während eine Zahlung gesendet wird, lässt sich
  der Modus nicht ändern. Kaufen und Verkaufen mit der Bank (`/wallet/buy`, `/wallet/sell`) gehören zu Mainnet: auf
  Testnet sagt die Seite das und meldet sich bei DFX nicht an. Eine Transaktionsseite (`/wallet/tx/…`) zeigt eine
  Transaktion von Mainnet nur auf Mainnet; auf Testnet führt sie zur Startseite, und ein direkter Link liest den Modus
  zuerst. Die Startseite zeigt Receive und Send für jedes Netz, mit `walletGlassDesign` auch Scan.

Ist der Schalter aus, gibt es keine Wahl in den Einstellungen. Bietet wallet-api auf Mainnet mehrere Netze an, zeigt
die Empfangsseite ohne `walletGlassDesign` und ohne EVM-Adresse die verfügbaren Familien, sonst die Wahl der Netze. Bietet wallet-api nur Testnet an, öffnet die Wallet Testnet.
Auf Receive entscheidet die Anzahl der dort aktiven Netze über die Anzeige: bei mehreren gibt es eine Auswahl, bei
einem öffnet sich dieses Netz direkt, bei keinem erscheint ein Hinweis auf die fehlende Verfügbarkeit. Send zeigt keine
Auswahl, sondern das Netz, das im Modus sendet (Mainnet Bitcoin Onchain, Testnet Waystone), oder den Hinweis, dass es
nicht verfügbar ist; ohne aktives Netz denselben Hinweis wie Receive. Ohne Expertenmodus und ohne Link, wo wallet-api
auf Mainnet mehrere Netze, aber nicht Bitcoin Onchain anbietet, zeigt Send wie bisher **Sending is not available for
this wallet yet.**
`window.__dfxWalletExpertModeOff` schaltet den Schalter zur Laufzeit aus, nie ein, und wird nur in einem
Entwicklungs-Build und einem Build des Test-Schaltersatzes (`test.json`) gelesen: Die Specs des visuellen Gates zeigen
die Wallet so wie ein Build mit dem Schalter aus (`e2e/visual/fixtures.ts`), `e2e/passkey-expert-mode.spec.ts` hebt das
auf und zeigt den Expertenmodus.

## Abbildungen

Die Screenshots sind Browseraufnahmen aus dem Testaufbau. In der [Passkey-Screenshotgruppe](../?group=passkey-wallet)
findest du auch die Desktop-Ansicht und die Varianten mit geöffneten Dialogen.
