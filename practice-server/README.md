# KGG Praxis-Programm

Kleines Programm für einen Windows-Computer in der Praxis. Es speichert die Konten und prüft, wer freigegeben ist. Die Übungen liegen in Google Drive, und die Handys lesen und schreiben sie dort direkt. Der Computer gibt freigegebenen Konten nur einen Schlüssel dafür, der etwa eine Stunde gilt. Es nutzt nur die Go-Standardbibliothek.

**Stand:** Entwurf, noch nicht mit einem echten Google Drive, Praxis-Computer oder Handy getestet.

## Bauen und testen

```
go test ./...
python client_test.py --json-jar <org.json-Jar>   # App-Verbindung gegen das echte Programm
node ui_test.cjs --json-jar <org.json-Jar>        # Haupt-App und Kollegen-App gegen das echte Programm (braucht playwright, jsqr)
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -o kgg-praxis.exe .
```

## Seite hinter dem QR-Code

`beitritt/index.html` fragt nach einem vorhandenen Konto, bietet die Kollegen-App zum Laden an und öffnet sie über `kggpraxis://beitritt`. Die Daten aus dem QR-Code stehen hinter `#` und gehen nicht an den Webserver. Die App verbindet sich erst, wenn man es dort bestätigt.

- Die Seite bietet nur eine Kollegen-App ab Version **v408** an (`FIRST_VERSION`). Frühere Versionen kennen keine Praxis-Konten.
- Die Seite ist noch **nicht** Teil der Freigabe-Werkzeuge für GitHub Pages. Vor dem Aushängen des QR-Codes muss sie zusammen mit der neuen App nach `pages-live`.

## Betrieb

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
5. Am Praxis-Computer `http://127.0.0.1:8788` öffnen, die Datei auswählen und „Mit Google anmelden“. Das Programm legt den Ordner „KGG Praxis-Übungen“ an.

Grenzen des Schlüssels:
- Er öffnet nur Dateien, die dieses Programm angelegt hat, keine anderen Dateien im Drive.
- Innerhalb dieses Ordners kann jedes freigegebene Gerät technisch auch Dateien anderer Geräte ändern oder löschen. Dagegen hilft die tägliche Sicherung auf dem Computer.
- Nach „Zugriff beenden“ gilt ein schon ausgegebener Schlüssel noch bis zu einer Stunde. Einen neuen gibt es nur im Praxis-Netz.

## Schnittstelle (`/v1`, JSON)

Anmeldung über `Authorization: Bearer <token>`. Fehler kommen als `{"error":"code"}`.

| Aufruf | Wer | Zweck |
|---|---|---|
| `GET /info` | alle | Programm erkennen |
| `POST /register` `{joinCode,name,password,avatar}` | alle mit Praxis-Code | Konto anfragen, Status `pending` |
| `POST /login` `{name,password}` | alle | Anmelden |
| `GET /me`, `POST /logout`, `POST /me/password` `{old,new}` | angemeldet | Eigenes Konto |
| `GET /drive`, `GET /drive/{refused}` | freigegeben | Drive-Schlüssel, Ordner und Restzeit; `{refused}` ist der SHA-256 eines abgelehnten Schlüssels |
| `GET /admin/accounts`, `DELETE /admin/accounts/{id}` | Verwaltung | Konten |
| `POST /admin/accounts/{id}/status` `{status}` | Verwaltung | `approved`, `rejected`, `revoked` |
| `POST /admin/accounts/{id}/password` `{password}` | Verwaltung | Passwort zurücksetzen |
| `GET /admin/join`, `POST /admin/join/rotate` | Verwaltung | Daten für den QR-Code, Code ersetzen |

Die App prüft jedes Übungsdokument vor dem Hochladen und nach dem Laden mit `KggDriveSyncTransport.java` (`exercise-bank-packages-v2`): nur Übungen mit Bildern. Unbekannte Felder, auch Patientendaten, werden abgelehnt.

Die App vertraut dem selbst erstellten Zertifikat nur über den Fingerabdruck (`fingerprint`, SHA-256 des Zertifikats) aus dem QR-Code.
