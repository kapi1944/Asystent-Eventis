"use strict";
const test = require("node:test");
const asercje = require("node:assert/strict");
const pliki = require("node:fs");
const sciezka = require("node:path");
const maszyna = require("node:vm");
const { chromium: przegladarkaChromium } = require("playwright");
const importLocal = require("../shared/import-eventis-local");
const kolejka = require("../shared/kolejka-eventis");
const arkusz = require("../shared/arkusz");

const katalog = sciezka.resolve(__dirname, "..");
const adres = "https://eventis.local/";
function wiersz(zmiany = {}) {
  return { identyfikator: "termin-1", stanSemper: "brakuje", potwierdzony: true, tytul: "Prawo pracy", daty: "2026-11-23", miasto: "Online", ...zmiany };
}

function uruchomPracownika(magazyn = {}) {
  let odbierz;
  let liczbaZapisow = 0;
  const stan = { przedZapisem: async () => {} };
  const zdarzenie = { addListener() {} };
  const chrome = {
    tabs: { onRemoved: zdarzenie, query: async () => [] },
    runtime: { id: "test", onInstalled: zdarzenie, onMessage: { addListener(funkcja) { odbierz = funkcja; } } },
    storage: { local: {
      get: async klucze => structuredClone(Object.fromEntries((Array.isArray(klucze) ? klucze : [klucze]).map(klucz => [klucz, magazyn[klucz]]))),
      set: async dane => {
        if (dane.eventisImportQueue) { await stan.przedZapisem(); liczbaZapisow++; }
        Object.assign(magazyn, structuredClone(dane));
      }
    } }
  };
  const kontekst = maszyna.createContext({ chrome, console, URL, importScripts: (...nazwy) => nazwy.forEach(wczytaj) });
  function wczytaj(nazwa) {
    maszyna.runInContext(pliki.readFileSync(sciezka.join(katalog, nazwa), "utf8"), kontekst, { filename: nazwa });
  }
  wczytaj("background.js");
  function wyslij(wiadomosc, zmiany = {}) {
    const nadawca = { id: "test", frameId: 0, url: adres, origin: "https://eventis.local", tab: { id: 1, url: adres }, ...zmiany };
    return new Promise(rozwiaz => odbierz(wiadomosc, nadawca, odpowiedz => rozwiaz(structuredClone(odpowiedz))));
  }
  return { wyslij, stan, magazyn, zapisy: () => liczbaZapisow };
}

function wiadomosc(...wiersze) {
  return { type: "MERGE_QUEUE_ITEMS", zrodlo: "EVENTIS_LOCAL", wiersze };
}

test("Eventis Local klasyfikuje SEMPER oraz wymaga jawnego potwierdzenia i poprawnych danych", () => {
  const sprawdz = zmiany => importLocal.klasyfikujWiersze([wiersz(zmiany)])[0];
  asercje.equal(sprawdz({}).stan, "brakujace");
  asercje.equal(sprawdz({ stanSemper: "wykryty" }).stan, "wykryte");
  asercje.equal(sprawdz({ stanSemper: "obsluzony" }).stan, "obsluzone");
  for (const zmiany of [{ stanSemper: "?" }, { potwierdzony: false }, { daty: "" }, { daty: "2026-02-30" },
    { daty: "2026-11-25 do 2026-11-24" }, { daty: "2026-11-25 do ?" }, { miasto: "" }, { tytul: "" }, { identyfikator: "" }]) {
    asercje.ok(sprawdz(zmiany).powod, JSON.stringify(zmiany));
  }
  for (const [daty, start, end] of [
    ["2026.11.23", "2026-11-23", "2026-11-23"],
    ["23–25.11.2026", "2026-11-23", "2026-11-25"],
    ["31.12.2026 – 01.01.2027", "2026-12-31", "2027-01-01"],
    ["2026-12-31 do 2027-01-01", "2026-12-31", "2027-01-01"]
  ]) {
    const { rekord } = sprawdz({ daty });
    asercje.equal(rekord?.start, start);
    asercje.equal(rekord?.end, end);
  }
  asercje.ok(importLocal.klasyfikujWiersze([wiersz(), wiersz({ daty: "2026-11-24" })]).every(pozycja => pozycja.powod));
});

test("Eventis Local używa dotychczasowych kluczy, chroni wszystkie istniejące rekordy i rozdziela organizacje", () => {
  const rekord = importLocal.klasyfikujWiersze([wiersz()])[0].rekord;
  const wzorzec = kolejka.przygotujElementyKolejki([rekord], [], { organization: "SEMPER" }).items[0];
  const iist = kolejka.przygotujElementyKolejki([rekord], [], { organization: "IIST" }).items[0];
  const { elementy } = importLocal.przygotujImport([wiersz(), wiersz({ identyfikator: "inny", daty: "2026-11-24" })], [iist], {});
  asercje.equal(elementy.length, 2);
  asercje.equal(elementy[0].recordKey, arkusz.recordKey(rekord));
  asercje.notEqual(elementy[0].recordKey, elementy[1].recordKey);
  asercje.deepEqual([elementy[0].organization, elementy[0].status, elementy[0].recordStatus, elementy[0].source], ["SEMPER", "PENDING", "CONFIRMED", "EVENTIS_LOCAL"]);
  asercje.equal(elementy[0].metadaneZrodla.identyfikatorWiersza, "termin-1");
  for (const status of ["PENDING", "DONE", "COMPLETED_EXISTING", "WAITING_FOR_SAVE", "SKIPPED"]) {
    const wynik = importLocal.przygotujImport([wiersz()], [{ ...wzorzec, status, id: "stare-id" }], {});
    asercje.equal(wynik.duplikaty, 1);
    asercje.equal(wynik.elementy.length, 0);
  }
  const aktywna = importLocal.przygotujImport([wiersz()], [], { operacja: { queueItemIds: [wzorzec.id] } });
  asercje.equal(aktywna.duplikaty, 1);
});

test("Service worker sprawdza nadawcę, serializuje dwie karty i odpowiada po zapisie", async () => {
  const mapowania = { klucz: { eventisEventId: "12" } };
  const testowy = uruchomPracownika({ mappings: mapowania });
  for (const zmiany of [{ url: "https://eventis.local.invalid/" }, { tab: { id: 3, url: "https://eventis.pl/" } },
    { frameId: 1 }, { id: "obcy" }, { origin: "null" }, { url: "http://eventis.local/" }, { url: `${adres}logowanie` }]) {
    asercje.equal((await testowy.wyslij(wiadomosc(wiersz()), zmiany)).ok, false);
  }
  asercje.equal((await testowy.wyslij({ type: "MERGE_QUEUE_ITEMS", items: [] })).ok, false);
  asercje.equal((await testowy.wyslij({ ...wiadomosc(wiersz()), items: [] })).ok, false);
  const podglad = await testowy.wyslij({ type: "PODGLAD_IMPORTU_EVENTIS_LOCAL", wiersze: [wiersz()] });
  asercje.deepEqual(podglad.indeksyNowych, [0]);
  asercje.equal(testowy.zapisy(), 0);
  const zapisRozpoczety = Promise.withResolvers();
  const zwolnijZapis = Promise.withResolvers();
  testowy.stan.przedZapisem = () => { zapisRozpoczety.resolve(); return zwolnijZapis.promise; };
  const pierwszy = testowy.wyslij(wiadomosc(wiersz(), wiersz({ identyfikator: "bledny", miasto: "" })));
  await zapisRozpoczety.promise;
  const drugi = testowy.wyslij(wiadomosc(wiersz()), { tab: { id: 2, url: adres } });
  asercje.equal(testowy.magazyn.eventisImportQueue, undefined);
  zwolnijZapis.resolve();
  asercje.deepEqual(await pierwszy, { ok: true, dodane: 1, duplikaty: 0, odrzucone: 1 });
  asercje.deepEqual(await drugi, { ok: true, dodane: 0, duplikaty: 1, odrzucone: 0 });
  asercje.equal(testowy.zapisy(), 1);
  asercje.deepEqual(testowy.magazyn.mappings, mapowania);
  asercje.equal(testowy.magazyn.eventisImportQueue.length, 1);
  testowy.stan.przedZapisem = async () => { throw new Error("Błąd zapisu"); };
  const nowy = wiadomosc(wiersz({ identyfikator: "inny", daty: "2026-11-24" }));
  asercje.equal((await testowy.wyslij(nowy)).ok, false);
  asercje.equal(testowy.magazyn.eventisImportQueue.length, 1);
  testowy.stan.przedZapisem = async () => {};
  asercje.equal((await testowy.wyslij(nowy)).dodane, 1);
});

test("Playwright: fixture SEMPER, licznik, pięć szerokości, anulowanie i ponowne sprawdzenie po zmianie", async podtest => {
  const przegladarka = await przegladarkaChromium.launch({ channel: process.env.EVENTIS_KATEGORIE_PRZEGLADARKA || "msedge" });
  podtest.after(() => przegladarka.close());
  const karta = await przegladarka.newPage();
  const testowy = uruchomPracownika();
  const wiadomosci = [];
  await karta.exposeFunction("wyslijTestowo", wiadomosc => { wiadomosci.push(wiadomosc); return testowy.wyslij(wiadomosc); });
  await karta.route(adres, trasa => trasa.fulfill({ contentType: "text/html; charset=utf-8", path: sciezka.join(__dirname, "fixtures/import-eventis-local.html") }));
  await karta.goto(adres);
  await karta.evaluate(() => { globalThis.chrome.runtime = { sendMessage: globalThis.wyslijTestowo }; });
  await karta.addStyleTag({ path: sciezka.join(katalog, "content/eventis-local.css") });
  for (const nazwa of ["shared/wyszukiwanie.js", "shared/terminy.js", "shared/arkusz.js", "shared/kolejka-eventis.js", "shared/import-eventis-local.js", "content/eventis-local.js"]) {
    await karta.addScriptTag({ path: sciezka.join(katalog, nazwa) });
  }
  const przycisk = karta.locator("#asystent-import-eventis-local button");
  const dialog = karta.getByRole("dialog");
  const uzupelnij = wiersze => karta.evaluate(dane => globalThis.ustawWierszeTestowe(dane), wiersze);
  await uzupelnij(Array.from({ length: 9 }, (_, indeks) => [`id-${indeks}`, "wykryty"]));
  asercje.equal(await przycisk.isDisabled(), true);
  asercje.equal(await przycisk.textContent(), "Importuj brakujące (0)");
  asercje.equal(await karta.locator("#btn-kopiuj-semper").textContent(), "Kopij SEMPER (9)");
  await uzupelnij([["a", "brakuje", "<img src=x onerror=alert(1)>"], ["b", "brakuje", "To samo szkolenie", "24.11.2026"],
    ["c", "wykryty"], ["d", "obsluzony"], ["e", "nieznany"], ["f", "brakuje", "Bez miasta", "2026-11-23", ""]]);
  await karta.getByRole("button", { name: "Importuj brakujące (2)", exact: true }).waitFor();
  await przycisk.evaluate(element => element.click());
  asercje.equal(wiadomosci.length, 0);
  for (const szerokosc of [320, 360, 390, 768, 1366]) {
    await karta.setViewportSize({ width: szerokosc, height: 680 });
    await przycisk.click();
    await dialog.waitFor();
    const ramka = await dialog.boundingBox();
    asercje.ok(ramka.x >= 0 && ramka.x + ramka.width <= szerokosc, `Szerokość ${szerokosc}`);
    asercje.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    asercje.equal(await dialog.locator("img").count(), 0);
    await dialog.getByRole("button", { name: "Anuluj" }).click();
    await dialog.waitFor({ state: "hidden" });
  }
  asercje.equal(testowy.zapisy(), 0);
  await przycisk.click();
  await dialog.getByText("Wykryte w Eventis: 1", { exact: false }).waitFor();
  asercje.match(await dialog.textContent(), /Znalezione w SEMPER: 6.*Wcześniej obsłużone: 1.*Problematyczne: 2/s);
  testowy.stan.przedZapisem = async () => { throw new Error("Test błędu zapisu"); };
  await dialog.getByRole("button", { name: "Dodaj 2 terminy do kolejki" }).click();
  await karta.getByRole("status").getByText("Brak potwierdzenia zapisu", { exact: false }).waitFor();
  asercje.equal(testowy.magazyn.eventisImportQueue, undefined);
  testowy.stan.przedZapisem = async () => {};
  await przycisk.click();
  await dialog.getByRole("checkbox").nth(0).uncheck();
  await karta.locator('tr[data-termin="b"] td').first().evaluate(element => { element.textContent = "25.11.2026"; });
  await dialog.getByRole("button", { name: "Dodaj 1 termin do kolejki" }).click();
  await karta.getByRole("status").getByText("Dodano: 0 · Pominięto: 1 · Odrzucono: 1.", { exact: false }).waitFor();
  asercje.equal(testowy.zapisy(), 0);
  await przycisk.click();
  await dialog.getByRole("checkbox").nth(0).uncheck();
  await dialog.getByRole("button", { name: "Dodaj 1 termin do kolejki" }).click();
  await karta.getByRole("status").getByText("Dodano: 1", { exact: false }).waitFor();
  asercje.equal(testowy.magazyn.eventisImportQueue[0].start, "2026-11-25");
  await przycisk.click();
  await dialog.getByText("Duplikaty: 1", { exact: false }).waitFor();
  asercje.equal(await dialog.getByRole("checkbox").nth(1).isDisabled(), true);
  await dialog.getByRole("button", { name: "Anuluj" }).click();
  await karta.locator("table").evaluate(element => element.setAttribute("aria-busy", "true"));
  await karta.getByText("Wczytywanie listy SEMPER.").waitFor();
  asercje.equal(await przycisk.isDisabled(), true);
  const tabela = karta.locator("#oczekujace-testowe");
  await tabela.evaluate(element => element.removeAttribute("aria-busy"));
  await karta.getByRole("button", { name: "Importuj brakujące (2)", exact: true }).waitFor();
  const naglowek = tabela.getByRole("columnheader", { name: "SEMPER", exact: true });
  await naglowek.evaluate(element => { element.textContent = "Zmieniona kolumna"; });
  await karta.getByText("Zmieniono strukturę tabeli SEMPER.").waitFor();
  asercje.equal(await przycisk.isDisabled(), true);
  await tabela.getByRole("columnheader", { name: "Zmieniona kolumna" }).evaluate(element => { element.textContent = "SEMPER"; });
  await uzupelnij(Array.from({ length: 9 }, (_, indeks) => [`id-${indeks}`, "wykryty"]));
  await karta.getByRole("button", { name: "Importuj brakujące (0)", exact: true }).waitFor();
  asercje.equal(await przycisk.isDisabled(), true);

  const zrodloDiagnostyki = sciezka.join(katalog, "docs/diagnostyka-eventis-local.js");
  await uzupelnij([["prywatny-identyfikator", "brakuje", "Poufna nazwa", "2026-11-23", "Prywatne miasto"]]);
  const raport = karta.waitForEvent("console", { predicate: komunikat => komunikat.text().includes('"sygnalyPaginacji"') });
  await karta.addScriptTag({ path: zrodloDiagnostyki });
  const raportTekstowy = (await raport).text();
  asercje.match(raportTekstowy, /DDDD-DD-DD/);
  asercje.doesNotMatch(raportTekstowy, /prywatny-identyfikator|Poufna nazwa|Prywatne miasto|2026-11-23/);

  await tabela.evaluate(element => { globalThis.usunietaTabelaTestowa = element; element.remove(); });
  await karta.getByText("Brak tabeli SEMPER.").waitFor();
  asercje.equal(await przycisk.isDisabled(), true);
  asercje.equal(await karta.locator("#esync-root, #esync-tryb-panelu, form").count(), 0);
  await karta.evaluate(() => { document.body.append(globalThis.usunietaTabelaTestowa); });
  const zapisRozpoczety = Promise.withResolvers();
  const zwolnijZapis = Promise.withResolvers();
  testowy.stan.przedZapisem = () => { zapisRozpoczety.resolve(); return zwolnijZapis.promise; };
  await przycisk.click();
  await dialog.getByRole("button", { name: "Dodaj 1 termin do kolejki" }).click();
  await zapisRozpoczety.promise;
  asercje.equal(await przycisk.isDisabled(), true);
  await karta.close();
  zwolnijZapis.resolve();
  const ponowienie = await testowy.wyslij(wiadomosc(wiersz({ identyfikator: "prywatny-identyfikator", tytul: "Poufna nazwa", miasto: "Prywatne miasto" })));
  asercje.equal(ponowienie.duplikaty, 1);
  asercje.equal(testowy.magazyn.eventisImportQueue.length, 2);
});
