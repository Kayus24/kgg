# Praxislabor für KGG

Hier können wir mit erfundenen Konten die Bibliothek, die Anzeige im Kollegen-Editor und die Sperre eines Geräts prüfen. Die getrennte Google-Probe verwendet genau eine fest vorgegebene Übung. Die beiden Teile tauschen keine Daten miteinander aus.

## Browserprobe auf diesem PC

Vorausgesetzt sind Node mit `node:sqlite`, die festgelegten Abhängigkeiten aus `release-pipeline/package-lock.json` und die bereits installierten Playwright-Browser. Im Projektstamm in PowerShell starten.

```powershell
node -e "require('./release-pipeline/kgg-praxis-v3/server.cjs').startLab().then(lab => console.log(lab.url + '/join'))"
```

1. Die ausgegebene Adresse in einem frischen lokalen Testprofil öffnen. Der Server lauscht nur auf `127.0.0.1`. Die HTML-Datei braucht diesen Server.
2. Unter einem Namen wie „Labor A1“ mit einem neu erzeugten Testpasswort von 12 bis 128 Zeichen registrieren. Keine persönlichen Daten eingeben. Der Name beginnt mit „Labor “, danach folgen ein bis sechs Buchstaben oder Ziffern.
3. „Trizepsdrücken am Kabelzug“ öffnen. Zwei Bilder gehören zum Testeintrag. Der Editor zeigt wie vereinbart das erste Bild. Die Stufen bleiben im Katalog. Eine Übergabe der Stufen an die ausgelieferte Kollegen-App ist offen.
4. Zum Beenden im Terminal Strg+C drücken und das Testprofil schließen. Der Standardserver hält die drei SQLite-Datenbanken nur während dieses Prozesses. Das Profil kann noch lokale Daten enthalten. Offline gespeicherte Kopien lassen sich durch eine Sperre nicht zuverlässig aus der Ferne löschen.

Die Tests bedienen die Adminfunktionen direkt im lokalen Prozess. Der Zugang zu einer echten Praxis, die Art der Einladung und die Geräteabnahme bleiben offen. Die ursprüngliche Kollegen-Datei r0426 bleibt unverändert.

```powershell
node --test release-pipeline/kgg-praxis-v3/accounts.test.cjs
node --test release-pipeline/kgg-praxis-v3/speicherprobe.test.cjs
$env:KGG_COMPARE_ENGINE = 'chromium'
node --test release-pipeline/kgg-praxis-v3/browser.test.cjs
$env:KGG_COMPARE_ENGINE = 'webkit'
node --test release-pipeline/kgg-praxis-v3/browser.test.cjs
Remove-Item Env:KGG_COMPARE_ENGINE
```

Unter Windows-WebKit erfolgen Wiederöffnung aus dem Cache und Bildspeicherung in zwei getrennten Profilen. `KGG_FULL_WEBKIT=1` aktiviert auch den bisher nicht bestandenen Kombinationsfall.

## Google-Probe unter Personal Physio

Im bestehenden Projekt „KGG – Sync-Test v1“ die gespeicherte Datei `KggSpeicherprobe.gs` auswählen. `Code.gs` und das vorhandene Manifest beibehalten. Kein neues Deployment, kein Web-Endpunkt und keine Freigabe an andere Personen.

1. Im Projekt sind die V8-Laufzeit, der [erweiterte Drive-Dienst v3](https://developers.google.com/apps-script/advanced/drive) und genau der Bereich `https://www.googleapis.com/auth/drive.file` eingetragen. Das Manifest gehört zum bestehenden Google-Projekt. Die lokalen Tests prüfen die abgeglichene Skriptfassung und ihre Aufrufe. Vor einer Änderung die tatsächlichen Projekteinstellungen erneut abgleichen.
2. Zuerst nur `kggSpeicherprobeVorbereiten` starten. Max prüft Konto und Zustimmung selbst. Der erwartete [Zugriff auf mit der App verwendete Dateien](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) kann auch andere von dieser App erstellte oder für sie ausgewählte Dateien umfassen. Bei weitergehenden Rechten abbrechen. Die Vorprüfung sucht nur nach markierten Testordnern und liest die Zuordnung. Erwartet wird `BEREIT` oder `VORHANDEN` mit `neu=0`. Das bestätigt noch keinen Schreibtest.
3. Erst nach Freigabe der Speicherprobe `kggSpeicherprobeSchreiben` ausführen. Beim ersten Durchlauf kommen die zwei PNGs und zuletzt die Beschreibung in einen neu angelegten privaten Ordner. Der Sollwert ist `PASS` mit `geprueft=3` und bei leerem Start `neu=3`.
4. Danach `kggSpeicherprobeLesen` aufrufen. Erwartet werden `PASS`, `geprueft=3`, `neu=0` und dieselben Prüfsummen. Eine weitere vollständig bestätigte Schreibprobe muss `neu=0` liefern. Die Bilder werden anhand von Drive-Metadaten geprüft, der Inhalt der Übungsbeschreibung wird zurückgelesen.

| Datei | SHA-256 der festen Testdaten |
|---|---|
| bild-1.png | `464f7738a868b81d9d8e9ee77536d498a4ec33e84fd5b182bfa97d7fc3087ef7` |
| bild-2.png | `988fbed910c0c2479f9975662a0796c0be0a64ab99bdd5d7919c4214a0c4526c` |
| uebung.json | `d5fb500c3939ff126e3e3ae0434cdeb39ba909921689ad21afed7cdeb3503d1c` |

**Bei einem Abbruch** keine Zuordnungen löschen und keinen zweiten Ordner anlegen. Ein reines Lesen verändert das Schreibjournal nie. Bei verzögerter Anzeige kann ein späterer Leseversuch den vollständigen Bestand bestätigen. Bleibt ein vorgemerkter Eintrag aus, sind der private Testordner und die [Nutzereigenschaften](https://developers.google.com/apps-script/reference/properties/properties-service) `KGG_SPEICHERPROBE_V3` sowie `KGG_SPEICHERPROBE_V3_DATEIEN` manuell abzugleichen. Die Vorprüfung prüft die Anzahl der für die App sichtbaren markierten Ordner. Die späteren Zugriffe verwenden die gespeicherte Zuordnung. Bei Widersprüchen stoppen. Wegen des begrenzten Zugriffs lässt sich die Abwesenheit beliebiger fremder Dateien nicht nachweisen.

Den aktuellen Prüfumfang und offene Entscheidungen führt das [Arbeitsblatt](../../ARBEITSBLATT.md).
