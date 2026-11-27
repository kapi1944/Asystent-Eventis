(function (globalny) {
  "use strict";

  const NARZEDZIA_WYSZUKIWANIA = globalny.NarzedziaWyszukiwaniaEventis
    || (typeof require === "function" ? require("./wyszukiwanie") : null);
  if (!NARZEDZIA_WYSZUKIWANIA) throw new Error("Nie załadowano modułu wyszukiwania.");

  const KLUCZ_STORAGE_MAPOWAN = "eventisResolvedMappings";
  const WERSJA_SCHEMATU_MAPOWAN = 1;

  function kluczMapowania(organizacja, normalizedTitle) {
    return `${String(organizacja || "").toUpperCase()}|${NARZEDZIA_WYSZUKIWANIA.normalizujTytul(normalizedTitle)}`;
  }

  function bezpiecznyUrlEventis(wartosc) {
    try {
      if (!String(wartosc || "").trim()) return "";
      const url = new URL(String(wartosc || ""),"https://eventis.pl/");
      if (url.protocol !== "https:" || url.username || url.password || !/(^|\.)eventis\.pl$/i.test(url.hostname)) return "";
      if (!/^\/event\/edit(?:\/|$)/i.test(url.pathname)) return "";
      return url.href;
    } catch (_) {
      return "";
    }
  }

  function poprawneMapowanie(wpis) {
    const organization = String(wpis?.organization || "").toUpperCase();
    const normalizedTitle = NARZEDZIA_WYSZUKIWANIA.normalizujTytul(wpis?.normalizedTitle);
    const eventId = String(wpis?.eventId || "");
    const eventUrl = bezpiecznyUrlEventis(wpis?.eventUrl);
    const idZUrl = eventUrl.match(/^https:\/\/[^/]+\/event\/edit\/(\d+)(?:\/|$)/i)?.[1]
      || new URL(eventUrl || "https://eventis.pl/").searchParams.get("id")
      || new URL(eventUrl || "https://eventis.pl/").searchParams.get("event_id")
      || new URL(eventUrl || "https://eventis.pl/").searchParams.get("eventId");
    if (!organization || !normalizedTitle || !eventId || !eventUrl || String(idZUrl) !== eventId) return null;
    return {
      schemaVersion:WERSJA_SCHEMATU_MAPOWAN,
      organization,
      normalizedTitle,
      sourceTitle:String(wpis.sourceTitle || normalizedTitle),
      eventId,
      eventUrl,
      eventTitle:String(wpis.eventTitle || ""),
      resolutionSource:["manual","source-manual","exact","fuzzy"].includes(wpis.resolutionSource) ? wpis.resolutionSource : "manual",
      createdAt:String(wpis.createdAt || ""),
      updatedAt:String(wpis.updatedAt || ""),
      lastVerifiedAt:wpis.lastVerifiedAt ? String(wpis.lastVerifiedAt) : null,
      status:wpis.status === "INVALID" ? "INVALID" : "ACTIVE",
      invalidAt:wpis.invalidAt ? String(wpis.invalidAt) : null,
      // Pola trwałej weryfikacji (wstecznie zgodne: starsze wpisy ich nie mają).
      sourceUrl:kanonicznyUrlZrodla(wpis.sourceUrl),
      sourceTrainingId:wpis.sourceTrainingId != null && wpis.sourceTrainingId !== "" ? String(wpis.sourceTrainingId) : null,
      verification:poprawnaWeryfikacja(wpis.verification)
    };
  }

  // --- Trwała weryfikacja ręcznie potwierdzonej pary (organizacja, Eventis ID, źródło) ---

  const METODY_WERYFIKACJI = Object.freeze({RECZNA:"MANUAL_CONFIRM",LISTA:"MANUAL_LIST",AUTOMATYCZNA:"AUTO_HIGH_SIMILARITY"});

  function kanonicznyUrlZrodla(wartosc) {
    try {
      if (!String(wartosc || "").trim()) return "";
      const url = new URL(String(wartosc));
      if (!/^https?:$/.test(url.protocol)) return "";
      const host = url.hostname.toLowerCase().replace(/^www\./,"");
      const sciezka = url.pathname.replace(/\/+$/,"") || "/";
      return `https://${host}${sciezka}${url.search}`;
    } catch (_) {
      return "";
    }
  }

  function odciskTytulu(tytul) {
    return NARZEDZIA_WYSZUKIWANIA.normalizujTytul(tytul);
  }

  function poprawnaWeryfikacja(weryfikacja) {
    if (!weryfikacja || typeof weryfikacja !== "object") return null;
    const metoda = Object.values(METODY_WERYFIKACJI).includes(weryfikacja.method) ? weryfikacja.method : null;
    const eventisEventId = String(weryfikacja.eventisEventId || "");
    if (!metoda || !eventisEventId || !weryfikacja.verifiedAt) return null;
    return {
      schemaVersion:1,
      method:metoda,
      organization:String(weryfikacja.organization || "").toUpperCase(),
      eventisEventId,
      sourceTrainingId:weryfikacja.sourceTrainingId != null && weryfikacja.sourceTrainingId !== "" ? String(weryfikacja.sourceTrainingId) : null,
      sourceUrl:kanonicznyUrlZrodla(weryfikacja.sourceUrl),
      eventisTitleFingerprint:String(weryfikacja.eventisTitleFingerprint || ""),
      sourceTitleFingerprint:String(weryfikacja.sourceTitleFingerprint || ""),
      similarity:Number.isFinite(Number(weryfikacja.similarity)) ? Number(weryfikacja.similarity) : null,
      verifiedAt:String(weryfikacja.verifiedAt),
      verifiedBy:String(weryfikacja.verifiedBy || "")
    };
  }

  function utworzWeryfikacje(dane, teraz = new Date().toISOString()) {
    return poprawnaWeryfikacja({
      method:dane?.method || METODY_WERYFIKACJI.RECZNA,
      organization:dane?.organization,
      eventisEventId:dane?.eventisEventId,
      sourceTrainingId:dane?.sourceTrainingId,
      sourceUrl:dane?.sourceUrl,
      eventisTitleFingerprint:odciskTytulu(dane?.eventisTitle),
      sourceTitleFingerprint:odciskTytulu(dane?.sourceTitle),
      similarity:dane?.similarity,
      verifiedAt:teraz,
      verifiedBy:dane?.verifiedBy
    });
  }

  /**
   * Czy wcześniejsza ręczna decyzja dotyczy materialnie tej samej pary. Podobieństwo tytułów nie jest tu
   * kryterium: decyduje identyczność organizacji, Eventis ID, źródła (ID lub kanoniczny URL), odcisków tytułów,
   * zgodność wariantu miasto/online i brak sprzecznych, nowszych decyzji.
   */
  function ocenZaufanePowiazanie(weryfikacja, kontekst, konflikty = []) {
    const w = poprawnaWeryfikacja(weryfikacja);
    if (!w) return {zaufane:false,powod:"BRAK_WERYFIKACJI"};
    if (![METODY_WERYFIKACJI.RECZNA,METODY_WERYFIKACJI.LISTA].includes(w.method)) return {zaufane:false,powod:"WERYFIKACJA_AUTOMATYCZNA"};
    if (w.organization !== String(kontekst?.organization || "").toUpperCase()) return {zaufane:false,powod:"ZMIANA_ORGANIZACJI"};
    if (w.eventisEventId !== String(kontekst?.eventisEventId || "")) return {zaufane:false,powod:"ZMIANA_ID_EVENTIS"};
    const idZrodla = kontekst?.sourceTrainingId != null && kontekst.sourceTrainingId !== "" ? String(kontekst.sourceTrainingId) : null;
    const urlZrodla = kanonicznyUrlZrodla(kontekst?.sourceUrl);
    if (w.sourceTrainingId && idZrodla && w.sourceTrainingId !== idZrodla) return {zaufane:false,powod:"ZMIANA_ZRODLA"};
    if (w.sourceUrl && urlZrodla && w.sourceUrl !== urlZrodla) return {zaufane:false,powod:"ZMIANA_ZRODLA"};
    const zrodloZgodne = (w.sourceTrainingId && idZrodla && w.sourceTrainingId === idZrodla) || (w.sourceUrl && urlZrodla && w.sourceUrl === urlZrodla);
    // Decyzja z listy wiąże tytuł szkolenia z ogłoszeniem; gdy nie zna linku, wystarcza zgodny odcisk tytułu źródła.
    if (!zrodloZgodne && !(w.method === METODY_WERYFIKACJI.LISTA && !w.sourceTrainingId && !w.sourceUrl)) return {zaufane:false,powod:"ZMIANA_ZRODLA"};
    if (!w.sourceTitleFingerprint || w.sourceTitleFingerprint !== odciskTytulu(kontekst?.sourceTitle)) return {zaufane:false,powod:"ZMIANA_TYTULU_ZRODLA"};
    if (!w.eventisTitleFingerprint || w.eventisTitleFingerprint !== odciskTytulu(kontekst?.eventisTitle)) return {zaufane:false,powod:"ZMIANA_TYTULU_EVENTIS"};
    const wariant = NARZEDZIA_WYSZUKIWANIA.ocenZgodnoscWariantuLokalizacyjnego(kontekst?.sourceTitle,kontekst?.eventisTitle);
    if (wariant?.wymagany && wariant.status !== "ZGODNY") return {zaufane:false,powod:"KONFLIKT_WARIANTU"};
    const sprzeczne = (konflikty || []).filter(wpis => wpis && String(wpis.updatedAt || "") > w.verifiedAt);
    if (sprzeczne.length) return {zaufane:false,powod:"KONFLIKT_DECYZJI",konflikty:sprzeczne};
    return {zaufane:true,powod:"ZGODNA_PARA",weryfikacja:w};
  }

  /** Aktywne decyzje ręczne, które przeczą parze: to samo ogłoszenie z innym szkoleniem lub to szkolenie z innym ogłoszeniem. */
  function znajdzSprzeczneDecyzje(magazyn, organizacja, eventId, tytulZrodla) {
    const org = String(organizacja || "").toUpperCase();
    const id = String(eventId || "");
    const odcisk = odciskTytulu(tytulZrodla);
    return Object.values(normalizujMagazynMapowan(magazyn).entries).filter(wpis => wpis.status === "ACTIVE"
      && wpis.organization === org && wpis.resolutionSource === "manual"
      && ((wpis.eventId === id && wpis.normalizedTitle !== odcisk) || (wpis.normalizedTitle === odcisk && wpis.eventId !== id)));
  }

  function weryfikacjaZDecyzjiListy(wpis) {
    if (!wpis || wpis.status !== "ACTIVE" || wpis.resolutionSource !== "manual" || !wpis.eventTitle) return null;
    return wpis.verification && [METODY_WERYFIKACJI.RECZNA,METODY_WERYFIKACJI.LISTA].includes(wpis.verification.method)
      ? wpis.verification
      : poprawnaWeryfikacja({method:METODY_WERYFIKACJI.LISTA,organization:wpis.organization,eventisEventId:wpis.eventId,
        sourceTrainingId:wpis.sourceTrainingId,sourceUrl:wpis.sourceUrl,eventisTitleFingerprint:odciskTytulu(wpis.eventTitle),
        sourceTitleFingerprint:wpis.normalizedTitle,verifiedAt:wpis.lastVerifiedAt || wpis.updatedAt || wpis.createdAt});
  }

  function normalizujMagazynMapowan(dane) {
    const entries = dane?.entries && typeof dane.entries === "object"
      ? Object.values(dane.entries)
      : Array.isArray(dane) ? dane
      : [];
    const mapowania = {};
    for (const wpis of entries) {
      const poprawny = poprawneMapowanie(wpis);
      if (!poprawny) continue;
      const klucz = kluczMapowania(poprawny.organization,poprawny.normalizedTitle);
      const poprzedni = mapowania[klucz];
      if (!poprzedni || String(poprawny.updatedAt).localeCompare(String(poprzedni.updatedAt)) >= 0) mapowania[klucz] = poprawny;
    }
    return {schemaVersion:WERSJA_SCHEMATU_MAPOWAN,entries:mapowania};
  }

  function pobierzMapowanie(magazyn, organizacja, normalizedTitle) {
    const wpis = normalizujMagazynMapowan(magazyn).entries[kluczMapowania(organizacja,normalizedTitle)];
    return wpis?.status === "ACTIVE" ? wpis : null;
  }

  function pobierzMapowaniePoIdEventis(magazyn, organizacja, eventId) {
    const identyfikator = String(eventId || "");
    if (!identyfikator) return null;
    const zgodne = Object.values(normalizujMagazynMapowan(magazyn).entries).filter(wpis =>
      wpis.status === "ACTIVE" && wpis.organization === String(organizacja || "").toUpperCase()
      && wpis.eventId === identyfikator);
    const tytuly = new Set(zgodne.map(wpis => wpis.normalizedTitle));
    return tytuly.size === 1 ? zgodne.sort((a,b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] : null;
  }

  function pobierzBezpieczneMapowanie(magazyn, organizacja, normalizedTitle, sourceTitle) {
    const tytul = sourceTitle || normalizedTitle;
    const zgodne = Object.values(normalizujMagazynMapowan(magazyn).entries).filter(wpis =>
      wpis.status === "ACTIVE" && wpis.organization === String(organizacja || "").toUpperCase()
      && NARZEDZIA_WYSZUKIWANIA.ocenTytulEventis(tytul,wpis.sourceTitle) === 1);
    const wpis = pobierzMapowanie(magazyn,organizacja,normalizedTitle)
      || (new Set(zgodne.map(wpis => wpis.eventId)).size === 1 ? zgodne[0] : null);
    if (!wpis) return null;
    if (NARZEDZIA_WYSZUKIWANIA.czyKonfliktStruktury(tytul,wpis.eventTitle)
      || NARZEDZIA_WYSZUKIWANIA.ocenTytulEventis(tytul,wpis.sourceTitle) < 0.93) return null;
    const zgodnosc = NARZEDZIA_WYSZUKIWANIA.ocenZgodnoscWariantuLokalizacyjnego(sourceTitle || normalizedTitle,wpis.eventTitle);
    return zgodnosc.wymagany && zgodnosc.status !== "ZGODNY" ? null : wpis;
  }

  function zapiszMapowanie(magazyn, dane, teraz = new Date().toISOString()) {
    const wynik = normalizujMagazynMapowan(magazyn);
    const normalizedTitle = NARZEDZIA_WYSZUKIWANIA.normalizujTytul(dane?.normalizedTitle || dane?.sourceTitle);
    const klucz = kluczMapowania(dane?.organization,normalizedTitle);
    const poprzedni = wynik.entries[klucz];
    const tenSamEvent = poprzedni?.status === "ACTIVE" && String(poprzedni.eventId) === String(dane?.eventId || "");
    // Automatyczne rozstrzygnięcie nigdy nie nadpisuje ręcznej decyzji użytkownika gorszym wynikiem.
    if (poprzedni?.status === "ACTIVE" && poprzedni.resolutionSource === "manual" && dane?.resolutionSource !== "manual" && !tenSamEvent) return wynik;
    const zachowane = tenSamEvent ? {
      resolutionSource:poprzedni.resolutionSource === "manual" ? "manual" : dane?.resolutionSource,
      sourceUrl:dane?.sourceUrl || poprzedni.sourceUrl,
      sourceTrainingId:dane?.sourceTrainingId ?? poprzedni.sourceTrainingId,
      verification:dane?.verification !== undefined ? dane.verification : poprzedni.verification,
      lastVerifiedAt:dane?.lastVerifiedAt || poprzedni.lastVerifiedAt
    } : {};
    const wpis = poprawneMapowanie({...dane,...zachowane,normalizedTitle,createdAt:poprzedni?.createdAt || teraz,updatedAt:teraz,status:"ACTIVE",invalidAt:null});
    if (!wpis) return wynik;
    wynik.entries[klucz] = wpis;
    return wynik;
  }

  function oznaczMapowanieNieprawidlowe(magazyn, organizacja, normalizedTitle, teraz = new Date().toISOString()) {
    const wynik = normalizujMagazynMapowan(magazyn);
    const klucz = kluczMapowania(organizacja,normalizedTitle);
    if (wynik.entries[klucz]) wynik.entries[klucz] = {...wynik.entries[klucz],status:"INVALID",invalidAt:teraz,updatedAt:teraz};
    return wynik;
  }

  function usunMapowanie(magazyn, organizacja, normalizedTitle) {
    const wynik = normalizujMagazynMapowan(magazyn);
    const zapamietane = pobierzBezpieczneMapowanie(wynik,organizacja,normalizedTitle,normalizedTitle);
    if (zapamietane) delete wynik.entries[kluczMapowania(organizacja,zapamietane.normalizedTitle)];
    delete wynik.entries[kluczMapowania(organizacja,normalizedTitle)];
    return wynik;
  }

  function resolverZMapowania(mapowanie) {
    if (!mapowanie || mapowanie.status !== "ACTIVE") return null;
    return {
      status:"KNOWN_MAPPING",
      sourceTitle:mapowanie.sourceTitle,
      normalizedSourceTitle:mapowanie.normalizedTitle,
      organization:mapowanie.organization,
      selectedCandidate:{eventId:mapowanie.eventId,url:mapowanie.eventUrl,title:mapowanie.eventTitle,normalizedTitle:NARZEDZIA_WYSZUKIWANIA.normalizujTytul(mapowanie.eventTitle) || mapowanie.normalizedTitle,score:1,matchType:"CACHE"},
      candidates:[],
      reason:"CACHE_MAPPING",
      confidence:1
    };
  }

  const interfejs = {
    KLUCZ_STORAGE_MAPOWAN,
    WERSJA_SCHEMATU_MAPOWAN,
    kluczMapowania,
    normalizujMagazynMapowan,
    pobierzMapowanie,
    pobierzMapowaniePoIdEventis,
    pobierzBezpieczneMapowanie,
    zapiszMapowanie,
    oznaczMapowanieNieprawidlowe,
    usunMapowanie,
    resolverZMapowania,
    METODY_WERYFIKACJI,
    kanonicznyUrlZrodla,
    odciskTytulu,
    utworzWeryfikacje,
    ocenZaufanePowiazanie,
    znajdzSprzeczneDecyzje,
    weryfikacjaZDecyzjiListy
  };

  globalny.MapowaniaWydarzenEventis = interfejs;
  if (typeof module !== "undefined" && module.exports) module.exports = interfejs;
})(typeof globalThis !== "undefined" ? globalThis : this);
