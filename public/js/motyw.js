/*
  Wybor motywu: co jest zapamietane, co obowiazuje teraz i wpisanie tego w strone.

  JEDYNY plik, ktory dotyka localStorage i zmiennych stylu na <html>. Liczenie
  kolorow jest w silnik-motywow.js, ekran wyboru i edytor w wyglad.js.

  DWA MIEJSCA NA MOTYW: dzienny i nocny. Wybor 'system' (domyslny) bierze jeden
  z nich zaleznie od ustawienia telefonu albo komputera, 'jasny' trzyma stale
  dzienny, 'ciemny' stale nocny. Bez wlasnych ustawien sa to dwa motywy klasyczne,
  czyli dokladnie wyglad sprzed wprowadzenia motywow.

  DLACZEGO JS ROZSTRZYGA MOTYW, A NIE @media W CSS
  Gdyby ciemna paleta byla i w @media (prefers-color-scheme: dark), i w regule
  [data-motyw='ciemny'], istnialaby w DWOCH kopiach - a rozjazd miedzy kopiami
  to blad, ktory w tym projekcie wystepowal juz kilka razy (numerDnia, listy kolumn).
  Zamiast tego JS zamienia wybor na KONKRETNY motyw i ustawia go atrybutem,
  wiec w CSS zostaje jedna definicja ciemnej palety.

  Skrypt jest ladowany SYNCHRONICZNIE w <head>, przed pierwszym malowaniem -
  inaczej przy innym motywie niz domyslny mignelaby jasna strona.
*/
const motyw = (() => {
  'use strict';

  /*
    KLUCZ i jego trzy wartosci sa starsze niz motywy do wyboru. Zostaja bez zmian,
    zeby po aktualizacji (i po cofnieciu aktualizacji) dalej dzialal wybor zrobiony
    wczesniej. Reszta ustawien ma osobny klucz.
  */
  const KLUCZ = 'gamify-life:motyw';
  const KLUCZ_MOTYWOW = 'gamify-life:motywy';
  const WYBORY = ['system', 'jasny', 'ciemny'];
  const DOMYSLNE = { dzien: 'jasny', noc: 'ciemny' };
  const MAKS_WLASNYCH = 30;

  const korzen = document.documentElement;

  let stan = { wybor: 'system', ...DOMYSLNE, wlasne: [] };
  let podglad = null; // motyw ogladany albo edytowany: widoczny, ale niezapisany
  let wpisane = []; // nazwy zmiennych wpisanych w styl <html> przez biezacy motyw
  const sluchacze = [];

  // ==========================================================================
  // Pamiec przegladarki
  // ==========================================================================

  /*
    localStorage bywa niedostepny (tryb prywatny, zablokowane dane witryn),
    a wtedy sam odczyt rzuca wyjatkiem. Motyw to preferencja, nie dane -
    brak zapisu ma tylko oznaczac powrot do ustawienia systemu, nie awarie strony.
  */
  function odczytaj(klucz) {
    try {
      return localStorage.getItem(klucz);
    } catch {
      return null;
    }
  }

  function zapamietaj(klucz, wartosc) {
    try {
      if (wartosc === null) localStorage.removeItem(klucz);
      else localStorage.setItem(klucz, wartosc);
    } catch {
      /* brak zapisu nie jest bledem - patrz komentarz wyzej */
    }
  }

  /**
   * Zapis z przegladarki sprawdzamy tak samo jak wklejony tekst: mogla go zostawic
   * inna wersja aplikacji albo ktos, kto zajrzal do narzedzi przegladarki.
   */
  function wczytajStan() {
    const wybor = odczytaj(KLUCZ);
    let surowe = null;
    try {
      surowe = JSON.parse(odczytaj(KLUCZ_MOTYWOW));
    } catch {
      /* uszkodzony zapis = brak zapisu */
    }
    const zapisane = surowe && typeof surowe === 'object' ? surowe : {};

    const wlasne = [];
    for (const wpis of Array.isArray(zapisane.wlasne) ? zapisane.wlasne.slice(0, MAKS_WLASNYCH) : []) {
      const { motyw: m } = silnikMotywow.wczytaj(wpis && wpis.opis);
      if (m && typeof wpis.id === 'string') wlasne.push({ id: wpis.id, klasyczny: false, ...m });
    }

    stan = { wybor: WYBORY.includes(wybor) ? wybor : 'system', ...DOMYSLNE, wlasne };
    // Motyw, ktorego juz nie ma (usuniety w innej karcie), ustepuje domyslnemu.
    for (const p of Object.keys(DOMYSLNE)) {
      const m = znajdz(zapisane[p]);
      if (m && poraMotywu(m) === p) stan[p] = m.id;
    }
  }

  function zapiszStan() {
    zapamietaj(KLUCZ, stan.wybor === 'system' ? null : stan.wybor);
    const bezZmian = stan.wlasne.length === 0 && stan.dzien === DOMYSLNE.dzien && stan.noc === DOMYSLNE.noc;
    zapamietaj(
      KLUCZ_MOTYWOW,
      bezZmian
        ? null
        : JSON.stringify({
            dzien: stan.dzien,
            noc: stan.noc,
            wlasne: stan.wlasne.map((m) => ({ id: m.id, opis: silnikMotywow.opisz(m) })),
          })
    );
  }

  // ==========================================================================
  // Ktory motyw obowiazuje
  // ==========================================================================

  /** Czy system prosi o ciemny motyw. */
  function systemChceCiemny() {
    return Boolean(window.matchMedia) && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /**
   * Wybor uzytkownika + preferencja systemu -> KONKRETNY motyw.
   * Czysta funkcja: nie dotyka DOM ani localStorage, wiec da sie ja przetestowac.
   */
  function rozstrzygnij(wybor, ciemnyWSystemie) {
    if (wybor === 'jasny') return 'jasny';
    if (wybor === 'ciemny') return 'ciemny';
    return ciemnyWSystemie ? 'ciemny' : 'jasny';
  }

  /** Miejsce, z ktorego motyw jest teraz w uzyciu: 'dzien' albo 'noc'. */
  function pora() {
    return rozstrzygnij(stan.wybor, systemChceCiemny()) === 'jasny' ? 'dzien' : 'noc';
  }

  /** Miejsce motywu wynika z jego jasnosci: jasny na dzien, ciemny na noc. */
  function poraMotywu(m) {
    return silnikMotywow.jestJasny(m) ? 'dzien' : 'noc';
  }

  function wszystkie() {
    return [...silnikMotywow.WBUDOWANE, ...stan.wlasne];
  }

  function znajdz(id) {
    return wszystkie().find((m) => m.id === id);
  }

  /** Motyw widoczny na ekranie: podgladany, a gdy go nie ma - wybrany na te pore. */
  function biezacy() {
    return podglad || znajdz(stan[pora()]) || silnikMotywow.WBUDOWANE[0];
  }

  // ==========================================================================
  // Wpisanie motywu w strone
  // ==========================================================================

  /**
   * Ustawia atrybuty i zmienne na <html>. Motyw klasyczny nie wpisuje niczego poza
   * data-motyw: jego kolory i ksztalty stoja w style.css.
   */
  function zastosuj() {
    const m = biezacy();

    for (const nazwa of wpisane) korzen.style.removeProperty(nazwa);
    wpisane = [];

    if (m.klasyczny) {
      korzen.dataset.motyw = m.id;
      delete korzen.dataset.szata;
    } else {
      const { jasny, zmienne } = silnikMotywow.zmienneCss(m);
      korzen.dataset.motyw = jasny ? 'jasny' : 'ciemny';
      korzen.dataset.szata = 'tak';
      for (const [nazwa, wartosc] of Object.entries(zmienne)) {
        korzen.style.setProperty(`--${nazwa}`, wartosc);
        wpisane.push(`--${nazwa}`);
      }
    }

    if (m.icons === 'line') korzen.dataset.ikony = 'linia';
    else delete korzen.dataset.ikony;

    odswiezPasekPrzegladarki();
    odswiezPodpisy();
    for (const f of sluchacze) f();
  }

  /*
    Pasek stanu iPhone'a i pasek adresu biora kolor z <meta name="theme-color">. W HTML
    sa dwa, po jednym na jasny i ciemny SYSTEM - przy motywie wymuszonym recznie albo
    innym niz klasyczny pasek mialby kolor z innej strony. Oba dostaja wiec kolor
    faktycznego tla, wziety z CSS, zeby nie trzymac go w drugim miejscu.
  */
  function odswiezPasekPrzegladarki() {
    const tlo = getComputedStyle(korzen).getPropertyValue('--tlo').trim();
    if (!tlo) return;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.content = tlo;
  }

  // Podpisy z HTML-a, zeby motyw bez wlasnych nazw mogl je przywrocic.
  const zHtmla = new Map();

  /** Zwykla nazwa zakladki, takze wtedy, gdy motyw pokazuje teraz wlasna. */
  function nazwaZakladki(klucz) {
    if (zHtmla.has(klucz)) return zHtmla.get(klucz);
    const podpis = document.querySelector(`.nawigacja [data-zakladka="${klucz}"] .podpis-nawigacji`);
    return podpis ? podpis.textContent : klucz;
  }

  /**
   * Nazwy zakladek z motywu: w menu, w naglowku strony i w tytule karty przegladarki.
   * Strona zna swoja zakladke z menu (aria-current), wiec HTML nie powtarza jej drugi raz.
   */
  function odswiezPodpisy() {
    const nazwy = biezacy().labels;
    if (zHtmla.size === 0 && Object.keys(nazwy).length === 0) return;

    for (const odnosnik of document.querySelectorAll('.nawigacja [data-zakladka]')) {
      const podpis = odnosnik.querySelector('.podpis-nawigacji');
      // Parser dodaje elementy po kolei - napis moze jeszcze nie istniec.
      if (!podpis || !podpis.firstChild) continue;
      const klucz = odnosnik.dataset.zakladka;
      if (!zHtmla.has(klucz)) zHtmla.set(klucz, podpis.textContent);
      const nazwa = nazwy[klucz] || zHtmla.get(klucz);
      if (podpis.textContent !== nazwa) podpis.textContent = nazwa;

      if (odnosnik.getAttribute('aria-current') !== 'page') continue;
      const h1 = document.querySelector('.pasek h1');
      if (h1 && h1.textContent !== nazwa) h1.textContent = nazwa;
      if (document.title !== nazwa) document.title = nazwa;
    }
  }

  // ==========================================================================
  // Zmiany (strona Appearance)
  // ==========================================================================

  /** Zmienia wybor albo motyw na dana pore i zapisuje. Konczy podglad. */
  function ustaw(zmiana) {
    stan = { ...stan, ...zmiana };
    podglad = null;
    zapiszStan();
    zastosuj();
  }

  /** Pokazuje motyw bez zapisywania. null wraca do motywu, ktory obowiazuje. */
  function podejrzyj(m) {
    podglad = m;
    zastosuj();
  }

  /**
   * Dopisuje wlasny motyw albo podmienia ten o tym samym id. false = brak miejsca.
   * Jasny motyw przerobiony na ciemny zwalnia miejsce dzienne (i odwrotnie).
   */
  function zapiszWlasny(m) {
    const i = stan.wlasne.findIndex((w) => w.id === m.id);
    if (i < 0 && stan.wlasne.length >= MAKS_WLASNYCH) return false;
    const wlasne = [...stan.wlasne];
    if (i < 0) wlasne.push(m);
    else wlasne[i] = m;
    ustaw({ wlasne, ...zwolnioneMiejsca(m.id, poraMotywu(m)) });
    return true;
  }

  function usunWlasny(id) {
    ustaw({ wlasne: stan.wlasne.filter((m) => m.id !== id), ...zwolnioneMiejsca(id, null) });
  }

  /** Miejsca zajete przez motyw `id`, poza `zostaje`, wracaja do motywu domyslnego. */
  function zwolnioneMiejsca(id, zostaje) {
    const zmiana = {};
    for (const [p, domyslny] of Object.entries(DOMYSLNE)) {
      if (stan[p] === id && p !== zostaje) zmiana[p] = domyslny;
    }
    return zmiana;
  }

  // ==========================================================================
  // Start
  // ==========================================================================

  // Od razu, jeszcze przed <body> - zeby nie mignela strona w innym motywie.
  wczytajStan();
  zastosuj();

  /*
    Naglowek i menu powstaja dopiero teraz, a skrypt jest w <head>. Obserwator dostaje
    je zaraz po parserze, PRZED malowaniem - przy DOMContentLoaded nazwy z motywu
    podmienialyby sie na oczach. Potrzebny tylko, gdy motyw jakies nazwy ma.
  */
  if (Object.keys(biezacy().labels).length > 0) {
    const obserwator = new MutationObserver(odswiezPodpisy);
    obserwator.observe(korzen, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => {
      obserwator.disconnect();
      odswiezPodpisy();
    });
  }

  /** Ktos inny zmienil ustawienia: druga karta albo strona, z ktorej wlasnie wracamy. */
  function wczytajPonownie() {
    wczytajStan();
    zastosuj();
  }

  /*
    Zmiana ustawienia systemu w trakcie dziala tylko przy wyborze 'system'.
    Bez tego przejscie na motyw nocny o zmierzchu wymagaloby odswiezenia strony.
  */
  function poZmianieSystemu() {
    if (stan.wybor !== 'system') return;
    // Motyw nocny ogladany w dzien przestaje byc podgladem, gdy zapada noc.
    if (podglad === znajdz(stan[pora()])) podglad = null;
    zastosuj();
  }
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', poZmianieSystemu);
    // Silnik Safari potrafi pominac to zdarzenie, gdy strona akurat niczego nie rysuje,
    // a telefon przechodzi w tryb ciemny zwykle z aplikacja w tle. Sprawdzamy po powrocie.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) poZmianieSystemu();
    });
  }
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key === KLUCZ || e.key === KLUCZ_MOTYWOW) wczytajPonownie();
  });
  /*
    Gest "wstecz" na iPhonie nie laduje strony od nowa, tylko przywraca ja z pamieci
    razem ze starym motywem. Podgladu nie ruszamy: wraca wtedy strona Appearance
    z otwartym edytorem.
  */
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) wczytajPonownie();
  });

  return {
    // Czyste - do testow i do strony Appearance.
    rozstrzygnij,
    WYBORY,
    MAKS_WLASNYCH,
    // Odczyt.
    stan: () => stan,
    pora,
    poraMotywu,
    wszystkie,
    znajdz,
    biezacy,
    podgladany: () => podglad !== null,
    nazwaZakladki,
    // Zmiany.
    ustaw,
    podejrzyj,
    zapiszWlasny,
    usunWlasny,
    naZmiane: (f) => sluchacze.push(f),
  };
})();
