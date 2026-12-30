# KGG Praxis-Programm

Kleines Programm für einen Windows-Computer in der Praxis. Es speichert Konten und geteilte Übungen und prüft bei jeder Anfrage, ob die Person freigegeben ist. Es nutzt nur die Go-Standardbibliothek.

**Stand:** Entwurf. Die Android-App enthält die Verbindung (`KggPracticeBridge.java`), aber noch keine Bedienoberfläche dafür.

## Bauen und testen

```
go test ./...
python client_test.py --json-jar <org.json-Jar>   # App-Verbindung gegen das echte Programm
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -o kgg-praxis.exe .
```

## Betrieb

- Erster Start: `http://127.0.0.1:8788` am selben Computer öffnen und das Verwaltungskonto anlegen.
- Die App-Schnittstelle läuft verschlüsselt auf Port 8787. Sie beantwortet nur Adressen aus privaten Netzen. Den Port **nicht** im Router freigeben.
- Daten: `%AppData%\KGG-Praxis`. Andere Orte: `-data <Ordner>`, `-backup <Ordner>`.
- Sicherung: einmal am Tag, 14 Stände. Standard ist der Unterordner `backups`, besser ist ein anderes Laufwerk. Die Sicherung enthält den privaten Schlüssel und gehört nicht in einen öffentlichen Ordner.
- Wiederherstellen: Programm beenden und den Inhalt eines Tagesordners in den Datenordner kopieren.
- Verwaltungspasswort vergessen: einmal mit `-reset-admin` starten und neu einrichten.

## Schnittstelle (`/v1`, JSON)

Anmeldung über `Authorization: Bearer <token>`. Fehler kommen als `{"error":"code"}`.

| Aufruf | Wer | Zweck |
|---|---|---|
| `GET /info` | alle | Programm erkennen |
| `POST /register` `{joinCode,name,password,avatar}` | alle mit Praxis-Code | Konto anfragen, Status `pending` |
| `POST /login` `{name,password}` | alle | Anmelden |
| `GET /me`, `POST /logout`, `POST /me/password` `{old,new}` | angemeldet | Eigenes Konto |
| `GET /sync` | freigegeben | Liste der Dokumente mit Prüfsumme |
| `GET /sync/{device}`, `PUT /sync` | freigegeben | Ein Dokument laden, eigenes speichern |
| `GET /admin/accounts`, `DELETE /admin/accounts/{id}` | Verwaltung | Konten |
| `POST /admin/accounts/{id}/status` `{status}` | Verwaltung | `approved`, `rejected`, `revoked` |
| `POST /admin/accounts/{id}/password` `{password}` | Verwaltung | Passwort zurücksetzen |
| `GET /admin/join`, `POST /admin/join/rotate` | Verwaltung | Daten für den QR-Code, Code ersetzen |

Das Übungsdokument folgt demselben Vertrag wie `KggDriveSyncTransport.java` (`exercise-bank-packages-v2`): nur Übungen mit Bildern. Unbekannte Felder, auch Patientendaten, werden abgelehnt.

Die App vertraut dem selbst erstellten Zertifikat nur über den Fingerabdruck (`fingerprint`, SHA-256 des Zertifikats) aus dem QR-Code.
