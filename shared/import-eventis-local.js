(function (globalny) {
  "use strict";

  const arkusz = globalny.NarzedziaArkuszaEventis || (typeof require === "function" ? require("./arkusz") : null);
  const terminy = globalny.NarzedziaTerminowEventis || (typeof require === "function" ? require("./terminy") : null);
  const kolejka = globalny.NarzedziaKolejkiEventis || (typeof require === "function" ? require("./kolejka-eventis") : null);
  const adresZrodla = "https://eventis.local";
  const limitImportu = 300;
  const formatDat = /^(?:(?:od:\s*)?\d{4}[-.]\d{2}[-.]\d{2}(?:\s*(?:do:?|[-–—])\s*\d{4}[-.]\d{2}[-.]\d{2})?|\d{1,2}\.\d{1,2}\.\d{4}(?:\s*(?:do:?|[-–—])\s*\d{1,2}\.\d{1,2}\.\d{4})?|\d{1,2}\s*[-–—]\s*\d{1,2}\.\d{1,2}\.\d{4})$/i;
  const polaWiersza = new Set(["identyfikator", "stanSemper", "potwierdzony", "tytul", "daty", "miasto", "uczestnicy"]);

  function tekst(wartosc, limit) {
    return typeof wartosc === "string" && wartosc.length <= limit ? wartosc.trim() : "";
  }

  function sprawdzWiersz(wiersz) {
    if (!wiersz || typeof wiersz !== "object" || Array.isArray(wiersz)
      || Object.keys(wiersz).some(pole => !polaWiersza.has(pole))) return { powod: "Nieznana struktura wiersza" };
    if (wiersz.stanSemper === "wykryty") return { stan: "wykryte" };
    if (wiersz.stanSemper === "obsluzony") return { stan: "obsluzone" };
    if (wiersz.stanSemper !== "brakuje") return { powod: "Nieznany status SEMPER" };
    if (wiersz.potwierdzony !== true) return { powod: "Brak potwierdzenia szkolenia w źródle" };
    const identyfikator = tekst(wiersz.identyfikator, 120);
    if (!/^[\w.-]+$/.test(identyfikator)) return { powod: "Brak poprawnego identyfikatora wiersza" };
    const daty = tekst(wiersz.daty, 80);
    const pelneDatyPolskie = daty.split(/(?<=\d{4})\s*(?:do:?|[-–—])\s*(?=\d{1,2}\.)/i);
    let zakres = null;
    if (formatDat.test(daty)) {
      zakres = pelneDatyPolskie.length === 2
        ? { start: terminy.dateRangeFromText(pelneDatyPolskie[0])?.start, end: terminy.dateRangeFromText(pelneDatyPolskie[1])?.end }
        : terminy.dateRangeFromText(daty);
    }
    if (!arkusz.czyPoprawnyZakresDat(zakres)) return { powod: "Brak daty lub nieprawidłowy zakres dat" };
    const miasto = tekst(wiersz.miasto, 120);
    if (!/\p{L}/u.test(miasto)) return { powod: "Brak lokalizacji" };
    const uczestnicy = wiersz.uczestnicy ?? null;
    if (uczestnicy !== null && (!Number.isSafeInteger(uczestnicy) || uczestnicy < 0)) return { powod: "Nieprawidłowa liczba uczestników" };
    const rekord = arkusz.utworzRekordArkusza({
      status: "CONFIRMED",
      title: tekst(wiersz.tytul, 1000),
      ...zakres,
      city: /^online$/i.test(miasto) ? "Online" : miasto,
      participants: uczestnicy
    });
    if (!rekord.normalizedTitle) return { powod: "Brak tytułu szkolenia" };
    return { stan: "brakujace", rekord, identyfikator, klucz: arkusz.recordKey(rekord) };
  }

  function klasyfikujWiersze(wiersze) {
    const licznikId = new Map();
    for (const wiersz of wiersze) {
      const identyfikator = tekst(wiersz?.identyfikator, 120);
      licznikId.set(identyfikator, (licznikId.get(identyfikator) || 0) + 1);
    }
    return Array.from(wiersze, (wiersz, indeks) => {
      const wynik = sprawdzWiersz(wiersz);
      if (wynik.rekord && licznikId.get(wynik.identyfikator) !== 1) return { indeks, powod: "Powtórzony identyfikator wiersza" };
      return { ...wynik, indeks };
    });
  }

  function przygotujImport(wiersze, obecnaKolejka, operacje) {
    const pozycje = klasyfikujWiersze(wiersze).filter(pozycja => pozycja.rekord);
    const zajeteId = new Set(obecnaKolejka.map(element => element?.id));
    for (const operacja of Object.values(operacje || {})) {
      for (const identyfikator of operacja?.queueItemIds || []) zajeteId.add(identyfikator);
    }
    const wolnePozycje = pozycje.filter(pozycja => !zajeteId.has(kolejka.kluczKolejki("SEMPER", pozycja.klucz)));
    const przygotowane = kolejka.przygotujElementyKolejki(wolnePozycje.map(pozycja => pozycja.rekord), obecnaKolejka.filter(Boolean), { organization: "SEMPER" });
    const wedlugKlucza = new Map();
    for (const pozycja of wolnePozycje) {
      if (!wedlugKlucza.has(pozycja.klucz)) wedlugKlucza.set(pozycja.klucz, pozycja);
    }
    const indeksyNowych = przygotowane.items.map(element => wedlugKlucza.get(element.recordKey).indeks);
    const elementy = przygotowane.items.map(element => ({
      ...element,
      source: "EVENTIS_LOCAL",
      metadaneZrodla: { adres: `${adresZrodla}/`, identyfikatorWiersza: wedlugKlucza.get(element.recordKey).identyfikator }
    }));
    return { elementy, indeksyNowych, duplikaty: pozycje.length - elementy.length, odrzucone: wiersze.length - pozycje.length };
  }

  function czyAdresImportu(adres) {
    try {
      const url = new URL(adres);
      return url.origin === adresZrodla && url.pathname === "/" && !url.username && !url.password;
    } catch { return false; }
  }

  const interfejs = { adresZrodla, limitImportu, klasyfikujWiersze, przygotujImport, czyAdresImportu };
  globalny.NarzedziaImportuEventisLocal = interfejs;
  if (typeof module !== "undefined" && module.exports) module.exports = interfejs;
})(globalThis);
