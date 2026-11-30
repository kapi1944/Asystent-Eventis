# Historia zmian

## 0.2.1 — 2026-11-30

Wydanie stabilizujące obsługę kolejki, kart ogłoszeń i formularza Eventis.

- Karty zachowują kolorystykę statusów, a dodatkowe akcje można zwinąć. Przy potwierdzonym braku ogłoszenia główną akcją jest `Utwórz nowe ogłoszenie`.
- Ponowne wyszukiwanie aktualizuje jedną kartę, zachowując otwarte sekcje, wpisane adresy i przewinięcie. Karta i plan otwarcia sprawdzają zgodność ID ogłoszenia z wynikiem weryfikacji.
- Fioletowa akcja wprowadza pojedynczy termin z kolejki, a zielona pojedynczy termin spoza kolejki. Akcje indywidualne i zbiorcze korzystają ze wspólnych reguł wypełniania i wykrywania duplikatów.
- Rozszerzenie ponownie wykorzystuje zgodne, zweryfikowane powiązania i umożliwia wznowienie pracy po błędzie zapisu. Operator sprawdza formularz i uruchamia zapis ręcznie.
- Panel boczny MV3 i pływający zachowują obsługę tych samych kart i akcji.

Walidacja obejmowała trzy pełne przebiegi po 435 testów, 10 powtórzeń testu ponownego wyszukiwania oraz ręczne sprawdzenie w Eventis. Instrukcja i diagnostyka scenariusza SEMPER 567 są w [checkliście testów](TEST_CHECKLIST.md#produkcja--semper-567-bez-zapisu).

## Wcześniejsze wersje manifestu

- `0.1.1` — pierwsza poprawkowa rewizja manifestu.
- `0.1.0` — pierwszy prototyp rozszerzenia MV3 dla formularza Eventis.
