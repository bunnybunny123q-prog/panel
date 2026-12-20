# Panel gangu

Czat, rangi i konsola dla ekipy. Node.js + WebSocket.

## Kody Marszałka i Mariana
Ustawiasz je w zmiennych środowiskowych (nie w kodzie):

- `MARSZALEK_CODE` – kod dla profilu Marszałek
- `MARIAN_CODE` – kod dla profilu Marian (developer)

Dopóki zmienna jest pusta albo nie istnieje, wejście na ten profil jest zablokowane.
Po ustawieniu kodu panel pyta o niego przy logowaniu. Po udanym logowaniu urządzenie
dostaje token i kolejnym razem nie pyta o kod.

Opcjonalnie: `GANG_NAME` (domyślnie „Syndykat”).

## Uruchomienie lokalnie
    npm install
    MARIAN_CODE=cokolwiek npm start
Panel: http://localhost:3000

## Render
1. Wrzuć repozytorium na GitHub.
2. Render → New → Web Service → wybierz repo (Build: `npm install`, Start: `npm start`),
   albo New → Blueprint (użyje `render.yaml`).
3. Environment → dodaj `MARSZALEK_CODE` i `MARIAN_CODE`.

Uwaga: na darmowym planie Rendera dysk jest tymczasowy, więc `data.json` (użytkownicy, exp)
znika po restarcie/redeployu. Do trwałych danych potrzebny jest płatny dysk (ustaw `DATA_FILE`
na ścieżkę na dysku) albo baza danych.
