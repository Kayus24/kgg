# KGG Praxis-Programm

Kleines Programm für einen Windows-Computer in der Praxis. Es speichert die Konten und prüft, wer freigegeben ist. Die Übungen liegen in Google Drive, und die Handys lesen und schreiben sie dort direkt. Der Computer gibt freigegebenen Konten nur einen Schlüssel zum Lesen, der etwa eine Stunde gilt, und zum Hochladen eine Adresse für die eigene Datei. Es nutzt nur die Go-Standardbibliothek.

**Stand:** Mit echtem Google Drive und beiden Apps im Emulator getestet, noch nicht mit echten Handys.

## Bauen und testen

```
go test ./...
python client_test.py --json-jar <org.json-Jar>   # App-Verbindung gegen das echte Programm
node ui_test.cjs --json-jar <org.json-Jar>        # Haupt-App und Kollegen-App gegen das echte Programm (braucht playwright, jsqr)
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o KGG-Praxis.exe .
```

## Seite hinter dem QR-Code

`beitritt/index.html` fragt nach einem vorhandenen Konto, bietet die Kollegen-App zum Laden an und öffnet sie über `kggpraxis://beitritt`. Die Daten aus dem QR-Code stehen hinter `#` und gehen nicht an den Webserver. Die App verbindet sich erst, wenn man es dort bestätigt.

- Die Seite bietet nur eine Kollegen-App ab Version **v408** an (`FIRST_VERSION`). Frühere Versionen kennen keine Praxis-Konten.
- Die Seite ist noch **nicht** Teil der Freigabe-Werkzeuge für GitHub Pages. Vor dem Aushängen des QR-Codes muss sie zusammen mit der neuen App nach `pages-live`.

## Betrieb

- Das Programm hat kein Fenster. Ein Doppelklick öffnet die Einrichtungsseite, auch wenn es schon läuft. Beenden: im Task-Manager. Meldungen stehen in `kgg-praxis.log` im Datenordner.
- Automatischer Start: auf der Einrichtungsseite „Mit Windows starten“ antippen. Das Programm startet dann bei jeder Anmeldung dieses Windows-Benutzers, nicht schon davor. Wird die Programmdatei verschoben, einmal neu einschalten.
- Erster Start: `http://127.0.0.1:8788` am selben Computer öffnen und das Verwaltungskonto anlegen. Danach zeigt dieselbe Seite den QR-Code zum Drucken und zum Verbinden der Haupt-App.
- Die App-Schnittstelle läuft verschlüsselt auf Port 8787. Sie beantwortet nur Adressen aus privaten Netzen. Den Port **nicht** im Router freigeben.
- Daten: `%AppData%\KGG-Praxis`. Andere Orte: `-data <Ordner>`, `-backup <Ordner>`.
- Sicherung: einmal am Tag, 14 Stände, mit einer Kopie der Übungen aus Drive im Ordner `uebungen`. Standard ist der Unterordner `backups`, besser ist ein anderes Laufwerk. Die Sicherung enthält den privaten Schlüssel und die Google-Anmeldung und gehört nicht in einen öffentlichen Ordner.
- Wiederherstellen: Programm beenden und den Inhalt eines Tagesordners in den Datenordner kopieren.
- Übungen wiederherstellen: Fehlt die Datei eines Geräts in Drive, lädt das Gerät seine Übungen beim nächsten Abgleich neu hoch. Ein automatisches Zurückspielen aus der Sicherung gibt es noch nicht.
- Verwaltungspasswort vergessen: einmal mit `-reset-admin` starten und neu einrichten.

## Google Drive verbinden (einmalig)

Am besten mit einem eigenen Google-Konto für die Praxis.

1. Auf https://console.cloud.google.com ein Projekt anlegen und unter „APIs und Dienste“ die **Google Drive API** aktivieren.
2. Den Zustimmungsbildschirm einrichten: Nutzertyp „Extern“, Bereich nur `drive.file`.
3. Den Status auf **„In Produktion“** stellen. Bleibt er auf „Test“, endet die Anmeldung nach 7 Tagen.
4. Unter „Clients“ einen OAuth-Client vom Typ **Desktop-App** anlegen und die JSON-Datei herunterladen.
5. Unter „IAM und Verwaltung“, „Dienstkonten“ ein **Dienstkonto** ohne Rollen anlegen. Bei „Schlüssel“ einen neuen Schlüssel vom Typ JSON erstellen und herunterladen.
6. Am Praxis-Computer `http://127.0.0.1:8788` öffnen, beide Dateien nacheinander auswählen und „Mit Google anmelden“. Das Programm legt den Ordner „KGG Praxis-Übungen“ an und gibt dem Dienstkonto dort nur Leserecht.
7. „Verbindung und Löschsperre prüfen“ antippen. Eine kleine Prüfdatei zeigt, ob Google die Sperre wirklich durchsetzt.

Beide Dateien geheim halten und nach dem Übernehmen aus „Downloads“ löschen.

**Probelauf:** Mit `-probe`, oder wenn die Programmdatei „probe“ im Namen hat, nutzt das Programm einen eigenen Datenordner (`KGG-Praxis-Probe`) und den Drive-Ordner „KGG Praxis-Übungen PROBE“.

## Wer darf was

- Die Handys lesen mit dem Schlüssel des Dienstkontos. Google lehnt damit jedes Ändern und Löschen ab, auch von einem manipulierten Gerät.
- Zum Hochladen holt sich das Handy im Praxis-Netz eine Adresse, die nur den Inhalt der eigenen Datei annimmt. Der Inhalt geht direkt zu Google, nicht über den Computer. Der Dateiname enthält das Konto und kommt vom Programm.
- Löscht jemand eine Übung in der App, gilt das nur auf dem eigenen Gerät. Für alle gilt es bei der Verwaltung und bei Personen, denen sie „Löschen für alle“ erlaubt. Die Erlaubnis gilt nur für spätere Löschungen, sobald das Gerät der Person beim Abgleich davon erfährt.
- Übungen ändern können alle freigegebenen Personen. Dagegen hilft die tägliche Sicherung auf dem Computer.
- Nach „Zugriff beenden“ gilt ein schon ausgegebener Leseschlüssel noch bis zu einer Stunde, eine ungenutzte Adresse zum Hochladen bis zu einer Woche. Neue gibt es nur im Praxis-Netz.

## Schnittstelle (`/v1`, JSON)

Anmeldung über `Authorization: Bearer <token>`. Fehler kommen als `{"error":"code"}`.

| Aufruf | Wer | Zweck |
|---|---|---|
| `GET /info` | alle | Programm erkennen |
| `POST /register` `{joinCode,name,password,avatar}` | alle mit Praxis-Code | Konto anfragen, Status `pending`. Das Passwort darf beliebig kurz oder lang sein, nur nicht leer. Eine ganze Anfrage ist auf 16 KB begrenzt. |
| `POST /login` `{name,password}` | alle | Anmelden |
| `GET /me`, `POST /logout`, `POST /me/password` `{old,new}` | angemeldet | Eigenes Konto |
| `GET /drive`, `GET /drive/{refused}` | freigegeben | Leseschlüssel, Ordner und Restzeit; `{refused}` ist der SHA-256 eines abgelehnten Schlüssels |
| `POST /drive/upload` `{device}` | freigegeben | Adresse zum Hochladen der eigenen Datei |
| `POST /admin/accounts/{id}/delete-right` `{allowed}` | Verwaltung | „Löschen für alle“ erlauben oder sperren |
| `GET /admin/accounts`, `DELETE /admin/accounts/{id}` | Verwaltung | Konten |
| `POST /admin/accounts/{id}/status` `{status}` | Verwaltung | `approved`, `rejected`, `revoked` |
| `POST /admin/accounts/{id}/password` `{password}` | Verwaltung | Passwort zurücksetzen |
| `GET /admin/join`, `POST /admin/join/rotate` | Verwaltung | Daten für den QR-Code, Code ersetzen |

Die App prüft jedes Übungsdokument vor dem Hochladen und nach dem Laden mit `KggDriveSyncTransport.java` (`exercise-bank-packages-v2`): nur Übungen mit Bildern. Unbekannte Felder, auch Patientendaten, werden abgelehnt.

Die App vertraut dem selbst erstellten Zertifikat nur über den Fingerabdruck (`fingerprint`, SHA-256 des Zertifikats) aus dem QR-Code.
