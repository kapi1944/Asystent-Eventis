'use strict';
const test = require('node:test');
const asercje = require('node:assert/strict');
const pliki = require('node:fs');
const maszyna = require('node:vm');
const lista = require('../shared/lista-eventis');
const mapowania = require('../shared/mapowania-wydarzen-eventis');
const otwieranie = require('../shared/otwieranie-wydarzen-eventis');
const kolejka = require('../shared/kolejka-eventis');
const wyszukiwanie = require('../shared/wyszukiwanie');
const {chromium:przegladarkaChromium} = require('playwright');
const kod = pliki.readFileSync(require.resolve('../content/lista-eventis.js'),'utf8');
const SELEKTOR_ADRESOW_KARTY = '[data-reczny-url],[data-reczny-semper]';
function funkcja(poczatek, koniec, kontekst) {
  return maszyna.runInNewContext(kod.slice(kod.indexOf(poczatek),kod.indexOf(koniec,kod.indexOf(poczatek))) + ';' + poczatek.match(/function (\w+)/)[1],kontekst);
}
function odtworz() {
  const magazyn = mapowania.zapiszMapowanie(null,{organization:'SEMPER',sourceTitle:'Zarządzanie projektami',normalizedTitle:'zarzadzanie projektami',eventId:'123',eventUrl:'https://eventis.pl/event/edit/123',eventTitle:'Zarządzanie projektami',resolutionSource:'manual'});
  return mapowania.resolverZMapowania(mapowania.pobierzBezpieczneMapowanie(JSON.parse(JSON.stringify(magazyn)),'SEMPER','zarzadzanie projektami','Zarządzanie projektami'));
}
async function kliknij(pozycja, wynik) {
  let wyslane;
  const klucz = `${pozycja.organization}|${pozycja.normalizedSourceTitle}`;
  const poczatek = kod.indexOf('      const klucz = przycisk.dataset.preflightOpen;');
  const koniec = kod.indexOf('    })));',poczatek);
  const stan = {organizacja:'SEMPER',rozstrzygniecia:[pozycja],preflight:{wyniki:wynik ? {[klucz]:wynik} : {}}};
  const kluczRozstrzygniecia = () => klucz;
  await maszyna.runInNewContext('(async () => {' + kod.slice(poczatek,koniec) + '})()',{
    stan,przycisk:{dataset:{preflightOpen:klucz}},aktualneRozstrzygniecie:wpis=>wpis,kluczRozstrzygniecia,
    aktualnyWynikPreflightu:funkcja('function aktualnyWynikPreflightu','function renderujTerminyPozycji',{stan,kluczRozstrzygniecia}),
    chrome:{runtime:{sendMessage:async wiadomosc=>{wyslane=wiadomosc;return {ok:true};}}},
    NARZEDZIA_LISTY:lista,finalnyPlanOtwarcia:()=>lista.utworzPlanOtwarcia([pozycja]),
    odswiezPlanOtwarcia:async()=>{},renderuj:()=>{},pokazKomunikat:tekst=>{throw Error(tekst);}
  });
  return wyslane;
}
test('odtworzone przypisanie i ponowne załadowanie panelu pozwalają otworzyć URL bez preflightu',async()=>{
  for (let proba=0;proba<2;proba++) {
    const pozycja=odtworz();
    const wiadomosc=await kliknij(pozycja);
    asercje.equal(wiadomosc.type,'OTWORZ_EVENTIS_RECZNIE');
    asercje.equal(wiadomosc.url,'https://eventis.pl/event/edit/123');
    asercje.equal(wiadomosc.eventId,'123');
  }
});
test('zweryfikowany rekord zachowuje ścieżkę uzupełniania i kontekst kolejki',async()=>{
  const wynik={eventId:'123',status:'MISSING_TERMS',queueContext:{sourceUrl:'https://www.szkolenia-semper.pl/'}};
  const wiadomosc=await kliknij(odtworz(),wynik);
  asercje.equal(wiadomosc.type,'OPEN_EVENTIS_PLAN');
  asercje.equal(wiadomosc.plan[0].queueContext,wynik.queueContext);
  asercje.equal(otwieranie.utworzPlanOtwierania(wiadomosc.plan).doOtwarcia[0].eventUrl,'https://eventis.pl/event/edit/123');
});
test('ponowna weryfikacja nie usuwa ręcznego przypisania',async()=>{
  const pozycja=odtworz();
  const stan={rozstrzygniecia:[pozycja],decyzje:{klucz:pozycja},ogloszenia:[],skanowanie:{trwa:false,liczbaZapytan:0},preflight:{pokolenie:0,wyniki:{}}};
  await funkcja('async function uruchomPreflight','async function ustawDecyzjeKompletnych',{
    odswiezDopasowaniaZListy:()=>new Set(),
    NARZEDZIA_LISTY:lista,pobierzOgloszeniaPrzezPoleWyszukiwania:async()=>({ogloszenia:[],liczbaZapytan:0}),
    stan,aktualneRozstrzygniecie:()=>stan.decyzje.klucz,kluczRozstrzygniecia:()=> 'klucz',
    sprawdzTerminyWydarzenia:async()=>({status:'NEEDS_ATTENTION'}),renderuj:()=>{},odswiezPlanOtwarcia:async()=>{}
  })(new Set(['klucz']));
  asercje.equal(stan.decyzje.klucz,pozycja);
  asercje.equal(stan.rozstrzygniecia[0],pozycja);
});
test('render zachowuje scroll kontenera i pozycję karty mimo zmiany wysokości nad nią',()=>{
  const kontener={scrollTop:480,getBoundingClientRect:()=>({top:100})};
  let przesuniecie=0;
  const szczegoly={open:true};
  const karta={dataset:{kluczKarty:'klucz'},getBoundingClientRect:()=>({top:80+przesuniecie,bottom:300+przesuniecie})};
  const kontekst={$:()=>kontener,$$:selektor=>selektor==='details'?[szczegoly]:selektor===SELEKTOR_ADRESOW_KARTY?[]:[karta],SELEKTOR_ADRESOW_KARTY};
  const widok=funkcja('function zapamietajWidok','function przywrocWidok',kontekst)({});
  kontener.scrollTop=0; szczegoly.open=false; przesuniecie=60;
  funkcja('function przywrocWidok','function renderuj()',kontekst)({},widok);
  asercje.equal(kontener.scrollTop,540);
  asercje.equal(szczegoly.open,true);
});
test('zmiana przypisania nadal uruchamia dotychczasowy wybór',()=>{
  asercje.doesNotMatch(kod,/Zmień przypisane wydarzenie/);
  asercje.match(kod,/status:"AMBIGUOUS",selectedCandidate:null,reason:"CHANGE_MAPPING"/);
  asercje.match(kod,/delete stan.decyzje\[klucz\]/);
});

test('rozwinięte sekcje zachowują tożsamość po zmianie układu karty',()=>{
  const kontener = {scrollTop:200,getBoundingClientRect:()=>({top:100})};
  const karta = {dataset:{kluczKarty:'klucz'},getBoundingClientRect:()=>({top:80,bottom:300})};
  let sekcje = [{dataset:{sekcja:'powiazanie'},open:true},{dataset:{sekcja:'opcje'},open:false},{dataset:{sekcja:'semper'},open:true}];
  let adresy = [{dataset:{recznyUrl:'klucz'},value:'https://eventis.pl/event/edit/45',defaultValue:''},
    {dataset:{recznySemper:'klucz'},value:'wpisywany adres',defaultValue:'poprzednio używany adres'}];
  const kontekst = {$:()=>kontener,$$:selektor=>selektor==='details' ? sekcje : selektor===SELEKTOR_ADRESOW_KARTY ? adresy : [karta],SELEKTOR_ADRESOW_KARTY};
  const widok = funkcja('function zapamietajWidok','function przywrocWidok',kontekst)({});
  sekcje = [{dataset:{sekcja:'semper'},open:false},{dataset:{sekcja:'opcje'},open:true},{dataset:{sekcja:'powiazanie'},open:false}];
  adresy = [{dataset:{recznySemper:'klucz'},value:''},{dataset:{recznyUrl:'klucz'},value:''}];
  funkcja('function przywrocWidok','function renderuj()',kontekst)({},widok);
  asercje.deepEqual(sekcje.map(sekcja=>sekcja.open),[true,false,true]);
  asercje.deepEqual(adresy.map(pole=>pole.value),['wpisywany adres','https://eventis.pl/event/edit/45']);
  asercje.equal(kontener.scrollTop,200);
});

test('błąd ponownego wyszukiwania nie staje się potwierdzonym brakiem ogłoszenia',async()=>{
  const stan = {rozstrzygniecia:[{status:'NOT_FOUND'}],ogloszenia:[],skanowanie:{trwa:false,liczbaZapytan:0},preflight:{pokolenie:0,wyniki:{}}};
  await asercje.rejects(funkcja('async function uruchomPreflight','async function ustawDecyzjeKompletnych',{
    stan,odswiezDopasowaniaZListy:()=>{},aktualneRozstrzygniecie:wpis=>wpis,kluczRozstrzygniecia:()=> 'klucz',renderuj:()=>{},
    pobierzOgloszeniaPrzezPoleWyszukiwania:async()=>{throw Error('Błąd wyszukiwania');}
  })(),/Błąd wyszukiwania/);
  asercje.equal(stan.skanowanie.blad,'Błąd wyszukiwania');
  asercje.equal(stan.preflight.trwa,false);
  asercje.doesNotMatch(renderujKarte(brakDopasowania,stan.skanowanie),/data-utworz-nowe|data-preflight-open/);
});

function kolejkaDoPonownegoWyszukania() {
  const kluczRozstrzygniecia = pozycja => pozycja.normalizedSourceTitle;
  const pozycje = [odtworz(),{...brakDopasowania,status:'AMBIGUOUS',normalizedSourceTitle:'budzet'},
    {...brakDopasowania,sourceTitle:'Prawo pracy',normalizedSourceTitle:'prawo pracy'},
    {...brakDopasowania,normalizedSourceTitle:'ryzyko'}, {...brakDopasowania,normalizedSourceTitle:'podatki'}]
    .map((pozycja,indeks) => ({...pozycja,indeksWejsciowy:indeks,queueItemIds:[`termin-${indeks}`]}));
  const klucz = kluczRozstrzygniecia(pozycje[2]);
  const decyzje = {
    ryzyko:lista.utworzNoweOgloszenieRozstrzygniecia(pozycje[3]),
    podatki:lista.pominRozstrzygniecie(pozycje[4])
  };
  const stan = {rozstrzygniecia:pozycje.slice(),decyzje,skanyPozycji:{},skanowanie:{blad:''},magazynMapowan:{},
    kolejka:pozycje.flatMap(pozycja=>pozycja.queueItemIds),preflight:{wyniki:Object.fromEntries(pozycje.map(pozycja=>[
      kluczRozstrzygniecia(pozycja),{status:'NEEDS_ATTENTION'}
    ]))}};
  const kontekst = {stan,kluczRozstrzygniecia,aktualneRozstrzygniecie:pozycja=>decyzje[kluczRozstrzygniecia(pozycja)] || pozycja,
    NARZEDZIA_LISTY:lista,odswiezPlanOtwarcia:async()=>{},renderujZmienionaKarte:()=>{}};
  const wyszukaj = zaleznosci => funkcja('async function wyszukajPonowniePozycje','function renderujPreflight',{...kontekst,...zaleznosci});
  return {klucz,stan,pozycje,wyszukaj,kontekst};
}

test('ponowne wyszukanie trzeciej karty w pięciu sprawdza tylko jej tytuł i terminy',async()=>{
  const {klucz,stan,pozycje,wyszukaj} = kolejkaDoPonownegoWyszukania();
  const {decyzje,magazynMapowan,kolejka} = stan;
  const wynikiPrzed = {...stan.preflight.wyniki};
  const zapytania = [], weryfikacje = [], odrysowane = [];
  const ogloszenia = [{eventisId:'888',url:'https://eventis.pl/event/edit/888',tytuly:['Prawo pracy']}];
  let odpowiedz;
  const wywolaj = wyszukaj({
    pobierzWszystkieOgloszeniaZListy:(tytuly,wymuszenie)=>{zapytania.push({tytuly:[...tytuly],wymuszenie});return new Promise(rozwiaz=>{odpowiedz=rozwiaz;});},
    sprawdzTerminyWydarzenia:async pozycja=>{weryfikacje.push(pozycja.sourceTitle);return {status:'COMPLETE'};},
    renderujZmienionaKarte:klucz=>odrysowane.push(klucz)
  });
  const przycisk = {};
  const operacja = wywolaj(klucz,przycisk);
  await wywolaj(klucz,{});
  await wywolaj('budzet',{});
  asercje.deepEqual(przycisk,{disabled:true,textContent:'Wyszukiwanie…'});
  odpowiedz({ogloszenia});
  await operacja;
  asercje.deepEqual(zapytania,[{tytuly:['Prawo pracy'],wymuszenie:true}]);
  asercje.deepEqual(weryfikacje,['Prawo pracy']);
  asercje.deepEqual(odrysowane,[klucz]);
  asercje.equal(stan.preflight.wyniki[klucz].eventId,'888');
  asercje.equal(stan.rozstrzygniecia[2].selectedCandidate.eventId,'888');
  asercje.equal(stan.rozstrzygniecia[2].indeksWejsciowy,2);
  asercje.deepEqual(stan.rozstrzygniecia[2].queueItemIds,['termin-2']);
  for (const indeks of [0,1,3,4]) {
    asercje.equal(stan.rozstrzygniecia[indeks],pozycje[indeks]);
    const kluczInnego = pozycje[indeks].normalizedSourceTitle;
    asercje.equal(stan.preflight.wyniki[kluczInnego],wynikiPrzed[kluczInnego]);
  }
  asercje.equal(stan.decyzje,decyzje);
  asercje.equal(stan.magazynMapowan,magazynMapowan);
  asercje.equal(stan.kolejka,kolejka);
});

test('błąd i niepełny skan pozostają na karcie, a nowsza decyzja wygrywa ze spóźnioną weryfikacją',async()=>{
  const {klucz,stan,pozycje,wyszukaj,kontekst} = kolejkaDoPonownegoWyszukania();
  const wyniki = {...stan.preflight.wyniki};
  const wywolaj = wyszukaj({pobierzWszystkieOgloszeniaZListy:async()=>{throw Error('Błąd HTTP');}});
  await wywolaj(klucz,{});
  asercje.deepEqual(Object.keys(stan.skanyPozycji),[klucz]);
  asercje.equal(stan.skanyPozycji[klucz].blad,'Błąd HTTP');
  asercje.equal(stan.skanowanie.blad,'');
  asercje.doesNotMatch(renderujKarte(pozycje[2],stan.skanyPozycji[klucz]),/data-utworz-nowe/);
  const niepelny = wyszukaj({pobierzWszystkieOgloszeniaZListy:async()=>({ogloszenia:[],blad:'Nie odczytano strony 2'})});
  await niepelny(klucz,{});
  asercje.equal(stan.skanyPozycji[klucz].blad,'Nie odczytano strony 2');

  let odpowiedz;
  let zglosWeryfikacje;
  const rozpoczetaWeryfikacja = new Promise(rozwiaz=>{zglosWeryfikacje=rozwiaz;});
  const opoznionaWeryfikacja = wyszukaj({
    pobierzWszystkieOgloszeniaZListy:async()=>({ogloszenia:[{eventisId:'888',url:'https://eventis.pl/event/edit/888',tytuly:['Prawo pracy']}]}),
    sprawdzTerminyWydarzenia:()=>new Promise(rozwiaz=>{odpowiedz=rozwiaz;zglosWeryfikacje();})
  });
  const operacja = opoznionaWeryfikacja(klucz,{});
  await rozpoczetaWeryfikacja;
  const decyzja = lista.utworzNoweOgloszenieRozstrzygniecia(pozycje[2]);
  funkcja('function uniewaznijWyszukiwaniePozycji','async function wyszukajPonowniePozycje',kontekst)(klucz);
  stan.decyzje[klucz] = decyzja;
  odpowiedz({status:'COMPLETE'});
  await operacja;
  asercje.equal(stan.decyzje[klucz],decyzja);
  asercje.equal(stan.rozstrzygniecia[2],pozycje[2]);
  asercje.deepEqual(stan.preflight.wyniki,wyniki);
});

test('stary wynik innego wydarzenia nie zmienia karty ani planu otwarcia',async()=>{
  const pozycja = {...odtworz(),queueItemIds:['termin-1']};
  const wynik = {eventId:'999',status:'COMPLETE',queueContext:{sourceUrl:'https://www.szkolenia-semper.pl/'}};
  const wiadomosc = await kliknij(pozycja,wynik);
  asercje.equal(wiadomosc.type,'OTWORZ_EVENTIS_RECZNIE');
  asercje.doesNotMatch(renderujKarte(pozycja,{},false,wynik),/esync-kolejka-kompletne|Otwórz kartę mimo to/);
  const stan = {kolejka:[{id:'termin-1',recordStatus:'CONFIRMED',status:'PENDING'}],rozstrzygniecia:[pozycja],preflight:{wyniki:{klucz:wynik}}};
  const kluczRozstrzygniecia = () => 'klucz';
  const aktualnyWynikPreflightu = funkcja('function aktualnyWynikPreflightu','function renderujTerminyPozycji',{stan,kluczRozstrzygniecia});
  const plan = funkcja('function finalnyPlanOtwarcia','async function odswiezPlanOtwarcia',{
    stan,NARZEDZIA_LISTY:lista,aktualneRozstrzygniecie:wpis=>wpis,aktualnyWynikPreflightu
  });
  asercje.equal(plan().pozycje[0].queueContext,undefined);
  wynik.eventId = '123';
  asercje.equal(plan().pozycje[0].queueContext,wynik.queueContext);
  asercje.match(renderujKarte(pozycja,{},false,wynik),/esync-kolejka-kompletne.*Otwórz kartę mimo to/);
});
test('ręczne otwarcie sprawdza URL i ID oraz wywołuje chrome.tabs.create',async()=>{
  const tlo=pliki.readFileSync(require.resolve('../background.js'),'utf8');
  const poczatek=tlo.indexOf('      case "OTWORZ_EVENTIS_RECZNIE": {');
  const koniec=tlo.indexOf('      case "OPEN_EVENTIS_PLAN": {',poczatek);
  let otwarty;
  async function wykonaj(url,eventId) {
    return maszyna.runInNewContext('(async()=>{switch(message.type){'+tlo.slice(poczatek,koniec)+'}})()',{
      URL,message:{type:'OTWORZ_EVENTIS_RECZNIE',url,eventId},OTWIERANIE_WYDARZEN:otwieranie,
      chrome:{tabs:{create:async dane=>{otwarty=dane;}}},sendResponse:()=>{}
    });
  }
  await wykonaj('https://eventis.pl/event/edit/123?esyncSession=stara','123');
  asercje.equal(otwarty.url,'https://eventis.pl/event/edit/123');
  asercje.equal(otwarty.active,true);
  await asercje.rejects(wykonaj('https://eventis.pl/event/edit/123','999'));
  await asercje.rejects(wykonaj('https://przyklad.pl/event/edit/123','123'));
});

function renderujKarte(pozycja, skanowanie = {}, trwa = false, wynik) {
  const stan = {organizacja:'SEMPER',kolejka:[],reczneAdresySemper:{},skanowanie,preflight:{wyniki:wynik ? {klucz:wynik} : {},trwa}};
  const kontekst = {
    stan,URL,location:{origin:'https://eventis.pl'},NARZEDZIA_LISTY:lista,NARZEDZIA_KOLEJKI:kolejka,
    aktualneRozstrzygniecie:wpis=>wpis,kluczRozstrzygniecia:()=> 'klucz',
    esc:wartosc=>String(wartosc).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')
  };
  return maszyna.runInNewContext(kod.slice(kod.indexOf('  function renderujPreflight'),kod.indexOf('  function renderujWyniki'))+';renderujPozycjeSzkolenia(pozycja,0)',{...kontekst,pozycja});
}

const brakDopasowania = {status:'NOT_FOUND',sourceTitle:'Zarządzanie projektami',normalizedSourceTitle:'zarzadzanie projektami',organization:'SEMPER',selectedCandidate:null,candidates:[],queueItemIds:['termin-1']};

test('CREATE_NEW otwiera bezpieczny formularz przez plan, także bez preflightu SEMPER',async()=>{
  const pozycja = lista.utworzNoweOgloszenieRozstrzygniecia(brakDopasowania);
  const wiadomosc = await kliknij(pozycja);
  asercje.equal(wiadomosc.type,'OPEN_EVENTIS_PLAN');
  asercje.equal(wiadomosc.plan[0].status,'CREATE_NEW');
  asercje.equal(wiadomosc.plan[0].selectedCandidate.url,'https://eventis.pl/event/add');
  asercje.deepEqual(Array.from(wiadomosc.plan[0].queueItemIds),['termin-1']);
  const plan = otwieranie.utworzPlanOtwierania(wiadomosc.plan);
  asercje.equal(plan.doOtwarcia[0].typ,'CREATE_NEW');
  asercje.equal(plan.doOtwarcia[0].eventUrl,'https://eventis.pl/event/add');
  asercje.doesNotMatch(renderujKarte({...pozycja,selectedCandidate:{...pozycja.selectedCandidate,url:'https://przyklad.pl/event/add'}}),/data-preflight-open/);
});

async function wykonajAkcje(selektor, kontekst) {
  const poczatek = kod.indexOf("    $$('["+selektor+"]').forEach");
  const koniec = kod.indexOf('    })));',poczatek) + '    })));'.length;
  let akcja;
  maszyna.runInNewContext(kod.slice(poczatek,koniec),{
    $$:()=>[{dataset:{utworzNowe:'klucz',cofnijTworzenie:'klucz',zatwierdzUrl:'klucz'},addEventListener:(_,obsluga)=>{akcja=obsluga;}}],
    location:{origin:'https://eventis.pl'},NARZEDZIA_LISTY:lista,kluczRozstrzygniecia:()=> 'klucz',
    obsluzAsynchronicznie:obsluga=>obsluga,odswiezPlanOtwarcia:async()=>{},renderuj:()=>{},uniewaznijWyszukiwaniePozycji:()=>{},...kontekst
  });
  await akcja();
}

test('wybór tworzenia i cofnięcie nie zapisują mapowań ani nie zmieniają kolejki',async()=>{
  const stan = {rozstrzygniecia:[brakDopasowania],decyzje:{},kolejka:[{id:'termin-1'}]};
  const przed = JSON.stringify(stan);
  await wykonajAkcje('data-utworz-nowe',{stan});
  asercje.equal(stan.decyzje.klucz.manualStatus,'CREATE_NEW');
  asercje.match(renderujKarte(stan.decyzje.klucz),/Wybrano utworzenie nowego ogłoszenia/);
  await wykonajAkcje('data-cofnij-tworzenie',{stan});
  asercje.equal(JSON.stringify(stan),przed);
  asercje.match(renderujKarte(stan.rozstrzygniecia[0]),/data-utworz-nowe/);
});

test('ręczny URL zachowuje walidację, weryfikację i zapamiętywanie powiązania',async()=>{
  const stan = {rozstrzygniecia:[brakDopasowania],decyzje:{}};
  let adres = 'https://przyklad.pl/event/edit/123';
  let zapis,blad,sprawdzenia = 0;
  const kontekst = {
    stan,$$:selektor=>selektor === '[data-reczny-url]' ? [{dataset:{recznyUrl:'klucz'},value:adres}]
      : [{dataset:{zatwierdzUrl:'klucz'},addEventListener:(_,obsluga)=>{kontekst.akcja=obsluga;}}],
    pokazKomunikat:tekst=>{blad=tekst;},zweryfikujReczneOgloszenie:async wpis=>{sprawdzenia++;return wpis;},
    zapiszRozstrzygniecie:async (wpis,zrodlo)=>{zapis=mapowania.zapiszMapowanie(null,{organization:wpis.organization,sourceTitle:wpis.sourceTitle,normalizedTitle:wpis.normalizedSourceTitle,eventId:wpis.selectedCandidate.eventId,eventUrl:wpis.selectedCandidate.url,eventTitle:wpis.selectedCandidate.title,resolutionSource:zrodlo});},
    uruchomPreflight:async()=>{}
  };
  // Przechwytujemy rzeczywistą obsługę przycisku bez uruchamiania całego panelu.
  const poczatek = kod.indexOf("    $$('[data-zatwierdz-url]').forEach");
  const koniec = kod.indexOf('    })));',poczatek) + '    })));'.length;
  maszyna.runInNewContext(kod.slice(poczatek,koniec),{...kontekst,NARZEDZIA_LISTY:lista,kluczRozstrzygniecia:()=> 'klucz',obsluzAsynchronicznie:obsluga=>obsluga,odswiezPlanOtwarcia:async()=>{},renderuj:()=>{},uniewaznijWyszukiwaniePozycji:()=>{}});
  await kontekst.akcja();
  asercje.match(blad,/Wklej adres edycji Eventis/);
  asercje.equal(sprawdzenia,0);
  asercje.equal(zapis,undefined);
  adres = 'https://eventis.pl/event/edit/123';
  await kontekst.akcja();
  asercje.equal(sprawdzenia,1);
  asercje.equal(stan.decyzje.klucz.manualStatus,'MANUAL_MATCH');
  const odtworzone = mapowania.pobierzBezpieczneMapowanie(JSON.parse(JSON.stringify(zapis)),'SEMPER',brakDopasowania.normalizedSourceTitle,brakDopasowania.sourceTitle);
  asercje.equal(odtworzone.eventId,'123');
});

test('kliknięcie w panelu odświeża jedną kartę i zachowuje otwarte sekcje, adresy oraz przewinięcie',async()=>{
  const przegladarka = await przegladarkaChromium.launch({channel:process.env.EVENTIS_KATEGORIE_PRZEGLADARKA || 'msedge',headless:true});
  let zwolnijStrone;
  const odczytStrony = new Promise(rozwiaz=>{zwolnijStrone=rozwiaz;});
  const czyStronaWynikow = url => url.origin === 'https://eventis.pl' && url.pathname === '/company/listevents' && url.searchParams.get('page') === '2';
  try {
    const strona = await przegladarka.newPage({viewport:{width:390,height:640},colorScheme:'dark',reducedMotion:'reduce',serviceWorkers:'block'});
    const tytul = 'Prawo pracy w praktyce';
    const adres = 'https://www.szkolenia-semper.pl/component/trainings/details/szkolenie,325.html';
    await strona.route('**/*',async trasa=>{
      const url = new URL(trasa.request().url());
      if (url.origin !== 'https://eventis.pl' || url.pathname !== '/company/listevents') return trasa.abort();
      if (czyStronaWynikow(url)) {
        await odczytStrony;
        return trasa.fulfill({status:503,body:'Niedostępna strona wyników'});
      }
      return trasa.fulfill({contentType:'text/html; charset=utf-8',body:'<input type="search" value="mój filtr"><table><tbody></tbody></table><a href="?page=2">2</a>'});
    });
    await strona.goto('https://eventis.pl/company/listevents');
    for (const modul of ['config','wyszukiwanie','terminy','arkusz','kolejka-eventis','lista-eventis','mapowania-wydarzen-eventis']) {
      await strona.addScriptTag({path:'shared/'+modul+'.js'});
    }
    await strona.addStyleTag({path:'content/eventis.css'});
    await strona.evaluate(()=>{
      window.zapytania = [];
      document.querySelector('input[type=search]').addEventListener('input',zdarzenie=>{
        window.zapytania.push(zdarzenie.currentTarget.value);
        document.querySelector('tbody').innerHTML = '<tr><td>Brak</td></tr>';
      });
    });
    await strona.addScriptTag({content:kod.replace('inicjalizuj().then(obserwujListeOgloszen).catch(blad => console.error("Kolejka listy Eventis",blad));',`
      window.ustawKolejke = (tytul,pozycje) => {
        pozycje[2].sourceTitle = tytul;
        pozycje[2].normalizedSourceTitle = "prawo pracy w praktyce";
        stan.rozstrzygniecia = pozycje;
        stan.rekordy = pozycje.map(pozycja => ({title:pozycja.sourceTitle}));
        renderuj();
        obserwujListeOgloszen();
        document.querySelector("#esync-root").style.setProperty("--esync-skala","1.2");
        window.kartyPrzed = Array.from(document.querySelectorAll("[data-klucz-karty]"));
      };
    `)});
    await strona.evaluate(({tytul,pozycje})=>window.ustawKolejke(tytul,pozycje),{tytul,pozycje:kolejkaDoPonownegoWyszukania().pozycje});
    const trzecia = strona.locator('[data-klucz-karty]').nth(2);
    await trzecia.locator('details[data-sekcja]').evaluateAll(sekcje => sekcje.forEach(sekcja => { sekcja.open = true; }));
    asercje.equal(await trzecia.locator('details[open]').count(),3);
    await trzecia.locator('[data-reczny-url]').fill('https://eventis.pl/event/edit/432');
    await trzecia.locator('[data-reczny-semper]').fill(adres);
    const przycisk = trzecia.locator('[data-ponow-wyszukiwanie]');
    asercje.equal(await przycisk.getAttribute('data-ponow-wyszukiwanie'),'SEMPER|prawo pracy w praktyce');
    asercje.equal(await przycisk.isVisible(),true);
    await Promise.all([
      strona.waitForRequest(zadanie => czyStronaWynikow(new URL(zadanie.url()))),
      przycisk.press('Enter')
    ]);
    asercje.equal(await przycisk.textContent(),'Wyszukiwanie…');
    asercje.equal(await przycisk.isDisabled(),true);
    asercje.equal(await strona.locator('[data-klucz-karty]').nth(1).locator('[data-ponow-wyszukiwanie]').isEnabled(),true);
    const polozenie = () => trzecia.evaluate(karta=>karta.getBoundingClientRect().top-karta.closest('.esync-body').getBoundingClientRect().top);
    const przed = await polozenie();
    zwolnijStrone();
    await trzecia.getByRole('status').filter({hasText:'Eventis zwrócił HTTP 503.'}).waitFor();
    asercje.ok(Math.abs(await polozenie()-przed)<2);
    asercje.equal(await trzecia.locator('details[open]').count(),3);
    asercje.equal(await trzecia.locator('[data-reczny-url]').inputValue(),'https://eventis.pl/event/edit/432');
    asercje.equal(await trzecia.locator('[data-reczny-semper]').inputValue(),adres);
    asercje.equal(await trzecia.locator('[data-utworz-nowe]').count(),0);
    const wynik = await strona.evaluate(()=>{
      const karty = [...document.querySelectorAll('[data-klucz-karty]')];
      return {teSame:karty.map((karta,indeks)=>karta===window.kartyPrzed[indeks]),zapytania:window.zapytania,
        skala:karty[2].currentCSSZoom,motyw:matchMedia('(prefers-color-scheme:dark)').matches};
    });
    asercje.deepEqual(wynik.teSame,[true,true,false,true,true]);
    asercje.deepEqual(wynik.zapytania,[...wyszukiwanie.generujZapytaniaEventis(tytul),'mój filtr']);
    asercje.ok(Math.abs(wynik.skala-1.2)<0.01);
    asercje.equal(wynik.motyw,true);
  } finally {
    zwolnijStrone();
    await przegladarka.close();
  }
});

test('panel boczny aktualizuje wskazaną kartę bez wymiany pozostałych i bez utraty przewinięcia',async()=>{
  const przegladarka = await przegladarkaChromium.launch({channel:process.env.EVENTIS_KATEGORIE_PRZEGLADARKA || 'msedge',headless:true});
  try {
    const strona = await przegladarka.newPage({viewport:{width:360,height:320},reducedMotion:'reduce'});
    await strona.route('**/*',trasa=>trasa.abort());
    await strona.setContent('<nav><button id="plywajacy">Panel pływający</button><span id="komunikat"></span></nav><aside id="esync-root"></aside>');
    for (const css of ['content/eventis.css','sidepanel.css']) await strona.addStyleTag({path:css});
    await strona.evaluate(karta=>{
      const sekcje = karta.replace('data-sekcja="opcje"','data-sekcja="opcje" open')
        .replace('data-sekcja="powiazanie"','data-sekcja="powiazanie" open').replace('data-sekcja="semper"','data-sekcja="semper" open');
      const utworzWidok = zmieniona => '<div class="esync-body"><div class="esync-card esync-wyniki">'+
        [0,1,2,3,4].map(indeks=>(indeks===2 ? zmieniona : karta).replace('data-klucz-karty="klucz"','data-klucz-karty="klucz-'+indeks+'"')).join('')+'</div></div>';
      let html = utworzWidok(sekcje);
      let wersja = 1;
      let odswiez;
      window.zmienWidok = () => {
        wersja++;
        html = utworzWidok(sekcje.replace('Więcej opcji','Więcej opcji po wyszukaniu')
          .replace('Powiąż z istniejącym ogłoszeniem','Powiąż z istniejącym ogłoszeniem po wyszukaniu'));
        odswiez({type:'ZMIANA_WIDOKU_PANELU'});
      };
      window.chrome = {runtime:{
        connect:()=>({onDisconnect:{addListener:()=>{}},onMessage:{addListener:funkcja=>{odswiez=funkcja;}}}),
        sendMessage:async ({wiadomosc})=>{
          if (wiadomosc.type!=='POBIERZ_WIDOK_PANELU') return {ok:true,wersja};
          const gdyWczytany = document.createElement('template');
          gdyWczytany.innerHTML = html;
          const wartosci = [...gdyWczytany.content.querySelectorAll('button,input,textarea,select,details,a')].map(element=>({
            otwarty:element.open,wartosc:element.matches('[data-reczny-url]') ? 'https://eventis.pl/event/edit/431'
              : element.matches('[data-reczny-semper]') ? 'roboczy adres SEMPER' : element.value
          }));
          return {ok:true,html,wersja,wartosci,identyfikatorKarty:42,skala:120};
        }
      }};
    },renderujKarte(brakDopasowania));
    await strona.addScriptTag({path:'sidepanel.js'});
    const trzecia = strona.locator('[data-klucz-karty="klucz-2"]');
    await trzecia.waitFor();
    const przed = await trzecia.evaluate(karta=>{
      const lista = karta.closest('.esync-body');
      lista.scrollTop = karta.offsetTop - 30;
      window.kartyPrzed = [...lista.querySelectorAll('[data-klucz-karty]')];
      return karta.getBoundingClientRect().top-lista.getBoundingClientRect().top;
    });
    await strona.evaluate(()=>window.zmienWidok());
    await trzecia.getByText('Więcej opcji po wyszukaniu').waitFor();
    const po = await trzecia.evaluate(karta=>karta.getBoundingClientRect().top-karta.closest('.esync-body').getBoundingClientRect().top);
    asercje.ok(Math.abs(przed-po)<2);
    asercje.equal(await trzecia.locator('details[open]').count(),3);
    asercje.equal(await trzecia.locator('[data-reczny-url]').inputValue(),'https://eventis.pl/event/edit/431');
    asercje.equal(await trzecia.locator('[data-reczny-semper]').inputValue(),'roboczy adres SEMPER');
    asercje.deepEqual(await strona.locator('[data-klucz-karty]').evaluateAll(karty=>karty.map((karta,indeks)=>karta===window.kartyPrzed[indeks])),[true,true,false,true,true]);
  } finally { await przegladarka.close(); }
});

test('karty: hierarchia statusów, sekcje, kontrast i szerokości 320, 360, 390, 768 px',async()=>{
  const przegladarka = await przegladarkaChromium.launch({channel:process.env.EVENTIS_KATEGORIE_PRZEGLADARKA || 'msedge',headless:true});
  try {
    const strona = await przegladarka.newPage({reducedMotion:'reduce'});
    await strona.route('**/*',trasa=>trasa.abort());
    const ustawKarte = async (pozycja,skanowanie = {},trwa = false) => ustawKarty(renderujKarte(pozycja,skanowanie,trwa));
    const ustawKarty = async (karty,skala = 1,boczny = false) => {
      await strona.setContent('<aside id="esync-root" style="--esync-skala:' + skala + '"><div class="esync-body"><div class="esync-card">' + karty + '</div></div></aside>');
      for (const css of ['content/eventis.css','content/akcja-panelu.css','content/porownanie-tytulow.css',...(boczny ? ['sidepanel.css'] : [])]) await strona.addStyleTag({path:css});
    };
    const kandydatPalety = {eventId:'123',title:'Prawo pracy',url:'https://eventis.pl/event/edit/123'};
    const znaleziony = {...brakDopasowania,status:'AUTO_MATCH',selectedCandidate:kandydatPalety};
    const kontekstZrodla = {sourceUrl:'https://www.szkolenia-semper.pl/component/trainings/details/szkolenie,325.html'};
    const karty = [
      renderujKarte(znaleziony,{},false,{status:'COMPLETE',eventId:'123',queueContext:kontekstZrodla}),
      renderujKarte(znaleziony,{},false,{status:'MISSING_TERMS',eventId:'123',queueContext:kontekstZrodla,missingConfirmedTerms:[{}]}),
      renderujKarte(brakDopasowania),
      renderujKarte(znaleziony,{},false,{status:'UNVERIFIED',eventId:'123',statusZrodla:'NOT_FOUND'}),
      renderujKarte({...brakDopasowania,status:'UNKNOWN'}),
      renderujKarte(brakDopasowania,{blad:'Niepełny skan'}),
      renderujKarte(lista.utworzNoweOgloszenieRozstrzygniecia(brakDopasowania))
    ].join('');
    const paleta = {
      light:[['ecfdf3','16a34a'],['fff7ed','d97706'],['fef2f2','dc2626'],['fff7ed','d97706'],['f8fafc','94a3b8'],['fef2f2','dc2626'],['fef2f2','dc2626']],
      dark:[['173424','49b66d'],['3b2b1a','ec9a43'],['402329','ef737e'],['3b2b1a','ec9a43'],['292f3b','8996ab'],['402329','ef737e'],['402329','ef737e']]
    };
    const rgb = zapis => 'rgb(' + zapis.match(/../g).map(para=>parseInt(para,16)).join(', ') + ')';
    const luminancja = kolor => kolor.match(/[0-9]+/g).map(wartosc=>Number(wartosc)/255)
      .map(wartosc=>wartosc<=0.04045 ? wartosc/12.92 : ((wartosc+0.055)/1.055)**2.4)
      .reduce((suma,wartosc,indeks)=>suma+wartosc*[0.2126,0.7152,0.0722][indeks],0);
    const kontrast = (pierwszy,drugi) => {
      const jasnosci = [luminancja(pierwszy),luminancja(drugi)].sort((a,b)=>b-a);
      return (jasnosci[0]+0.05)/(jasnosci[1]+0.05);
    };
    for (const szerokosc of [320,360,390,768]) {
      await strona.setViewportSize({width:szerokosc,height:900});
      for (const motyw of ['light','dark']) for (const skala of [0.8,1,1.2]) for (const boczny of [false,true]) {
        await strona.emulateMedia({colorScheme:motyw});
        await ustawKarty(karty,skala,boczny);
        const pomiar = await strona.evaluate(() => {
          const karty = [...document.querySelectorAll('.esync-pozycja-szkolenia')];
          const karta = karty[2];
          const przycisk = selektor => karta.querySelector(selektor);
          const wyglad = element => {
            const css = getComputedStyle(element);
            return {tlo:css.backgroundColor,tekst:css.color,obramowanie:css.borderTopColor};
          };
          const sekcje = [...karta.querySelectorAll('details')];
          const zwiniete = sekcje.every(sekcja=>!sekcja.open);
          for (const sekcja of sekcje) sekcja.open = true;
          const tworzenie = przycisk('[data-utworz-nowe]');
          const stylePrzyciskow = [
            tworzenie,przycisk('[data-zatwierdz-url]'),przycisk('[data-ponow-wyszukiwanie]'),
            przycisk('[data-preflight-retry]'),przycisk('[data-zmien-mapowanie]'),przycisk('[data-pomin-tytul]'),
            przycisk('[data-zatwierdz-semper]'),karty[0].querySelector('[data-preflight-skip]'),
            ...[0,1,6].map(indeks=>karty[indeks].querySelector('[data-preflight-open]')),karty[6].querySelector('[data-cofnij-tworzenie]')
          ].map(wyglad);
          const prostokat = selektor => przycisk(selektor).getBoundingClientRect().toJSON();
          return {
            zwiniete,stylePrzyciskow,styleKart:karty.map(wyglad),diody:karty.map(karta=>wyglad(karta.querySelector('.esync-dioda')).tlo),
            tworzenie:prostokat('[data-utworz-nowe]'),sprawdzenie:prostokat('[data-preflight-retry]'),
            przypisanie:prostokat('[data-zmien-mapowanie]'),semper:prostokat('[data-zatwierdz-semper]'),
            szerokoscWnetrza:(karta.clientWidth-14)*karta.currentCSSZoom,
            zawartoscZnakDodawania:tworzenie.querySelector('span')?.textContent,
            przewijaPoziomo:document.documentElement.scrollWidth>innerWidth
              || [...karty,document.querySelector('.esync-body')].some(element=>element.scrollWidth>element.clientWidth)
          };
        });
        asercje.equal(pomiar.zwiniete,true);
        asercje.equal(pomiar.przewijaPoziomo,false,[szerokosc,motyw,skala,boczny].join(', '));
        asercje.equal(pomiar.zawartoscZnakDodawania,'＋');
        asercje.ok(pomiar.tworzenie.height>=42*skala-0.1);
        asercje.ok(Math.abs(pomiar.tworzenie.width-pomiar.szerokoscWnetrza)<2);
        asercje.ok(Math.abs(pomiar.semper.width-pomiar.szerokoscWnetrza)<2);
        asercje.equal(pomiar.sprawdzenie.top,pomiar.przypisanie.top);
        asercje.equal(pomiar.sprawdzenie.height,pomiar.przypisanie.height);
        asercje.ok(Math.abs(pomiar.sprawdzenie.width-pomiar.przypisanie.width)<1);
        asercje.deepEqual(pomiar.styleKart.map(({tlo,obramowanie})=>[tlo,obramowanie]),paleta[motyw].map(para=>para.map(rgb)));
        asercje.deepEqual(pomiar.stylePrzyciskow.map(({tlo})=>tlo),
          ['f68541','ffd6b8','f8fafc','39739d','575757','c92c3c','39739d','c92c3c','14852b','14852b','14852b','f8fafc'].map(rgb));
        for (const styl of [...pomiar.styleKart,...pomiar.stylePrzyciskow]) asercje.ok(kontrast(styl.tlo,styl.tekst)>=4.5);
        pomiar.styleKart.forEach(({tlo,obramowanie},indeks) => {
          asercje.ok(kontrast(tlo,pomiar.diody[indeks])>=3);
          if (motyw==='light') asercje.ok(luminancja(tlo)>luminancja(obramowanie));
        });
      }
    }
    await ustawKarte(brakDopasowania);
    const tworzenie = strona.locator('[data-utworz-nowe]');
    asercje.equal(await tworzenie.isVisible(),true);
    asercje.equal(await strona.locator('[data-preflight-open]').count(),0);
    await strona.keyboard.press('Tab');
    await tworzenie.focus();
    asercje.equal(await tworzenie.evaluate(element=>getComputedStyle(element).outlineStyle),'solid');
    for (const selektor of ['[data-ponow-wyszukiwanie]','[data-preflight-retry]','[data-zmien-mapowanie]','[data-pomin-tytul]','[data-reczny-url]','[data-reczny-semper]']) asercje.equal(await strona.locator(selektor).isVisible(),false);
    await strona.locator('[data-sekcja="opcje"] > summary').click();
    for (const selektor of ['[data-ponow-wyszukiwanie]','[data-preflight-retry]','[data-zmien-mapowanie]','[data-pomin-tytul]']) asercje.equal(await strona.locator(selektor).isVisible(),true);
    await strona.locator('[data-sekcja="opcje"] > summary').click();
    asercje.equal(await strona.locator('[data-preflight-retry]').isVisible(),false);
    await strona.locator('[data-sekcja="powiazanie"] > summary').click();
    await strona.locator('[data-reczny-url]').fill('https://eventis.pl/event/edit/123');
    asercje.equal(await strona.locator('[data-reczny-url]').inputValue(),'https://eventis.pl/event/edit/123');
    await strona.locator('[data-sekcja="semper"] > summary').click();
    asercje.equal(await strona.locator('[data-zatwierdz-semper]').isVisible(),true);
    for (const skanowanie of [{blad:'Niepełny skan'},{trwa:true},{}]) {
      await ustawKarte({...brakDopasowania,status:skanowanie.blad || skanowanie.trwa ? 'NOT_FOUND' : 'UNKNOWN'},skanowanie);
      asercje.equal(await strona.locator('[data-utworz-nowe]').count(),0);
      asercje.equal(await strona.locator('[data-preflight-open]').count(),0);
      asercje.equal(await strona.locator('[data-ponow-wyszukiwanie]').isVisible(),true);
    }
    const kandydat = {eventId:'123',title:'Zarządzanie projektami',url:'https://eventis.pl/event/edit/123',score:0.9};
    await ustawKarte({...brakDopasowania,status:'AMBIGUOUS',candidates:[kandydat]});
    asercje.equal(await strona.locator('[data-wybor-klucz]').isVisible(),true);
    asercje.equal(await strona.locator('[data-utworz-nowe]').isVisible(),false);
    asercje.equal(await strona.locator('[data-preflight-open]').count(),0);
    for (const status of ['READY','KNOWN_MAPPING','AUTO_MATCH']) {
      await ustawKarte({...brakDopasowania,status,selectedCandidate:kandydat});
      asercje.equal(await strona.locator('[data-preflight-open]').isVisible(),true);
      asercje.equal(await strona.locator('[data-preflight-retry]').isVisible(),true);
      asercje.equal(await strona.locator('[data-zmien-mapowanie]').isVisible(),true);
      asercje.equal(await strona.locator('[data-utworz-nowe]').count(),0);
    }
    const nowa = lista.utworzNoweOgloszenieRozstrzygniecia(brakDopasowania);
    await ustawKarte(nowa);
    asercje.equal(await strona.locator('[data-preflight-open]').textContent(),'Otwórz formularz nowego ogłoszenia');
    asercje.equal(await strona.locator('[data-cofnij-tworzenie]').isVisible(),true);
    asercje.equal(await strona.locator('[data-ponow-wyszukiwanie],[data-zmien-mapowanie],[data-preflight-retry],[data-reczny-url]').count(),0);
    await ustawKarte(nowa,{},true);
    asercje.equal(await strona.locator('[data-preflight-open]').isDisabled(),true);
    asercje.equal(await strona.locator('[data-cofnij-tworzenie]').isDisabled(),true);
    await ustawKarte({...brakDopasowania,manualStatus:'SKIPPED'});
    asercje.equal(await strona.locator('[data-preflight-open]').count(),0);
  } finally { await przegladarka.close(); }
});
