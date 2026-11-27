"use strict";

// Mechanizm samonaprawiający: krótka dzierżawa (lease) + dziennik operacji rozliczany odczytem zapisanych terminów.
// Testy pilnują trzech rzeczy: brak trwałej blokady, brak fałszywego DONE oraz blokada wyłącznie przy
// rzeczywiście równoległej modyfikacji tego samego ogłoszenia.

const test = require("node:test");
const asercje = require("node:assert/strict");
const pliki = require("node:fs");
const maszyna = require("node:vm");
const kolejka = require("../shared/kolejka-eventis");
const operacje = require("../shared/operacje-eventis");
const terminy = require("../shared/terminy");
const kod = pliki.readFileSync(require.resolve("../content/eventis.js"),"utf8").replace(/\r\n/g,"\n");
const kodTla = pliki.readFileSync(require.resolve("../background.js"),"utf8").replace(/\r\n/g,"\n");

const TERMIN_A = {start:"2026-12-01",end:"2026-12-02",city:"Warszawa",price:1290};
const TERMIN_B = {start:"2026-12-10",end:"2026-12-11",city:"Kraków",price:1290};

function utworzOperacje(zmiany = {}) {
  return {operationId:"operacja",operationScopeKey:"SEMPER|event:123",organization:"SEMPER",eventisIdAtStart:"123",eventisIdResolved:"123",tabId:1,
    createdPageLoadId:"strona",sourceUrl:"https://zrodlo/szkolenie",status:"WAITING_FOR_SAVE",skipSheetOutbox:true,operator:"K",
    createdAt:new Date(Date.now() - 60000).toISOString(),expectedTerms:[],queueItemIds:[],...zmiany};
}

function elementKolejki(id, termin, operationId = "operacja") {
  return {id,organization:"SEMPER",recordKey:id,recordStatus:"CONFIRMED",status:"WAITING_FOR_SAVE",operationId,
    start:termin.start,end:termin.end,city:termin.city,normalizedTitle:"szkolenie"};
}

/** Strona edycji z atrapą pracownika opartą na tych samych czystych funkcjach, których używa background.js. */
function przygotuj(operacja, opcje = {}) {
  const stan = {organization:"SEMPER",eventisId:"123",eventisTitle:"Szkolenie",tabId:1,
    source:{url:"https://zrodlo/szkolenie"},pendingOperation:operacja,zapis:{saveState:opcje.zapis || "IDLE"},
    eventisImportQueue:opcje.kolejka || [],zapisaneTerminyEventis:[],trwaWypelnianieOperacji:false};
  const dane = {pendingOperations:operacja ? {"SEMPER|event:123":operacja} : {},eventisImportQueue:opcje.kolejka || [],sheetOutbox:[]};
  const zapisane = (opcje.zapisane || []).map(termin => ({...termin,row:{zapisany:true}}));
  const karta = opcje.kartaWlasciciela || {istnieje:true,url:"https://eventis.pl/event/edit/123"};
  const wiadomosci = [];
  const chrome = {runtime:{sendMessage:async wiadomosc => {
    wiadomosci.push(wiadomosc.type);
    if (wiadomosc.type === "SPRAWDZ_OPERACJE_STRONY") {
      const nowa = {organization:wiadomosc.organization,eventisIdResolved:wiadomosc.eventisId,queueItemIds:wiadomosc.queueItemIds,
        tabId:stan.tabId,createdPageLoadId:wiadomosc.pageLoadId,operationScopeKey:wiadomosc.operationScopeKey};
      return {ok:true,operacje:operacje.znajdzKolidujaceOperacje(dane.pendingOperations,nowa).map(([klucz,wpis]) =>
        ({klucz,operacja:wpis,...operacje.ocenIstniejacaOperacje(wpis,nowa,{kartaWlasciciela:wpis.tabId === stan.tabId ? {istnieje:true,url:"https://eventis.pl/event/edit/123"} : karta})}))};
    }
    if (wiadomosc.type === "ROZLICZ_OPERACJE") {
      const {wynik,dane:nowe} = operacje.rozliczOperacjeWMagazynie(dane,wiadomosc,kolejka);
      if (nowe) Object.assign(dane,nowe);
      return wynik;
    }
    if (wiadomosc.type === "RELEASE_PENDING_OPERATION") return {ok:true};
    throw new Error("Nieoczekiwana wiadomość: " + wiadomosc.type);
  }}};
  const kontekst = {state:stan,PAGE_LOAD_ID:"strona",PAGE_LOADED_AT:opcje.zaladowanoO ?? Date.now() - 1000,MODE:opcje.tryb || "edit",
    trwaRozstrzyganieZapisu:false,NARZEDZIA_KOLEJKI:kolejka,NARZEDZIA_OPERACJI:operacje,chrome,console,
    storageGet:async()=>dane,storageSet:async zmiany=>Object.assign(dane,zmiany),
    zapiszElementyKolejki:async zmiany=>{dane.eventisImportQueue=kolejka.scalElementyKolejki(dane.eventisImportQueue,zmiany);},
    odswiezKolejke:async()=>{stan.eventisImportQueue=dane.eventisImportQueue;},compareTerms:()=>{},audit:async()=>{},
    getExistingTerms:()=>zapisane,rozpoznajStanWiersza:wiersz=>wiersz?.zapisany ? "EXISTING_SAVED_TERM" : "EXTENSION_FILLED_DRAFT",
    existingKey:terminy.existingKey,normalize:wartosc=>String(wartosc || "").toLowerCase(),getEventisTitle:()=>"Szkolenie",
    oczekiwanaCenaNetto:termin=>Number(termin.price),przygotujTerminDoKolejki:termin=>({...termin}),
    kluczClaimuBiezacegoFormularza:()=>"SEMPER|event:123",unikalneTerminy:lista=>lista,
    render:()=>{},toast:()=>{},zakonczObserwacjeZapisu:()=>{},
    sessionStorage:{removeItem:()=>{}},KLUCZ_OCZEKUJACEGO_ZAPISU:"zapis",KLUCZ_ZAMKNIECIA_PO_ZAPISIE:"zamkniecie"};
  const fragment = kod.slice(kod.indexOf("  function komunikatOdmowyOperacji"),kod.indexOf("  let obserwatorZapisu"));
  const pomocnicze = kod.slice(kod.indexOf("  function kluczStorageOperacji"),kod.indexOf("  function utworzPlanOperacji"));
  const funkcje = maszyna.runInNewContext(`${pomocnicze}${fragment};({sprawdzBrakOczekujacejOperacji,zwolnijOczekujacaOperacje,przygotujStroneDoOperacji})`,kontekst);
  return {stan,dane,wiadomosci,...funkcje};
}

test("kontynuacja tej samej strony i źródła nie jest blokowana ani rozliczana",async()=>{
  const scenariusz = przygotuj(utworzOperacje({skipSheetOutbox:false}));
  asercje.equal(await scenariusz.sprawdzBrakOczekujacejOperacji(),true);
  asercje.ok(scenariusz.dane.pendingOperations["SEMPER|event:123"]);
  asercje.equal(scenariusz.wiadomosci.includes("ROZLICZ_OPERACJE"),false);
});

test("próba z poprzedniego załadowania jest rozliczana odczytem zapisu: zapisane DONE, brakujące do ponowienia",async()=>{
  const operacja = utworzOperacje({createdPageLoadId:"poprzednia",expectedTerms:[TERMIN_A,TERMIN_B],queueItemIds:["A","B"]});
  const scenariusz = przygotuj(operacja,{kolejka:[elementKolejki("A",TERMIN_A),elementKolejki("B",TERMIN_B),elementKolejki("C",TERMIN_B,"inna")],zapisane:[TERMIN_A]});
  asercje.equal(await scenariusz.sprawdzBrakOczekujacejOperacji(true),true);
  asercje.deepEqual(scenariusz.dane.pendingOperations,{});
  const statusy = Object.fromEntries(scenariusz.dane.eventisImportQueue.map(element => [element.id,element.status]));
  asercje.deepEqual(statusy,{A:"DONE",B:"PENDING",C:"WAITING_FOR_SAVE"});
  asercje.equal(scenariusz.stan.pendingOperation,null);
});

test("zapis natywnym przyciskiem z przekierowaniem do /company jest rozliczany po ponownym otwarciu edycji",async()=>{
  const operacja = utworzOperacje({tabId:2,status:"SAVE_SUBMITTED",createdPageLoadId:"inna-karta",saveRequestedAt:new Date(Date.now() - 30000).toISOString(),
    expectedTerms:[TERMIN_A,TERMIN_B],queueItemIds:["A","B"]});
  const scenariusz = przygotuj(operacja,{kolejka:[elementKolejki("A",TERMIN_A),elementKolejki("B",TERMIN_B)],zapisane:[TERMIN_A,TERMIN_B],
    kartaWlasciciela:{istnieje:true,url:"https://eventis.pl/company"}});
  asercje.equal(await scenariusz.przygotujStroneDoOperacji(true),true);
  asercje.deepEqual(scenariusz.dane.pendingOperations,{});
  asercje.deepEqual(scenariusz.dane.eventisImportQueue.map(element => element.status),["DONE","DONE"]);
});

test("sama nawigacja ani brak terminów nie oznaczają DONE",async()=>{
  const operacja = utworzOperacje({tabId:2,status:"SAVE_SUBMITTED",createdPageLoadId:"inna-karta",expectedTerms:[TERMIN_A],queueItemIds:["A"]});
  const scenariusz = przygotuj(operacja,{kolejka:[elementKolejki("A",TERMIN_A)],zapisane:[],kartaWlasciciela:{istnieje:true,url:"https://eventis.pl/company"}});
  asercje.equal(await scenariusz.przygotujStroneDoOperacji(true),true);
  asercje.equal(scenariusz.dane.eventisImportQueue[0].status,"PENDING");
});

test("inna cena zapisanego terminu nie jest dowodem zapisu",async()=>{
  const operacja = utworzOperacje({createdPageLoadId:"poprzednia",expectedTerms:[TERMIN_A],queueItemIds:["A"]});
  const scenariusz = przygotuj(operacja,{kolejka:[elementKolejki("A",TERMIN_A)],zapisane:[{...TERMIN_A,price:999}]});
  asercje.equal(await scenariusz.przygotujStroneDoOperacji(true),true);
  asercje.equal(scenariusz.dane.eventisImportQueue[0].status,"PENDING");
});

test("równoległe wypełnianie w innej karcie blokuje bez zmiany danych i podaje akcję anulowania",async()=>{
  const operacja = utworzOperacje({tabId:2,status:"CLAIMED",createdPageLoadId:"inna-karta",heartbeatAt:new Date().toISOString(),queueItemIds:["A"]});
  const scenariusz = przygotuj(operacja,{kolejka:[elementKolejki("A",TERMIN_A)]});
  asercje.equal(await scenariusz.sprawdzBrakOczekujacejOperacji(true),false);
  asercje.ok(scenariusz.dane.pendingOperations["SEMPER|event:123"]);
  asercje.equal(scenariusz.stan.blokadaOperacji.powod,"WYPELNIANIE_W_INNEJ_KARCIE");
  asercje.equal(scenariusz.stan.blokadaOperacji.operationId,"operacja");
});

test("wygasła dzierżawa wypełniania nie blokuje",async()=>{
  const operacja = utworzOperacje({tabId:2,status:"CLAIMED",createdPageLoadId:"inna-karta",createdAt:new Date(Date.now() - 120000).toISOString(),heartbeatAt:new Date(Date.now() - 60000).toISOString()});
  const scenariusz = przygotuj(operacja,{zaladowanoO:Date.now()});
  asercje.equal(await scenariusz.sprawdzBrakOczekujacejOperacji(),true);
  asercje.deepEqual(scenariusz.dane.pendingOperations,{});
});

test("strona otwarta przed zapisem w innej karcie wymaga odświeżenia zamiast ryzyka duplikatu",async()=>{
  const operacja = utworzOperacje({tabId:2,status:"SAVE_SUBMITTED",createdPageLoadId:"inna-karta",saveRequestedAt:new Date().toISOString(),expectedTerms:[TERMIN_A]});
  const scenariusz = przygotuj(operacja,{zaladowanoO:Date.now() - 60000,kartaWlasciciela:{istnieje:true,url:"https://eventis.pl/company"}});
  asercje.equal(await scenariusz.przygotujStroneDoOperacji(),false);
  asercje.equal(scenariusz.stan.blokadaOperacji.odswiez,true);
  asercje.ok(scenariusz.dane.pendingOperations["SEMPER|event:123"]);
});

test("aktywny zapis i wypełnianie w tej stronie zachowują ochronę; zablokowane CLAIMED można anulować",async()=>{
  for (const zapis of ["PREPARING_SAVE","SUBMITTING","WAITING_FOR_EVENTIS"]) {
    const scenariusz = przygotuj(utworzOperacje(),{zapis});
    asercje.equal(await scenariusz.zwolnijOczekujacaOperacje(),false);
    asercje.equal(await scenariusz.sprawdzBrakOczekujacejOperacji(),false);
    asercje.ok(scenariusz.dane.pendingOperations["SEMPER|event:123"]);
  }
  const zawieszona = przygotuj(utworzOperacje({status:"CLAIMED"}));
  asercje.equal(await zawieszona.zwolnijOczekujacaOperacje(),true);
  asercje.deepEqual(zawieszona.dane.pendingOperations,{});
});

test("anulowanie kieruje tylko pozycje operacji do sprawdzenia, bez potwierdzania zapisu",async()=>{
  const element = elementKolejki("A",TERMIN_A);
  const scenariusz = przygotuj(utworzOperacje({queueItemIds:["A"]}),{kolejka:[element,{...elementKolejki("B",TERMIN_B,"inna")}]});
  asercje.equal(await scenariusz.zwolnijOczekujacaOperacje(),true);
  asercje.deepEqual(scenariusz.dane.pendingOperations,{});
  asercje.equal(scenariusz.dane.eventisImportQueue[0].status,"NEEDS_ATTENTION");
  asercje.equal(scenariusz.dane.eventisImportQueue[1].status,"WAITING_FOR_SAVE");
  asercje.equal(scenariusz.stan.pendingOperation,null);
});

test("ocena kolizji: dubel tej samej strony, inna karta, porzucona karta i nowe załadowanie",()=>{
  const teraz = Date.now();
  const swieza = new Date(teraz - 1000).toISOString();
  const nowa = {tabId:1,createdPageLoadId:"nowa"};
  const ocen = (wpis,karta) => operacje.ocenIstniejacaOperacje(utworzOperacje({heartbeatAt:swieza,...wpis}),nowa,{teraz,kartaWlasciciela:karta}).decyzja;
  asercje.equal(ocen({status:"CLAIMED",createdPageLoadId:"nowa"},{istnieje:true}),"BLOKADA");
  asercje.equal(ocen({status:"CLAIMED",tabId:2},{istnieje:true}),"BLOKADA");
  asercje.equal(ocen({status:"CLAIMED",tabId:2},{istnieje:false}),"ROZLICZ");
  asercje.equal(ocen({status:"WAITING_FOR_SAVE",tabId:2},{istnieje:true,url:"https://eventis.pl/event/edit/123"}),"BLOKADA");
  asercje.equal(ocen({status:"WAITING_FOR_SAVE",tabId:2},{istnieje:true,url:"https://eventis.pl/company"}),"ROZLICZ");
  asercje.equal(ocen({status:"SAVE_SUBMITTED",tabId:2,saveRequestedAt:swieza},{istnieje:true,url:"https://eventis.pl/event/edit/123"}),"BLOKADA");
  asercje.equal(ocen({status:"SAVE_SUBMITTED",tabId:2,saveRequestedAt:new Date(teraz - 60000).toISOString(),heartbeatAt:undefined},{istnieje:true,url:"https://eventis.pl/event/edit/123"}),"ROZLICZ");
  asercje.equal(ocen({status:"WAITING_FOR_SAVE",createdPageLoadId:"stara"},{istnieje:true}),"ROZLICZ");
});

test("dwa równoległe kliknięcia: drugi claim tej samej strony dostaje odmowę, bez drugiej mutacji",async()=>{
  let magazyn = {};
  const baza = {pobierz:async()=>magazyn,zapisz:async dane=>{magazyn=dane;},sprawdzKarte:async()=>({istnieje:true,url:"https://eventis.pl/event/edit/123"})};
  const plan = () => utworzOperacje({operationId:Math.random().toString(16),status:"CLAIMED",heartbeatAt:new Date().toISOString()});
  const pierwszy = await operacje.uzyskajClaimOperacji(baza,plan());
  const drugi = await operacje.uzyskajClaimOperacji(baza,plan());
  asercje.equal(pierwszy.ok,true);
  asercje.equal(drugi.ok,false);
  asercje.equal(drugi.code,"OPERATION_ACTIVE_ELSEWHERE");
  asercje.equal(drugi.powod,"DUBEL_ZADANIA");
});

function przygotujTlo(operacjeStartowe, karty = {}) {
  const fragment = kodTla.slice(kodTla.indexOf("async function sprawdzKarteWlasciciela"),kodTla.indexOf("async function ocenOperacjeStrony"))
    + kodTla.slice(kodTla.indexOf("async function zwolnijBlokadeOperacji"),kodTla.indexOf("chrome.runtime.onInstalled"));
  const dane = {pendingOperations:operacjeStartowe,eventisImportQueue:[
    {id:"A",organization:"SEMPER",status:"WAITING_FOR_SAVE",operationId:"operacja"},
    {id:"B",organization:"SEMPER",status:"WAITING_FOR_SAVE",operationId:"inna"}
  ],eventisOperationJournal:[]};
  const wyslane = [];
  const chrome = {storage:{local:{get:async()=>dane,set:async zmiany=>Object.assign(dane,zmiany)}},
    tabs:{get:async id=>{ if (!karty[id]) throw new Error("brak karty"); return {id,url:karty[id]}; },sendMessage:async(id,wiadomosc)=>{wyslane.push({id,...wiadomosc});}}};
  const funkcje = maszyna.runInNewContext(`${fragment};({zwolnijBlokadeOperacji,usunOsieroconeOperacje})`,{
    NARZEDZIA_KOLEJKI:kolejka,NarzedziaOperacjiEventis:operacje,globalThis:{NarzedziaOperacjiEventis:operacje},
    wykonajClaimSeryjnie:async(klucz,akcja)=>akcja(),chrome,console:{info(){},warn(){},debug(){}},URL});
  return {dane,wyslane,...funkcje};
}

test("ustawienia: anulowanie działa natychmiast także dla świeżej próby i przerywa kartę właściciela",async()=>{
  for (const status of ["CLAIMED","SAVE_SUBMITTED","WAITING_FOR_SAVE"]) {
    const tlo = przygotujTlo({wybrana:utworzOperacje({status,tabId:5,heartbeatAt:new Date().toISOString(),queueItemIds:["A"]}),inna:{operationId:"inna"}},{5:"https://eventis.pl/event/edit/123"});
    asercje.equal((await tlo.zwolnijBlokadeOperacji("wybrana","operacja")).ok,true);
    asercje.equal(tlo.dane.pendingOperations.wybrana,undefined);
    asercje.equal(tlo.dane.pendingOperations.inna.operationId,"inna");
    asercje.equal(tlo.dane.eventisImportQueue[0].status,"NEEDS_ATTENTION");
    asercje.equal(tlo.dane.eventisImportQueue[1].status,"WAITING_FOR_SAVE");
    asercje.deepEqual(tlo.wyslane.map(wpis => [wpis.id,wpis.type]),[[5,"OPERACJA_ANULOWANA"]]);
    asercje.equal(tlo.dane.eventisOperationJournal.at(-1).outcome,"CANCELLED");
  }
});

test("ustawienia nie anulują operacji zmienionej po wyświetleniu listy",async()=>{
  const tlo = przygotujTlo({wybrana:utworzOperacje()});
  asercje.equal((await tlo.zwolnijBlokadeOperacji("wybrana","poprzednia")).ok,false);
  asercje.ok(tlo.dane.pendingOperations.wybrana);
});

test("pracownik wygasza porzucone próby bez 2-godzinnego czekania, a wysłany zapis zostawia do weryfikacji",async()=>{
  const stara = new Date(Date.now() - 60000).toISOString();
  const tlo = przygotujTlo({
    wypelnianie:utworzOperacje({operationId:"w",status:"CLAIMED",tabId:5,createdAt:stara,heartbeatAt:stara}),
    porzucony:utworzOperacje({operationId:"operacja",status:"WAITING_FOR_SAVE",tabId:6,queueItemIds:["A"]}),
    wyslany:utworzOperacje({operationId:"inna",status:"SAVE_SUBMITTED",tabId:7,eventisIdResolved:"456",queueItemIds:["B"],saveRequestedAt:stara})
  },{5:"https://eventis.pl/event/edit/123",6:"https://eventis.pl/company",7:"https://eventis.pl/company"});
  const pozostale = await tlo.usunOsieroconeOperacje();
  asercje.deepEqual(Object.keys(pozostale),["wyslany"]);
  asercje.equal(tlo.dane.eventisImportQueue[0].status,"PENDING");
  asercje.equal(tlo.dane.eventisImportQueue[1].status,"WAITING_FOR_SAVE");
  asercje.deepEqual(tlo.dane.eventisOperationJournal.map(wpis => wpis.outcome).sort(),["ABANDONED","ABANDONED"]);
});
