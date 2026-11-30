(function (globalny) {
  "use strict";

  const CZAS_OCZEKIWANIA_ZAPISU = 20000;

  function utworzOperationId(generator = globalny.crypto?.randomUUID?.bind(globalny.crypto)) {
    if (typeof generator === "function") return generator();
    return `operacja-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function kluczClaimuOperacji(organizacja, tryb, eventisId, tokenDokumentu) {
    const tozsamoscFormularza = tryb === "add"
      ? `add:${tokenDokumentu}`
      : `event:${eventisId}`;
    return `${organizacja}|${tozsamoscFormularza}`;
  }

  // Dzierżawa (lease) to krótkotrwałe prawo do modyfikacji formularza, odnawiane podczas wypełniania.
  // Wpis w pendingOperations po zakończeniu wypełniania jest już tylko dziennikiem oczekiwanych terminów
  // i nigdy nie blokuje trwale: rozlicza się go odczytem zapisanych terminów Eventis.
  const CZAS_DZIERZAWY = 30000;
  const LIMIT_DZIENNIKA = 200;

  function czasAktywnosci(operacja) {
    const czasy = [operacja?.heartbeatAt,operacja?.saveRequestedAt,operacja?.filledAt,operacja?.updatedAt,operacja?.createdAt]
      .map(wartosc => Date.parse(wartosc || "")).filter(Number.isFinite);
    return czasy.length ? Math.max(...czasy) : NaN;
  }

  function eventisIdOperacji(operacja) {
    return String(operacja?.eventisIdResolved || operacja?.eventisIdAtStart || operacja?.eventisId || "");
  }

  function sciezkaEdycji(adres) {
    try { return new URL(adres).pathname.match(/^\/event\/edit\/(\d+)/i)?.[1] || null; } catch (_) { return null; }
  }

  /**
   * Ocena wcześniejszej operacji dla tego samego ogłoszenia/kolejki z punktu widzenia nowej próby.
   * BLOKADA tylko przy rzeczywiście równoległej modyfikacji (świeża dzierżawa w żywej karcie, podwójne kliknięcie
   * albo niezapisany formularz otwarty w innej karcie). Wszystko inne to ROZLICZ: nowa strona porównuje
   * oczekiwane terminy z faktycznie zapisanymi i przejmuje pracę bez ręcznego zwalniania.
   */
  function ocenIstniejacaOperacje(istniejaca, nowa, {teraz = Date.now(), kartaWlasciciela = null} = {}) {
    if (!istniejaca) return {decyzja:"BRAK"};
    const tenSamTab = istniejaca.tabId != null && istniejaca.tabId === nowa?.tabId;
    const taSamaStrona = tenSamTab && istniejaca.createdPageLoadId && istniejaca.createdPageLoadId === nowa?.createdPageLoadId;
    const swieza = teraz - czasAktywnosci(istniejaca) < CZAS_DZIERZAWY;
    if (istniejaca.status === "CLAIMED") {
      if (taSamaStrona && swieza) return {decyzja:"BLOKADA",powod:"DUBEL_ZADANIA",komunikat:"To żądanie jest już wykonywane na tej stronie."};
      if (!tenSamTab && swieza && kartaWlasciciela?.istnieje) return {decyzja:"BLOKADA",powod:"WYPELNIANIE_W_INNEJ_KARCIE",komunikat:"W innej karcie trwa właśnie wypełnianie tego ogłoszenia."};
      return {decyzja:"ROZLICZ",powod:swieza ? "STRONA_ZAMKNIETA" : "DZIERZAWA_WYGASLA"};
    }
    if (taSamaStrona) return {decyzja:"ROZLICZ",powod:"TA_SAMA_STRONA"};
    if (!tenSamTab && kartaWlasciciela?.istnieje) {
      const idWlasciciela = sciezkaEdycji(kartaWlasciciela.url);
      const formularzOtwarty = idWlasciciela && idWlasciciela === eventisIdOperacji(istniejaca);
      if (formularzOtwarty && istniejaca.status === "WAITING_FOR_SAVE") {
        return {decyzja:"BLOKADA",powod:"NIEZAPISANY_FORMULARZ_W_INNEJ_KARCIE",komunikat:"To ogłoszenie ma wypełniony, niezapisany formularz w innej karcie."};
      }
      if (formularzOtwarty && istniejaca.status === "SAVE_SUBMITTED" && teraz - czasAktywnosci(istniejaca) < CZAS_OCZEKIWANIA_ZAPISU) {
        return {decyzja:"BLOKADA",powod:"ZAPIS_W_TOKU",komunikat:"W innej karcie trwa zapis tego ogłoszenia."};
      }
    }
    return {decyzja:"ROZLICZ",powod:tenSamTab ? "NOWE_ZALADOWANIE_STRONY" : kartaWlasciciela?.istnieje ? "KARTA_OPUSZCZONA" : "KARTA_ZAMKNIETA"};
  }

  function znajdzKolidujaceOperacje(operacje, operacja) {
    const identyfikatory = new Set(operacja?.queueItemIds || []);
    const identyfikatorEventis = eventisIdOperacji(operacja);
    return Object.entries(operacje || {}).filter(([klucz,wpis]) => wpis && (klucz === operacja?.operationScopeKey
      || (wpis.organization === operacja?.organization
        && ((identyfikatory.size && (wpis.queueItemIds || []).some(id => identyfikatory.has(id)))
          || (/^\d+$/.test(identyfikatorEventis) && identyfikatorEventis === eventisIdOperacji(wpis))))));
  }

  /** Wpis dziennika operacji: historia bez blokowania, z kluczami idempotencji oczekiwanych terminów. */
  function utworzWpisDziennika(operacja, wynik, teraz = new Date().toISOString()) {
    return {
      operationId:operacja?.operationId || operacja?.id || "",
      organization:operacja?.organization || "",
      eventisId:eventisIdOperacji(operacja) || null,
      tabId:operacja?.tabId ?? null,
      queueItemIds:[...(operacja?.queueItemIds || [])],
      expectedTerms:(operacja?.expectedTerms || operacja?.terms || []).map(termin => ({start:termin.start,end:termin.end,city:termin.city,price:termin.price})),
      idempotencyKeys:(operacja?.expectedTerms || operacja?.terms || []).map(termin => `${operacja?.organization}|${eventisIdOperacji(operacja)}|${termin.start}|${termin.end}|${String(termin.city || "").toLowerCase()}`),
      statusBefore:operacja?.status || "",
      outcome:wynik?.outcome || "UNKNOWN",
      reason:wynik?.reason || "",
      savedTerms:wynik?.savedTerms ?? null,
      missingTerms:wynik?.missingTerms ?? null,
      createdAt:operacja?.createdAt || null,
      finishedAt:teraz
    };
  }

  function dopiszDoDziennika(dziennik, wpis, limit = LIMIT_DZIENNIKA) {
    const lista = Array.isArray(dziennik) ? dziennik.filter(element => element?.operationId !== wpis.operationId) : [];
    lista.push(wpis);
    return lista.slice(-limit);
  }

  /**
   * Czyste rozliczenie wcześniejszej próby na podstawie odczytanych zapisanych terminów (wspólne dla pracownika i testów).
   * Zwraca nowy stan magazynu oraz wpis wyniku; nie dotyka danych innych operacji ani pozycji spoza operacji.
   */
  function rozliczOperacjeWMagazynie(dane, wiadomosc, narzedziaKolejki, teraz = new Date().toISOString()) {
    const pendingOperations = {...(dane?.pendingOperations || {})};
    const operacja = pendingOperations[wiadomosc?.klucz];
    if (!operacja) return {wynik:{ok:true,juzRozliczona:true},dane:null};
    if ((operacja.operationId || operacja.id) !== wiadomosc.operationId) return {wynik:{ok:false,message:"Operacja zmieniła się w międzyczasie. Odśwież kartę."},dane:null};
    const S = narzedziaKolejki.STATUSY_KOLEJKI_EVENTIS;
    const potwierdzone = new Set(wiadomosc.potwierdzoneQueueIds || []);
    const idElementow = operacja.queueItemIds || [];
    let kolejka = narzedziaKolejki.rozliczElementyOperacji(Array.isArray(dane?.eventisImportQueue) ? dane.eventisImportQueue : [],
      {...operacja,queueItemIds:idElementow.filter(id => potwierdzone.has(id))},S.ZAKONCZONE);
    kolejka = narzedziaKolejki.rozliczElementyOperacji(kolejka,{...operacja,queueItemIds:idElementow.filter(id => !potwierdzone.has(id))},
      S.OCZEKUJE,"Poprzednia próba nie zapisała tego terminu w Eventis. Można bezpiecznie ponowić brakujące.");
    const sheetOutbox = [...(dane?.sheetOutbox || [])];
    const terminyZapisane = Array.isArray(wiadomosc.terminyZapisane) ? wiadomosc.terminyZapisane : [];
    for (const termin of terminyZapisane.filter(termin => !(termin.skipSheetOutbox ?? operacja.skipSheetOutbox))) {
      const idem = `${operacja.organization}|${wiadomosc.eventisId}|${termin.start}|${termin.cityKey ?? String(termin.city || "").toLowerCase()}|${operacja.operator}`;
      if (!sheetOutbox.some(wpis => wpis.idempotencyKey === idem && wpis.status !== "CANCELLED")) {
        const {cityKey, skipSheetOutbox, ...term} = termin;
        sheetOutbox.push({id:utworzOperationId(),idempotencyKey:idem,status:"PENDING_SHEET_MAPPING",createdAt:teraz,operator:operacja.operator,
          organization:operacja.organization,eventisId:wiadomosc.eventisId,eventisTitle:wiadomosc.eventisTitle || operacja.eventisTitleAtStart || "",
          term,sourceUrl:operacja.sourceUrl,verifiedBy:"saved-terms-read"});
      }
    }
    delete pendingOperations[wiadomosc.klucz];
    const wszystkie = (operacja.expectedTerms || operacja.terms || []).length;
    const wynik = {ok:true,outcome:!terminyZapisane.length ? "NOT_SAVED" : terminyZapisane.length >= wszystkie ? "VERIFIED_SAVED" : "PARTIALLY_SAVED",
      reason:String(wiadomosc.powod || "RECONCILED"),savedTerms:terminyZapisane.length,missingTerms:Math.max(0,wszystkie - terminyZapisane.length)};
    return {wynik,operacja,dane:{pendingOperations,eventisImportQueue:kolejka,sheetOutbox}};
  }

  async function uzyskajClaimOperacji(magazyn, operacja) {
    const operacjePrzedClaimem = { ...(await magazyn.pobierz()) };
    const teraz = Date.now();
    for (const [klucz,wpis] of znajdzKolidujaceOperacje(operacjePrzedClaimem,operacja)) {
      const kartaWlasciciela = typeof magazyn.sprawdzKarte === "function" && wpis.tabId != null ? await magazyn.sprawdzKarte(wpis.tabId) : null;
      const ocena = ocenIstniejacaOperacje(wpis,operacja,{teraz,kartaWlasciciela});
      if (ocena.decyzja === "BLOKADA") return { ok:false, code:"OPERATION_ACTIVE_ELSEWHERE", operacja:wpis, klucz, ...ocena };
      return { ok:false, code:"OPERATION_NEEDS_RECONCILE", operacja:wpis, klucz, ...ocena };
    }
    const operacjePoClaimie = { ...operacjePrzedClaimem, [operacja.operationScopeKey]:operacja };
    await magazyn.zapisz(operacjePoClaimie);
    const operacjePoWeryfikacji = await magazyn.pobierz();
    const zweryfikowanaOperacja = operacjePoWeryfikacji[operacja.operationScopeKey];
    if (zweryfikowanaOperacja?.operationId !== operacja.operationId) {
      return { ok:false, code:"OPERATION_CLAIM_LOST", operacja:zweryfikowanaOperacja || null };
    }
    return { ok:true, operacja:zweryfikowanaOperacja };
  }

  async function wykonajPoUzyskaniuClaimu(uzyskajClaim, mutujFormularz) {
    const wynikClaimu = await uzyskajClaim();
    if (!wynikClaimu?.ok) return wynikClaimu || { ok:false, code:"OPERATION_CLAIM_FAILED" };
    return { ok:true, operacja:wynikClaimu.operacja, wynik:await mutujFormularz(wynikClaimu.operacja) };
  }

  function oznaczWyslanieZapisu(operacja, teraz = new Date().toISOString()) {
    if (!operacja || operacja.status !== "WAITING_FOR_SAVE") return null;
    return {...operacja,status:"SAVE_SUBMITTED",saveRequestedAt:teraz};
  }


  function utworzStanZapisu(oczekujacyZapis, teraz = Date.now()) {
    return {saveState:"WAITING_FOR_EVENTIS",submitStartedAt:oczekujacyZapis.timestamp || teraz,
      successDetectedAt:null,errorDetectedAt:null,timeoutAt:null,pendingSave:oczekujacyZapis};
  }

  function rozstrzygnijStanZapisu(stan, wynik, teraz = Date.now()) {
    if (!stan || stan.saveState !== "WAITING_FOR_EVENTIS") return stan;
    if (wynik?.rodzaj === "SUCCESS") return {...stan,saveState:"SUCCESS",successDetectedAt:teraz};
    if (wynik?.rodzaj === "EXPLICIT_ERROR") return {...stan,saveState:"EXPLICIT_ERROR",errorDetectedAt:teraz,przyczyna:wynik.tekst};
    if (teraz - stan.submitStartedAt >= CZAS_OCZEKIWANIA_ZAPISU) return {...stan,saveState:"UNKNOWN",timeoutAt:teraz};
    return stan;
  }

  function czyMoznaRozpoczacZapis(stan, trwaRozpoczynanie) {
    return !trwaRozpoczynanie && !["PREPARING_SAVE","SUBMITTING","WAITING_FOR_EVENTIS"].includes(stan?.saveState);
  }

  function czyPrzywrocicZapis(oczekujacyZapis, eventId, url, operacja, teraz = Date.now()) {
    if (!oczekujacyZapis || !Number.isFinite(oczekujacyZapis.timestamp) || teraz - oczekujacyZapis.timestamp > 120000 || teraz < oczekujacyZapis.timestamp) return false;
    if (oczekujacyZapis.expectedOperation !== (operacja?.operationId || "FORM_SAVE")) return false;
    return oczekujacyZapis.eventId === eventId || (String(oczekujacyZapis.eventId).startsWith("new:")
      && (oczekujacyZapis.url === url || (oczekujacyZapis.url?.startsWith("/event/add") && url.startsWith("/event/edit"))));
  }

  const interfejs = { rozliczOperacjeWMagazynie, CZAS_DZIERZAWY, ocenIstniejacaOperacje, znajdzKolidujaceOperacje, utworzWpisDziennika, dopiszDoDziennika, czasAktywnosci, utworzOperationId, kluczClaimuOperacji, uzyskajClaimOperacji, wykonajPoUzyskaniuClaimu, oznaczWyslanieZapisu,
    CZAS_OCZEKIWANIA_ZAPISU, utworzStanZapisu, rozstrzygnijStanZapisu, czyMoznaRozpoczacZapis, czyPrzywrocicZapis };
  globalny.NarzedziaOperacjiEventis = interfejs;
  if (typeof module !== "undefined" && module.exports) module.exports = interfejs;
})(typeof globalThis !== "undefined" ? globalThis : this);
