importScripts("shared/config.js","shared/wyszukiwanie.js","shared/terminy.js","shared/opisy-semper.js","shared/arkusz.js","shared/kolejka-eventis.js","shared/operacje-eventis.js","shared/otwieranie-wydarzen-eventis.js","background/sheet-bridge-client.js");
importScripts("shared/import-eventis-local.js");

const DEFAULT_SETTINGS = globalThis.EventisSyncConfig.DEFAULT_SETTINGS;
const KLIENT_MOSTU_ARKUSZA = globalThis.KlientMostuArkuszaEventis;
const OTWIERANIE_WYDARZEN = globalThis.OtwieranieWydarzenEventis;
const NARZEDZIA_KOLEJKI = globalThis.NarzedziaKolejkiEventis;
const kolejkiClaimowOperacji = new Map();

function czyKartaPaneluEventis(adres) {
  try {
    const adresUrl = new URL(adres);
    return adresUrl.protocol === "https:" && (adresUrl.hostname === "eventis.pl" || adresUrl.hostname.endsWith(".eventis.pl"));
  } catch { return false; }
}

const kontrolerPanelu = (() => {
  // Model jednego panelu bocznego na okno (Chrome/Edge): globalne opcje sidePanel, bez nadpisań per karta.
  // Sprawdzone w Chromium: wyłączenie panelu dla jednej karty (setOptions({tabId,enabled:false})) zamyka cały
  // panel okna, a nadpisanie per karta tworzy osobną, zamkniętą instancję. Dlatego panel okna pozostaje
  // otwarty na wszystkich kartach, a na obcych domenach pokazuje wyłącznie neutralny stan bez danych i akcji.
  const SCIEZKA_PANELU = "sidepanel.html";
  const stanyOkien = new Map();
  const porty = new Map();
  const rewizje = new Map();
  const akcje = new Map();
  let oczekujePowiadomienie = false;
  let zmianaKontekstu = false;

  function powiadom(uniewaznij = false) {
    zmianaKontekstu ||= uniewaznij;
    if (oczekujePowiadomienie) return;
    oczekujePowiadomienie = true;
    Promise.resolve().then(async () => {
      oczekujePowiadomienie = false;
      const typ = zmianaKontekstu ? "ZMIANA_KONTEKSTU_PANELU" : "ZMIANA_WIDOKU_PANELU";
      zmianaKontekstu = false;
      for (const port of porty.keys()) {
        try { port.postMessage({type:typ}); } catch {}
      }
      const karty = await chrome.tabs.query({});
      await Promise.all(karty.filter(karta => czyKartaPaneluEventis(karta.url)).map(karta =>
        chrome.tabs.sendMessage(karta.id,{type:"ODSWIEZ_AKTYWNOSC_PANELU"}).catch(() => {})));
    }).catch(blad => console.debug("Powiadomienie panelu",blad));
  }

  function ustawStanOkna(identyfikatorOkna, stan) {
    if (!Number.isInteger(identyfikatorOkna) || identyfikatorOkna < 0 || stanyOkien.get(identyfikatorOkna) === stan) return;
    stanyOkien.set(identyfikatorOkna,stan);
    powiadom();
  }

  function stanOkna(identyfikatorOkna) {
    if (typeof chrome.sidePanel?.open !== "function") return "UNAVAILABLE";
    return stanyOkien.get(identyfikatorOkna) || "CLOSED";
  }

  function aktualizuj(identyfikator) {
    // Jedyna konfiguracja per karta to dostępność ikony rozszerzenia; panel okna nie jest wyłączany.
    if (!Number.isInteger(identyfikator)) return;
    const operacja = (akcje.get(identyfikator) || Promise.resolve()).catch(() => {}).then(async () => {
      const karta = await chrome.tabs.get(identyfikator);
      await chrome.action?.[czyKartaPaneluEventis(karta.url) ? "enable" : "disable"]?.(identyfikator);
    }).catch(blad => console.debug("Dostępność akcji panelu",blad))
      .finally(() => { if (akcje.get(identyfikator) === operacja) akcje.delete(identyfikator); });
    akcje.set(identyfikator,operacja);
    return operacja;
  }

  function zmienKontekst() {
    for (const [identyfikator,rewizja] of rewizje) rewizje.set(identyfikator,rewizja + 1);
    powiadom(true);
  }

  chrome.tabs.onActivated?.addListener(({tabId:identyfikator}) => { zmienKontekst(); aktualizuj(identyfikator); });
  chrome.tabs.onUpdated?.addListener((identyfikator,zmiany,karta) => {
    if (zmiany.url !== undefined || zmiany.status === "loading" || zmiany.status === "complete") {
      if (karta?.active !== false) zmienKontekst();
      if (zmiany.url !== undefined || zmiany.status === "loading") aktualizuj(identyfikator);
    }
  });
  chrome.tabs.onRemoved?.addListener(identyfikator => { akcje.delete(identyfikator); zmienKontekst(); });
  chrome.windows?.onFocusChanged?.addListener(() => zmienKontekst());
  chrome.windows?.onRemoved?.addListener(identyfikatorOkna => { stanyOkien.delete(identyfikatorOkna); rewizje.delete(identyfikatorOkna); });
  chrome.sidePanel?.onOpened?.addListener(dane => ustawStanOkna(dane.windowId,"OPEN"));
  chrome.sidePanel?.onClosed?.addListener(dane => ustawStanOkna(dane.windowId,"CLOSED"));
  chrome.runtime.onConnect?.addListener(port => {
    if (port.name !== "panel-boczny" || !czyNadawcaPanelu(port.sender)) return;
    porty.set(port,null);
    port.onMessage.addListener(wiadomosc => {
      const identyfikatorOkna = wiadomosc?.identyfikatorOkna;
      if (!Number.isInteger(identyfikatorOkna)) return;
      porty.set(port,identyfikatorOkna);
      // Panel okna jest otwarty, dopóki istnieje jego dokument (port). visibilityState=hidden oznacza jedynie
      // zminimalizowane lub zasłonięte okno — nie wolno wtedy przełączać kart na panel pływający.
      ustawStanOkna(identyfikatorOkna,"OPEN");
    });
    port.onDisconnect.addListener(() => {
      const identyfikatorOkna = porty.get(port);
      porty.delete(port);
      if (identyfikatorOkna != null && ![...porty.values()].includes(identyfikatorOkna)) ustawStanOkna(identyfikatorOkna,"CLOSED");
    });
  });

  const inicjalizacja = (async () => {
    await chrome.action?.disable?.();
    if (chrome.sidePanel?.setOptions) {
      const domyslne = await chrome.sidePanel.getOptions?.({});
      if (domyslne?.enabled !== true || domyslne?.path !== SCIEZKA_PANELU) await chrome.sidePanel.setOptions({path:SCIEZKA_PANELU,enabled:true});
    }
    const karty = await chrome.tabs.query({});
    await Promise.all(karty.map(karta => aktualizuj(karta.id)));
    const ustawienia = await chrome.storage.local.get?.("eventisTrybPanelu");
    if (ustawienia && ustawienia.eventisTrybPanelu === undefined) await chrome.storage.local.set({eventisTrybPanelu:"boczny"});
  })().catch(blad => console.warn("Inicjalizacja panelu",blad));

  return {aktualizuj,inicjalizacja,ustawStanOkna,stanOkna,SCIEZKA_PANELU,
    odswiezWidok:identyfikatorOkna => {
      for (const [port,okno] of porty) {
        if (okno === identyfikatorOkna) { try { port.postMessage({type:"ZMIANA_WIDOKU_PANELU"}); } catch {} }
      }
    },
    // Zgodność ze starszymi wywołaniami: stan karty to stan panelu jej okna.
    stan:identyfikatorOkna => stanOkna(identyfikatorOkna),
    rewizja:identyfikator => { if (!rewizje.has(identyfikator)) rewizje.set(identyfikator,0); return rewizje.get(identyfikator); }
  };
})();

function czyNadawcaPanelu(nadawca) {
  return !nadawca?.tab && nadawca?.url?.split("?")[0] === chrome.runtime.getURL("sidepanel.html");
}

async function otworzPanel(karta) {
  // Wywołanie API przed pierwszym await zachowuje gest użytkownika. Panel okna pozostaje
  // otwarty przy przechodzeniu między kartami, więc gest jest potrzebny raz na okno.
  await chrome.sidePanel.open({windowId:karta.windowId});
  kontrolerPanelu.ustawStanOkna(karta.windowId,"OPEN");
  await chrome.storage.local.set({eventisTrybPanelu:"boczny"});
}

chrome.action?.onClicked?.addListener(karta => {
  if (!chrome.sidePanel?.open || !karta?.id || !czyKartaPaneluEventis(karta.url)) return;
  otworzPanel(karta)
    .catch(blad => console.warn("Otwarcie panelu bocznego",blad));
});

async function wykonajClaimSeryjnie(kluczClaimu, akcja) {
  const poprzedni = kolejkiClaimowOperacji.get(kluczClaimu) || Promise.resolve();
  const biezacy = poprzedni.catch(() => {}).then(akcja);
  kolejkiClaimowOperacji.set(kluczClaimu,biezacy);
  try {
    return await biezacy;
  } finally {
    if (kolejkiClaimowOperacji.get(kluczClaimu) === biezacy) kolejkiClaimowOperacji.delete(kluczClaimu);
  }
}

async function zapiszScalenieKolejki(kolejka, zmiany) {
  const wynik = NARZEDZIA_KOLEJKI.scalElementyKolejki(kolejka, zmiany);
  await chrome.storage.local.set({eventisImportQueue:wynik,eventisQueueSchemaVersion:2});
  return wynik;
}

async function obsluzImportEventisLocal(wiadomosc, nadawca) {
  const narzedzia = globalThis.NarzedziaImportuEventisLocal;
  if (nadawca.id !== chrome.runtime.id || nadawca.frameId !== 0 || nadawca.origin !== narzedzia.adresZrodla
    || !Number.isInteger(nadawca.tab?.id) || !narzedzia.czyAdresImportu(nadawca.tab.url) || !narzedzia.czyAdresImportu(nadawca.url)) {
    throw new Error("Nieprawidłowy nadawca importu Eventis Local.");
  }
  const zapis = wiadomosc.type === "MERGE_QUEUE_ITEMS";
  const dozwolonePola = zapis ? ["type", "zrodlo", "wiersze"] : ["type", "wiersze"];
  if (Object.keys(wiadomosc).some(pole => !dozwolonePola.includes(pole)) || !Array.isArray(wiadomosc.wiersze)
    || !wiadomosc.wiersze.length || wiadomosc.wiersze.length > narzedzia.limitImportu) {
    throw new Error("Nieprawidłowa lista terminów Eventis Local.");
  }
  async function przygotuj() {
    const {eventisImportQueue, pendingOperations} = await chrome.storage.local.get(["eventisImportQueue", "pendingOperations"]);
    const kolejka = Array.isArray(eventisImportQueue) ? eventisImportQueue : [];
    const {elementy, indeksyNowych, duplikaty, odrzucone} = narzedzia.przygotujImport(wiadomosc.wiersze, kolejka, pendingOperations);
    if (zapis && elementy.length) await zapiszScalenieKolejki(kolejka, elementy);
    return zapis ? {ok:true,dodane:elementy.length,duplikaty,odrzucone} : {ok:true,indeksyNowych,duplikaty,odrzucone};
  }
  if (!zapis) return przygotuj();
  return wykonajClaimSeryjnie("pendingOperations", () => wykonajClaimSeryjnie("eventisImportQueue", przygotuj));
}

async function sprawdzKarteWlasciciela(identyfikator) {
  if (!Number.isInteger(identyfikator)) return {istnieje:false,url:""};
  try {
    const karta = await chrome.tabs.get(identyfikator);
    return {istnieje:true,url:karta.url || karta.pendingUrl || ""};
  } catch (_) { return {istnieje:false,url:""}; }
}

function logOperacji(etap, dane) {
  console.info("Eventis operacja:",etap,dane);
}

async function dopiszDziennikOperacji(operacja, wynik) {
  const NARZEDZIA_OPERACJI = globalThis.NarzedziaOperacjiEventis;
  const {eventisOperationJournal = []} = await chrome.storage.local.get(["eventisOperationJournal"]);
  await chrome.storage.local.set({eventisOperationJournal:NARZEDZIA_OPERACJI.dopiszDoDziennika(eventisOperationJournal,NARZEDZIA_OPERACJI.utworzWpisDziennika(operacja,wynik))});
}

async function usunOsieroconeOperacje() {
  // Samonaprawa bez 2-godzinnego czekania: wygasła dzierżawa wypełniania i porzucony niezapisany formularz
  // znikają od razu; wysłany zapis zostaje do odczytu terminów Eventis (lub wygasa po 2 h jako „sprawdź”).
  const NARZEDZIA_OPERACJI = globalThis.NarzedziaOperacjiEventis;
  const operacje = (await chrome.storage.local.get(["pendingOperations"])).pendingOperations || {};
  const usuniete = [];
  const teraz = Date.now();
  for (const [klucz,wpis] of Object.entries(operacje)) {
    const aktywnosc = NARZEDZIA_OPERACJI.czasAktywnosci(wpis);
    const przeterminowana = !Number.isFinite(aktywnosc) || teraz - aktywnosc > 2 * 60 * 60 * 1000;
    const karta = await sprawdzKarteWlasciciela(wpis.tabId);
    const idKarty = (() => { try { return new URL(karta.url).pathname.match(/^\/event\/(?:edit\/(\d+)|add)/i); } catch (_) { return null; } })();
    const idOperacji = String(wpis.eventisIdResolved || wpis.eventisIdAtStart || wpis.eventisId || "");
    const naFormularzu = !!idKarty && (idKarty[1] ? idKarty[1] === idOperacji : String(wpis.operationScopeKey || "").includes("|add:") || !idOperacji);
    let przyczyna = "";
    if (przeterminowana) przyczyna = "EXPIRED";
    else if (wpis.status === "CLAIMED" && teraz - aktywnosc >= NARZEDZIA_OPERACJI.CZAS_DZIERZAWY) przyczyna = "LEASE_EXPIRED";
    else if (wpis.status === "CLAIMED" && !karta.istnieje) przyczyna = "TAB_CLOSED_DURING_FILL";
    else if (wpis.status === "WAITING_FOR_SAVE" && (!karta.istnieje || !naFormularzu)) przyczyna = "FORM_ABANDONED";
    if (przyczyna) { usuniete.push({klucz,wpis,przyczyna}); delete operacje[klucz]; }
  }
  if (usuniete.length) {
    await chrome.storage.local.set({pendingOperations:operacje});
    await wykonajClaimSeryjnie("eventisImportQueue",async () => {
      let {eventisImportQueue = []} = await chrome.storage.local.get(["eventisImportQueue"]);
      for (const {wpis,przyczyna} of usuniete) {
        // Niezapisany formularz nie dowodzi zapisu: pozycje wracają do ponowienia brakujących (DOM wykrywa już zapisane).
        if (przyczyna === "FORM_ABANDONED") eventisImportQueue = NARZEDZIA_KOLEJKI.rozliczElementyOperacji(eventisImportQueue,wpis,
          NARZEDZIA_KOLEJKI.STATUSY_KOLEJKI_EVENTIS.OCZEKUJE,"Poprzedni formularz zamknięto bez potwierdzonego zapisu. Brakujące terminy można bezpiecznie ponowić.");
      }
      await chrome.storage.local.set({eventisImportQueue:NARZEDZIA_KOLEJKI.reconcileQueueState(eventisImportQueue,operacje)});
    });
    for (const {wpis,przyczyna} of usuniete) {
      logOperacji("wygaszono",{operationId:wpis.operationId,status:wpis.status,przyczyna});
      await dopiszDziennikOperacji(wpis,{outcome:przyczyna === "EXPIRED" ? "EXPIRED_UNVERIFIED" : "ABANDONED",reason:przyczyna});
    }
  }
  return operacje;
}

async function ocenOperacjeStrony(nadawca, wiadomosc) {
  const NARZEDZIA_OPERACJI = globalThis.NarzedziaOperacjiEventis;
  const operacje = await usunOsieroconeOperacje();
  const nowa = {organization:wiadomosc.organization,eventisIdResolved:wiadomosc.eventisId,queueItemIds:wiadomosc.queueItemIds || [],
    tabId:nadawca.tab?.id ?? null,createdPageLoadId:wiadomosc.pageLoadId,operationScopeKey:wiadomosc.operationScopeKey || ""};
  const wyniki = [];
  for (const [klucz,wpis] of NARZEDZIA_OPERACJI.znajdzKolidujaceOperacje(operacje,nowa)) {
    const kartaWlasciciela = await sprawdzKarteWlasciciela(wpis.tabId);
    wyniki.push({klucz,operacja:wpis,...NARZEDZIA_OPERACJI.ocenIstniejacaOperacje(wpis,nowa,{kartaWlasciciela})});
  }
  return {ok:true,operacje:wyniki};
}

async function rozliczOperacje(nadawca, wiadomosc) {
  return wykonajClaimSeryjnie("pendingOperations",() => wykonajClaimSeryjnie("eventisImportQueue",async () => {
    const dane = await chrome.storage.local.get(["pendingOperations","eventisImportQueue","sheetOutbox"]);
    const {wynik,operacja,dane:noweDane} = globalThis.NarzedziaOperacjiEventis.rozliczOperacjeWMagazynie(dane,wiadomosc,NARZEDZIA_KOLEJKI);
    if (!noweDane) return wynik;
    await chrome.storage.local.set(noweDane);
    await dopiszDziennikOperacji(operacja,wynik);
    logOperacji("rozliczono",{operationId:operacja.operationId,outcome:wynik.outcome,zapisane:wynik.savedTerms,brakujace:wynik.missingTerms,kartaRozliczajaca:nadawca.tab?.id});
    return wynik;
  }));
}

async function zmienOperacje(klucz, identyfikatorOperacji, zmiana) {
  return wykonajClaimSeryjnie("pendingOperations",async () => {
    const {pendingOperations = {}} = await chrome.storage.local.get(["pendingOperations"]);
    const operacja = pendingOperations[klucz];
    if (!operacja || (operacja.operationId || operacja.id) !== identyfikatorOperacji) return {ok:false,brak:true};
    const nowa = zmiana(operacja);
    if (nowa === undefined) return {ok:true,bezZmian:true};
    if (nowa === null) delete pendingOperations[klucz]; else pendingOperations[klucz] = nowa;
    await chrome.storage.local.set({pendingOperations});
    return {ok:true,operacja:nowa};
  });
}

async function wykonajAkcjeMostuArkusza(akcja) {
  try {
    const { settings = {} } = await chrome.storage.local.get(["settings"]);
    const konfiguracja = { ...DEFAULT_SETTINGS, ...settings };
    return KLIENT_MOSTU_ARKUSZA.wykonajZadanieMostu({
      action:akcja,
      sheetBridgeEnabled:konfiguracja.sheetBridgeEnabled,
      sheetBridgeUrl:konfiguracja.sheetBridgeUrl,
      sheetBridgeKey:konfiguracja.sheetBridgeKey,
      sheetName:konfiguracja.sheetName,
      timeoutMs:20000
    });
  } catch (_) {
    return KLIENT_MOSTU_ARKUSZA.utworzWynikBledu("INTERNAL_ERROR","");
  }
}

async function zwolnijBlokadeOperacji(klucz, identyfikatorOperacji) {
  return wykonajClaimSeryjnie("pendingOperations",() => wykonajClaimSeryjnie("eventisImportQueue",async()=>{
    const {pendingOperations = {},eventisImportQueue = []} = await chrome.storage.local.get(["pendingOperations","eventisImportQueue"]);
    const operacja = pendingOperations[klucz];
    if (!operacja) return {ok:true};
    if (!identyfikatorOperacji || (operacja.operationId || operacja.id) !== identyfikatorOperacji) {
      return {ok:false,message:"Operacja zmieniła się. Odśwież listę blokad i wybierz ją ponownie."};
    }
    // Anulowanie działa zawsze, bez okresu karencji. Karta właściciela dostaje sygnał przerwania mutacji DOM;
    // pozycje kolejki NIE są oznaczane jako zakończone — wymagają sprawdzenia zapisu i ponowienia brakujących.
    if (Number.isInteger(operacja.tabId)) chrome.tabs.sendMessage(operacja.tabId,{type:"OPERACJA_ANULOWANA",operationId:identyfikatorOperacji}).catch(() => {});
    const kolejka = NARZEDZIA_KOLEJKI.rozliczElementyOperacji(eventisImportQueue,operacja,
      NARZEDZIA_KOLEJKI.STATUSY_KOLEJKI_EVENTIS.WYMAGA_UWAGI,"Anulowano próbę. Sprawdź zapis w Eventis i ponów brakujące terminy.");
    delete pendingOperations[klucz];
    await chrome.storage.local.set({pendingOperations,eventisImportQueue:kolejka});
    await dopiszDziennikOperacji(operacja,{outcome:"CANCELLED",reason:"USER_RELEASE"});
    logOperacji("anulowano",{operationId:identyfikatorOperacji,status:operacja.status});
    return {ok:true};
  }));
}

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get(["settings", "mappings", "auditLog", "sheetOutbox", "eventisImportQueue", "eventisAutomaticBatches", "eventisOpeningSessions"]);
  if (!current.settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  if (!current.mappings) await chrome.storage.local.set({ mappings: {} });
  if (!current.auditLog) await chrome.storage.local.set({ auditLog: [] });
  if (!current.sheetOutbox) await chrome.storage.local.set({ sheetOutbox: [] });
  if (!current.eventisImportQueue) await chrome.storage.local.set({ eventisImportQueue: [] });
  if (!current.eventisAutomaticBatches) await chrome.storage.local.set({ eventisAutomaticBatches: {} });
  if (!current.eventisOpeningSessions) await chrome.storage.local.set({ eventisOpeningSessions: {} });
});

async function otwarteAdresyEventis() {
  const karty = await chrome.tabs.query({});
  return karty.map(karta => karta.url || "");
}

async function przygotujPlanOtwieraniaEventis(pozycje) {
  return OTWIERANIE_WYDARZEN.utworzPlanOtwierania(pozycje,await otwarteAdresyEventis());
}

function identyfikatorSesjiOtwarcia() {
  return globalThis.crypto?.randomUUID?.() || `otwarcie-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function otworzPlanEventis(pozycje, organizacja) {
  const plan = await przygotujPlanOtwieraniaEventis(pozycje);
  if (!plan.doOtwarcia.length) return {ok:true,...plan,opened:0,sessionId:null};
  const sessionId = identyfikatorSesjiOtwarcia();
  const {eventisOpeningSessions = {}} = await chrome.storage.local.get(["eventisOpeningSessions"]);
  const zadania = plan.doOtwarcia;
  await chrome.storage.local.set({eventisOpeningSessions:{...eventisOpeningSessions,[sessionId]:OTWIERANIE_WYDARZEN.utworzSesjeOtwarcia(sessionId,organizacja,zadania)}});
  const bledyOtwarcia = [];
  let liczbaOtwartych = 0;
  for (let indeks = 0; indeks < zadania.length; indeks++) {
    try {
      const url = new URL(zadania[indeks].eventUrl);
      url.searchParams.set("esyncSession",sessionId);
      url.searchParams.set("esyncTask",String(zadania[indeks].taskId || zadania[indeks].eventId));
      if (zadania[indeks].typ === "CREATE_NEW") {
        url.searchParams.set("esyncNoweId",zadania[indeks].taskId);
      } else {
        url.searchParams.set("esyncSession",sessionId);
        url.searchParams.set("esyncTask",String(zadania[indeks].eventId));
      }
      await wykonajClaimSeryjnie("noweTytuly",async () => {
        await usunOsieroconeTytuly();
        const karta = await chrome.tabs.create({url:url.href,active:indeks === 0});
        if (zadania[indeks].typ === "CREATE_NEW") {
          await chrome.storage.local.set({[`nowyTytul:${karta.id}`]:{
            sessionId,taskId:zadania[indeks].taskId,tytul:zadania[indeks].sourceTitle,
            identyfikatoryKolejki:zadania[indeks].queueItemIds || [],utworzono:Date.now()
          }});
        }
      });
      liczbaOtwartych++;
      if (indeks < zadania.length - 1) await new Promise(rozwiaz => setTimeout(rozwiaz,200));
    } catch (blad) {
      console.warn("Eventis: nie udało się otworzyć lub przygotować karty",blad);
      bledyOtwarcia.push({eventId:zadania[indeks].eventId,error:blad?.message || String(blad)});
    }
  }
  return {ok:true,...plan,opened:liczbaOtwartych,bledyOtwarcia,sessionId,error:bledyOtwarcia.length ? `Nie udało się otworzyć ${bledyOtwarcia.length} kart.` : ""};
}

async function usunOsieroconeTytuly() {
  const dane = await chrome.storage.local.get(null);
  for (const [klucz,wpis] of Object.entries(dane)) {
    if (!klucz.startsWith("nowyTytul:")) continue;
    let osierocony = !Number.isFinite(wpis.utworzono) || Date.now() - wpis.utworzono > 120000;
    if (!osierocony) {
      try { await chrome.tabs.get(Number(klucz.split(":")[1])); } catch (_) { osierocony = true; }
    }
    if (osierocony) {
      console.warn("Eventis: usunięto niewykorzystany tytuł nowego ogłoszenia",klucz);
      await chrome.storage.local.remove(klucz);
    }
  }
}

chrome.tabs.onRemoved.addListener(identyfikator => {
  wykonajClaimSeryjnie("noweTytuly",async () => {
    const klucz = `nowyTytul:${identyfikator}`;
    if ((await chrome.storage.local.get(klucz))[klucz]) console.warn("Eventis: zamknięto kartę przed wykorzystaniem tytułu",identyfikator);
    await chrome.storage.local.remove(klucz);
  }).catch(blad => console.warn("Eventis: błąd usuwania oczekującego tytułu",blad));
});

async function fetchText({ url, method = "GET", body = null, headers = {}, timeoutMs = 15000 }) {
  const kontroler = new AbortController();
  const czasomierz = setTimeout(() => kontroler.abort(), Math.max(1000, Number(timeoutMs) || 15000));
  try {
    const response = await fetch(url, {
      method,
      body,
      headers,
      credentials: "omit",
      redirect: "follow",
      cache: "no-store",
      signal: kontroler.signal
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    return { text, finalUrl: response.url, status: response.status };
  } catch (blad) {
    if (blad?.name === "AbortError") throw new Error("Przekroczono limit czasu pobierania strony.");
    throw blad;
  } finally {
    clearTimeout(czasomierz);
  }
}

async function setRichFieldInMainWorld(tabId, name, html, identyfikatorElementu, tylkoPuste = false) {
  const nazwaPola = typeof name === "string" ? name : "";
  const wartoscHtml = typeof html === "string" ? html : "";
  const identyfikatorEdytora = typeof identyfikatorElementu === "string" ? identyfikatorElementu : null;
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: async (fieldName, value, identyfikatorEdytora, czyDotknac, tylkoPuste) => {
      const field = Array.from(document.querySelectorAll("input,textarea,select")).find(el => el.name === fieldName);
      const identyfikator = identyfikatorEdytora || field?.id?.replace(/_post$/, "");
      const bezposredniEdytor = identyfikator ? document.getElementById(identyfikator) : null;
      const nazwaPola = fieldName || identyfikatorEdytora || "nieznane";
      const blad = (code, message) => ({ ok: false, code, field: nazwaPola, message });
      if (!field && !bezposredniEdytor) {
        return blad("FIELD_NOT_FOUND", `Nie znaleziono pola „${nazwaPola}”.`);
      }

      const ustawWartoscNatywnie = (element, tresc) => {
        const prototyp = element.tagName === "TEXTAREA"
          ? window.HTMLTextAreaElement?.prototype
          : element.tagName === "INPUT" ? window.HTMLInputElement?.prototype : null;
        const ustaw = prototyp && Object.getOwnPropertyDescriptor(prototyp,"value")?.set;
        if (ustaw) ustaw.call(element,tresc);
        else element.value = tresc;
      };
      const wyemitujZmiany = (element, usuwanie = false) => {
        if (!element) return;
        const widok = element.ownerDocument?.defaultView || window;
        const Zdarzenie = widok.Event || Event;
        element.dispatchEvent(typeof widok.InputEvent === "function"
          ? new widok.InputEvent("input",{bubbles:true,inputType:usuwanie ? "deleteContentBackward" : "insertText",data:usuwanie ? null : " "})
          : new Zdarzenie("input",{bubbles:true}));
        element.dispatchEvent(new Zdarzenie("change",{bubbles:true}));
        element.dispatchEvent(typeof widok.KeyboardEvent === "function"
          ? new widok.KeyboardEvent("keyup",{bubbles:true,key:usuwanie ? "Backspace" : " ",code:usuwanie ? "Backspace" : "Space"})
          : new Zdarzenie("keyup",{bubbles:true}));
        element.dispatchEvent(new Zdarzenie("blur",{bubbles:false}));
        element.dispatchEvent(new Zdarzenie("focusout",{bubbles:true}));
      };
      const dotknijEdytor = async (odczytaj, ustaw, synchronizuj, element, instancja, czyHtml = true) => {
        const tresc = odczytaj();
        if (!czyDotknac) {
          synchronizuj();
          if (field) {
            field.dispatchEvent(new Event("input",{bubbles:true}));
            field.dispatchEvent(new Event("change",{bubbles:true}));
          }
          return;
        }
        const czyNiepuste = String(tresc).replace(/<[^>]*>/g,"").replace(/&nbsp;|&#160;/gi," ").trim();
        const powiadom = usuwanie => {
          synchronizuj();
          instancja?.fire?.("change");
          wyemitujZmiany(element,usuwanie);
          if (field && field !== element) wyemitujZmiany(field,usuwanie);
        };
        if (!czyNiepuste) {
          powiadom(true);
        } else {
          // Spacja trafia przed końcowe znaczniki, bez zmiany struktury HTML.
          const zeSpacja = czyHtml ? tresc.replace(/((?:<\/[^>]+>\s*)*)$/, " $1") : tresc + " ";
          const model = instancja?.model;
          const korzen = model?.document?.getRoot?.();
          let zakresSpacji = null;
          const czyEdycjaModelu = korzen && typeof model.change === "function"
            && typeof model.createRange === "function";
          try {
            element?.focus?.();
            if (czyEdycjaModelu) {
              model.change(pisarz => {
                let koniec = korzen;
                while (koniec.getChild?.(koniec.childCount - 1)?.is?.("element")) {
                  koniec = koniec.getChild(koniec.childCount - 1);
                }
                const pozycja = pisarz.createPositionAt(koniec,"end");
                pisarz.insertText(" ",pozycja);
                zakresSpacji = model.createRange(pozycja,pozycja.getShiftedBy(1));
              });
            } else {
              await ustaw(zeSpacja);
            }
            powiadom(false);
            await new Promise(rozwiaz => setTimeout(rozwiaz,50));
          } finally {
            if (zakresSpacji) model.change(pisarz => pisarz.remove(zakresSpacji));
            else await ustaw(tresc);
            powiadom(true);
            element?.blur?.();
          }
          // Walidacja formularza reaguje dopiero na prawdziwe pisanie (zdarzenia zaufane),
          // więc dodatkowo wpisujemy i kasujemy spację przez execCommand jak z klawiatury.
          const doc = element?.ownerDocument;
          if (doc && element?.isContentEditable && typeof doc.execCommand === "function") {
            try {
              element.focus();
              const zakres = doc.createRange();
              zakres.selectNodeContents(element);
              zakres.collapse(false);
              const zaznaczenie = doc.defaultView.getSelection();
              zaznaczenie.removeAllRanges();
              zaznaczenie.addRange(zakres);
              doc.execCommand("insertText",false," ");
              await new Promise(rozwiaz => setTimeout(rozwiaz,80));
              doc.execCommand("delete");
              await new Promise(rozwiaz => setTimeout(rozwiaz,80));
              if (odczytaj() !== tresc) await ustaw(tresc);
              synchronizuj();
            } catch (_) {
              // Prawdziwe pisanie jest dodatkiem; wynik i tak weryfikujemy niżej.
            } finally {
              element.blur?.();
            }
          }
        }
        if (odczytaj() !== tresc || (field && field.value !== tresc)) {
          throw new Error("Model edytora i pole źródłowe nie zachowały tej samej treści po edycji.");
        }
      };

      const areas = [bezposredniEdytor, field?.parentElement, field?.closest(".form-group"), field?.closest(".row")].filter(Boolean);
      const edytowalneElementy = areas.map(area => area.matches?.('[contenteditable="true"]')
        ? [area]
        : Array.from(area.querySelectorAll('.ck-editor__editable[contenteditable="true"], [contenteditable="true"]')))
        .find(elementy => elementy.length) || [];
      if (edytowalneElementy.length > 1 && !field?.ckeditorInstance && !bezposredniEdytor?.ckeditorInstance
        && !(field && (window.CKEDITOR?.instances?.[field.id] || window.CKEDITOR?.instances?.[field.name]))) {
        return blad("EDITOR_MODEL_UNAVAILABLE", `Nie można jednoznacznie wskazać edytora pola „${nazwaPola}”.`);
      }

      try {
        const instancjaCkeditora4 = field && window.CKEDITOR?.instances
          && (window.CKEDITOR.instances[field.id] || window.CKEDITOR.instances[field.name]);
        const czyMaTresc = tresc => /\S/.test(String(tresc || "").replace(/<[^>]*>/g,"")
          .replace(/&nbsp;|&#160;|&#xA0;|[\u200B-\u200D\uFEFF]/gi," "))
          || /<(?:img|table|iframe|video|audio|hr)\b/i.test(String(tresc || ""));
        if (tylkoPuste && [field?.value, bezposredniEdytor?.innerHTML,
          instancjaCkeditora4?.getData?.(), field?.ckeditorInstance?.getData?.(),
          bezposredniEdytor?.ckeditorInstance?.getData?.(),
          ...edytowalneElementy.flatMap(element => [element.innerHTML, element.ckeditorInstance?.getData?.()])]
          .some(czyMaTresc)) {
          const recznaTresc = [instancjaCkeditora4,field?.ckeditorInstance,bezposredniEdytor?.ckeditorInstance,
            ...edytowalneElementy.map(element => element.ckeditorInstance)]
            .map(instancja => instancja?.getData?.()).find(czyMaTresc);
          if (field && recznaTresc && field.value !== recznaTresc) {
            // Zachowujemy model użytkownika i synchronizujemy wyłącznie pole wysyłane w formularzu.
            ustawWartoscNatywnie(field,recznaTresc);
            field.dispatchEvent(new Event("input",{bubbles:true}));
            field.dispatchEvent(new Event("change",{bubbles:true}));
          }
          return {ok:true,pominieto:true,field:nazwaPola};
        }
        if (instancjaCkeditora4) {
          if (typeof instancjaCkeditora4.setData !== "function"
            || !(typeof instancjaCkeditora4.updateSourceElement === "function" || typeof instancjaCkeditora4.updateElement === "function")) {
            return blad("EDITOR_INSTANCE_UNSUPPORTED", `Instancja edytora pola „${nazwaPola}” nie udostępnia wymaganego API.`);
          }
          const ustaw = tresc => new Promise((rozwiaz, odrzuc) => {
            let zakonczono = false;
            const potwierdz = () => {
              if (zakonczono) return;
              zakonczono = true;
              rozwiaz();
            };
            try {
              const wynik = instancjaCkeditora4.setData(tresc, potwierdz);
              if (wynik && typeof wynik.then === "function") wynik.then(potwierdz, odrzuc);
              else if (instancjaCkeditora4.setData.length < 2) potwierdz();
            } catch (bladAktualizacji) {
              odrzuc(bladAktualizacji);
            }
          });
          const synchronizuj = () => {
            if (typeof instancjaCkeditora4.updateSourceElement === "function") instancjaCkeditora4.updateSourceElement();
            else instancjaCkeditora4.updateElement();
            ustawWartoscNatywnie(field,instancjaCkeditora4.getData?.() ?? field.value);
          };
          await ustaw(value);
          if (czyMaTresc(value) && !czyMaTresc(instancjaCkeditora4.getData?.() ?? field.value)) {
            throw new Error("Model edytora pozostał pusty po ustawieniu treści.");
          }
          synchronizuj();
          await dotknijEdytor(() => instancjaCkeditora4.getData?.() ?? field.value,
            ustaw,synchronizuj,instancjaCkeditora4.editable?.()?.$ || field,instancjaCkeditora4);
          return { ok: true, method: "ckeditor4", field: nazwaPola, modelUpdated: true, sourceUpdated: true };
        }

        const bezposrednieInstancje = [field?.ckeditorInstance, bezposredniEdytor?.ckeditorInstance, ...edytowalneElementy.map(editable => editable.ckeditorInstance)]
          .filter((instancja, indeks, wszystkie) => instancja && wszystkie.indexOf(instancja) === indeks);
        if (bezposrednieInstancje.length) {
          const instancja = bezposrednieInstancje.find(kandydat => typeof kandydat.setData === "function");
          if (!instancja) {
            return blad("EDITOR_INSTANCE_UNSUPPORTED", `Instancja edytora pola „${nazwaPola}” nie udostępnia metody setData().`);
          }
          let biezacaTresc = value;
          const ustaw = async tresc => { await instancja.setData(tresc); biezacaTresc = tresc; };
          const odczytaj = () => instancja.getData?.() ?? biezacaTresc;
          const synchronizuj = () => {
            // Źródłowy div może być widokiem edytora. Jego DOM pozostaje pod kontrolą CKEditora.
            if (field) ustawWartoscNatywnie(field,odczytaj());
            else if (typeof instancja.updateSourceElement === "function") instancja.updateSourceElement();
            else if (typeof instancja.updateElement === "function") instancja.updateElement();
            else throw new Error("Brak źródła danych edytora.");
          };
          await ustaw(value);
          if (czyMaTresc(value) && !czyMaTresc(odczytaj())) {
            throw new Error("Model edytora pozostał pusty po ustawieniu treści.");
          }
          synchronizuj();
          const edytowalny = instancja.ui?.getEditableElement?.()
            || edytowalneElementy.find(element => element.ckeditorInstance === instancja)
            || bezposredniEdytor || field;
          await dotknijEdytor(odczytaj,ustaw,synchronizuj,edytowalny,instancja);
          if (typeof edytowalny?.textContent === "string"
            && czyMaTresc(odczytaj().replace(/<[^>]*>/g,"")) && !czyMaTresc(edytowalny.textContent)) {
            throw new Error("Widok edytora pozostał pusty mimo treści w modelu. Ponów uzupełnienie opisów.");
          }
          return { ok: true, method: "ckeditor-instance", field: nazwaPola, modelUpdated: true, sourceUpdated: true };
        }

        if (edytowalneElementy.length) {
          const edytowalny = edytowalneElementy[0];
          if (!edytowalny.matches?.('[contenteditable="true"]')
            || edytowalny.matches?.(".ck-editor__editable") || edytowalny.closest?.(".cke")) {
            return blad("EDITOR_MODEL_UNAVAILABLE", `Edytor pola „${nazwaPola}” nie udostępnia modelu ani źródła danych.`);
          }
          edytowalny.innerHTML = value;
          const synchronizuj = () => { if (field) ustawWartoscNatywnie(field,edytowalny.innerHTML); };
          synchronizuj();
          const tresc = edytowalny.innerHTML;
          // Touch zmienia wyłącznie tymczasowy węzeł tekstowy.
          const bloki = edytowalny.querySelectorAll("p,li,blockquote,td,th");
          const koniec = bloki[bloki.length - 1] || edytowalny;
          const spacja = edytowalny.ownerDocument.createTextNode(" ");
          await dotknijEdytor(() => edytowalny.innerHTML,wartosc => {
            if (wartosc === tresc) spacja.remove();
            else koniec.appendChild(spacja);
          },synchronizuj,edytowalny,null);
          return { ok: true, method: "contenteditable", field: nazwaPola, modelUpdated: true, sourceUpdated: true };
        }

        if (field) {
          ustawWartoscNatywnie(field,value);
          await dotknijEdytor(() => field.value,tresc => ustawWartoscNatywnie(field,tresc),() => {},field,null,false);
          return { ok: true, method: "form-control", field: nazwaPola, modelUpdated: true, sourceUpdated: true };
        }
      } catch (bladAktualizacji) {
        return blad("EDITOR_UPDATE_FAILED", `Nie udało się zaktualizować pola „${nazwaPola}”: ${bladAktualizacji?.message || "nieznany błąd"}.`);
      }

      return blad("EDITOR_MODEL_UNAVAILABLE", `Nie znaleziono obsługiwanej instancji edytora pola „${nazwaPola}”.`);
    },
    args: [nazwaPola, wartoscHtml, identyfikatorEdytora,
      nazwaPola === "event[hours]" || identyfikatorEdytora === "eventHours"
        || globalThis.NarzedziaOpisowSemper.MAPOWANIE_POL_OPISOWYCH.some(({pole}) => pole === nazwaPola), tylkoPuste === true]
  });
  return result || {
    ok: false,
    code: "EXECUTION_NO_RESULT",
    field: nazwaPola || identyfikatorEdytora || "nieznane",
    message: "Nie otrzymano wyniku aktualizacji pola rich-text."
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message?.type === "PODGLAD_IMPORTU_EVENTIS_LOCAL" || (message?.type === "MERGE_QUEUE_ITEMS" && message.zrodlo === "EVENTIS_LOCAL")) {
      sendResponse(await obsluzImportEventisLocal(message, sender));
      return;
    }
    if (sender.origin === globalThis.NarzedziaImportuEventisLocal.adresZrodla
      || [sender.url, sender.tab?.url].some(globalThis.NarzedziaImportuEventisLocal.czyAdresImportu)) {
      throw new Error("Nieobsługiwana akcja Eventis Local.");
    }
    switch (message?.type) {
      case "ZMIANA_WIDOKU_PANELU":
      case "GOTOWY_KONTEKST_PANELU": {
        // Content script zgłasza gotowość (pierwsze załadowanie) lub zmianę widoku: panel okna odświeża się bez ponawiania w ciemno.
        if (czyKartaPaneluEventis(sender.tab?.url) && sender.tab?.active !== false) kontrolerPanelu.odswiezWidok(sender.tab.windowId);
        sendResponse({ok:true});
        break;
      }
      case "CZY_AKTYWNY_KONTEKST_PANELU": {
        if (!sender.tab?.id) throw new Error("Brak karty panelu.");
        const okno = await chrome.windows.getLastFocused();
        const [karta] = await chrome.tabs.query({active:true,windowId:okno.id});
        const aktywny = !!okno.focused && karta?.id === sender.tab.id && czyKartaPaneluEventis(karta.url);
        sendResponse({ok:true,aktywny,stan:czyKartaPaneluEventis(sender.tab.url) ? kontrolerPanelu.stanOkna(sender.tab.windowId) : "UNAVAILABLE"});
        break;
      }
      case "CZY_PANEL_BOCZNY": {
        sendResponse({ok:true,obslugiwany:typeof chrome.sidePanel?.open === "function"});
        break;
      }
      case "OTWORZ_PANEL_BOCZNY": {
        if (!chrome.sidePanel?.open || !sender.tab?.id) throw new Error("Panel boczny jest niedostępny. Pozostawiono panel pływający.");
        if (!czyKartaPaneluEventis(sender.url || sender.tab.url)) throw new Error("Otwórz aktywną kartę listy lub edycji Eventis.");
        await otworzPanel(sender.tab);
        sendResponse({ok:true});
        break;
      }
      case "PRZEKAZ_DO_PANELU": {
        if (!czyNadawcaPanelu(sender)) throw new Error("Nieprawidłowy nadawca panelu.");
        const odmowa = (kod, error) => sendResponse({ok:false,kod,error});
        const rewizja = kontrolerPanelu.rewizja(message.identyfikatorOkna);
        const [karta] = await chrome.tabs.query(Number.isInteger(message.identyfikatorOkna) ? {active:true,windowId:message.identyfikatorOkna} : {active:true,lastFocusedWindow:true});
        if (!karta?.id || !czyKartaPaneluEventis(karta.url)) { odmowa("NIE_EVENTIS","Asystent Eventis jest nieaktywny na tej stronie. Przejdź do karty eventis.pl."); break; }
        if (!["POBIERZ_WIDOK_PANELU","AKCJA_PANELU","WYBIERZ_PANEL_PLYWAJACY"].includes(message.wiadomosc?.type)) throw new Error("Nieobsługiwany komunikat panelu.");
        // Akcje muszą trafić dokładnie do karty, dla której panel pokazał widok; odczyt widoku podąża za aktywną kartą.
        if (message.wiadomosc.type !== "POBIERZ_WIDOK_PANELU" && (!Number.isInteger(message.identyfikatorKarty) || message.identyfikatorKarty !== karta.id)) {
          odmowa("KONTEKST_ZMIENIONY","Aktywna karta zmieniła się. Panel odświeża widok."); break;
        }
        if (rewizja !== kontrolerPanelu.rewizja(message.identyfikatorOkna)) { odmowa("KONTEKST_ZMIENIONY","Kontekst panelu zmienił się."); break; }
        if (karta.status === "loading" && message.wiadomosc.type !== "POBIERZ_WIDOK_PANELU") { odmowa("KARTA_NIEGOTOWA","Karta Eventis jeszcze się ładuje."); break; }
        const wiadomosc = message.wiadomosc.type === "POBIERZ_WIDOK_PANELU"
          ? {...message.wiadomosc,stan:kontrolerPanelu.stanOkna(karta.windowId)} : message.wiadomosc;
        let wynik;
        try { wynik = await chrome.tabs.sendMessage(karta.id,wiadomosc); }
        catch (blad) {
          // „Receiving end does not exist” = content script jeszcze nie działa (ładowanie, nawigacja). To stan chwilowy.
          odmowa("KARTA_NIEGOTOWA","Karta Eventis jeszcze się ładuje.");
          console.debug("Panel: karta niegotowa",karta.id,blad?.message);
          break;
        }
        if (wynik === undefined) { odmowa("KARTA_NIEGOTOWA","Karta Eventis jeszcze się ładuje."); break; }
        const [aktualna] = await chrome.tabs.query({active:true,windowId:karta.windowId});
        if (rewizja !== kontrolerPanelu.rewizja(message.identyfikatorOkna) || aktualna?.id !== karta.id || aktualna.url !== karta.url) { odmowa("KONTEKST_ZMIENIONY","Kontekst panelu zmienił się."); break; }
        if (message.wiadomosc.type === "WYBIERZ_PANEL_PLYWAJACY") await chrome.storage.local.set({eventisTrybPanelu:"plywajacy"});
        sendResponse({...wynik,identyfikatorKarty:karta.id});
        break;
      }
      case "FETCH_TEXT": {
        const result = await fetchText(message.payload);
        sendResponse({ ok: true, ...result });
        break;
      }
      case "SET_RICH_FIELD": {
        if (!sender.tab?.id) throw new Error("Brak identyfikatora karty.");
        try {
          const result = await setRichFieldInMainWorld(sender.tab.id, message.name, message.html, message.elementId, message.tylkoPuste);
          sendResponse(result);
        } catch (blad) {
          sendResponse({
            ok: false,
            code: "EXECUTION_FAILED",
            field: message.name || message.elementId || "nieznane",
            message: `Nie udało się uruchomić aktualizacji pola rich-text: ${blad?.message || "nieznany błąd"}.`
          });
        }
        break;
      }
      case "CLAIM_PENDING_OPERATION": {
        const operacja = message.operation;
        if (!operacja?.operationId || !operacja?.operationScopeKey) throw new Error("Nieprawidłowy claim operacji importu.");
        const NARZEDZIA_OPERACJI = globalThis.NarzedziaOperacjiEventis;
        if (!NARZEDZIA_OPERACJI) throw new Error("Nie załadowano obsługi operacji Eventis.");
        if (!sender.tab?.id) throw new Error("Brak identyfikatora karty operacji.");
        const wynik = await wykonajClaimSeryjnie("pendingOperations",() => NARZEDZIA_OPERACJI.uzyskajClaimOperacji({
          pobierz:usunOsieroconeOperacje,
          zapisz:async pendingOperations => chrome.storage.local.set({pendingOperations}),
          sprawdzKarte:sprawdzKarteWlasciciela
        },{...operacja,tabId:sender.tab.id,heartbeatAt:new Date().toISOString()}));
        logOperacji(wynik.ok ? "dzierżawa" : "odmowa dzierżawy",{operationId:operacja.operationId,code:wynik.code,powod:wynik.powod});
        sendResponse(wynik);
        break;
      }
      case "SPRAWDZ_OPERACJE_STRONY": {
        if (!sender.tab?.id) throw new Error("Brak identyfikatora karty operacji.");
        sendResponse(await wykonajClaimSeryjnie("pendingOperations",() => ocenOperacjeStrony(sender,message)));
        break;
      }
      case "ROZLICZ_OPERACJE": {
        if (!sender.tab?.id) throw new Error("Brak identyfikatora karty operacji.");
        sendResponse(await rozliczOperacje(sender,message));
        break;
      }
      case "HEARTBEAT_PENDING_OPERATION": {
        sendResponse(await zmienOperacje(message.klucz,message.identyfikatorOperacji,operacja =>
          operacja.status === "CLAIMED" && operacja.tabId === sender.tab?.id ? {...operacja,heartbeatAt:new Date().toISOString()} : undefined));
        break;
      }
      case "OZNACZ_WYSLANIE_ZAPISU": {
        // Natywny przycisk Eventis: oznaczenie w pracowniku przetrwa przekierowanie /event/edit → /company.
        sendResponse(await zmienOperacje(message.klucz,message.identyfikatorOperacji,operacja =>
          operacja.status === "WAITING_FOR_SAVE" ? globalThis.NarzedziaOperacjiEventis.oznaczWyslanieZapisu(operacja) : undefined));
        break;
      }
      case "ZWOLNIJ_CLAIM": {
        sendResponse(await zmienOperacje(message.klucz,message.identyfikatorOperacji,operacja =>
          operacja.status === "CLAIMED" && operacja.tabId === sender.tab?.id ? null : undefined));
        break;
      }
      case "RELEASE_PENDING_OPERATION": {
        sendResponse(await zwolnijBlokadeOperacji(message.klucz,message.identyfikatorOperacji));
        break;
      }
      case "GET_TAB_CONTEXT": {
        await wykonajClaimSeryjnie("pendingOperations",usunOsieroconeOperacje);
        sendResponse({ok:true,tabId:sender.tab?.id || null});
        break;
      }
      case "RECONCILE_QUEUE": {
        await wykonajClaimSeryjnie("pendingOperations",usunOsieroconeOperacje);
        const {eventisImportQueue = []} = await chrome.storage.local.get(["eventisImportQueue"]);
        sendResponse({ok:true,items:eventisImportQueue});
        break;
      }
      case "MERGE_QUEUE_ITEMS": {
        const wynik = await wykonajClaimSeryjnie("eventisImportQueue",async () => {
          const dane = await chrome.storage.local.get(["eventisImportQueue"]);
          return zapiszScalenieKolejki(Array.isArray(dane.eventisImportQueue) ? dane.eventisImportQueue : [],message.items || []);
        });
        sendResponse({ok:true,items:wynik});
        break;
      }
      case "REMOVE_QUEUE_ITEMS": {
        const identyfikatory = new Set(Array.isArray(message.itemIds) ? message.itemIds.filter(Boolean) : []);
        const wynik = await wykonajClaimSeryjnie("eventisImportQueue",async () => {
          const dane = await chrome.storage.local.get(["eventisImportQueue","pendingOperations"]);
          const kolejka = (Array.isArray(dane.eventisImportQueue) ? dane.eventisImportQueue : [])
            .filter(element => !identyfikatory.has(element.id));
          const operacje = {...(dane.pendingOperations || {})};
          for (const [klucz,operacja] of Object.entries(operacje)) {
            const queueItemIds = (operacja.queueItemIds || []).filter(id => !identyfikatory.has(id));
            if ((operacja.queueItemIds || []).length && !queueItemIds.length) delete operacje[klucz];
            else if (queueItemIds.length !== (operacja.queueItemIds || []).length) operacje[klucz] = {...operacja,queueItemIds};
          }
          await chrome.storage.local.set({eventisImportQueue:kolejka,pendingOperations:operacje,eventisQueueSchemaVersion:2});
          return kolejka;
        });
        sendResponse({ok:true,items:wynik});
        break;
      }
      case "CLEAR_QUEUE": {
        const wynik = await wykonajClaimSeryjnie("eventisImportQueue",async () => {
          const {pendingOperations = {}} = await chrome.storage.local.get(["pendingOperations"]);
          const operacje = Object.fromEntries(Object.entries(pendingOperations)
            .filter(([,operacja]) => !(operacja.queueItemIds || []).length));
          await chrome.storage.local.set({eventisImportQueue:[],pendingOperations:operacje,eventisQueueSchemaVersion:2});
          return [];
        });
        sendResponse({ok:true,items:wynik});
        break;
      }
      case "SHEET_BRIDGE_HEALTH": {
        sendResponse(await wykonajAkcjeMostuArkusza("health"));
        break;
      }
      case "SHEET_BRIDGE_LIST_SHEETS": {
        sendResponse(await wykonajAkcjeMostuArkusza("listSheets"));
        break;
      }
      case "SHEET_BRIDGE_READ_ROWS": {
        sendResponse(await wykonajAkcjeMostuArkusza("readRows"));
        break;
      }
      case "OPEN_OPTIONS": {
        await chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        break;
      }
      case "PREPARE_EVENTIS_OPENING": {
        sendResponse({ok:true,...await przygotujPlanOtwieraniaEventis(message.plan)});
        break;
      }
      case "OTWORZ_EVENTIS_RECZNIE": {
        const adres = OTWIERANIE_WYDARZEN.bezpiecznyUrlEdycjiEventis(message.url);
        if (!adres || OTWIERANIE_WYDARZEN.eventIdZUrl(adres) !== String(message.eventId)) throw new Error("Brak bezpiecznego adresu wydarzenia Eventis.");
        const url = new URL(adres);
        for (const parametr of ["esyncSession","esyncTask","esyncNoweId"]) url.searchParams.delete(parametr);
        await chrome.tabs.create({url:url.href,active:true});
        sendResponse({ok:true});
        break;
      }
      case "OPEN_EVENTIS_PLAN": {
        sendResponse(await otworzPlanEventis(message.plan,message.organization));
        break;
      }
      case "POBIERZ_NOWY_TYTUL":
      case "USUN_NOWY_TYTUL": {
        const wynik = await wykonajClaimSeryjnie("noweTytuly",async () => {
          await usunOsieroconeTytuly();
          const klucz = `nowyTytul:${sender.tab?.id}`;
          const wpis = (await chrome.storage.local.get(klucz))[klucz];
          const url = new URL(sender.url || sender.tab?.url || "https://eventis.pl/");
          if (!wpis || !OTWIERANIE_WYDARZEN.bezpiecznyUrlNowegoOgloszenia(url.href)
            || url.searchParams.get("esyncSession") !== wpis.sessionId
            || url.searchParams.get("esyncTask") !== wpis.taskId) return null;
          if (message.type === "USUN_NOWY_TYTUL") await chrome.storage.local.remove(klucz);
          return wpis;
        });
        sendResponse({ok:true,wpis:wynik});
        break;
      }
      case "CLOSE_TAB": {
        if (!sender.tab?.id) throw new Error("Brak identyfikatora karty.");
        await chrome.tabs.remove(sender.tab.id);
        break;
      }
      default:
        sendResponse({ ok: false, error: "Unknown message" });
    }
  })().catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});
