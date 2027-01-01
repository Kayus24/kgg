# Patient App Changelog

## v100 - 2027-01-01

- Dieselbe Übung darf mehrfach im Plan stehen, auch wenn Übungen deutsche Zweitnamen haben. Ein Plan-Update ordnet die n-te Wiederholung einer Übung der n-ten gespeicherten Karte zu.
- Aus PR 415.


## v99 - 2026-12-28

- Lokaler Kandidat. Bei verspäteter Aktivierung bleiben offene Eingaben erhalten. Unmittelbar vor dem Neuladen prüft die App noch einmal den aktuellen Speicherstand. Ein erneuter Versuch nach einem Speicherfehler nutzt den bereits aktivierten Worker.
- Guarded request: `pat-upd-002-late`.


## v98 - 2026-12-28

- Lokaler Kandidat. Die App startet ein wartendes Update erst nach erfolgreichem Speichern. Bei einem Fehler bleiben Plan und Eingabe geöffnet. Nach dem Freigeben von Speicherplatz lässt sich die Aktualisierung erneut anstoßen.
- Guarded request: `pat-upd-002`.


## Unreleased - Installations-Pop-up mit Planübernahme

- Zeigt Patient:innen mit gespeichertem Plan ein Pop-up „KGG als App installieren?“, aber nur, wenn der Browser eine echte Installation anbietet (`beforeinstallprompt`, z. B. Chrome/Samsung Internet auf Android). Ohne echtes Angebot erscheint nichts.
- Hintergrund: Im Browser-Tab können Plan und Werte gelöscht werden (Safari nach 7 Tagen ohne Besuch, Android bei Speicherdruck oder Gerätewartung). Installierte Apps sind ausgenommen bzw. deutlich besser geschützt.
- Nach der Installation und beim Start der installierten App wird `navigator.storage.persist()` erneut angefragt; die App bestätigt einmalig, dass der Plan übernommen wurde, oder bittet um einen QR-Scan.
- iPhone: verlustfreie Übernahme aller Pläne und Werte über `ios-start.html?install=1#kggt=…` vorbereitet (nur fehlende Einträge, einmal pro Bündel). Das iPhone-Pop-up bleibt bis zum Realgerätetest aus und lässt sich mit `?iosinstall=1` testen.

## v97 – lokaler Kandidat vom 28.12.2026

- Zeigt vor einer möglichen Übungsverwechslung einen Hinweis und schützt vorhandene Eingaben bei fehlgeschlagenem Speichern. Die Wiederherstellungsseite prüft dieselbe Version wie der Service Worker.

## v95 - 2026-10-18

- Erhält beim erneuten Aufbau des Planaktionsmenüs den bestehenden FAB-Textknoten, damit ein laufender nativer Klick das Menü weiterhin öffnet.
- Guarded request: `patient-action-button-stability-20261018`.


## v94 - 2026-10-17

- Integriert das optionale React-NumPad mit Legacy-Zustand und sichert den Offline-Cache auch beim Wechsel auf einen wartenden oder neu aktivierten Service Worker.
- Guarded request: `patient-react-pr329-live-20261017`.


## v90 - 2026-10-06

- Behebt den verbleibenden Android-Chrome-Scroll-Flash beim Wechsel zwischen kg/Wdh im bereits geöffneten Custom-NumPad.
- Alte verzögerte NumPad-Scroll-Jobs werden beim Feldwechsel invalidiert; laufende Smooth-Scrolls werden gestoppt.
- Bei bereits offenem Custom-NumPad wird zwischen readonly Zahlenfeldern kein nativer DOM-Fokuswechsel mehr erzwungen. Dadurch umgehen wir den dokumentierten Chrome/Android-`focus({preventScroll:true})`-Fehler.
- Neuer Black-Box-Playwright-Test `kgg_patient_transient_flicker_blackbox.js` simuliert den Android-Fokus-Scroll-Quirk frameweise: v89 RED mit 460 px Scroll-Flash, v90 GREEN mit 0 px bei wiederholtem kg↔Wdh-Wechsel.
- Der neue Test ist im Required Gate und Patient Preview Gate verankert.

## v89 - 2026-10-06

- Behebt das verbleibende Karten-/Bildflackern beim Bedienen geöffneter Übungen: `collapse-cards.js` darf im aktuellen `kggAlwaysCollapsed`-Modus den `kggOpen`-Zustand nicht mehr schreiben.
- `patient-card-settings.js` ist in diesem Modus der einzige Owner des offenen Kartenstatus. Dadurch entfällt der kurze Zwischenzustand „offen → geschlossen → offen“, der im Nutzer-Video als vollständiger Karten-/Bildsprung sichtbar war.
- Neuer deterministischer Playwright-Test `kgg_patient_card_state_stability_playwright.js` reproduziert den alten Konflikt und schützt gegen transienten Verlust von `kggOpen`.
- Der neue Test ist im Required Gate und im Patient Preview Gate verankert.

## v88 - 2026-10-06

- Bereits geladene Übungsbilder und Karten-Thumbnails werden bei erneutem Media-Sync nicht mehr als neue DOM-Bilder aufgebaut.
- Ein vollständiger Patienten-App-Render verwendet vorhandene lokale `blob:`-Bildquellen synchron weiter; ein bereits fertiges Bild darf dadurch nicht erneut auf „Bild wird geladen ...“ zurückfallen.
- Neue Playwright-Regression prüft stabile Bild- und Thumbnail-Nodes sowie neun aufeinanderfolgende Frames ohne Loading-Rückfall.
- Der Medien-Stabilitätstest ist im Required Gate und im Legacy Patient Preview Gate verankert.

## v87 - 2026-10-02

- Kompakte 3-Satz-Ansicht passt auch auf schmale Phone-Viewports in eine Zeile; echte Browser-Geometrie prueft 320/360/390/430 px.
- Nur im NEU/Compact-Large-UI entfaellt die redundante grosse Zoom-Box; die realen Wertefelder werden dort groesser. ALT/Legacy und Normal-UI bleiben unveraendert.
- Feld-/Einheitenlogik beruecksichtigt kg, bar, Watt, Sek./sec, Wdh/reps, Custom-Units und semantisch nicht vorhandene Felder wie keine/none/- ohne Phantomwerte in Fortschritt, Startwerten, History oder Zusammenfassung.
- Der Uebungs-Schmerztrigger ist im NEU-Modus kompakt iconbasiert; das bestehende 0-10-Modal und die zugängliche Vollbeschriftung bleiben erhalten.
- Adaptive Regression deckt Normal/Large, iOS-Force, dynamische Viewport-Wechsel, Single-Field/LR/B sowie lange Einheiten ab.

## v86 - 2026-10-01

- Neue kompakte Satzansicht als Standard mit kleinem ALT/NEU-Schalter oben rechts im ersten KGG-Header.
- ALT bleibt die bestehende Patientenansicht; beide Ansichten verwenden unverändert denselben Trainings-State und dieselben Speicherpfade.
- Das bestehende Patient-Numpad bleibt die Eingabeengine und erhält im kompakten Modus einen kg/Wdh-Paarumschalter.
- Neue Browser-Regression für gemeinsame Werte, LR/B, 1/2/3/4 Sätze, Reload und Overflow.

## v85 - 2026-09-11

- Ticket 015 live-fix: Variantenobjekte werden nicht mehr als `[object Object]` im Patiententext angezeigt.
- Admin-Editor-Sync: Progressionsstufen werden über den bestehenden Editor-Bridge-Hook geladen und gespeichert.
- Guarded request: `ticket-015-progressions-live-fix-20260911`.

## v84 - 2026-09-10

- Ticket 015: geordnete Progressionsstufen pro Satz mit sicherer Dominanz- und Dokumentationslogik.
- Guarded request: `ticket-015-progressions-20260911-v2`.


## v83 - 2026-09-10

- Ticket 015: geordnete Progressionsstufen pro Satz mit sicherer Dominanz- und Dokumentationslogik.
- Guarded request: `ticket-015-progressions-20260911`.


## v82 - 2026-09-10

- Führt die fehlende Ticket-034-Warncounter-Logik minimal in der Patient:innen-PWA ein und verwendet dafür ein zugängliches KGG-App-Modal; bestehende Finalize-, QR-, Done- und Planverträge bleiben erhalten.
- Guarded request: `patient-ticket-034-modal-counter-20260910-1635-r1`.


## 2026-08-23 – v80 Auswahl beim Öffnen eines zweiten Plan-Links

### Changed

- Wenn bereits ein anderer Trainingsplan gespeichert ist, fragt ein app-eigener Dialog vor dem Import nach: zusätzlichen Plan hinzufügen, aktiven Plan ersetzen oder abbrechen.
- Der vorhandene Plan und seine Werte werden vor der Auswahl nicht überschrieben.
- Query-, Hash- und iOS-Startlinks verwenden dieselbe Entscheidung; ein kurzer Pending-Import bleibt bei einem Reload bis zu fünf Minuten erhalten.
- Die sichtbare Patienten-App-Version und der Service-Worker stehen auf v80.

## 2026-08-21 – v79 Plan-Namen verwalten

### Changed

- Gespeicherte Trainingspläne können im bestehenden Planverwaltungs-Panel umbenannt werden.
- Der zentrale Plan-State bleibt unverändert; Werte, Status und Medien-Schlüssel werden beim Umbenennen migriert.
- Das rote X zum Löschen bleibt erhalten und fragt weiterhin vor dem Löschen nach.

## 2026-08-21 – v78 QR-Livebild zeigt den vollständigen Kamerarahmen

### Changed

- Die Patient-QR-Kamera verwendet für die sichtbare Vorschau `object-fit: contain` statt `cover`.
- Der Decoder bleibt unverändert und nutzt weiterhin Vollbild- und Crop-Varianten.
- Schwarze Letterbox-Flächen sind zulässig; QR-Führung und Touch-Bedienung bleiben unverändert.

## 2026-08-13 – v77 Vorwert übernehmen

### Changed
- Der verfügbare Button „Vorwert übernehmen“ im Werte-Pad erhält einen zurückhaltenden, seltenen Glanzlauf von links nach rechts.

### Accessibility
- Bei aktivierter System-Einstellung „Bewegung reduzieren“ bleibt der Button vollständig ohne Animation.

### Safety
- Der Hinweis betrifft ausschließlich diesen einen Patienten-App-Button; Plan-, QR-, Speicher- und Eingabelogik bleiben unverändert.

## 2026-08-13 – Fortlaufende Trainingstage v75

### Changed
- Fortlaufende Pläne wechseln nach Abschluss automatisch auf den nächsten Trainingstag und sind nicht mehr durch den ursprünglichen Planhorizont begrenzt.
- T13+ bleiben über Reload, Planwechsel und Plan-Löschen erhalten; feste Pläne mit `extendDays:false` bleiben begrenzt.
- Die Trainingshistorie lädt ältere Tage in 30er-Schritten statt unbegrenzt DOM-Karten aufzubauen.

### Safety
- QR-Payload bleibt beim Abschluss auf dem tatsächlich beendeten Tag; Plan-, Schmerz-, Numpad-, Kamera- und Medienlogik bleiben unverändert.

## 2026-06-18 – Numpad input morph polish

### Changed
- The large numpad value field now starts visually from the tapped kg/Wdh input before expanding into the popup value field.
- The tapped source input stays highlighted while the numpad is open.
- The transition uses a short shared-element style morph so the popup feels more like an enlarged input field.
- Service worker cache bumped to `kgg-handyplan-v38-input-morph-polish`.

### Files
- `patient-numpad-visibility-fix.js`
- `service-worker.js`

### Commits
- `5f268f5326135cc46bdb171233a73f6f8e0b8715`
- `ed121485ec11bfaa1e3def86c041ed930b443d91`

### Safety
- No changes to PDF, QR, parser, scan/OCR, media/image logic, storage, exercise database, card collapse behavior, or numpad value logic.

## 2026-06-18 – Numpad outside-tap card guard

### Changed
- Closing the patient numpad by tapping outside should no longer collapse the opened exercise card.
- Added a small guard module and injected it through the service worker.
- Service worker cache bumped to `kgg-handyplan-v37-numpad-card-close-fix`.

### Files
- `patient-numpad-card-guard.js`
- `service-worker.js`

### Commits
- `140601d8e26b114665682b1a93204aa9006cc6e9`
- `39cbad37897ae2aa3949bd220fa68c765b527e1e`

### Safety
- No changes to PDF, QR, parser, scan/OCR, media/image logic, storage, exercise database, or main exercise layout.

## 2026-06-18 – QR fullscreen high-contrast display

### Changed
- Tapping a generated patient QR code now opens it in a fullscreen high-contrast view.
- The fullscreen QR view uses a white background and scales the QR as large as possible for therapist camera scanning.
- The fullscreen view can be closed with the close button, tapping the white backdrop, or Escape on desktop.
- A screen wake lock is requested when supported, so the QR screen is less likely to dim while being scanned.

### Files
- `patient-qr-fullscreen.js`
- `service-worker.js`

### Commits
- `452a3e6769626d4bae8ea099b83c37ef542f5be7`
- `231c29717fe9433797338caed4f3baf0c86ad340`

### Safety
- QR payload/generation unchanged.
- No changes to PDF, parser, scan/OCR, storage, Numpad, exercise database logic, or main exercise layout.

## 2026-06-18 – Open-card image lightbox

### Changed
- Images inside opened exercise cards can now be tapped to open a larger full-screen view.
- The lightbox closes with the close button, tapping the dark backdrop, or Escape on desktop.
- Closed-card thumbnails stay preview-only and do not open the lightbox.

### Files
- `patient-media-retry-cache_v2.js`
- `service-worker.js`

### Commits
- `4696df02e690e1df87d142d327a5a04f32962f2c`
- `a19c536430c5aa48c5dd6c25ac39dc2931326d3e`

### Safety
- No changes to PDF.
- No changes to QR generation.
- No changes to parser, scan/OCR, storage, Numpad, or exercise database logic.

## 2026-06-18 – Light KGG web app icon

### Changed
- Web app icon updated to the light KGG logo style: cream rounded background, olive figure, yellow motion arc and dumbbell.
- Manifest theme color adjusted to match the yellow KGG accent.

### Files
- `icon.svg`
- `manifest.json`

### Commits
- `6968c653330f416dc34522a29072854d06baba96`
- `7ca07e582dac9f4dc0a57b48e49847dc939e05ab`

### Follow-up
- Add a real binary `apple-touch-icon.png` from the provided PNG logo in a local Git/Codex commit, because the chat GitHub tool can safely write text/SVG but not binary PNG assets.

## 2026-06-18 – No-plan QR rescue scanner

### Changed
- If the installed web app opens without a plan and shows `Kein Plan gefunden`, a large rescue panel is shown directly below the warning.
- The rescue panel contains a big `Plan-QR scannen` button.
- Patients can also paste a plan link if camera scanning is unavailable.
- QR image decoding now has a jsQR fallback for browsers where `BarcodeDetector` is unavailable.
- This lets patients recover a lost plan link from inside the installed web app.

### Files
- `patient-start-scan.js`
- `service-worker.js`

### Commits
- `a2f2be9b11be33c65e430c7759607d25dabcc90b`
- `19cca01527f028cda5fa9065052227aa0c67aa49`
- `3733bef2b86548bfab509b93f134c295310fd6a5`

### Safety
- No changes to PDF.
- No changes to parser, scan/OCR pipeline, Numpad, storage, or exercise database logic.

## 2026-06-18 – Closed exercise card media thumbnails

### Changed
- Closed exercise cards now show a small thumbnail on the right side when the exercise has a real image/media item.
- The thumbnail is hidden again when the card is opened.
- Existing full media display inside opened exercise cards remains unchanged.

### Files
- `patient-media-retry-cache_v2.js`

### Commit
- `58f43b9dafa1f13d56758c0510ca018836e02767`

### Safety
- No changes to PDF.
- No changes to QR generation.
- No changes to parser, scan/OCR, Numpad, storage, or exercise database logic.
