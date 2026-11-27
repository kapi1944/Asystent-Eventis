(() => {
  "use strict";

  const narzedzia = globalThis.NarzedziaImportuEventisLocal;
  // Odczyt tabeli wymaga adaptera opartego na zweryfikowanym DOM, ładowanego w izolowanym świecie rozszerzenia.
  const odczytajWiersze = globalThis.odczytajWierszeEventisLocal;
  const selektorKopiowania = "button#btn-kopiuj-semper";
  const przycisk = utworz("button", "Importuj brakujące (0)");
  const wynik = utworz("span");
  const ostrzezenie = utworz("span");
  const pasek = utworz("span");
  pasek.id = "asystent-import-eventis-local";
  pasek.append(przycisk, ostrzezenie, wynik);
  wynik.setAttribute("role", "status");
  przycisk.type = "button";
  przycisk.disabled = true;
  let trwaAkcja = false;
  let zaplanowanoOdswiezenie = false;
  let podglad;

  function utworz(znacznik, tresc = "") {
    const element = document.createElement(znacznik);
    element.textContent = tresc;
    return element;
  }

  function odczytajListe() {
    if (!document.querySelector(selektorKopiowania)) return { problem: "Brak listy SEMPER." };
    if (typeof odczytajWiersze !== "function") return { problem: "Import oczekuje na weryfikację tabeli SEMPER." };
    try {
      const odczyt = odczytajWiersze(document);
      if (!Array.isArray(odczyt?.wiersze)) return { problem: odczyt?.problem || "Brak tabeli SEMPER." };
      if (odczyt.wiersze.length > narzedzia.limitImportu) return { problem: "Lista SEMPER przekracza limit importu." };
      return { ...odczyt, pozycje: narzedzia.klasyfikujWiersze(odczyt.wiersze) };
    } catch {
      return { problem: "Zmieniono strukturę tabeli SEMPER. Sprawdź listę ręcznie." };
    }
  }

  function odswiez() {
    const kopiowanie = document.querySelector(selektorKopiowania);
    if (!kopiowanie) {
      pasek.remove();
      return;
    }
    if (kopiowanie.nextElementSibling !== pasek) kopiowanie.after(pasek);
    if (przycisk.className !== kopiowanie.className) przycisk.className = kopiowanie.className;
    const { problem, pozycje = [] } = odczytajListe();
    const liczba = pozycje.filter(pozycja => pozycja.rekord).length;
    const problemy = pozycje.filter(pozycja => pozycja.powod);
    const etykieta = `Importuj brakujące (${liczba})`;
    const przyklady = problemy.slice(0, 3).map(({ indeks }) => indeks + 1);
    const komunikat = problem || (problemy.length ? `Do ręcznej weryfikacji: ${problemy.length} · wiersze ${przyklady.join(", ")}${problemy.length > 3 ? "…" : ""}.` : "");
    if (przycisk.textContent !== etykieta) przycisk.textContent = etykieta;
    if (ostrzezenie.textContent !== komunikat) ostrzezenie.textContent = komunikat;
    przycisk.disabled = trwaAkcja || Boolean(podglad?.open) || liczba === 0;
  }

  async function wyslij(wiadomosc) {
    const odpowiedz = await chrome.runtime.sendMessage(wiadomosc);
    if (!odpowiedz?.ok) throw new Error("Nie otrzymano potwierdzenia z rozszerzenia.");
    return odpowiedz;
  }

  function pokazPodglad(odczyt, kandydaci, { indeksyNowych, duplikaty }) {
    const dialog = utworz("dialog");
    dialog.id = "asystent-podglad-eventis-local";
    dialog.setAttribute("aria-labelledby", "asystent-naglowek-eventis-local");
    podglad = dialog;
    const naglowek = utworz("h2", "Import terminów SEMPER");
    naglowek.id = "asystent-naglowek-eventis-local";
    const policz = stan => odczyt.pozycje.filter(pozycja => pozycja.stan === stan).length;
    const problemy = odczyt.pozycje.filter(pozycja => pozycja.powod);
    const podsumowanie = utworz("p", [
      `Znalezione w SEMPER: ${odczyt.wiersze.length}`,
      `Wymagają dodania: ${kandydaci.length}`,
      `Wykryte w Eventis: ${policz("wykryte")}`,
      `Wcześniej obsłużone: ${policz("obsluzone")}`,
      `Duplikaty: ${duplikaty}`,
      `Problematyczne: ${problemy.length}`
    ].join(" · "));
    const lista = utworz("div");
    const noweIndeksy = new Set(indeksyNowych);
    const wybory = kandydaci.map((pozycja, indeks) => {
      const pole = utworz("input");
      pole.type = "checkbox";
      const nowy = noweIndeksy.has(indeks);
      pole.checked = nowy;
      pole.disabled = !nowy;
      const wybor = { zaznaczony: nowy, pozycja };
      pole.addEventListener("change", zdarzenie => {
        if (zdarzenie.isTrusted && nowy) wybor.zaznaczony = pole.checked;
      });
      const { title, start, end, city } = pozycja.rekord;
      const daty = start === end ? start : `${start} – ${end}`;
      const etykieta = utworz("label");
      etykieta.append(pole, utworz("span", `${title} · ${daty} · ${city} · ${nowy ? "Do dodania" : "Duplikat"}`));
      lista.append(etykieta);
      return wybor;
    });
    for (const { indeks, powod } of problemy) lista.append(utworz("p", `Wiersz ${indeks + 1}: ${powod}. Sprawdź na liście SEMPER.`));
    const anuluj = utworz("button", "Anuluj");
    const dodaj = utworz("button");
    anuluj.type = dodaj.type = "button";
    anuluj.className = dodaj.className = przycisk.className;
    anuluj.autofocus = true;
    const akcje = utworz("footer");
    akcje.append(anuluj, dodaj);
    dialog.append(naglowek, podsumowanie, lista, akcje);
    const wybrane = () => wybory.filter(({ zaznaczony }) => zaznaczony);
    function odswiezDodaj() {
      const liczba = wybrane().length;
      dodaj.textContent = `Dodaj ${liczba} ${liczba === 1 ? "termin" : liczba >= 2 && liczba <= 4 ? "terminy" : "terminów"} do kolejki`;
      dodaj.disabled = liczba === 0;
    }
    lista.addEventListener("change", odswiezDodaj);
    anuluj.addEventListener("click", zdarzenie => { if (zdarzenie.isTrusted) dialog.close(); });
    dialog.addEventListener("close", () => {
      dialog.remove();
      odswiez();
      if (!przycisk.disabled) przycisk.focus();
    });
    dodaj.addEventListener("click", async zdarzenie => {
      if (!zdarzenie.isTrusted || trwaAkcja || !dialog.open || !wybrane().length) return;
      trwaAkcja = true;
      dialog.close();
      const aktualny = odczytajListe();
      const wedlugId = new Map((aktualny.pozycje || []).filter(pozycja => pozycja.rekord).map(pozycja => [pozycja.identyfikator, pozycja]));
      const zaznaczone = wybrane();
      const wiersze = [];
      for (const { pozycja } of zaznaczone) {
        const biezaca = wedlugId.get(pozycja.identyfikator);
        if (biezaca && JSON.stringify(biezaca.rekord) === JSON.stringify(pozycja.rekord)) wiersze.push(aktualny.wiersze[biezaca.indeks]);
      }
      const zmienione = zaznaczone.length - wiersze.length;
      try {
        const { dodane, duplikaty, odrzucone } = wiersze.length
          ? await wyslij({ type: "MERGE_QUEUE_ITEMS", zrodlo: "EVENTIS_LOCAL", wiersze })
          : { dodane: 0, duplikaty: 0, odrzucone: 0 };
        wynik.textContent = `Dodano: ${dodane} · Pominięto: ${duplikaty + (wybory.length - zaznaczone.length)} · Odrzucono: ${odrzucone + zmienione}.`
          + (zmienione ? " Dane uległy zmianie. Otwórz podgląd ponownie." : "");
      } catch {
        wynik.textContent = "Brak potwierdzenia zapisu. Otwórz podgląd, aby sprawdzić kolejkę.";
      } finally {
        trwaAkcja = false;
        odswiez();
        if (!przycisk.disabled) przycisk.focus();
      }
    });
    odswiezDodaj();
    document.body.append(dialog);
    dialog.showModal();
  }

  przycisk.addEventListener("click", async zdarzenie => {
    if (!zdarzenie.isTrusted || trwaAkcja || podglad?.open) return;
    const odczyt = odczytajListe();
    const kandydaci = (odczyt.pozycje || []).filter(pozycja => pozycja.rekord);
    if (!kandydaci.length) return odswiez();
    trwaAkcja = true;
    wynik.textContent = "";
    odswiez();
    try {
      const podsumowanie = await wyslij({ type: "PODGLAD_IMPORTU_EVENTIS_LOCAL", wiersze: kandydaci.map(({ indeks }) => odczyt.wiersze[indeks]) });
      pokazPodglad(odczyt, kandydaci, podsumowanie);
    } catch {
      wynik.textContent = "Nie udało się odczytać kolejki. Spróbuj ponownie.";
    } finally {
      trwaAkcja = false;
      odswiez();
    }
  });

  function zaplanujOdswiezenie() {
    if (zaplanowanoOdswiezenie) return;
    zaplanowanoOdswiezenie = true;
    setTimeout(() => { zaplanowanoOdswiezenie = false; odswiez(); }, 0);
  }
  new MutationObserver(zmiany => {
    if (zmiany.some(({ target }) => !pasek.contains(target) && !podglad?.contains(target))) zaplanujOdswiezenie();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  document.addEventListener("change", zaplanujOdswiezenie);
  odswiez();
})();
