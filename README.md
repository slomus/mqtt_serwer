# mqtt_serwer

Prosty serwis Node.js, który łączy się z brokerem MQTT, subskrybuje tematy (domyślnie `ogrod/#`) i zapisuje wszystkie wiadomości do bazy SQLite.

## Szybki start

1. Skonfiguruj zmienne środowiskowe w pliku `.env` (przykład w `.env.example`). Domyślnie ustawiono broker `mqtt://czekopi.ddns.net:1883` i tematy `ogrod/#`.
2. Zainstaluj zależności:
   ```bash
   npm install
   ```
3. Uruchom serwis:
   ```bash
   npm start
   ```

Wiadomości trafiają do bazy `./data/messages.db` w tabeli `messages` (kolumny: `id, topic, payload, qos, retain, ts`).

## Zmienne środowiskowe
- `MQTT_URL`: adres brokera (np. `mqtt://host:1883`)
- `MQTT_USERNAME`, `MQTT_PASSWORD`: dane logowania (opcjonalne)
- `MQTT_TOPICS`: lista tematów (np. `ogrod/#,inne/#`)
- `CLIENT_ID_PREFIX`: prefiks identyfikatora klienta MQTT
- `DB_PATH`: ścieżka do pliku bazy SQLite

## Uwaga: Node vs Python
Do prostego ingestu MQTT obie opcje są dobre. Node.js (`mqtt`) daje bardzo prostą implementację i świetnie sprawdza się jako lekki, ciągle działający proces. Python (`paho-mqtt` + `sqlite3`) jest równie dobry, jeśli preferujesz ekosystem Pythona. Ten projekt używa Node.js dla szybkości wdrożenia.
