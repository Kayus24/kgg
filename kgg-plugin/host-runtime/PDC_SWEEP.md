# AP2 · KGG-Browseraufnahmen über PDC

Der lokale Host bindet den vorhandenen KGG-stdio-Server an den privaten PDC-Dispatch. Die aktivierte ChatGPT-Runtime, der Tool-Katalog und die Dateien von #398 bleiben unverändert. Der Adapter eignet sich nur für freigegebene synthetische Preview-Aufnahmen auf DESKTOP-69P6967.

## Anschluss

Der vertrauenswürdige Host stellt unter `output/ui-lab-pdc/<session_id>/request.json` eine neue, nur für ihn beschreibbare Datei bereit. Das Verzeichnis muss für PDC und Host identisch aufgelöst werden. Es enthält keine Patientendaten oder Zugangsdaten. Die Felder sind `synthetic: true`, numerische `pr`, der lokal geprüfte `build` aus `pdc_sweep.fingerprint()`, die vorhandene KGG-`session` und die geordnete Liste `viewports`. Vor dem Dispatch Preview und SHA, Herkunft der Dateien, gültige Lease, Actor und Berechtigungen prüfen. Der Fingerabdruck erkennt Änderungen und ersetzt keine Autorisierung.

`pdcSweep({pdc, local, worker, session, actor, operation, attempt})` aus `pdc_sweep.mjs` erhält die zwei vorhandenen Host-Zugriffe. Der Host setzt den absoluten, geprüften Pfad von `pdc_sweep.py` als `worker`. Der Chat liefert weder Dateipfade noch Befehle. `pdc(name, args)` liefert strukturierte Antworten von `host_status` und `call_submit`. `local(op, sid, actor, n)` ruft mit einer Argumentliste den gleichen Python-Interpreter mit `-B <worker> <op> <sid> <actor> <n>` auf und liest bei Exit 0 das JSON.

1. `run_width_sweep` mit Versuch 1 reserviert einmalig den Plan. PDC startet den Worker über `dc_start_process`. Job-ID, Request-ID und Call-ID aufbewahren. Den Turn beenden. Bei unklarer Annahme erst `get_tool_result` und Checkpoint prüfen. Kein erneuter Dispatch auf Verdacht.
2. `get_session_status` und `get_test_evidence` mit derselben Sitzung lesen den geprüften Checkpoint. Ein erfolgreicher PDC-Aufruf bestätigt nur den Dispatch. Nur der letzte logische Sweep meldet ein Abschlussereignis. Die Aufnahmen prüfen keine visuelle Übereinstimmung.
3. `stop` bindet den Marker an den aktuellen Versuch. Der Worker wartet in Abständen von höchstens 100 ms auf die laufende stdio-Antwort. Er verwendet für Abbruch und Timeout die vorhandene Bereinigung aus `real_browser.py`. Das Gesamtbudget beträgt höchstens 30 Sekunden aktiver Zeit und endet spätestens mit der Lease. Das Ende der Prozesse wird separat kontrolliert. Für die Abnahme Worker, Kindprozesse und PDC-Shell unabhängig prüfen.
4. Nur nach `stopped`, bestätigtem Prozessende und gültiger Lease mit `resume` und der nächsten Versuchszahl fortsetzen. Bereits bestätigte PNGs bleiben unverändert. Der Worker prüft ihre Hashes, setzt beim ersten offenen Index an und übernimmt das Restbudget. Jeder Aufruf nutzt einen isolierten KGG-Server mit einer vom Index abgeleiteten Untersitzung. Ein abgebrochener, unbestätigter Screenshot kann neu aufgenommen werden. Der Ablauf ist auf lesende Screenshots beschränkt.
5. Bei fehlender Bestätigung, Drift oder Absturz keine automatische Wiederholung. `unknown`, `failed` und `completed` lassen keine Fortsetzung zu. Ist die Lease abgelaufen, den gesicherten Nachweis verwenden. Die CLI erstellt keine Ersatz-Lease.

## Gezielte Prüfung

Im Worktree über PowerShell ausführen.

```powershell
$env:PYTHONPATH = 'release-pipeline'
python -B -m unittest test_kgg_ui_lab_pdc_sweep test_kgg_real_browser_bridge.RealBrowserForegroundBudgetContractTests -v
node --check kgg-plugin/host-runtime/pdc_sweep.mjs
```

Der Hängertest startet ausschließlich lokale synthetische Prozesse. Für die echte Abnahme nach einer bestätigten Aufnahme während der nächsten Aufnahme `running` und den Browserprozess belegen, Stopp anfordern, das Ende innerhalb von drei Sekunden prüfen und erst danach fortsetzen. Den ersten PNG-Hash und die Erstellzeit sowie genau ein Abschlussereignis kontrollieren. Die Abnahme über den normalen Chat bleibt ein eigener Schritt.
