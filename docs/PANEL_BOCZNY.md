# Panel boczny Eventis

## Model (od 27.11.2026): jeden panel na okno

Panel jest włączony globalnie (`sidePanel.setOptions({path:"sidepanel.html",enabled:true})`) i otwierany
gestem użytkownika przez `sidePanel.open({windowId})`. Po jednym otwarciu zostaje widoczny przy przechodzeniu
między `/company`, `/company/listevents`, `/event/edit/:id`, `/event/add` i kolejnymi kartami Eventis.
Widok zawsze podąża za aktywną kartą okna; akcje trafiają wyłącznie do karty, której widok jest pokazany
(`identyfikatorKarty` + rewizja kontekstu + wersja widoku sprawdzane w pracowniku i w karcie).

Sprawdzone w prawdziwym Chromium (Edge 158, Chrome 157) — dlatego porzucono model per karta:

- `setOptions({tabId, path, enabled:true})` tworzy osobną, zamkniętą instancję panelu dla karty — nowa karta
  wymagała kliknięcia (przyczyna problemu z nagrania).
- `setOptions({tabId, enabled:false})` na obcej karcie **zamyka cały panel okna**; ponowne otwarcie wymaga gestu.
- Globalny panel bez nadpisań per karta pozostaje otwarty na nowych kartach, po nawigacji i odświeżeniu.

Ograniczenie Chrome: panelu nie da się ukryć na obcej domenie bez jego zamknięcia, ani otworzyć bez gestu
(`open()` nigdy nie jest wywoływane ze zdarzeń kart, okien ani restartu pracownika). Na obcych domenach panel
pokazuje więc neutralny komunikat „Asystent Eventis jest nieaktywny na tej stronie” — bez danych i bez akcji
(pracownik odmawia przekazania z kodem `NIE_EVENTIS`), a ikona rozszerzenia jest wyłączona.

Fallback: gdy natywny panel okna jest zamknięty (albo API niedostępne), na stronach Eventis automatycznie
pokazuje się panel pływający (`data-tryb-panelu="fallback-plywajacy"`) z przyciskiem przeniesienia do panelu
bocznego. Nie ma nakładki wymuszającej kliknięcie.

## Stan i komunikacja

- `OPEN`/`CLOSED` są per okno: `onOpened`/`onClosed` (Chrome 141/142) oraz port `panel-boczny`
  (`identyfikatorOkna`). Panel jest otwarty, dopóki istnieje jego dokument; `visibilityState=hidden`
  (zminimalizowane okno) nie zamyka go. Po restarcie pracownika port łączy się ponownie.
- Brak content scriptu (`Receiving end does not exist`, karta w trakcie ładowania) to kod `KARTA_NIEGOTOWA`:
  panel zachowuje treść (jako nieaktywną), ponawia z narastającym opóźnieniem 250 ms → 2 s oraz po
  `tabs.onUpdated(status=complete)` i sygnale `GOTOWY_KONTEKST_PANELU` z content scriptu.
- Po każdej akcji panel od razu pobiera nową wersję widoku.

## Testy

Testy MV3 używają tymczasowych profili i lokalnych odpowiedzi stron, bez zapisów
produkcyjnych. Obejmują gest content scriptu, nawigację, odświeżenie, dwie karty,
powrót z obcej strony, dwa okna, szybkie przełączanie, rzeczywisty restart pracownika
przez CDP i zamknięcie natywnym API. Pozostałe testy sprawdzają ochronę kontekstu,
wyścigi, brak nowych zdarzeń API, preferencje, skalę i regresję formularza/kolejki.

Ręczny przycisk X i przypięta ikona w interfejsie Chrome wymagają osobnego sprawdzenia
interakcyjnego. Test zamknięcia korzysta z `sidePanel.close`, a obsługę ikony sprawdza
test jednostkowy. Chrome 120 jest sprawdzany przez brak opcjonalnych API w atrapach;
nie uruchamiano historycznej przeglądarki. Integracje z produkcyjnym SEMPER/IIST
i Google Sheets nie są testowane sieciowo; ich istniejąca regresja pozostaje lokalna.

Walidacja: `npm run check`, `npm test`. Rzeczywisty Chrome można wybrać zmienną
`EVENTIS_KATEGORIE_PRZEGLADARKA=chrome` (domyślnie testy korzystają z Edge).

Wyniki z 10.11.2026: `npm run check` poprawny; pełne `npm test` w Edge 157.0.4341.46:
392/392; końcowe testy panelu, skalowania i przewijania w Chrome 156.0.8078.79:
18/18 (obejmują również ostatni dodany test spóźnionego widoku podczas edycji).
Wcześniejszy pełny przebieg w Chrome: 391/391. Żaden test nie został pominięty.

Zmodyfikowane pliki wykonawcze: `background.js`, `shared/host-panelu.js`, `sidepanel.js`,
`content/eventis.css`. Testy: `tests/panel-boczny.test.js`, `tests/panel-boczny-mv3.test.js`,
`tests/skala-panelu.test.js`, `tests/rozszerzenie-formularz.test.js`,
`tests/kolejka-formularz-dom.test.js`. Ten ostatni czeka na zakończenie istniejącej
animacji hover przed oceną koloru. Manifest, HTML i CSS panelu bocznego oraz skrypty
biznesowe listy i edycji Eventis nie wymagały zmian.
