"use strict";
const test = require("node:test");
const asercje = require("node:assert/strict");
const pliki = require("node:fs");
const sciezki = require("node:path");
const {chromium:przegladarkaChromium} = require("playwright");

// Prawdziwy Chromium (Edge/Chrome) z rozszerzeniem MV3. Ograniczenie przeglądarki: sidePanel.open() wymaga gestu,
// więc test klika raz (prawdziwy klik w content scripcie). Potem panel okna ma zostać otwarty przy kolejnych
// kartach Eventis bez żadnych kliknięć, a na obcych domenach nie pokazywać danych ani akcji Eventis.

/** Odczyt dokumentu panelu bocznego przez CDP (panel nie jest kartą, więc Playwright nie zwraca go jako Page). */
async function odczytajPanel(cdp, wyrazenie) {
  const {targetInfos} = await cdp.send("Target.getTargets");
  const cel = targetInfos.find(wpis => wpis.type === "page" && wpis.url.includes("/sidepanel.html"));
  if (!cel) return null;
  const {sessionId} = await cdp.send("Target.attachToTarget",{targetId:cel.targetId,flatten:false});
  const id = Math.floor(Math.random() * 1e9);
  try {
    return await new Promise((rozwiaz,odrzuc) => {
      const limit = setTimeout(() => odrzuc(new Error("Brak odpowiedzi panelu")),5000);
      const obsluga = zdarzenie => {
        if (zdarzenie.sessionId !== sessionId) return;
        const wiadomosc = JSON.parse(zdarzenie.message);
        if (wiadomosc.id !== id) return;
        clearTimeout(limit);
        cdp.off("Target.receivedMessageFromTarget",obsluga);
        rozwiaz(wiadomosc.result?.result?.value);
      };
      cdp.on("Target.receivedMessageFromTarget",obsluga);
      cdp.send("Target.sendMessageToTarget",{sessionId,message:JSON.stringify({id,method:"Runtime.evaluate",params:{expression:wyrazenie,returnByValue:true}})});
    });
  } finally { await cdp.send("Target.detachFromTarget",{sessionId}).catch(() => {}); }
}

test("MV3: jeden panel okna — jeden gest, 5 nowych kart Eventis bez kliknięć, obce domeny bez danych, restart i zamknięcie",async podtest => {
  const profil = pliki.mkdtempSync(sciezki.join(require("node:os").tmpdir(),"eventis-panel-mv3-"));
  const rozszerzenie = sciezki.resolve(__dirname,"..");
  const kanal = process.env.EVENTIS_KATEGORIE_PRZEGLADARKA || "msedge";
  const kontekst = await przegladarkaChromium.launchPersistentContext(profil,{
    channel:kanal,headless:true,ignoreDefaultArgs:["--disable-extensions"],
    args:kanal === "chrome" ? ["--enable-unsafe-extension-debugging"]
      : [`--disable-extensions-except=${rozszerzenie}`,`--load-extension=${rozszerzenie}`]
  });
  podtest.diagnostic("Przeglądarka: " + kanal + " " + kontekst.browser().version());
  podtest.after(async () => {
    await kontekst.close();
    const katalogTymczasowy = sciezki.resolve(require("node:os").tmpdir()) + sciezki.sep;
    if (sciezki.resolve(profil).startsWith(katalogTymczasowy) && sciezki.basename(profil).startsWith("eventis-panel-mv3-")) pliki.rmSync(profil,{recursive:true,force:true});
  });
  if (kanal === "chrome") {
    const sesja = await kontekst.browser().newBrowserCDPSession();
    await sesja.send("Extensions.loadUnpacked",{path:rozszerzenie});
    await sesja.detach();
  }
  await kontekst.route("https://**/*",trasa => trasa.fulfill({contentType:"text/html; charset=utf-8",body:trasa.request().url() === "https://eventis.local/"
    ? '<!doctype html><button id="btn-kopiuj-semper">Kopij SEMPER (9)</button>'
    : '<!doctype html><html><meta charset="utf-8"><body><h1>Test panelu Eventis</h1><a href="/szkolenia/drugie">Następne ogłoszenie</a></body></html>'}));
  let pracownik = kontekst.serviceWorkers()[0] || await kontekst.waitForEvent("serviceworker",{timeout:10000});
  const cdp = await kontekst.browser().newBrowserCDPSession();
  const bledy = [];
  kontekst.on("weberror",blad => bledy.push(blad.error().message));
  const poczekaj = async (sprawdz,argument,opis = "") => {
    for (let proba=0;proba<120;proba++) {
      if (await pracownik.evaluate(sprawdz,argument).catch(() => false)) return;
      await new Promise(rozwiaz=>setTimeout(rozwiaz,50));
    }
    asercje.fail("Nie osiągnięto oczekiwanego stanu panelu: " + (opis || String(sprawdz)));
  };
  const poczekajNaPanel = async (warunek, opis) => {
    let ostatni;
    for (let proba=0;proba<120;proba++) {
      ostatni = await odczytajPanel(cdp,`(() => { const k = document.querySelector("#komunikat")?.textContent || ""; const r = document.querySelector("#esync-root");
        return {widocznosc:document.visibilityState,komunikat:k,tekst:r?.innerText || "",przyciski:r ? r.querySelectorAll("button").length : 0,oczekuje:!!r?.inert}; })()`).catch(() => null);
      if (ostatni && warunek(ostatni)) return ostatni;
      await new Promise(rozwiaz=>setTimeout(rozwiaz,50));
    }
    asercje.fail(`Panel: ${opis}. Ostatni stan: ${JSON.stringify(ostatni)}`);
  };
  const liczbaPaneli = async () => {
    // Dokument panelu powstaje chwilę po zdarzeniu otwarcia; czekamy na stan ustalony (dokładnie jeden panel okna).
    let liczba = 0;
    for (let proba=0;proba<120;proba++) {
      liczba = await pracownik.evaluate(async () => (await chrome.runtime.getContexts({contextTypes:["SIDE_PANEL"]})).length).catch(() => 0);
      if (liczba === 1) return liczba;
      await new Promise(rozwiaz=>setTimeout(rozwiaz,50));
    }
    return liczba;
  };
  const bezBleduPolaczenia = stan => !/Receiving end does not exist|Could not establish connection/i.test(stan.komunikat);

  const lista = await kontekst.newPage();
  await lista.goto("https://eventis.pl/szkolenia/lista");
  const oknoId = await pracownik.evaluate(async () => (await chrome.tabs.query({url:"https://eventis.pl/szkolenia/lista"}))[0].windowId);
  // Panel okna jest włączony globalnie; per karta nie ma nadpisań (te zamykałyby panel w Chromium).
  asercje.deepEqual(await pracownik.evaluate(() => chrome.sidePanel.getOptions({})),{enabled:true,path:"sidepanel.html"});
  // Zanim użytkownik otworzy panel boczny, asystent jest od razu dostępny jako panel pływający (fallback).
  await lista.locator("#esync-root").waitFor({state:"visible"});
  asercje.equal(await lista.locator("#esync-wymog-panelu").count(),0,"brak nakładki wymuszającej kliknięcie");
  // Jedyny gest: prawdziwy klik w content scripcie (bez wywołania open() z pracownika).
  await lista.locator("#esync-tryb-panelu").click();
  await poczekaj(okno=>kontrolerPanelu.stanOkna(okno)==="OPEN",oknoId,"panel otwarty po geście");
  await lista.locator("#esync-root").waitFor({state:"hidden"});
  asercje.equal(await liczbaPaneli(),1);
  asercje.equal(await pracownik.evaluate(async () => (await chrome.storage.local.get("eventisTrybPanelu")).eventisTrybPanelu),"boczny");
  await poczekajNaPanel(stan => /Przejdź do listy ogłoszeń/.test(stan.tekst),"widok karty listy");

  // 5 nowych kart edycji i powrót do listy — bez żadnego kliknięcia.
  const karty = [];
  for (let numer=1;numer<=5;numer++) {
    const karta = await kontekst.newPage();
    await karta.goto(`https://eventis.pl/szkolenia/edycja-${numer}`);
    karty.push(karta);
    await poczekaj(okno=>kontrolerPanelu.stanOkna(okno)==="OPEN",oknoId,`panel otwarty na karcie ${numer}`);
    asercje.equal(await liczbaPaneli(),1,`jeden panel okna na karcie ${numer}`);
    const stan = await poczekajNaPanel(stan => !stan.oczekuje && /Przejdź do listy ogłoszeń/.test(stan.tekst),`widok karty ${numer}`);
    asercje.ok(bezBleduPolaczenia(stan),stan.komunikat);
    await karta.locator("#esync-root").waitFor({state:"hidden"});
    asercje.equal(await karta.locator("#esync-wymog-panelu").count(),0);
    await lista.bringToFront();
    asercje.ok(bezBleduPolaczenia(await poczekajNaPanel(stan => !stan.oczekuje,"powrót do listy")));
  }
  // Nawigacja w tej samej karcie i odświeżenie nie zamykają panelu.
  await karty[0].bringToFront();
  await karty[0].getByText("Następne ogłoszenie",{exact:true}).click();
  await karty[0].reload();
  await poczekaj(okno=>kontrolerPanelu.stanOkna(okno)==="OPEN",oknoId,"po odświeżeniu");
  asercje.ok(bezBleduPolaczenia(await poczekajNaPanel(stan => !stan.oczekuje && stan.przyciski >= 0 && /Przejdź do listy ogłoszeń/.test(stan.tekst),"po odświeżeniu")));

  // Obce domeny: panel okna pozostaje (Chromium nie pozwala go ukryć bez zamknięcia), ale nie pokazuje danych ani akcji Eventis.
  const obca = await kontekst.newPage();
  for (const adres of ["https://google.com/","https://www.szkolenia-semper.pl/","https://szkoleniaiist.com.pl/","https://eventis.local/"]) {
    await obca.goto(adres);
    await poczekaj(async () => {
      const [karta] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
      return !await chrome.action.isEnabled(karta.id);
    },undefined,`ikona nieaktywna: ${adres}`);
    const stan = await poczekajNaPanel(stan => /nieaktywny/i.test(stan.komunikat) && stan.tekst === "" && stan.przyciski === 0,`neutralny stan na ${adres}`);
    asercje.equal(stan.przyciski,0);
    asercje.equal(await obca.locator("#esync-root,#esync-tryb-panelu").count(),0);
  }
  const importLokalny = obca.getByRole("button",{name:"Importuj brakujące (0)"});
  await importLokalny.waitFor();
  asercje.equal(await importLokalny.isDisabled(),true);
  // Powrót na Eventis: działa od razu, bez kliknięcia i bez błędu połączenia.
  await karty[2].bringToFront();
  asercje.ok(bezBleduPolaczenia(await poczekajNaPanel(stan => !stan.oczekuje && /Przejdź do listy ogłoszeń/.test(stan.tekst),"powrót z obcej domeny")));
  asercje.equal(await liczbaPaneli(),1);

  // Restart pracownika: port panelu łączy się ponownie, stan OPEN wraca bez kliknięcia.
  const sesjaPracownika = await kontekst.newCDPSession(karty[2]);
  const wersje = [];
  sesjaPracownika.on("ServiceWorker.workerVersionUpdated",dane => wersje.push(...dane.versions));
  await sesjaPracownika.send("ServiceWorker.enable");
  for (let proba=0;proba<100 && !wersje.some(wersja=>wersja.scriptURL===pracownik.url());proba++) await new Promise(rozwiaz=>setTimeout(rozwiaz,20));
  const wersjaPracownika = wersje.findLast(wersja=>wersja.scriptURL===pracownik.url() && wersja.runningStatus === "running");
  asercje.ok(wersjaPracownika,"CDP udostępnia wersję service workera rozszerzenia");
  const adresPracownika = pracownik.url();
  await pracownik.evaluate(()=>{ globalThis.znacznikPrzedRestartem = true; });
  await sesjaPracownika.send("ServiceWorker.stopWorker",{versionId:wersjaPracownika.versionId});
  await karty[2].reload();
  let zrestartowano = false;
  for (let proba=0;proba<100;proba++) {
    const kandydat = kontekst.serviceWorkers().find(pracownik=>pracownik.url() === adresPracownika);
    if (kandydat && await kandydat.evaluate(()=>globalThis.znacznikPrzedRestartem !== true).catch(()=>false)) {
      pracownik = kandydat;
      zrestartowano = true;
      break;
    }
    await new Promise(rozwiaz=>setTimeout(rozwiaz,50));
  }
  asercje.ok(zrestartowano,"Restart workera usuwa jego poprzednią pamięć operacyjną: " + JSON.stringify(wersje));
  await sesjaPracownika.detach();
  await poczekaj(okno=>kontrolerPanelu.stanOkna(okno)==="OPEN",oknoId,"po restarcie pracownika");
  asercje.ok(bezBleduPolaczenia(await poczekajNaPanel(stan => !stan.oczekuje && /Przejdź do listy ogłoszeń/.test(stan.tekst),"po restarcie")));
  // Szybkie przełączanie kart nie tworzy pętli otwierania/zamykania.
  for (let proba=0;proba<4;proba++) {
    await karty[3].bringToFront();
    await karty[2].bringToFront();
  }
  await poczekaj(okno=>kontrolerPanelu.stanOkna(okno)==="OPEN",oknoId,"po szybkim przełączaniu");
  asercje.equal(await liczbaPaneli(),1);

  // Zamknięcie panelu (API przycisku Chrome) przywraca automatyczny panel pływający, bez nakładki.
  const moznaZamknac = await pracownik.evaluate(()=>typeof chrome.sidePanel.close === "function");
  if (moznaZamknac) {
    await pracownik.evaluate(okno=>chrome.sidePanel.close({windowId:okno}),oknoId);
    await poczekaj(okno=>kontrolerPanelu.stanOkna(okno)==="CLOSED",oknoId,"panel zamknięty");
    await karty[2].locator("#esync-root").waitFor({state:"visible"});
    await karty[2].reload();
    await karty[2].locator("#esync-root").waitFor({state:"visible"});
    asercje.equal(await karty[2].locator("#esync-wymog-panelu").count(),0);
  } else podtest.diagnostic("Brak sidePanel.close w tej wersji przeglądarki — zamknięcie sprawdzają testy jednostkowe.");
  asercje.deepEqual(bledy,[]);
});
