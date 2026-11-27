(function (globalny) {
  "use strict";

  function normalizuj(wartosc) {
    return String(wartosc || "").toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  }

  function rozpoznajOrganizatora(wartosc) {
    const nazwa = normalizuj(wartosc);
    if (!nazwa) return "UNKNOWN";
    const semper = /(^| )semper( |$)/.test(nazwa);
    const iist = /(^| )iist( |$)/.test(nazwa);
    if (semper === iist) return "UNKNOWN";
    return semper ? "SEMPER" : "IIST";
  }

  const ZNACZNIKI_KONTA = Object.freeze({
    IIST: ["iist", "szkoleniaiist", "miedzynarodowy instytut szkolen specjalistycznych"],
    SEMPER: ["semper", "szkolenia semper"]
  });

  function zawieraFraze(tekst, fraza) {
    const szukana = normalizuj(fraza);
    return Boolean(szukana) && ` ${tekst} `.includes(` ${szukana} `);
  }

  // Rozpoznaje konto zalogowane w Eventis na podstawie tytułu i tekstu strony.
  // Własne znaczniki z ustawień mają pierwszeństwo, potem pełne nazwy firm.
  function rozpoznajKontoEventis(tekstStrony, ustawienia = {}) {
    const tekst = normalizuj(tekstStrony);
    const wlasneIist = zawieraFraze(tekst, ustawienia.iistAccountMarker);
    const wlasneSemper = zawieraFraze(tekst, ustawienia.semperAccountMarker);
    if (wlasneIist !== wlasneSemper) return wlasneIist ? "IIST" : "SEMPER";
    const iist = ZNACZNIKI_KONTA.IIST.some(fraza => zawieraFraze(tekst, fraza));
    const semper = ZNACZNIKI_KONTA.SEMPER.some(fraza => zawieraFraze(tekst, fraza));
    if (iist !== semper) return iist ? "IIST" : "SEMPER";
    return ustawienia.defaultOrganization === "IIST" ? "IIST" : "SEMPER";
  }

  const interfejs = Object.freeze({ rozpoznajOrganizatora, rozpoznajKontoEventis });
  globalny.NarzedziaOrganizatoraEventis = interfejs;
  if (typeof module !== "undefined" && module.exports) module.exports = interfejs;
})(typeof globalThis !== "undefined" ? globalThis : this);
