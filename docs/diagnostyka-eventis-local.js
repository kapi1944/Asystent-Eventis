// Uruchom w konsoli DevTools na zalogowanej stronie głównej eventis.local.
// Opcjonalnie zaznacz komórkę SEMPER w panelu Elements przed uruchomieniem, aby dostać też opis wybranego wiersza.
// Powtórz po załadowaniu tabeli i po zmianie filtra, aby porównać strukturę oraz liczbę wierszy.
(() => {
  if (location.origin !== "https://eventis.local" || location.pathname !== "/") return "Otwórz stronę główną eventis.local.";
  const staleEtykiety = /^(?:data|termin|szkolenie|tytuł|lokalizacja|miasto|SEMPER|IIST|do dodania|już dodane|historia|online|potwierdzone(?: szkolenie)?|zweryfikowano|wykryto|wczytywanie)[.!]?$/i;
  const czlonKlasy = /^(?:auto|status|semper|iist|found|existing|detected|verified|checked|manual|confirm(?:ed)?|pending|empty|added|loading|hidden|missing|badge|dot|row|cell|table|btn|history|spinner|page|filter|success|primary|secondary|danger|warning|border|info|active|disabled|check|mark|blue|green)$/i;

  function opisTekstu(wartosc) {
    const tekst = wartosc?.trim() || "";
    if (!tekst) return "pusty";
    if (staleEtykiety.test(tekst)) return tekst;
    if (/^[\d./\s–—-]+(?:\sdo\s[\d./\s–—-]+)?$/i.test(tekst) && /\d/.test(tekst)) return tekst.replace(/\d/g, "D");
    return "tekst";
  }

  function opis(element, glebokosc = 0) {
    const atrybuty = Object.fromEntries(element.getAttributeNames()
      .filter(nazwa => /^(?:data-|aria-|role$|id$|class$|onclick$|title$|datetime$|hidden$|style$|rowspan$|colspan$|value$|type$|href$)/.test(nazwa) && !/\d/.test(nazwa))
      .map(nazwa => {
        const wartosc = element.getAttribute(nazwa);
        const jawnyStan = /^(?:true|false|on|off|0|1|missing|detected|verified|found|existing|confirmed|pending|loading|done|checkbox|button)$/i.test(wartosc);
        return [nazwa, (nazwa.startsWith("data-") || nazwa.startsWith("aria-") || nazwa === "type") && jawnyStan ? wartosc : Boolean(wartosc)];
      }));
    const klasy = [...element.classList].filter(nazwa => nazwa.length <= 50 && nazwa.split(/[-_]+/).every(czlon => czlonKlasy.test(czlon)));
    const maPseudoelement = selektor => !["none", "normal"].includes(getComputedStyle(element, selektor).content);
    return {
      znacznik: element.localName,
      atrybuty,
      klasy,
      pominieteKlasy: element.classList.length - klasy.length,
      tekst: opisTekstu(element.textContent),
      widoczny: Boolean(element.getClientRects().length),
      przed: maPseudoelement("::before"),
      po: maPseudoelement("::after"),
      ...(element instanceof HTMLInputElement && element.type === "checkbox" ? { zaznaczony: element.checked } : {}),
      ...(glebokosc ? { dzieci: [...element.children].slice(0, 8).map(dziecko => opis(dziecko, glebokosc - 1)) } : {})
    };
  }

  function opiszWiersz(wiersz) {
    return { atrybutyWiersza: opis(wiersz).atrybuty, komorki: [...wiersz.cells].map(komorka => opis(komorka, 2)) };
  }

  const tabele = [...document.querySelectorAll("table")].slice(0, 12).map(tabela => {
    const wiersze = [...tabela.tBodies].flatMap(tresc => [...tresc.rows]);
    const naglowki = [...(tabela.tHead?.rows || [])];
    if (!naglowki.length && wiersze[0]?.querySelector("th")) naglowki.push(wiersze.shift());
    const warianty = new Map();
    for (const wiersz of wiersze.slice(0, 300)) {
      const struktura = opiszWiersz(wiersz);
      const klucz = JSON.stringify(struktura);
      warianty.set(klucz, (warianty.get(klucz) || 0) + 1);
    }
    return {
      tabela: opis(tabela),
      naglowki: naglowki.map(wiersz => [...wiersz.cells].map(komorka => opisTekstu(komorka.textContent))),
      wiersze: wiersze.length,
      analizowane: Math.min(wiersze.length, 300),
      warianty: [...warianty].sort((pierwszy, drugi) => drugi[1] - pierwszy[1]).slice(0, 12)
        .map(([klucz, liczba]) => ({ liczba, ...JSON.parse(klucz) }))
    };
  });
  const kopiowanie = document.querySelector("button#btn-kopiuj-semper");
  const wybrany = typeof $0 !== "undefined" ? $0?.closest?.("tr") : null;
  const zasoby = performance.getEntriesByType("resource").filter(wpis => new URL(wpis.name).origin === location.origin);
  const raport = {
    przycisk: kopiowanie ? opis(kopiowanie) : null,
    sekcje: [...document.querySelectorAll("h1,h2,h3,h4,summary,[role=tab]")].map(element => opisTekstu(element.textContent)).filter(tekst => staleEtykiety.test(tekst)),
    tabele,
    sygnalyPaginacji: document.querySelectorAll('[rel="next"],[rel="prev"],[aria-rowcount],[aria-rowindex],.pagination').length,
    liczbaSkryptow: document.scripts.length,
    zasobyLokalne: Object.fromEntries(["fetch", "xmlhttprequest", "script"].map(typ => [typ, zasoby.filter(wpis => wpis.initiatorType === typ).length])),
    ...(wybrany ? { wybranyWiersz: opiszWiersz(wybrany), indeksKomorki: $0.closest("td,th")?.cellIndex } : {})
  };
  console.log(JSON.stringify(raport, null, 2));
})();
