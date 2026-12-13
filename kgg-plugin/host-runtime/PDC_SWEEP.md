# AP2 · KGG-Browseraufnahmen über PDC

Der lokale Host bindet den vorhandenen KGG-stdio-Server an den privaten PDC-Dispatch. Die aktivierte ChatGPT-Runtime, der Tool-Katalog und die Dateien von #398 bleiben unverändert. Der Adapter eignet sich nur für freigegebene synthetische Preview-Aufnahmen auf DESKTOP-69P6967.

## Anschluss

Der vertrauenswürdige Host stellt unter `output/ui-lab-pdc/<session_id>/request.json` eine neue, nur für ihn beschreibbare Datei bereit. Das Verzeichnis muss für PDC und Host identisch aufgelöst werden. Es enthält keine Patientendaten oder Zugangsdaten. Die Felder sind `synthetic: true`, numerische `pr`, der lokal geprüfte `build` aus `pdc_sweep.fingerprint()`, die vorhandene KGG-`session` und die geordnete Liste `viewports`. Vor dem Dispatch Preview und SHA, Herkunft der Dateien, gültige Lease, Actor und Berechtigungen prüfen. Der Fingerabdruck erkennt Änderungen und ersetzt keine Autorisierung.

Der Host berechnet beim Freigeben des Plans die Job-ID mit `pdc_sweep.digest([build, session, viewports])`. Er bindet diese ID, die Sitzungs-ID, den Actor, den geprüften absoluten Worker-Pfad und den verbundenen privaten MCP-Client einmalig. Nur die zurückgegebene Funktion darf Eingaben aus dem Chat empfangen.

```js
import {bindPdcSweep} from "./pdc_sweep.mjs";
const invoke = bindPdcSweep({client, worker, session, actor, jobId});
const receipt = await invoke({operation: "run_width_sweep", attempt: 1});
```

Der Adapter verwendet den vorhandenen `pdcSweep` und `client.callTool`. Node führt kurze lokale Prüfungen mit `execFile` aus. Ein vertrauenswürdiger Host mit eigenem Prozesszugriff kann `runFile(exe, argv)` bereitstellen, das nur bei Exit 0 den JSON-Text liefert. Die CLI prüft die gebundene Job-ID vor Reservierung, Lesen, Stopp und Ausführung. Ein abweichender oder unklarer PDC-Beleg ergibt `dispatch_unknown`. Über die feste Request-ID `kgg-<erste 40 Zeichen der Job-ID>-<Versuch>` und den Checkpoint abgleichen. Ein ChatGPT-Tool erfordert zusätzlich die Registrierung im freigegebenen Host.

Der gebundene Einstieg liest Status und Evidence und setzt den Stoppmarker lokal. Die CLI prüft dabei den Rechnernamen und die Auftragsbindung auch bei unerreichbarem PDC. Start und Resume prüfen zusätzlich den entfernten Host. Für jeden PDC-Aufruf gelten fünf Sekunden Wartezeit. Bei einem Timeout nach dem Absenden kann der Worker bereits laufen.

1. `run_width_sweep` mit Versuch 1 reserviert einmalig den Plan. PDC startet den Worker über `dc_start_process`. Job-ID, Request-ID und Call-ID aufbewahren. Den Turn beenden. Bei unklarer Annahme erst `get_tool_result` und Checkpoint prüfen. Kein erneuter Dispatch auf Verdacht.
2. `get_session_status` und `get_test_evidence` mit derselben Sitzung lesen den geprüften Checkpoint. Ein erfolgreicher PDC-Aufruf bestätigt nur den Dispatch. Nur der letzte logische Sweep meldet ein Abschlussereignis. Die Aufnahmen prüfen keine visuelle Übereinstimmung.
3. `stop` bindet den Marker an den aktuellen Versuch. Der Worker wartet in Abständen von höchstens 100 ms auf die laufende stdio-Antwort. Er verwendet für Abbruch und Timeout die vorhandene Bereinigung aus `real_browser.py`. Das Gesamtbudget beträgt höchstens 30 Sekunden aktiver Zeit und endet spätestens mit der Lease. Das Ende der Prozesse wird separat kontrolliert. Für die Abnahme Worker, Kindprozesse und PDC-Shell unabhängig prüfen.
4. Nur nach `stopped`, bestätigtem Prozessende und gültiger Lease mit `resume` und der nächsten Versuchszahl fortsetzen. Bereits bestätigte PNGs bleiben unverändert. Der Worker prüft ihre Hashes, setzt beim ersten offenen Index an und übernimmt das Restbudget. Jeder Aufruf nutzt einen isolierten KGG-Server mit einer vom Index abgeleiteten Untersitzung. Ein abgebrochener, unbestätigter Screenshot kann neu aufgenommen werden. Der Ablauf ist auf lesende Screenshots beschränkt.
5. Bei fehlender Bestätigung, Drift oder Absturz keine automatische Wiederholung. `unknown`, `failed` und `completed` lassen keine Fortsetzung zu. Ist die Lease abgelaufen, den gesicherten Nachweis verwenden. Die CLI erstellt keine Ersatz-Lease.

## Gezielte Prüfung

### Isolierter MCP-Testhost

Ein separater Testhost kann mit seinem vorhandenen `McpServer` und Zod die Funktion `registerPdcSweep(server, z, {client, worker, session, actor, jobId})` vor dem Verbinden einmal aufrufen. Der Host prüft und bindet vorher genau einen synthetischen Plan wie oben beschrieben. Der private PDC-Client bleibt im Host. Die Registrierung ist explizit und verändert weder den Standardserver noch den aktiven Katalog.

Mit `tools/list` das Werkzeug `control_width_sweep` prüfen. `tools/call` erhält ausschließlich `operation` und `attempt`. Für Versuch 1 mit `run_width_sweep` starten. Mit `get_session_status` und `get_test_evidence` den aktuellen Versuch lesen. Nach `stop` den Zustand `stopped` und das Ende des Prozessbaums einschließlich Shell unabhängig bestätigen. Erst dann `resume` mit Versuch 2 senden. Bei `dispatch_unknown` denselben Auftrag abgleichen. Eine erneute Zustellung ist unzulässig. Der SDK-Test prüft auch zusätzliche Felder, unbekannte Operationen und ungültige Versuchszahlen vor jedem Seiteneffekt.

### Lokale Regression

Im Worktree über PowerShell ausführen.

```powershell
$env:PYTHONPATH = 'release-pipeline'
python -B -m unittest test_kgg_ui_lab_pdc_sweep test_kgg_real_browser_bridge.RealBrowserForegroundBudgetContractTests -v
node --check kgg-plugin/host-runtime/pdc_sweep.mjs
```

Der Hängertest startet ausschließlich lokale synthetische Prozesse. Für die echte Abnahme nach einer bestätigten Aufnahme während der nächsten Aufnahme `running` und den Browserprozess belegen, Stopp anfordern, das Ende innerhalb von drei Sekunden prüfen und erst danach fortsetzen. Den ersten PNG-Hash und die Erstellzeit sowie genau ein Abschlussereignis kontrollieren. Die Abnahme über den normalen Chat bleibt ein eigener Schritt.
