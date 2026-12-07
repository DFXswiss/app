# DFX Services Handbook

Statische, deutschsprachige Übersichtsseite aller committeten Screenshot-Baselines,
Design-Tokens und Markdown-Dokumentation dieses Repos. Ausgeliefert von nginx in einem
Docker-Image hinter Basic Auth unter [handbook-app.dfx.swiss](https://handbook-app.dfx.swiss).
Der Host liegt bewusst nicht unter `app.dfx.swiss`: Code auf einer Subdomain der PRD-Passkey-RP-ID
könnte den PRD-Passkey anfordern (siehe `CONTRIBUTING.md`, Abschnitt Staging).

## Wie es funktioniert

Das Assembly-Script `scripts/handbook/build.js` **findet** die meisten Artefakte selbst
(echte Discovery für Screenshots A/B, SVG-Teil von D und Docs E). Die Einzeldatei
`public/logo.png` ist bewusst kuratiert — `public/` enthält viele unzusammenhängende
Statik-Dateien, die nicht ins Handbook gehören:

| Quelle | Pfad                                                                                                                                                                                                       | Inhalt                                                                       |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A      | `e2e/screenshots/baseline/*.png`                                                                                                                                                                           | Playwright Visual-Baselines (flach)                                          |
| B      | `e2e/screenshots/*.png`                                                                                                                                                                                    | Top-Level-Screenshots (nicht rekursiv; `baseline/` und `debug/` ausgenommen) |
| C      | `tailwind.config.js`                                                                                                                                                                                       | Farben und Schriftgrössen                                                    |
| D      | `src/static/assets/*.svg` (Verzeichnis-Scan) plus `public/logo.png` (kuratiert, einzelne Datei)                                                                                                            | Logos                                                                        |
| E      | rekursiver Scan aller `*.md` ab Repo-Root, mit Ausschlussliste (`node_modules`, `.git`, `_handbook-deps`, `build`, `dist`, `coverage`, `e2e`, `docs/handbook`, sowie jedes mit `.` beginnende Verzeichnis) | Markdown-Doku (mit `marked` gerendert, danach strikt sanitisiert)            |

Ausgabe pro Build:

```
<out>/
  index.html
  manifest.json
  screenshots/…
  docs/…
  assets/…
    handbook.js
```

Guards (Build bricht ab bei Verletzung):

- **Floor:** mindestens `MIN_SCREENSHOTS` (170) PNGs
- **Floor:** mindestens `MIN_DOCS` (4) Markdown-Dokumente (nach Ausschlussregeln)
- **PNG-Integrität:** Magic-Bytes `\x89PNG…` und Grösse > 1000 Bytes
- **HTML-Integrität:** jedes Artefakt im Manifest muss im Ausgabeverzeichnis liegen; zusätzlich
  werden Handbook-eigene `src`-/`href`-Referenzen in der `index.html` und jeder gerenderten
  Markdown-Seite geprüft und müssen auf eine vorhandene Ausgabedatei auflösen
- **Markdown-Sicherheit:** `sanitize-html@2.18.1` entfernt Roh-HTML ausserhalb der engen
  Markdown-Tag-/Attributliste sowie Event-Attribute, protokoll-relative URLs und nicht erlaubte
  Protokolle. Links erlauben relativ/Fragment sowie `http`, `https`, `mailto`; Bilder erlauben
  relativ sowie `http`, `https`. `data:`, `javascript:` und `vbscript:` sind nicht erlaubt.
- **Script-Integrität:** die vertrauenswürdige Deep-Link-/UI-Logik wird als
  `assets/handbook.js` erzeugt und im Manifest geführt. Die nginx-CSP erlaubt in `script-src`
  nur `'self'` und kein Inline-JavaScript; das absichtlich inline generierte CSS bleibt erlaubt.

Überschreitung der Mindestzahl ist **kein** Fehler — neue Baselines landen automatisch.

Metadaten in `scripts/handbook/metadata.json` sind **nur Anreicherung** (deutsche Titel/
Beschreibungen pro Screenshot-Gruppe; optional Titel-Overrides für Docs unter dem
Schlüssel `docs`, pro repo-relativem Markdown-Pfad). Für den Build sind fehlende Einträge
kein Fehler; verwaiste Einträge erzeugen nur eine Warnung auf stderr.

Die Vollständigkeit prüft `node scripts/handbook/metadata-check.js` im Lint-Job jedes Pull
Requests: Jede Screenshot-Gruppe und jede Spec unter `e2e/`, deren eigener Code `toHaveScreenshot`
oder `toMatchSnapshot` aufruft, braucht einen Eintrag mit Titel und Beschreibung, und jeder
Eintrag braucht committete Baselines. Die Liste `KNOWN_ORPHANS` im Script nennt die Einträge,
deren Baselines bei Einführung der Prüfung fehlten. Ein Test hält die Liste fest; eine neue
Spec darauf ist eine erklärte Abweichung, die der Reviewer schriftlich gewähren muss (siehe
`CONTRIBUTING.md`, Abschnitt Handbook). Gruppierung und Screenshot-Suche teilen sich Build und
Prüfung über `scripts/handbook/groups.js`.

## Lokal bauen

Die Markdown-Abhängigkeiten werden **isoliert** installiert — nicht in `package.json` /
Lockfile des Repos:

```bash
npm install --prefix ./_handbook-deps --no-save --no-audit --no-fund \
  marked@15.0.7 sanitize-html@2.18.1
NODE_PATH=./_handbook-deps/node_modules \
  node --test scripts/handbook/deep-link.node-test.cjs \
    scripts/handbook/markdown-security.node-test.cjs
NODE_PATH=./_handbook-deps/node_modules node scripts/handbook/build.js docs/handbook/build
```

Anschliessend `docs/handbook/build/index.html` im Browser öffnen.

## Deep-Link zu einem Screenshot

HTTP Basic Auth verschluckt `#fragment` oft. Deshalb gilt der **Query-Parameter** `shot`
(überlebt den Login) und klappt alle anderen Gruppen zu:

```
https://handbook-app.dfx.swiss/?shot=shot-<id>
```

Beispiel — Call-Queue-Outcome (ein Bild, Formular „Save Outcome“):

```
https://handbook-app.dfx.swiss/?shot=shot-compliance-call-queue-outcome-spec-ts-compliance-call-queue-outcome-signature-chromium-darwin
```

`?group=<group-id>` öffnet nur die Gruppe. Jede Karte hat einen „Direktlink“.
Die IDs stehen als `id="shot-…"` / `id="group-…"` in `index.html`.

Das Scratch-Verzeichnis `_handbook-deps/` und `docs/handbook/build/` sind gitignored.

Optional: `GIT_SHA=…` (oder `HANDBOOK_GIT_SHA`) setzt den Stand im Seitenkopf.
Optional: `HANDBOOK_REPO_ROOT=/pfad/zum/repo` überschreibt die Root-Erkennung
(Standard: zwei Ebenen über dem Script).

## Docker-Image lokal

```bash
# _handbook-deps darf nicht im Build-Kontext liegen
rm -rf _handbook-deps

docker build -f Dockerfile.handbook \
  --build-arg GIT_SHA="$(git rev-parse HEAD)" \
  -t dfx-app-handbook:local .

# Credentials nur zur lokalen Prüfung — echte Werte kommen von der Deployment-Umgebung
docker run --rm -p 8080:8080 \
  -e HANDBOOK_USER=local \
  -e HANDBOOK_PASSWORD=local \
  dfx-app-handbook:local
```

- `http://127.0.0.1:8080/healthz` → `200 OK` ohne Auth
- `http://127.0.0.1:8080/` → `401` ohne Auth, `200` mit Basic Auth

Ohne `HANDBOOK_USER` / `HANDBOOK_PASSWORD` startet der Container **nicht** (fail loud).

## Neue Baseline hinzufügen

1. PNG unter `e2e/screenshots/baseline/` (Playwright) oder als Top-Level-Datei unter
   `e2e/screenshots/` ablegen und committen.
2. Nächster Handbook-Build (lokal oder CI nach Merge auf `develop`) nimmt die Datei
   automatisch auf — **keine** Mapping-Tabelle und **keinen** Count anpassen.
3. In `scripts/handbook/metadata.json` einen deutschen Titel/Beschreibung für den
   Gruppenschlüssel ergänzen (Präfix vor `.spec.ts-` bzw. gemeinsamer Präfix bei
   manuellen Screenshots). Für den Build ist das optional; für einen Screen, den ein
   PR ändert, verlangt `CONTRIBUTING.md` den Eintrag.

Der Image-Build prüft jedes PNG und SVG im fertig gebauten Handbook-Output. Damit ist die
Prüfmenge per Konstruktion dieselbe Menge, die nginx später ausliefert. PNGs werden über
Magic-Bytes und SHA-256 gebunden; SVGs über ihren SHA-256 und eine einmalig mit 144 dpi auf
weissem Hintergrund erzeugte PNG-Rasterung, die danach genau wie ein PNG geprüft wird. Andere
Rasterformate brechen den Build ab. Für jedes Bild werden die QR-/Barcode-Payloads einmal auf dem
vollständigen PNG-Raster in Ausgabereihenfolge und die OCR-Tokens aus drei Pässen exakt freigegeben:
Original, Graustufen bei 300 % Grösse sowie Graustufen bei 300 % mit 88-%-Schwellwert. Fehlen
`tesseract`, `zbarimg` oder ImageMagicks `convert`, schlägt die Prüfung laut fehl. Für Bilddateien
über 4000 px Höhe bleibt die QR-Prüfung auf dem vollständigen Raster; nur die OCR-Pässe laufen in
3000-px-Kacheln mit 500 px Überlappung. Die Audit-Stufe hebt dafür die ImageMagick-Ressourcenlimits an.

Eine neue Prüfliste wird ausschliesslich als Sichtungsgrundlage ausgegeben:

```bash
node scripts/handbook/build.js <dir>
node scripts/handbook/verify-handbook-images.cjs <dir> --bootstrap
```

Der zweite Befehl schreibt keine Datei. Jede Bildzeile mit Hash, QR-Payloads und den Tokens
aller drei OCR-Pässe wird von einem Menschen geprüft, bevor der vollständige JSON-Output als
`scripts/handbook/handbook-image-allowlist.json` aufgenommen wird. Der normale Build prüft
anschliessend exakten Header, exakte Dateimenge und alle aufgezeichneten Werte gegen diese
Freigabeliste. Die Prüfstufe verwendet `tesseract-ocr`, `zbar-tools` und `imagemagick` aus
Ubuntu 24.04; erst ihr geprüfter `/out` wird in das finale nginx-Image kopiert.
Die Prüfstufe installiert `librsvg2-bin` für die SVG-Rasterisierung.

### Bekannte Lücke: 33 entfernte Screenshots

33 Screenshots zeigten Bankverbindungen realer Personen aus den Testkonto-Daten der
dev-Umgebung und wurden entfernt. Sie lassen sich gegen den lokalen Full-Stack nicht neu
aufnehmen, und gegen dev kämen dieselben Bankverbindungen zurück, bis die Testkonto-Daten dort
ersetzt sind. Betroffen:

| Spec                         | Bilder                | Ursache                                                         |
| ---------------------------- | --------------------- | --------------------------------------------------------------- |
| `refund-flow`                | 5 (02–06)             | braucht eine fehlgeschlagene Transaktion aus dev (`TEST_TX_ID`) |
| `buy-crypto-fail-refund`     | 5 (02–06)             | braucht eine fehlgeschlagene Transaktion aus dev                |
| `compliance`                 | 2 (user-06, user-08)  | braucht Nutzer und Bankdaten aus dev                            |
| `sell-lightning-linked`      | 6 (alle)              | lightning.space ist abgeschaltet (HTTP 503); Spec entfernt      |
| `sell-process`               | 4 (sepolia-eth/usdt)  | braucht Sepolia-Assets und Kurse aus dev                        |
| `sepolia-dual-wallet`        | 4 (wallet2-usdt-sell) | braucht gasloses Sepolia-USDT aus dev                           |
| `trading-flows`              | 1 (sell-flow-page)    | braucht Kurse aus dev                                           |
| `sell-complete` (Synpress)   | 5                     | braucht MetaMask gegen dev                                      |
| `subpage-sell.png` (manuell) | 1                     | manuelle Aufnahme gegen dev                                     |

Für die sieben noch vorhandenen Specs legt die nächste Aufnahme die Bilder neu an;
`subpage-sell.png` wird von Hand neu aufgenommen, und `sell-lightning-linked` braucht eine neue
Spec gegen einen erreichbaren Lightning-Dienst. In jedem Fall muss vorher die Bankverbindung im
dev-Testkonto durch eine erfundene ersetzt sein, und der Bild-Gate prüft das neue Bild.

## Deployment

Bei Push auf `develop` (relevante Pfade) baut `.github/workflows/handbook-deploy.yaml`
das Image für linux/arm64 und pusht dieselben Bytes als
`dfxswiss/dfx-app-handbook:latest` und
`dfxswiss/dfx-app-handbook:<commit-sha>`. Der unveränderliche SHA-Tag ist das
Rollback-Ziel. Danach läuft der Deploy-Schritt und anschliessend der Smoke gegen
`https://handbook-app.dfx.swiss/healthz`.

Für ein Rollback den gewünschten SHA-Tag als `latest` neu markieren und pushen:

```bash
docker pull dfxswiss/dfx-app-handbook:<commit-sha>
docker tag dfxswiss/dfx-app-handbook:<commit-sha> dfxswiss/dfx-app-handbook:latest
docker push dfxswiss/dfx-app-handbook:latest
```

Danach nur das Deploy-Kommando des Servers erneut auslösen (dasselbe, das der Deploy-Schritt
per SSH aufruft); es zieht `latest`. Den Workflow-Lauf **nicht** erneut ausführen: Er baut das
Image neu und überschreibt dabei `latest` und den SHA-Tag dieses Commits. Docker-Hub-Tags sind
überschreibbar; unveränderlich ist der SHA-Tag nur, solange jeder Commit genau einmal gebaut
wird. Wer exakt dieselben Bytes braucht, nimmt den Digest (`docker pull
dfxswiss/dfx-app-handbook@sha256:<digest>`), den der Build-Schritt im Log ausgibt.

Basic-Auth-Zugangsdaten werden **ausschliesslich** in der Deployment-Umgebung als
`HANDBOOK_USER` / `HANDBOOK_PASSWORD` gesetzt. Weder Klartext noch Hash gehören in
dieses öffentliche Repository.

Draft-Pull-Requests laufen durch `.github/workflows/handbook-check.yaml`,
sofern sie einen Pfad aus dessen `paths`-Filter berühren — unterhalb von `src/` ist
das nur `src/static/assets/**`. Ready startet die CI nicht. Der Check macht einen
Image-Build ohne Push und einen Container-Smoke (`/healthz`, Auth-Wand, Stichprobe
aus `manifest.json`).
