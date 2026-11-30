(() => {
  "use strict";
  const korzen = document.querySelector("#esync-root");
  const komunikat = document.querySelector("#komunikat");
  const selektor = "button,input,textarea,select,details,a";
  let ostatniHtml = "";
  let wersja = 0;
  let identyfikatorKarty = null;
  let trwaAkcja = false;
  let ostatnieWartosci = [];
  let trwaZanikanie = false;
  let trwaOdswiezanie = false;
  let identyfikatorOkna = null;
  // Jeden panel na okno: widok podąża za aktywną kartą okna, a akcje trafiają wyłącznie do karty,
  // której widok jest aktualnie pokazany (sprawdza to również pracownik).
  let kontekst = null;
  let rewizja = 0;
  let port;
  let ponowienie = null;
  let opoznieniePonowienia = 250;
  function zglosWidocznosc() {
    if (identyfikatorOkna !== null) port?.postMessage({identyfikatorOkna,widoczny:document.visibilityState !== "hidden"});
  }
  function ustawOczekiwanie(oczekuje) {
    // Chwilowa zmiana karty nie usuwa treści; do czasu nowego widoku panel jest nieaktywny.
    korzen.inert = oczekuje;
    korzen.setAttribute("aria-busy",String(oczekuje));
    korzen.classList.toggle("esync-panel-oczekuje",oczekuje);
  }
  function wyczyscWidok(tekst) {
    korzen.replaceChildren();
    ostatniHtml = "";
    identyfikatorKarty = null;
    kontekst = null;
    ustawOczekiwanie(false);
    komunikat.textContent = tekst;
  }
  function zaplanujPonowienie() {
    clearTimeout(ponowienie);
    ponowienie = setTimeout(() => { ponowienie = null; odswiez(); },opoznieniePonowienia);
    opoznieniePonowienia = Math.min(2000,opoznieniePonowienia * 2);
  }
  function uniewaznijKontekst({zachowajFokus = false} = {}) {
    rewizja++;
    kontekst = null;
    // Przy zmianie karty wpisane wartości są już przekazane do karty (input/change), więc fokus nie blokuje
    // odświeżenia nowego kontekstu. Samo ukrycie/pokazanie panelu zachowuje fokus (dostępność klawiaturą).
    if (!zachowajFokus && korzen.contains(document.activeElement)) document.activeElement.blur();
    // inert zdejmuje fokus, więc treść wyłączamy tylko przy rzeczywistej zmianie kontekstu.
    if (!zachowajFokus) ustawOczekiwanie(true);
    opoznieniePonowienia = 250;
    odswiez();
  }
  function polaczPanel() {
    if (!chrome.runtime.connect) return;
    port = chrome.runtime.connect({name:"panel-boczny"});
    port.onDisconnect.addListener(() => { port = null; uniewaznijKontekst(); setTimeout(polaczPanel,1000); });
    port.onMessage?.addListener(wiadomosc => {
      if (wiadomosc.type === "ZMIANA_KONTEKSTU_PANELU") uniewaznijKontekst();
      if (wiadomosc.type === "ZMIANA_WIDOKU_PANELU") odswiez();
    });
    zglosWidocznosc();
  }
  (chrome.windows?.getCurrent ? chrome.windows.getCurrent().then(okno => { identyfikatorOkna = okno.id; }) : Promise.resolve())
    .catch(() => {}).finally(polaczPanel);

  function kluczPozycji(element) {
    return element.dataset.kluczKarty || element.querySelector('[data-queue-remove]')?.dataset.queueRemove;
  }

  function odswiezZmienioneWyniki(html) {
    const poprzedni = document.createElement("template");
    const aktualny = document.createElement("template");
    poprzedni.innerHTML = ostatniHtml;
    aktualny.innerHTML = html;
    const stareWyniki = poprzedni.content.querySelector(".esync-wyniki");
    const noweWyniki = aktualny.content.querySelector(".esync-wyniki");
    const widoczneWyniki = korzen.querySelector(".esync-wyniki");
    if (!stareWyniki || !noweWyniki || !widoczneWyniki) return false;
    const stare = Array.from(stareWyniki.children);
    const nowe = Array.from(noweWyniki.children);
    const widoczne = Array.from(widoczneWyniki.children);
    if (stare.length !== nowe.length || stare.length !== widoczne.length
      || stare.some((element,indeks) => element.dataset.kluczKarty !== nowe[indeks].dataset.kluczKarty)) return false;
    stareWyniki.remove();
    noweWyniki.remove();
    if (!poprzedni.content.isEqualNode(aktualny.content)) return false;
    nowe.forEach((element,indeks) => {
      if (!element.isEqualNode(stare[indeks])) widoczne[indeks].replaceWith(element);
    });
    return true;
  }

  async function zwinPozycje(element) {
    element.style.pointerEvents = "none";
    element.setAttribute("aria-hidden","true");
    await element.animate([{opacity:1},{opacity:0}],{duration:180,fill:"forwards"}).finished;
    const wyglad = getComputedStyle(element);
    await element.animate([
      {height:`${element.getBoundingClientRect().height}px`,marginTop:wyglad.marginTop,marginBottom:wyglad.marginBottom,paddingTop:wyglad.paddingTop,paddingBottom:wyglad.paddingBottom,borderTopWidth:wyglad.borderTopWidth,borderBottomWidth:wyglad.borderBottomWidth},
      {height:"0px",marginTop:"0px",marginBottom:"0px",paddingTop:"0px",paddingBottom:"0px",borderTopWidth:"0px",borderBottomWidth:"0px"}
    ],{duration:240,easing:"ease-in-out",fill:"forwards"}).finished;
    element.remove();
  }

  async function odswiez() {
    if (trwaOdswiezanie || trwaAkcja || trwaZanikanie || (korzen.contains(document.activeElement) && document.activeElement.matches("input,textarea,select"))) return;
    trwaOdswiezanie = true;
    const biezacaRewizja = rewizja;
    try {
      if (identyfikatorOkna === null && chrome.windows?.getCurrent) identyfikatorOkna = (await chrome.windows.getCurrent()).id;
      const widok = await chrome.runtime.sendMessage({type:"PRZEKAZ_DO_PANELU",identyfikatorOkna,identyfikatorKarty,wiadomosc:{type:"POBIERZ_WIDOK_PANELU"}});
      if (biezacaRewizja !== rewizja) return;
      if (trwaAkcja || (korzen.contains(document.activeElement) && document.activeElement.matches("input,textarea,select"))) return;
      if (widok?.kod === "NIE_EVENTIS") { wyczyscWidok(widok.error); return; }
      if (widok?.kod === "KARTA_NIEGOTOWA" || widok?.kod === "KONTEKST_ZMIENIONY"
        || (widok?.ok === false && /Receiving end does not exist|Could not establish connection/i.test(widok.error || ""))) {
        ustawOczekiwanie(true);
        komunikat.textContent = "Ładowanie karty Eventis…";
        zaplanujPonowienie();
        return;
      }
      if (!widok?.ok) throw new Error(widok?.error || "Otwórz kartę Eventis.");
      opoznieniePonowienia = 250;
      ustawOczekiwanie(false);
      komunikat.textContent = widok.komunikat || "";
      const skala = typeof widok.skala === "number" && Number.isFinite(widok.skala) ? Math.max(60,Math.min(140,widok.skala)) : 100;
      korzen.style.setProperty("--esync-skala",String(skala / 100));
      let zapisPrzewiniecia;
      if (widok.html !== ostatniHtml || identyfikatorKarty !== widok.identyfikatorKarty) {
        const staraLista = korzen.querySelector(".esync-body");
        const aktywny = document.activeElement;
        const taSamaKarta = identyfikatorKarty === widok.identyfikatorKarty;
        const gora = staraLista?.getBoundingClientRect().top;
        const kotwica = taSamaKarta ? Array.from(staraLista?.querySelectorAll("[data-klucz-karty]") || [])
          .find(element => element.getBoundingClientRect().bottom > gora) : null;
        zapisPrzewiniecia = {
          okno:window.scrollY,lista:staraLista?.scrollTop || 0,klucz:kotwica?.dataset.kluczKarty,
          przesuniecie:kotwica ? kotwica.getBoundingClientRect().top - gora : 0
        };
        const aktywnyId = taSamaKarta && korzen.contains(aktywny)
          ? aktywny.id || aktywny.closest("summary")?.parentElement.id : "";
        if (!taSamaKarta || !odswiezZmienioneWyniki(widok.html)) {
          const selektorPozycji = "[data-klucz-karty],.esync-termin-kolejki,.esync-import-row";
          const poprzedniePozycje = Array.from(korzen.querySelectorAll(selektorPozycji));
          korzen.innerHTML = widok.html;
          const nowePozycje = Array.from(korzen.querySelectorAll(selektorPozycji));
          const znajdzPozycje = element => nowePozycje.find(nowy => nowy.matches(element.dataset.kluczKarty ? "[data-klucz-karty]" : element.matches(".esync-import-row") ? ".esync-import-row" : ".esync-termin-kolejki") && kluczPozycji(nowy) === kluczPozycji(element));
          const znikajace = [];
          if (taSamaKarta && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
            for (const element of poprzedniePozycje) {
              if (!kluczPozycji(element) || znajdzPozycje(element)) continue;
              const karta = element.parentElement.closest("[data-klucz-karty]");
              if (karta && !znajdzPozycje(karta)) continue;
              const nastepny = Array.from(element.parentElement.children).slice(Array.from(element.parentElement.children).indexOf(element)+1).map(znajdzPozycje).find(Boolean);
              const rodzic = nastepny?.parentElement || (karta ? znajdzPozycje(karta) : nowePozycje.find(nowy => nowy.matches(element.dataset.kluczKarty ? "[data-klucz-karty]" : ".esync-import-row"))?.parentElement);
              if (!rodzic) continue;
              const kopia = element.cloneNode(true);
              kopia.setAttribute("aria-hidden","true");
              kopia.inert = true;
              kopia.style.overflow = "hidden";
              rodzic.insertBefore(kopia,nastepny || null);
              znikajace.push(kopia);
            }
          }
          if (znikajace.length) {
            trwaZanikanie = true;
            Promise.all(znikajace.map(zwinPozycje)).finally(() => { trwaZanikanie = false; odswiez(); });
          }
        }
        ostatniHtml = widok.html;
        if (aktywnyId && !aktywny.isConnected) {
          const odtworzony = korzen.querySelector(`#${CSS.escape(aktywnyId)}`);
          (aktywny.matches("summary") ? odtworzony?.querySelector(":scope > summary") : odtworzony)?.focus({preventScroll:true});
        }
      }
      wersja = widok.wersja;
      identyfikatorKarty = widok.identyfikatorKarty;
      kontekst = widok.kontekst;
      zglosWidocznosc();
      korzen.className = widok.klasy || "";
      ostatnieWartosci = widok.wartosci;
      Array.from(korzen.querySelectorAll(selektor)).filter(element => !element.closest('[aria-hidden="true"]')).forEach((element,indeks) => {
        const zapis = widok.wartosci[indeks];
        if (zapis?.wartosc !== undefined) element.value = zapis.wartosc;
        if (zapis?.zaznaczony !== undefined) element.checked = zapis.zaznaczony;
        if (zapis?.otwarty !== undefined && element.open !== zapis.otwarty) element.open = zapis.otwarty;
      });
      if (zapisPrzewiniecia) {
        const lista = korzen.querySelector(".esync-body");
        if (lista) {
          lista.scrollTop = zapisPrzewiniecia.lista;
          const kotwica = zapisPrzewiniecia.klucz && lista.querySelector(`[data-klucz-karty="${CSS.escape(zapisPrzewiniecia.klucz)}"]`);
          if (kotwica) lista.scrollTop += (kotwica.getBoundingClientRect().top - lista.getBoundingClientRect().top - zapisPrzewiniecia.przesuniecie) / (lista.currentCSSZoom || 1);
        }
        window.scrollTo(0,zapisPrzewiniecia.okno);
      }
    } catch (blad) {
      if (biezacaRewizja !== rewizja) return;
      if (/Receiving end does not exist|Could not establish connection|Extension context invalidated/i.test(blad?.message || "")) {
        // Restart pracownika lub ładowanie karty: zachowujemy widok i ponawiamy łagodnie.
        ustawOczekiwanie(true);
        komunikat.textContent = "Ładowanie karty Eventis…";
        zaplanujPonowienie();
      } else wyczyscWidok(blad.message);
    } finally {
      trwaOdswiezanie = false;
      if (biezacaRewizja !== rewizja) odswiez();
    }
  }

  async function przekazAkcje(zdarzenie) {
    const element = zdarzenie.target.closest(selektor);
    if (!element || !korzen.contains(element)) return;
    if (trwaZanikanie || trwaAkcja || identyfikatorKarty === null) return;
    if (zdarzenie.type === "click" && !element.matches("button")) return;
    if (zdarzenie.type === "toggle" && !element.matches("details")) return;
    const elementy = Array.from(korzen.querySelectorAll(selektor));
    if (zdarzenie.type === "toggle" && element.open === ostatnieWartosci[elementy.indexOf(element)]?.otwarty) return;
    trwaAkcja = true;
    const biezacaRewizja = rewizja;
    try {
      const wynik = await chrome.runtime.sendMessage({type:"PRZEKAZ_DO_PANELU",identyfikatorOkna,identyfikatorKarty,wiadomosc:{
        type:"AKCJA_PANELU",wersja,kontekst,indeks:elementy.indexOf(element),zdarzenie:zdarzenie.type,otwarty:element.open,
        wartosci:elementy.map(pole => ({wartosc:pole.value,zaznaczony:pole.checked}))
      }});
      if (wynik?.kod === "KONTEKST_ZMIENIONY" || wynik?.kod === "KARTA_NIEGOTOWA") { komunikat.textContent = wynik.error; uniewaznijKontekst(); return; }
      if (!wynik?.ok) throw new Error(wynik?.error || "Nie udało się wykonać akcji.");
      if (biezacaRewizja === rewizja && Number.isInteger(wynik.wersja)) wersja = wynik.wersja;
    } catch (blad) { if (biezacaRewizja === rewizja) komunikat.textContent = blad.message; }
    finally { trwaAkcja = false; if (biezacaRewizja !== rewizja) odswiez(); }
  }
  for (const zdarzenie of ["click","input","change","toggle"]) korzen.addEventListener(zdarzenie,przekazAkcje,true);
  document.querySelector("#plywajacy").addEventListener("click",async () => {
    if (identyfikatorKarty !== null) {
      const wynik = await chrome.runtime.sendMessage({type:"PRZEKAZ_DO_PANELU",identyfikatorOkna,identyfikatorKarty,wiadomosc:{type:"WYBIERZ_PANEL_PLYWAJACY"}});
      if (!wynik?.ok) { komunikat.textContent = wynik?.error || "Aktywna karta zmieniła się."; return; }
    }
    if (chrome.sidePanel?.close) {
      try {
        await chrome.sidePanel.close({windowId:identyfikatorOkna});
        return;
      } catch (blad) { console.debug("Zamknięcie panelu bocznego",blad); }
    }
    komunikat.textContent = "Panel pływający aktywny. Możesz zamknąć panel boczny przyciskiem Chrome.";
    window.close();
  });
  document.addEventListener("visibilitychange",() => { zglosWidocznosc(); uniewaznijKontekst({zachowajFokus:true}); });
  chrome.tabs?.onActivated?.addListener(dane => { if (dane.windowId === identyfikatorOkna) uniewaznijKontekst(); });
  chrome.tabs?.onUpdated?.addListener((identyfikator,zmiany,karta) => {
    if (karta?.windowId !== undefined && identyfikatorOkna !== null && karta.windowId !== identyfikatorOkna) return;
    if (identyfikator === identyfikatorKarty && (zmiany.url !== undefined || zmiany.status === "loading")) uniewaznijKontekst();
    // Po pełnym załadowaniu aktywnej karty ponawiamy odczyt (zamiast zgłaszać błąd połączenia).
    else if (zmiany.status === "complete" && karta?.active) { opoznieniePonowienia = 250; odswiez(); }
  });
  setInterval(odswiez,2500);
  odswiez();
})();
