# Asystent Eventis — v0.2.1

Rozszerzenie Chrome Manifest V3 do weryfikacji ogłoszeń i wprowadzania terminów SEMPER oraz IIST na liście i w formularzach Eventis.

Bieżące wydanie opisuje [historia zmian](CHANGELOG.md). Scenariusze weryfikacji, w tym próba SEMPER 567 bez zapisu, są w [checkliście testów](TEST_CHECKLIST.md).

## Co działa

- uruchamianie bez Tampermonkey jako rozszerzenie Manifest V3;
- panel boczny i pływający na liście ogłoszeń oraz na stronach dodawania i edycji Eventis;
- kolejka wielu ogłoszeń, ponowne wyszukanie pojedynczej karty oraz wybór istniejącego lub nowego ogłoszenia;
- osobne akcje wprowadzania pojedynczych terminów z kolejki i spoza kolejki oraz akcje zbiorcze korzystające z tych samych reguł formularza;
- profile SEMPER i IIST oraz ręczne przełączanie profilu;
- próba automatycznej identyfikacji profilu na podstawie konfigurowalnego tekstu widocznego na stronie;
- pobieranie stron źródłowych przez service worker rozszerzenia (cross-origin);
- parser SEMPER oparty na logice istniejącego userscriptu;
- parser IIST dla stron szczegółów szkolenia i znacznika `termin gwarantowany`;
- automatyczne wyszukiwanie SEMPER przez istniejące endpointy wyszukiwarki;
- pomocnicze wyszukiwanie IIST w aktualnym kalendarzu; jeżeli nie znajdzie szkolenia, można podać URL ręcznie;
- trwałe zapamiętywanie `organizacja + Eventis ID -> URL szkolenia` w `chrome.storage.local`;
- sugestie z wcześniej poznanych tytułów dla nowych identyfikatorów Eventis;
- ponowne użycie ręcznie zweryfikowanego powiązania, jeśli ogłoszenie i źródło pozostają zgodne;
- czerwona blokada przy bardzo niskiej zgodności tytułów;
- odczyt terminów już istniejących w formularzu Eventis;
- weryfikacja potwierdzeń źródłowych, kolejki i operatora przed uzupełnieniem formularza;
- wypełnianie brakujących terminów Eventis: data, miasto/online, region, gwarancja, cena, VAT i elementy pakietu;
- brak automatycznego kliknięcia zapisu Eventis — po wypełnieniu użytkownik musi zweryfikować formularz i zapisać go ręcznie;
- lokalna `pending operation` pozwalająca po przeładowaniu strony sprawdzić, czy dodawane terminy pojawiły się w Eventis;
- lokalny `sheetOutbox` dla pozycji oczekujących na powiązanie z komórkami arkusza;
- rejestrowanie sytuacji, w której potwierdzony termin już wcześniej istniał w Eventis;
- awaryjny import tekstu `POTWIERDZONE SZKOLENIE` / `ODPOTWIERDZONE`;
- parser kilku formatów dat (`YYYY-MM-DD`, `YYYY.MM.DD`, `28-29.09.2026`), lokalizacji i liczby osób;
- podświetlanie istniejących terminów z rekordów `ODPOTWIERDZONE` do ręcznej kontroli;
- lokalny audit log;
- strona ustawień i eksport całej pamięci rozszerzenia do JSON.

## Najważniejsza zasada bezpieczeństwa

Panel pokazuje tytuły Eventis i SEMPER/IIST oraz wynik podobieństwa. Wcześniej ręcznie zweryfikowane powiązanie można ponownie wykorzystać po sprawdzeniu zgodności pary. Dla pozostałych powiązań zgodność tytułów powyżej 95% pozwala na automatyczne potwierdzenie w bieżącej sesji. Niższy wynik wymaga ręcznego potwierdzenia lub blokuje operację, jeśli spadnie poniżej progu blokady.

## Instalacja testowa

1. Przygotuj lokalny katalog projektu.
2. Otwórz `chrome://extensions`.
3. Włącz **Tryb dewelopera**.
4. Kliknij **Załaduj rozpakowane**.
5. Wskaż katalog projektu zawierający `manifest.json`.
6. Otwórz stronę edycji lub dodawania szkolenia w Eventis.
7. W ustawieniach rozszerzenia ustaw inicjał operatora i — jeżeli to możliwe — charakterystyczne fragmenty tekstu kont SEMPER i IIST.

## Scenariusz pierwszego testu

1. Otwórz istniejące ogłoszenie SEMPER na Eventis.
2. Jeżeli rozszerzenie nie zna szkolenia, kliknij `Szukaj automatycznie` lub wklej prawidłowy link SEMPER.
3. Po prawidłowym pobraniu link zostanie zapamiętany.
4. Porównaj graficznie tytuł Eventis i tytuł źródłowy.
5. Jeśli panel wymaga weryfikacji, potwierdź zgodną parę przyciskiem `Potwierdzam zgodność tytułu i linku`.
6. Sprawdź listę potwierdzonych terminów i stan `JEST / BRAK`.
7. Kliknij `Uzupełnij brakujące potwierdzone`.
8. Zweryfikuj pola formularza Eventis.
9. Zapisz Eventis ręcznie.
10. Po powrocie na stronę rozszerzenie spróbuje potwierdzić zapis. Gdy Eventis nie pokaże jednoznacznego komunikatu sukcesu, pojawi się dodatkowy przycisk ręcznego potwierdzenia zapisu.

Przy kolejnym wejściu do tego samego ogłoszenia URL może załadować się z pamięci. Po błędzie zapisu panel pozwala sprawdzić formularz i ponowić próbę. Po odświeżeniu zapisane terminy są rozliczane na podstawie odczytu Eventis.

## Ograniczenia

### Google Sheets

Most Apps Script służy do odczytu arkusza. Wpisy przeznaczone do późniejszego powiązania z komórkami pozostają w lokalnym `sheetOutbox` ze statusem `PENDING_SHEET_MAPPING`.

### IIST — wyszukiwanie

Rozszerzenie odczytuje bezpośredni link IIST i rozpoznaje `termin gwarantowany`. Gdy wyszukiwanie nie rozstrzygnie dopasowania, można wskazać i zapamiętać adres ręcznie.

### ODPOTWIERDZONE

Rozszerzenie podświetla dokładny termin z wpisu `ODPOTWIERDZONE` według daty i lokalizacji. Usunięcie terminu z Eventis pozostaje czynnością ręczną.

### Detekcja konta Eventis

Można skonfigurować tekst charakterystyczny dla konta oraz ręcznie wybrać organizatora przełącznikiem `SEMPER / IIST` w panelu.

## Architektura

- `manifest.json` — Manifest V3, permissions i host permissions;
- `background.js` — service worker, cross-origin fetch oraz most do kontekstu MAIN dla edytorów rich-text;
- `content/eventis.js` — logika biznesowa, provider SEMPER/IIST, diff, UI, mapowania, outbox i audit;
- `content/lista-eventis.js` — lista ogłoszeń, dopasowanie rekordów, kolejka i plan otwarcia kart;
- `content/eventis.css` — panel i stany bezpieczeństwa;
- `sidepanel.js` i `shared/host-panelu.js` — widok boczny, synchronizacja z aktywną kartą i przekazywanie akcji;
- `options/*` — ustawienia i pamięć rozszerzenia.

## Źródła techniczne wykorzystane przy szkielecie MV3

- Chrome Extensions Manifest: https://developer.chrome.com/docs/extensions/reference/manifest
- Chrome permissions / host_permissions: https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions
- Chrome MV3: https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3
- Chrome Identity (do kolejnego etapu Google Sheets): https://developer.chrome.com/docs/extensions/reference/api/identity
- Google OAuth 2.0: https://developers.google.com/identity/protocols/oauth2
- Google Sheets API values.update: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/update
