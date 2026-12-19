# KGG Release Pipeline v2

Eine Release-Logik fuer drei gleichberechtigte Bedienwege:

- Mobile-Inbox per GitHub-Handy-Webseite
- Admin-App per GitHub Device Flow als Komfortweg
- Codex/GPT per GitHub-Connector oder `gh`
- GitHub Actions im Browser

Alle Schreibaktionen erzeugen einen Branch und Pull Request. `main` wird nicht direkt beschrieben.

## Kanonisches und kompatibles Update-Manifest

`therapist-app/android_update_manifest.json` ist die einzige Quelle fuer Web-Kanaele,
Android-Shell und APK-Identitaeten. `therapist-app/kgg_update_manifest.json` bleibt
fuer bestehende Clients erhalten und wird deterministisch daraus projiziert. Die
Release-Befehle `prepare`, `promote` und `rollback` schreiben beide Dateien ueber
denselben validierenden Writer; flache Web-Aliase im kanonischen Manifest sind
keine Projektionsquelle.

Die Projektion lokal aktualisieren oder bytegenau pruefen:

```powershell
python release-pipeline/release_pipeline.py sync-legacy
python release-pipeline/release_pipeline.py sync-legacy --check
```

Der Check blockiert bei ungueltigem Schema, Release-ID, SemVer, Shell-Version,
SHA-256 oder nicht-HTTPS-basierten HTML-/APK-URLs. Die Ausgabe ist UTF-8 mit
Zwei-Leerzeichen-Einrueckung und LF, ohne generierten Zeitstempel. Der exakt
definierte historische `v389`-Sentinel behaelt Namen und URLs unveraendert.

Versionswerte bleiben typisiert: `KGG_GITHUB_UPDATE_vNNN_*` bezeichnet die
editierbare Source, `rNNNN` ein unveraenderliches Web-Artefakt, `1.0.N-*` den
semantischen Versionsnamen und `vNNN` die Android-Shell. Runtime und Mobile-
Inbox vergleichen diese Typen nie quer; `latestWebVersion` ist insbesondere
kein Ersatz fuer `latestAndroidShellVersion`.

## Handy-Standardweg ohne Codex

Die Admin-App speichert die aktuelle HTML lokal. Danach wird die Datei auf dem Branch `mobile-inbox` in den Ordner `mobile-inbox/` hochgeladen. Die Action `KGG Mobile Inbox Release` validiert die HTML gegen die aktuelle KGG-Basis, erzeugt automatisch `releaseId` und Release-Notiz, baut Admin-/Kolleg:innen-Artefakte und oeffnet einen Draft-PR. Der Action-Lauf bewertet keine PR-Checks und merged nicht. Der Draft wird extern auf `Ready for review` gesetzt, durchlaeuft den normalen Required Gate und darf erst danach manuell gemergt werden.

Die Kolleg:innen-Freigabe passiert bewusst getrennt ueber `Promote latest KGG Admin beta`, damit eine Admin-Beta erst getestet werden kann. Auch diese Action endet mit einem Draft-PR; sie verwendet keinen Admin-Bypass und merged nicht selbst.

## Mobile-Inbox Smoke automatisieren

Schneller Check ohne GitHub-Schreibaktion:

```powershell
python release-pipeline/mobile_inbox_live_smoke.py --dry-run
```

Der Dry-run nimmt die aktuelle Admin-HTML aus `origin/main`, prueft sie lokal wie ein Mobile-Inbox-Upload und baut die Release-Artefakte in einem temporaeren Clone. Es wird nichts gepusht, kein PR erstellt und `main` bleibt unveraendert.

Echter Live-Test:

```powershell
python release-pipeline/mobile_inbox_live_smoke.py
```

Der Live-Test braucht `gh auth login` mit Schreibrechten fuer `Kayus24/kgg`. Er schreibt absichtlich eine Smoke-HTML nach `mobile-inbox/KGG_MOBILE_INBOX_SMOKE.html`, wartet auf die Action `KGG Mobile Inbox Release` und prueft danach automatisch:

- Workflow ist gruen.
- ein neuer `[admin-beta] rNNNN ...` Draft-PR wurde erstellt.
- der Draft zielt auf `main` und bleibt offen.
- Admin- und Kolleg:innen-Kanal auf `origin/main` bleiben unveraendert.
- der Workflow behauptet weder gestartete noch gruene PR-Checks.

Wichtig: Jeder Live-Test erzeugt bewusst einen neuen Admin-Beta-Draft. Er veroeffentlicht keine Release und fuehrt keine Kolleg:innen-Freigabe aus. Draft und Smoke-Upload muessen nach manueller Sichtung separat behandelt werden.

## Lokale Test-Batterie

### Changelog archivieren

Die Archivierung erzeugt zuerst einen unveraenderlichen Voll-Snapshot des
aktuellen eingebetteten Changelogs und behaelt danach die 15 neuesten Eintraege
im Laufzeitfenster. Der bestehende v062-Snapshot bleibt erhalten:

```powershell
python release-pipeline/kgg_changelog_archive.py --compact-current
python release-pipeline/kgg_changelog_archive.py --check
```

Die Operation ist transaktional und bricht bei fehlendem Snapshot, Hash-Drift
oder einer nicht lueckenlosen Einbettung ab.

Windows-PC-Standardweg ohne GitHub-Schreibaktion:

```powershell
cmd /c release-pipeline\run-kgg-tests.cmd --level critical
```

Der Wrapper sucht zuerst das Codex-Bundled-Python/Node und faellt danach auf System-Tools zurueck. Damit bleibt die Testbatterie auch dann startbar, wenn Windows `python` nur auf den Microsoft-Store-Alias zeigt.

Test-Hierarchie:

```powershell
cmd /c release-pipeline\run-kgg-tests.cmd --level critical
cmd /c release-pipeline\run-kgg-tests.cmd --level regression
cmd /c release-pipeline\run-kgg-tests.cmd --level all
```

- `critical`: blockiert PRs; App-Start/Syntax, Version-Hash, Secret-Scan, Mobile-Inbox-Dry-run, Sync-Safety und Satz-Karten-Schutz.
- `regression`: critical plus groessere Sync-/Parser-Abdeckung und echte Browser-Gestenpruefung fuer riskante Aenderungen.
- `all`: alle nicht-live Tests plus optionale Comfort-Tests; mutierende Live-Tests bleiben extra geschuetzt.

Einzelne Batterien bleiben moeglich. Ohne `--level` laufen sie aus Kompatibilitaet wie bisher vollstaendig, aber ohne Live-GitHub-Schreibaktion:

```powershell
cmd /c release-pipeline\run-kgg-tests.cmd --suite mobile-inbox
cmd /c release-pipeline\run-kgg-tests.cmd --suite sync
cmd /c release-pipeline\run-kgg-tests.cmd --suite native-sync
cmd /c release-pipeline\run-kgg-tests.cmd --suite textblocks
cmd /c release-pipeline\run-kgg-tests.cmd --suite patient-scan --level regression
cmd /c release-pipeline\run-kgg-tests.cmd --suite ui-stability
```

Registrierte Tests mit Kategorie und Begruendung anzeigen:

```powershell
cmd /c release-pipeline\run-kgg-tests.cmd --level all --list
```

CI/Linux kann die Batterie weiterhin direkt mit Python starten:

```bash
python release-pipeline/kgg_test_battery.py --level critical
```

## Patch-Hygiene

### Modulare Therapeuten-Quelle

In der isolierten Modul-Sandbox wird `kgg-update/index.html` deterministisch aus
`kgg-update/src/parts.json` gebaut. Vor jedem Test oder Patch:

```powershell
python release-pipeline/build_therapist_source.py --check
```

Nach einer beabsichtigten Änderung an einem Fragment:

```powershell
python release-pipeline/build_therapist_source.py --write
```

Die Critical-Batterie führt `--check` automatisch aus. Die Patch-Hygiene
blockiert direkte Änderungen an der erzeugten `index.html`, wenn kein passendes
Quellfragment geändert wurde. Browser und Android laden weiterhin nur die eine
zusammengebaute HTML-Datei.

Semantische Schreibziele stehen in `parts.json` unter `sourceRoles`. Der
Scaffolder löst `documentTitle` und `runtimeIdentity` daraus auf, statt einen
bestimmten Dateinamen vorauszusetzen. Ein geplanter, rein struktureller Split
wird vor dem Schreiben fail-closed und bytegenau geprüft:

```powershell
python release-pipeline/kgg_split_therapist_source.py --plan <plan.json> --check
python release-pipeline/kgg_split_therapist_source.py --plan <plan.json> --write
```

Der Split-Plan verwendet Schema 1 mit einem zusammenhängenden
`sourceParts`-Bereich, mindestens zwei `segments` und den eindeutigen
`startAnchor`-Bytes aller Segmente nach dem ersten. Rollen, deren alte Datei
entfernt wird, müssen über `sourceRoleUpdates` explizit auf ein neues Segment
zeigen. Fehlende, mehrfach vorkommende oder falsch sortierte Anchors sowie jede
Byteabweichung blockieren den Vorgang vor dem ersten Schreibzugriff.

### Transaktionaler Self-Test-Build (nur Modul-Sandbox)

```powershell
cmd /c release-pipeline\run-kgg-selftest.cmd --smart
cmd /c release-pipeline\run-kgg-selftest.cmd --certify
cmd /c release-pipeline\run-kgg-selftest.cmd --watch
```

- `--smart`: Critical-Tests plus anhand `kgg-update/src/test-impact.json`
  ausgewaehlte Regressionstests.
- `--certify`: komplette lokale Critical-/Regression-Batterie inklusive echtem
  UI-/Funktionsvertrag auf Phone, Phone Landscape, Tablet Portrait, Tablet
  Landscape und Tablet Split-Screen.
- `--watch`: beobachtet die Quellfragmente und startet nach dem Speichern den
  Smart-Build.

Der Kandidat wird nur transaktional eingesetzt. Bei einem Testfehler stellt die
Pipeline die vorherige `index.html` und `version.json` wieder her. JSON-,
Markdown- und HTML-Berichte sowie Screenshots liegen unter
`tmp/kgg-selftest/`; dieser Ordner ist nicht versioniert.

Der lokale Hook unter `.githooks/pre-commit` scannt jeden Commit auf Secrets
und blockiert Commits an Modulen und Buildwerkzeugen, bis `--certify` gruen
ist. Git aktiviert eingecheckte Hooks in frischen Clones nicht automatisch.
Deshalb jeden neuen Workspace einmal initialisieren und vor Pushes pruefen:

```powershell
python release-pipeline/kgg_hook_guard.py --install
python release-pipeline/kgg_hook_guard.py --check
```

Ein neuer Patch wird mit `release-pipeline/kgg_new_patch.py` vorbereitet. Das
Tool erhoeht die Zielversion, aktualisiert Metadaten und Manifest, baut die
HTML und berechnet den Hash. Geschuetzte Bereiche und kuenftige Ueberschreitungen
der Changelog-Grenzen sind fail-closed. Der Changelog-Archiv-Contract prueft
den unveraenderten Vollsnapshot bis v062 und das kompakte Laufzeitfenster.
Overflow-Overrides sind nur fuer ausdruecklich freigegebene Notfaelle gedacht.

Nach einem sauberen, zertifizierten Sandbox-Commit erzeugt
`release-pipeline/kgg_export_handoff.py` ein Review-Buendel unter
`tmp/kgg-selftest/handoff/`. Der Export blockiert Release-/Android-/Manifest-
Aenderungen, verlangt ein Repo ohne Remote und fuehrt weder Push noch
Produktionsfreigabe aus.

Vor den Release-Contracts laeuft ein schneller Hygiene-Check:

```powershell
python release-pipeline/kgg_test_battery.py --suite hygiene --level critical
```

Er blockiert typische schmutzige Chat-Patches:

- Branch basiert nicht auf aktuellem `origin/main` (`KGG_ALLOW_STALE_BRANCH=1` nur fuer bewusste Rettungsarbeiten).
  Eine noch nicht committete Main-Merge gilt nur mit Git-aufgeloester echter MERGE_HEAD-Datei, genau dem vollen aktuellen Main-Commit, gemeinsamer Historie und vollstaendig aufgeloestem Index als frisch; der bisherige HEAD-Vorfahrpfad bleibt erhalten.
- `therapist-app/test-lab/**` landet in einem normalen App-/Release-PR.
- `release-inbox/admin.html` und `release-inbox/release.json` sind nur halb vorhanden.
- `kgg-update/index.html` wurde geaendert, aber `kgg-update/version.json` fehlt oder der LF-normalisierte Hash passt nicht.
- Die Source-HTML ist neuer als die vorbereitete oder live Admin-Beta (`KGG_ALLOW_RELEASE_DRIFT=1` nur fuer explizite No-Release-PRs).

Ideen-Chats duerfen weiterhin lokal in `test-lab` experimentieren. Vor einem Release-PR werden diese Experimente aber auf einen frischen Branch uebernommen; `test-lab` wird nicht mitveroeffentlicht.

`sync`, `native-sync` und `textblocks` laden die echte Produktionslogik aus `kgg-update/index.html` in einem lokalen Node-Harness. Damit werden Sync-Safe-Export/Merge, Secret-Blockade, Native-Peer-Mesh-Regeln und Terminheld-/Satz-Textbloecke ohne Emulator geprueft.

## Native Sync Diagnose

Die Update-/Sync-Dialoge sollen sichtbar machen, ob die App wirklich ueber die Android-Bridge in einen gemeinsamen Sync-Raum schreibt oder nur im privaten Browser-Fallback arbeitet. Fuer schnelle Rueckmeldung gibt es:

```powershell
cmd /c release-pipeline\run-kgg-tests.cmd --suite native-sync --level regression
```

Diese Batterie prueft:

- Safe-Sync-Dokumente bleiben `kgg_cross_data_safe_sync` und markieren `patients:false`, `secrets:false`.
- eigene Geraete werden beim Peer-Merge uebersprungen.
- nicht abonnierte Peers werden standardmaessig ignoriert und nur mit explizitem Import uebernommen.
- Tombstones loeschen entfernte Uebungen.
- verbotene Felder wie Tokens, API-Keys, Rohdaten oder Base64-Payloads werden blockiert.
- die vorhandene Android-Bridge bietet die erwarteten Methoden fuer Status, Lesen, Schreiben, Peer-Liste und Follow-Konfig.

In der Admin-App bleibt die sichere manuelle Uebergabe als Fallback: `Sync-Datei speichern` auf Geraet A, Datei auf Geraet B auswaehlen, `Sync-Datei importieren`. Das ersetzt keine spaetere Komfort-Automatik, macht den Datenuebergang aber testbar und ohne Secrets.

`ui-stability` ist der Schutz gegen Layout-/Flicker-Rueckschritte:

```powershell
cmd /c release-pipeline\run-kgg-tests.cmd --suite ui-stability --level critical
cmd /c release-pipeline\run-kgg-tests.cmd --suite ui-stability --level regression
```

- `critical` prueft schnell und CI-sicher, ob die aktuellen Phone-Swipe-/Drag-Guards noch in der HTML stehen.
- `regression` startet die echte Admin-HTML im Phone-Viewport mit 30 Uebungskarten und testet danach per Browser-PointerEvents:
  - keine Auto-Navigation / kein Popup beim Boot,
  - Swipe bewegt eine Karte sichtbar und raeumt danach Klassen/Styles auf,
  - Scrollen vor dem Drag-Hold startet keinen Drag,
  - Drag/Drop ueber den Griff aendert die Karten-Reihenfolge und raeumt danach auf.

Nach jedem UI-Flicker-, Handy-Layout- oder Kartenanimations-Patch ist `ui-stability --level regression` Pflicht. Wenn Web/HTML gruen ist, die APK aber trotzdem haengt, ist der naechste Befund APK/WebView-spezifisch und nicht mehr Parser/Layout allgemein.

`patient-scan` prüft Foto-Uploads und vorbereitete Canvas-`MediaStream`-Sequenzen bei verschiedenen Auflösungen, Entfernungen, Rotationen, Perspektiven, Lichtverhältnissen, Kontrasten und Rauschstufen. Der Bericht protokolliert Decoder, Parser-Übergabe und den Erhalt bestehender Werte und Medien. Noch nicht vorhandene Produktfunktionen werden in der `main`-Baseline als bekannte Lücke ausgewiesen; unerwartete Regressionen bleiben fehlschlagend. Der simulierte Stream ersetzt keinen abschließenden Test mit einer echten Android-Rückkamera.

Nur wenn wirklich eine neue Admin-Beta erzeugt werden soll:

```powershell
cmd /c release-pipeline\run-kgg-tests.cmd --suite mobile-inbox --live-mobile-inbox
```

Wenn ein PR nur Test-/Pipeline-Dateien veraendert und bewusst keinen neuen Admin-Release vorbereitet, darf der Release-Drift-Guard explizit uebersprungen werden:

```powershell
$env:KGG_ALLOW_RELEASE_DRIFT='1'
cmd /c release-pipeline\run-kgg-tests.cmd --level critical --suite release
Remove-Item Env:\KGG_ALLOW_RELEASE_DRIFT
```

Enthaelt ein PR bewusst eine noch nicht live geschaltete Source-Version fuer den Preview-/Test-App-Kanal, muss er das Label `kgg-no-release` tragen. Required Gate und Admin-Beta-Validierung setzen den Override nur fuer Pipeline-only-PRs oder dieses ausdrueckliche Label. Label-Aenderungen starten beide Gates erneut; das Label erteilt keine Merge- oder Admin-Beta-Freigabe.

Ohne diesen Override blockiert `admin-release-drift`, sobald `kgg-update/index.html` neuer ist als der vorbereitete oder live referenzierte Admin-Release. Das ist bei App-Aenderungen beabsichtigt.

## Admin-Beta per PR vorbereiten

Auf dem Release-Branch liegen temporaer:

- `release-inbox/admin.html`
- `release-inbox/release.json` mit `releaseId`, `versionName` und `notes`

`versionName` muss exakt der Source-Identitaet aus `kgg-source-truth` und dem `KGG_GITHUB_UPDATE_vNNN_*`-Marker der hochgeladenen Admin-HTML entsprechen. Der PR-Workflow validiert die Datei fail-closed, erzeugt unveraenderliche Admin-/Kolleg:innen-Artefakte und entfernt die Inbox-Dateien vor dem Merge. Verbindliche UI-Basis ist `kgg-update/index.html` ab v24. Privilegierte DOM-/JavaScript-Bloecke werden beim Kolleg:innen-Build fail-closed entfernt. Neue Admin-Bloecke muessen zwischen `KGG_ADMIN_ONLY_START` und `KGG_ADMIN_ONLY_END` liegen.

## Freigabe und Rollback

Main ist Integrations- und Kandidatenstand, nicht Live. Die Pages-Quelle ist der
separate Branch `pages-live`. `release-control.yml` bereitet nur einen
kanalgebundenen Draft-PR auf diesem Branch vor; kein Workflow dieses Pfads
mergt oder entsperrt den Live-Branch automatisch.

- `stage_patient / patient`: exakter integrierter Main-SHA, exakter aktueller
  Live-SHA; nur vorhandener Patient-Runtime-Export (Original-Git-Bytes),
  kein Therapeuten-/APK-Update. Cache-Identitaet muss sich aendern, auch bei
  gleicher sichtbarer Versionsnummer. Bestehende Patient-Live-Umgebungsfreigabe
  und lokaler Stale-Client-Test bleiben erforderlich. Die persoenliche
  Environment-Freigabe erfolgt erst nach der unabhaengigen technischen
  Abnahme eines nicht mehr als Draft markierten Pages-PRs.
- `stage_admin / admin`: exakter integrierter Main-SHA, Live-SHA und neuer
  unveraenderlicher Release-ID. Verwendet den bestehenden Release-Builder
  bzw. byte-identische bereits vorbereitete Main-Artefakte. Die Admin-HTML,
  Direktlink-Version und beide Manifestprojektionen werden gemeinsam
  vorbereitet. Der Kolleg:innen-Kanal und alle APK-Angaben bleiben unveraendert.
  Release-IDs duerfen weder vorhandene Live-Artefakte ueberschreiben noch
  kollidierende vorbereitete Main-Artefakte ersetzen.
- `promote / colleague`: exakter bereits vorhandener Live-Release-ID; nur
  Kolleg:innen-Manifestprojektion, kein Admin-, Patient- oder APK-Update.
- `rollback`: exakter frueherer erfolgreich ausgelieferter Live-SHA und aktueller
  Live-SHA, bei Therapeut:innen zusaetzlich die Release-ID. Nur der gewaehlte
  Kanal; Therapeuten-Rollout-Code steigt auch beim Rollback. Patienten-Rollback
  erhaelt alte Runtime-Assets und wird mit dem vorhandenen lokalen Update-Smoke
  geprueft. Inkompatible alte Runtime-Vertraege werden blockiert. Historische
  Releases bleiben unveraenderlich. Alte native Promote-/Rollback-Dispatcher
  ohne SHA-Eingaben binden ihre immutable Release-ID an den aktuellen Live-Stand
  bzw. einen nachgewiesen erfolgreichen historischen Pages-Build; bei fehlendem
  Nachweis abbrechen und explizite SHAs verlangen.

Der vorhandene `required-gate` fuer Main bleibt unveraendert verpflichtend.
Auf einem Pages-PR wird aus geschuetztem Main ein unabhaengiger Verifier geladen:
SHA-/Base-Bindung, genau ein Commit direkt auf der erwarteten Live-Basis,
deterministische Reproduktion, exakte Git-Bytes, kein zusaetzlicher Pfad.
Patienten-PRs wiederholen den lokalen Browser-Smoke. Vorbereitung benoetigt
keine Environment-Freigabe und ist je Kanal separat serialisiert. Erst nach
erfolgreicher Pages-Pruefung eines Ready-Patienten-PRs wird patient-live
angefordert; danach werden Head und Base nochmals geprueft. Ohne diese
Freigabe besteht kein Required-Gate-PASS fuer den Patienten-Release. Das Rezept kopiert
ausschliesslich die zwei notwendigen, exakt gepinnten Workflowdateien aus Main
mit in den Live-Kandidaten, um den vorhandenen Required Gate zu verwenden.

Die vorhandenen Patienten-GPT-Live-Aufrufe integrieren nach ihrer bisherigen
Umgebungsfreigabe/CI-Pruefung in Main und bereiten dann einen Pages-Draft vor.
Sie behaupten nicht mehr, der Main-Merge sei live. Main-Admin-Beta-PRs und
Mobile-Inbox bleiben Kandidatenvorbereitung; danach den passenden
Pages-Release-PR erzeugen.

**Freigabe und automatisches Live-Schalten nach Owner-Approval:** Jeder Pages-PR
(`patient`, `admin` und `colleague`) durchlaeuft zuerst `pages-gate` und danach
die ausdrueckliche Owner-Freigabe (`Kayus24`) in der GitHub-Umgebung
`patient-live` (`pages-patient-approval` bzw. `pages-therapist-approval`). Erst
danach wird `required-gate` gruen. Sobald `KGG Required Gate` fuer einen
`pages-release/*`-PR gruen abgeschlossen ist, prueft
`.github/workflows/kgg-pages-publish-approved.yml` auf geschuetztem `main`
erneut fail-closed den exakten Head-/Base-SHA, den echten GitHub-Approval-Nachweis
von `Kayus24` und `kgg_pages_release.py verify`, fuehrt den regulaeren
Squash-Merge ohne `--admin`-Bypass mit `KGG_PATIENT_AUTOMATION_TOKEN` aus (damit
der echte GitHub-Pages-Build automatisch startet) und verifiziert anschliessend
den fertigen Pages-Build fuer den exakten Merge-SHA. Voraussetzung ist, dass der
Branchschutz auf `pages-live` weiterhin `required-gate`, strikte Basis,
`enforce_admins` und PR-Pflicht erzwingt, aber `lock_branch` einmalig auf `false`
steht. Rollback nie per Force-Push oder Ruecksetzen von Main.

## Kosten und Geheimnisse

Die Pipeline benoetigt nur GitHub Pages, Actions und eine auf dieses Repository begrenzte GitHub App. Tokens bleiben in GitHub beziehungsweise im Android Keystore. HTML, Manifest und Actions-Logs enthalten keine Tokens oder API-Keys.
