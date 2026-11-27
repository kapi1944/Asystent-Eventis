(() => {
  "use strict";
  const SELEKTOR_AKCJI = "button,input,textarea,select,details,a";
  let tryb = "boczny";
  let preferencja = "boczny";
  let stan = "CLOSED";
  const kontekst = `${Date.now()}:${Math.random()}`;
  let obslugiwany = true;
  let aktywnyKontekst = false;
  let numerZapytania = 0;
  let wersja = 0;
  let ostatniHtml = "";
  let skale = {plywajacy:100,boczny:100};
  let trwaZapisSkali = false;

  function poprawnaSkala(wartosc) {
    return typeof wartosc === "number" && Number.isFinite(wartosc)
      ? Math.max(60,Math.min(140,Math.round(wartosc / 5) * 5)) : 100;
  }

  function zastosujSkale(korzen) {
    korzen.style.setProperty("--esync-skala",String(skale[tryb] / 100));
    if (!korzen.querySelector("#esync-skala") && korzen.querySelector(".esync-head")) {
      const grupa = document.createElement("div");
      grupa.id = "esync-skala";
      grupa.setAttribute("role","group");
      grupa.setAttribute("aria-label","Skala interfejsu asystenta");
      grupa.innerHTML = '<button type="button" data-skala="-5" aria-label="Zmniejsz skalę o 5%">−</button><button type="button" data-skala="100" title="Przywróć 100%"></button><button type="button" data-skala="5" aria-label="Zwiększ skalę o 5%">+</button>';
      grupa.addEventListener("click",async zdarzenie => {
        const przycisk = zdarzenie.target.closest("[data-skala]");
        if (!przycisk || przycisk.disabled || trwaZapisSkali) return;
        const widok = tryb;
        const poprzednia = skale[widok];
        skale[widok] = poprawnaSkala(przycisk.dataset.skala === "100" ? 100 : poprzednia + Number(przycisk.dataset.skala));
        trwaZapisSkali = true;
        zastosujSkale(korzen);
        try {
          const {settings = {}} = await chrome.storage.local.get("settings");
          await chrome.storage.local.set({settings:{...settings,skalePanelu:{...settings.skalePanelu,[widok]:skale[widok]}}});
        } catch (blad) {
          skale[widok] = poprzednia;
          console.warn("Nie zapisano skali panelu",blad);
        } finally { trwaZapisSkali = false; zastosujSkale(korzen); }
      });
      korzen.querySelector(".esync-head")?.appendChild(grupa);
    }
    const grupa = korzen.querySelector("#esync-skala");
    if (!grupa) return;
    const srodek = grupa.querySelector('[data-skala="100"]');
    const etykieta = `🔍 ${skale[tryb]}%`;
    if (srodek.textContent !== etykieta) srodek.textContent = etykieta;
    srodek.setAttribute("aria-label",`Skala ${skale[tryb]}%. Przywróć 100%`);
    grupa.querySelectorAll("button").forEach(przycisk => {
      przycisk.disabled = trwaZapisSkali || (przycisk.dataset.skala === "-5" && skale[tryb] === 60)
        || (przycisk.dataset.skala === "5" && skale[tryb] === 140);
    });
  }

  function odczytajSkale(ustawienia = {}) {
    skale = {plywajacy:poprawnaSkala(ustawienia.skalePanelu?.plywajacy),boczny:poprawnaSkala(ustawienia.skalePanelu?.boczny)};
    zastosujTryb();
  }

  Promise.resolve(chrome.storage.local?.get?.(["settings","eventisTrybPanelu"])).then(dane => {
    preferencja = dane?.eventisTrybPanelu === "plywajacy" ? "plywajacy" : "boczny";
    odczytajSkale(dane?.settings);
  }).catch(blad => console.warn("Ustawienia panelu",blad));

  if (!/^\/company\/?$|^\/company\/listevents(?:\/|$)|^\/event\/(?:edit|add)(?:\/|$)/i.test(location.pathname)
      && !document.querySelector("#esync-root")) {
    const korzen = document.createElement("aside");
    korzen.id = "esync-root";
    korzen.innerHTML = '<div class="esync-head"><div class="esync-head-text"><span class="esync-znak" aria-hidden="true">E</span><div class="esync-head-title">Asystent Eventis</div></div><div class="esync-head-actions"><button type="button" class="esync-icon-btn esync-collapse" id="esync-collapse" aria-controls="esync-tresc" aria-expanded="true" aria-label="Zwiń lub rozwiń panel">−</button></div></div><div class="esync-body" id="esync-tresc"><p>Otwórz listę ogłoszeń lub edycję wydarzenia, aby skorzystać z asystenta.</p><a class="esync-link" href="https://eventis.pl/company/listevents">Przejdź do listy ogłoszeń</a></div>';
    korzen.querySelector("#esync-collapse").addEventListener("click",zdarzenie => {
      const zwiniety = korzen.classList.toggle("esync-collapsed");
      zdarzenie.currentTarget.setAttribute("aria-expanded",String(!zwiniety));
      zdarzenie.currentTarget.textContent = zwiniety ? "+" : "−";
    });
    document.body.appendChild(korzen);
  }

  function pobierzWidok() {
    const korzen = document.querySelector("#esync-root");
    if (!korzen) return {ok:false,error:"Panel Eventis jeszcze się ładuje."};
    const html = korzen.innerHTML;
    if (html !== ostatniHtml) { ostatniHtml = html; wersja++; }
    return {ok:true,html,wersja,kontekst,tryb,skala:skale[tryb],klasy:korzen.className,komunikat:document.querySelector(".esync-toast")?.textContent || "",wartosci:Array.from(korzen.querySelectorAll(SELEKTOR_AKCJI),element => ({wartosc:element.value,zaznaczony:element.checked,otwarty:element.open}))};
  }

  function otworzPanelBoczny() {
    // Wywołanie w obsłudze gestu użytkownika (klik/klawisz) jest wymagane przez chrome.sidePanel.open.
    return chrome.runtime.sendMessage({type:"OTWORZ_PANEL_BOCZNY"}).then(odpowiedz => {
      stan = odpowiedz?.ok ? "OPEN" : "UNAVAILABLE";
      if (odpowiedz?.ok) preferencja = "boczny";
      zastosujTryb();
      if (!odpowiedz?.ok) alert(odpowiedz?.error || "Panel boczny jest niedostępny. Użyj panelu pływającego.");
    }).catch(blad => { stan = "UNAVAILABLE"; zastosujTryb(); console.warn("Panel boczny",blad); });
  }

  function zastosujTryb() {
    // Natywny panel okna otwiera się wyłącznie z gestu użytkownika (ograniczenie Chrome), ale po jednym
    // otwarciu zostaje widoczny na kolejnych kartach. Gdy jest zamknięty, panel pływający pokazuje się
    // automatycznie jako jawny fallback — bez nakładek wymuszających kliknięcie.
    tryb = stan === "OPEN" ? "boczny" : "plywajacy";
    document.querySelector("#esync-wymog-panelu")?.remove();
    const korzen = document.querySelector("#esync-root");
    if (!korzen) return;
    zastosujSkale(korzen);
    korzen.hidden = !aktywnyKontekst || tryb === "boczny";
    if (!document.querySelector("#esync-tryb-panelu")) {
      const przycisk = document.createElement("button");
      przycisk.type = "button";
      przycisk.id = "esync-tryb-panelu";
      przycisk.className = "esync-icon-btn";
      przycisk.textContent = "◧ Otwórz asystenta";
      przycisk.title = "Panel boczny";
      przycisk.setAttribute("aria-label","Panel boczny");
      przycisk.addEventListener("click",otworzPanelBoczny);
      document.body.appendChild(przycisk);
    }
    const przycisk = document.querySelector("#esync-tryb-panelu");
    const rodzic = tryb === "plywajacy" ? korzen.querySelector(".esync-head") : document.body;
    if (rodzic && przycisk.parentElement !== rodzic) rodzic.appendChild(przycisk);
    przycisk.dataset.tryb = tryb;
    const etykieta = "◧";
    if (przycisk.textContent !== etykieta) przycisk.textContent = etykieta;
    przycisk.title = "Panel pływający (tryb awaryjny). Kliknij, aby przenieść asystenta do panelu bocznego okna.";
    przycisk.setAttribute("aria-label","Przenieś asystenta do panelu bocznego");
    przycisk.hidden = !aktywnyKontekst || !obslugiwany || stan === "OPEN";
    korzen.dataset.trybPanelu = tryb === "plywajacy" ? "fallback-plywajacy" : "boczny";
  }

  async function odswiezAktywnosc() {
    const numer = ++numerZapytania;
    try {
      const wynik = await chrome.runtime.sendMessage({type:"CZY_AKTYWNY_KONTEKST_PANELU"});
      if (numer !== numerZapytania) return;
      aktywnyKontekst = !!wynik?.aktywny;
      if (wynik?.stan) stan = wynik.stan;
      zastosujTryb();
    } catch (blad) { console.warn("Aktywność panelu",blad); }
  }
  document.addEventListener("visibilitychange",odswiezAktywnosc);
  odswiezAktywnosc();
  // Sygnał gotowości: panel okna odświeża widok po załadowaniu content scriptu zamiast zgłaszać błąd połączenia.
  chrome.runtime.sendMessage({type:"GOTOWY_KONTEKST_PANELU"}).catch(() => {});

  chrome.runtime.onMessage.addListener((wiadomosc, nadawca, odpowiedz) => {
    if (nadawca.id !== chrome.runtime.id) return;
    if (wiadomosc?.type === "ODSWIEZ_AKTYWNOSC_PANELU") odswiezAktywnosc();
    if (wiadomosc?.type === "ZAMKNIETO_PANEL_BOCZNY") { stan = "CLOSED"; zastosujTryb(); odpowiedz({ok:true}); }
    if (wiadomosc?.type === "WYBIERZ_PANEL_PLYWAJACY") { stan = "CLOSED"; preferencja = "plywajacy"; zastosujTryb(); odpowiedz({ok:true}); }
    if (wiadomosc?.type === "POBIERZ_WIDOK_PANELU") {
      stan = wiadomosc.stan || "OPEN";
      zastosujTryb();
      odpowiedz(pobierzWidok());
    }
    if (wiadomosc?.type === "AKCJA_PANELU") {
      if (document.visibilityState === "hidden" || wiadomosc.kontekst !== kontekst) return odpowiedz({ok:false,error:"Kontekst karty zmienił się. Odśwież panel."});
      const widok = pobierzWidok();
      if (!widok.ok || wiadomosc.wersja !== widok.wersja) return odpowiedz({ok:false,error:"Widok zmienił się. Ponów działanie."});
      const elementy = document.querySelector("#esync-root").querySelectorAll(SELEKTOR_AKCJI);
      const element = elementy[wiadomosc.indeks];
      if (!element || element.disabled) return odpowiedz({ok:false,error:"Akcja jest niedostępna."});
      for (const [indeks,zapis] of (wiadomosc.wartosci || []).entries()) {
        const pole = elementy[indeks];
        if (!pole || !pole.matches("input,textarea,select")) continue;
        pole.value = zapis.wartosc ?? "";
        if (typeof zapis.zaznaczony === "boolean") pole.checked = zapis.zaznaczony;
      }
      if (wiadomosc.zdarzenie === "click" && element.matches("button")) element.click();
      else if (["input","change"].includes(wiadomosc.zdarzenie) && element.matches("input,textarea,select")) element.dispatchEvent(new Event(wiadomosc.zdarzenie,{bubbles:true}));
      else if (wiadomosc.zdarzenie === "toggle" && element.matches("details")) element.open = !!wiadomosc.otwarty;
      else return odpowiedz({ok:false,error:"Nieobsługiwana akcja panelu."});
      // Wersja widoku po akcji: panel może od razu wykonać kolejną akcję bez przebudowy swojego DOM.
      odpowiedz({ok:true,wersja:pobierzWidok().wersja});
    }
  });
  chrome.storage.onChanged.addListener((zmiany,obszar) => {
    if (obszar === "local" && zmiany.settings) odczytajSkale(zmiany.settings.newValue);
    if (obszar === "local" && zmiany.eventisTrybPanelu) {
      preferencja = zmiany.eventisTrybPanelu.newValue === "plywajacy" ? "plywajacy" : "boczny";
      zastosujTryb();
    }
  });
  let powiadomienie;
  const obserwator = new MutationObserver(() => {
    zastosujTryb();
    clearTimeout(powiadomienie);
    powiadomienie = setTimeout(() => {
      chrome.runtime.sendMessage({type:"ZMIANA_WIDOKU_PANELU"}).catch(() => {});
    },80);
  });
  obserwator.observe(document.body,{childList:true,subtree:true});
  chrome.runtime.sendMessage({type:"CZY_PANEL_BOCZNY"}).then(odpowiedz => {
    obslugiwany = !!odpowiedz?.obslugiwany;
    zastosujTryb();
  }).catch(blad => console.warn("Tryb panelu",blad));
})();
