"use strict";

// Regresja z nagrania 27.11.2026: Eventis #88651 ↔ SEMPER #567 (podobieństwo ~84%) po jednym ręcznym
// potwierdzeniu nie może ponownie wymagać „Potwierdzam zgodność tytułu i linku” — ani po ponownym otwarciu
// karty, ani po odświeżeniu, przejściu przez listę czy restarcie pracownika — dopóki para się nie zmieni.

const test = require("node:test");
const asercje = require("node:assert/strict");
const pliki = require("node:fs");
const maszyna = require("node:vm");
const wyszukiwanie = require("../shared/wyszukiwanie");
const mapowania = require("../shared/mapowania-wydarzen-eventis");

const TYTUL_SEMPER = "Książka Obiektu Budowlanego i Cyfrowa Książka Obiektu Budowlanego (KOB i c-KOB) w praktyce";
const TYTUL_EVENTIS = `${TYTUL_SEMPER} zarządcy`;
const URL_SEMPER = "https://www.szkolenia-semper.pl/component/trainings/details/szkolenie,567.html";
const ZRODLO = {id:"567",url:URL_SEMPER,title:TYTUL_SEMPER,terms:[]};
const kod = pliki.readFileSync(require.resolve("../content/eventis.js"),"utf8").replace(/\r\n/g,"\n");

test("scenariusz z nagrania ma podobieństwo ok. 84% (poniżej progu automatycznego potwierdzenia)",()=>{
  const wynik = wyszukiwanie.ocenZgodnoscTytulow(TYTUL_EVENTIS,TYTUL_SEMPER);
  asercje.ok(wynik > 0.8 && wynik < 0.9,String(wynik));
});

/** Uruchamia rzeczywiste useSource/verifyMapping z content/eventis.js na trwałym (serializowanym) magazynie. */
function otworzKarte(magazynTrwaly, {zrodlo = ZRODLO, tytulEventis = TYTUL_EVENTIS, eventisId = "88651"} = {}) {
  const magazyn = JSON.parse(JSON.stringify(magazynTrwaly)); // ponowne otwarcie / restart: tylko to, co trwałe
  const state = {organization:"SEMPER",eventisId,eventisTitle:tytulEventis,kontekstWydarzenia:"k",searchRequestId:1,
    settings:{mappingBlockThreshold:0.70,mappingWarningThreshold:0.90,operatorInitial:"K"},reczniePotwierdzoneTerminy:new Set(),
    mapping:(magazyn.mappings || {})[`SEMPER|${eventisId}`] || null,sourceTerms:[],missingTerms:[],existingTerms:[],weryfikacjaOtwartejKarty:null};
  const audyt = [];
  const kontekst = {state,MODE:"edit",console,Date,JSON,
    MAPOWANIA_WYDARZEN:mapowania,NARZEDZIA_WYSZUKIWANIA:wyszukiwanie,PROGI_WYSZUKIWANIA:{AUTOMATYCZNE_POTWIERDZENIE_MAPOWANIA:0.95},
    normalize:wyszukiwanie.normalizujTytul,titleSimilarity:wyszukiwanie.ocenZgodnoscTytulow,getEventisTitle:()=>tytulEventis,
    storageGet:async()=>JSON.parse(JSON.stringify(magazyn)),storageSet:async zmiany=>Object.assign(magazyn,JSON.parse(JSON.stringify(zmiany))),
    mappingKey:(org,id)=>`${org}|${id}`,czyMapowanieDotyczyZrodla:(m,z)=>!!m&&!!z&&(m.sourceTrainingId===z.id||m.sourceUrl===z.url),
    compareTerms:()=>{},render:()=>{},toast:()=>{},reconcileBiezacejKolejki:async()=>{},audit:async typ=>audyt.push(typ),
    sessionStorage:{getItem:()=>null},location:{href:`https://eventis.pl/event/edit/${eventisId}`},
    saveMapping:async zrodloZapisu=>{
      magazyn.mappings ||= {};
      magazyn.mappings[`SEMPER|${eventisId}`] = {organization:"SEMPER",eventisEventId:eventisId,sourceTrainingId:zrodloZapisu.id,sourceUrl:zrodloZapisu.url,
        sourceTitle:zrodloZapisu.title,learnedAt:new Date().toISOString(),status:"ACTIVE"};
      state.mapping = magazyn.mappings[`SEMPER|${eventisId}`];
      return true;
    }};
  kontekst.mappingState = () => {
    const wynik = wyszukiwanie.ocenZgodnoscTytulow(state.eventisTitle,state.source?.title || "");
    return {kind:!state.source ? "none" : wynik < 0.7 ? "danger" : wynik < 0.9 ? "warning" : "ok",score:wynik};
  };
  const fragment = kod.slice(kod.indexOf("  async function useSource("),kod.indexOf("  async function uruchomAutomatycznaKolejkeJesliGotowa"));
  const {useSource,verifyMapping} = maszyna.runInNewContext(`${fragment};({useSource,verifyMapping})`,kontekst);
  return {state,magazyn,audyt,useSource:()=>useSource(zrodlo,{fromMapping:true}),verifyMapping};
}

function magazynStartowy() {
  return {mappings:{"SEMPER|88651":{organization:"SEMPER",eventisEventId:"88651",sourceTrainingId:"567",sourceUrl:URL_SEMPER,
    sourceTitle:TYTUL_SEMPER,learnedAt:"2026-11-20T10:00:00.000Z",status:"ACTIVE"}}};
}

async function potwierdzRaz() {
  const karta = otworzKarte(magazynStartowy());
  await karta.useSource();
  asercje.equal(karta.state.mappingVerifiedThisSession,false,"pierwsze otwarcie wymaga decyzji");
  await karta.verifyMapping();
  asercje.equal(karta.state.mappingVerifiedThisSession,true);
  return karta.magazyn;
}

test("#88651 ↔ SEMPER #567: jedno ręczne potwierdzenie obowiązuje po ponownym otwarciu, odświeżeniu i restarcie",async()=>{
  const trwaly = await potwierdzRaz();
  const wpis = trwaly.mappings["SEMPER|88651"];
  asercje.equal(wpis.verification.method,"MANUAL_CONFIRM");
  asercje.equal(wpis.verification.sourceTrainingId,"567");
  asercje.equal(wpis.verification.sourceUrl,"https://szkolenia-semper.pl/component/trainings/details/szkolenie,567.html");
  for (const powod of ["ponowne otwarcie karty","odświeżenie","restart pracownika i przeglądarki"]) {
    const karta = otworzKarte(trwaly);
    await karta.useSource();
    asercje.equal(karta.state.mappingVerifiedThisSession,true,powod);
    asercje.equal(karta.state.powiazanieZaufane.zaufane,true,powod);
  }
});

test("potwierdzenie z edytora trafia do wspólnej pamięci listy jako decyzja ręczna z weryfikacją",async()=>{
  const trwaly = await potwierdzRaz();
  const wpis = mapowania.pobierzMapowaniePoIdEventis(trwaly[mapowania.KLUCZ_STORAGE_MAPOWAN],"SEMPER","88651");
  asercje.equal(wpis.resolutionSource,"manual");
  asercje.equal(wpis.verification.method,"MANUAL_CONFIRM");
  asercje.ok(wpis.lastVerifiedAt);
  // Lista może ponownie zapisać tę samą parę automatycznie — decyzja i weryfikacja zostają.
  const poLiscie = mapowania.zapiszMapowanie(trwaly[mapowania.KLUCZ_STORAGE_MAPOWAN],{organization:"SEMPER",sourceTitle:TYTUL_SEMPER,
    eventId:"88651",eventUrl:"https://eventis.pl/event/edit/88651",eventTitle:TYTUL_EVENTIS,resolutionSource:"fuzzy"});
  const poZapisie = mapowania.pobierzMapowaniePoIdEventis(poLiscie,"SEMPER","88651");
  asercje.equal(poZapisie.resolutionSource,"manual");
  asercje.equal(poZapisie.verification.method,"MANUAL_CONFIRM");
});

test("decyzja ręczna z listy (bez potwierdzenia w edytorze) jest respektowana w edytorze",async()=>{
  const magazyn = {[mapowania.KLUCZ_STORAGE_MAPOWAN]:mapowania.zapiszMapowanie(null,{organization:"SEMPER",sourceTitle:TYTUL_SEMPER,
    eventId:"88651",eventUrl:"https://eventis.pl/event/edit/88651",eventTitle:TYTUL_EVENTIS,resolutionSource:"manual"})};
  const karta = otworzKarte(magazyn);
  await karta.useSource();
  asercje.equal(karta.state.mappingVerifiedThisSession,true);
  asercje.equal(karta.state.powiazanieZaufane.weryfikacja.method,"MANUAL_LIST");
});

test("zmiana źródła, ID Eventis lub istotna zmiana tytułu przywraca pytanie",async()=>{
  const trwaly = await potwierdzRaz();
  const inneZrodlo = otworzKarte(trwaly,{zrodlo:{...ZRODLO,id:"568",url:URL_SEMPER.replace("567","568")}});
  await inneZrodlo.useSource();
  asercje.equal(inneZrodlo.state.mappingVerifiedThisSession,false);
  const innyTytul = otworzKarte(trwaly,{tytulEventis:`${TYTUL_SEMPER} – edycja dla inspektorów`});
  await innyTytul.useSource();
  asercje.equal(innyTytul.state.mappingVerifiedThisSession,false);
  const inneOgloszenie = otworzKarte(trwaly,{eventisId:"88652"});
  await inneOgloszenie.useSource();
  asercje.equal(inneOgloszenie.state.mappingVerifiedThisSession,false);
  // Kosmetyczna zmiana (wielkość liter, spacje) nie jest materialna.
  const kosmetyczna = otworzKarte(trwaly,{tytulEventis:`  ${TYTUL_EVENTIS.toUpperCase()} `});
  await kosmetyczna.useSource();
  asercje.equal(kosmetyczna.state.mappingVerifiedThisSession,true);
});

test("nowsza sprzeczna decyzja (to ogłoszenie z innym szkoleniem) przywraca pytanie",async()=>{
  const trwaly = await potwierdzRaz();
  await new Promise(rozwiaz => setTimeout(rozwiaz,5));
  trwaly[mapowania.KLUCZ_STORAGE_MAPOWAN] = mapowania.zapiszMapowanie(trwaly[mapowania.KLUCZ_STORAGE_MAPOWAN],{organization:"SEMPER",
    sourceTitle:"Zupełnie inne szkolenie z prawa budowlanego",eventId:"88651",eventUrl:"https://eventis.pl/event/edit/88651",
    eventTitle:TYTUL_EVENTIS,resolutionSource:"manual"});
  const karta = otworzKarte(trwaly);
  await karta.useSource();
  asercje.equal(karta.state.mappingVerifiedThisSession,false);
});

test("ocena pary: wariant miasto/online, automatyczna weryfikacja i brak danych nie dają zaufania",()=>{
  const teraz = "2026-11-27T10:00:00.000Z";
  const kontekst = {organization:"SEMPER",eventisEventId:"1",sourceTrainingId:"9",sourceUrl:"https://szkolenia-semper.pl/a.html",
    sourceTitle:"Kurs BHP – szkolenie online",eventisTitle:"Kurs BHP – szkolenie online"};
  const reczna = mapowania.utworzWeryfikacje({...kontekst,method:"MANUAL_CONFIRM"},teraz);
  asercje.equal(mapowania.ocenZaufanePowiazanie(reczna,kontekst).zaufane,true);
  asercje.equal(mapowania.ocenZaufanePowiazanie(mapowania.utworzWeryfikacje({...kontekst,method:"AUTO_HIGH_SIMILARITY"},teraz),kontekst).powod,"WERYFIKACJA_AUTOMATYCZNA");
  asercje.equal(mapowania.ocenZaufanePowiazanie(null,kontekst).powod,"BRAK_WERYFIKACJI");
  asercje.equal(mapowania.ocenZaufanePowiazanie(reczna,{...kontekst,organization:"IIST"}).powod,"ZMIANA_ORGANIZACJI");
  asercje.equal(mapowania.ocenZaufanePowiazanie(reczna,{...kontekst,sourceUrl:"https://www.szkolenia-semper.pl/a.html/"}).zaufane,true,"kanoniczny URL");
  asercje.equal(mapowania.ocenZaufanePowiazanie(reczna,kontekst,[{updatedAt:"2026-11-28T00:00:00.000Z"}]).powod,"KONFLIKT_DECYZJI");
  asercje.equal(mapowania.ocenZaufanePowiazanie(reczna,kontekst,[{updatedAt:"2026-11-26T00:00:00.000Z"}]).zaufane,true,"starsza decyzja nie unieważnia");
});

test("automatyczne rozstrzygnięcie nie nadpisuje ręcznej decyzji innym ogłoszeniem",()=>{
  const reczne = mapowania.zapiszMapowanie(null,{organization:"SEMPER",sourceTitle:TYTUL_SEMPER,eventId:"88651",
    eventUrl:"https://eventis.pl/event/edit/88651",eventTitle:TYTUL_EVENTIS,resolutionSource:"manual"});
  const poAutomacie = mapowania.zapiszMapowanie(reczne,{organization:"SEMPER",sourceTitle:TYTUL_SEMPER,eventId:"99999",
    eventUrl:"https://eventis.pl/event/edit/99999",eventTitle:TYTUL_SEMPER,resolutionSource:"exact"});
  asercje.equal(mapowania.pobierzMapowanie(poAutomacie,"SEMPER",TYTUL_SEMPER).eventId,"88651");
  const poRecznej = mapowania.zapiszMapowanie(reczne,{organization:"SEMPER",sourceTitle:TYTUL_SEMPER,eventId:"99999",
    eventUrl:"https://eventis.pl/event/edit/99999",eventTitle:TYTUL_SEMPER,resolutionSource:"manual"});
  asercje.equal(mapowania.pobierzMapowanie(poRecznej,"SEMPER",TYTUL_SEMPER).eventId,"99999","świadoma zmiana przypisania działa");
});

test("starsze wpisy bez pól weryfikacji pozostają poprawne (migracja wstecznie zgodna)",()=>{
  const stary = {schemaVersion:1,entries:{"SEMPER|x":{organization:"SEMPER",normalizedTitle:"x",sourceTitle:"X",eventId:"5",
    eventUrl:"https://eventis.pl/event/edit/5",resolutionSource:"manual",updatedAt:"2026-01-01"}}};
  const wpis = mapowania.pobierzMapowanie(stary,"SEMPER","x");
  asercje.equal(wpis.eventId,"5");
  asercje.equal(wpis.verification,null);
  asercje.equal(wpis.sourceUrl,"");
});
