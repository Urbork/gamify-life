/*
  Okna, komunikaty i dymki - wspolne dla wszystkich stron.

  Laduje go kazda strona PRZED swoimi modulami (pilnuje smoke test). Trzy czesci:

  1. komunikat(tekst, typ) - JEDYNE miejsce, ktore pisze do #status. Wczesniej kazdy
     modul mial wlasna kopie z wlasnym zegarem; zadania i import pisaly do tego samego
     #status, wiec zegar jednego potrafil skasowac swiezy komunikat drugiego, a trzy
     kopie w ogole nie mialy zegara (na telefonie komunikat zaslanial wtedy dol strony).

  2. potwierdz({...}) i zapytaj({...}) - okna zamiast confirm() i prompt().
     Systemowe okno na iPhonie pokazuje adres strony nad pytaniem, nie da sie go
     ostylowac ani odroznic przycisku niszczacego od zwyklego. Oba zwracaja Promise,
     wiec wolajacy pisze `if (!(await okna.potwierdz(...))) return;`.

  3. Dymki na dotyku. Atrybut `title` pokazuje sie tylko pod kursorem - na telefonie
     wyjasnienia (np. jak liczy sie XP w komorce) byly niedostepne. Na ekranie
     dotykowym dotkniecie elementu z `title`, ktory sam niczego nie robi, pokazuje
     jego tresc w dymku. Przyciski, pola i linki dzialaja jak dotad.
*/
const okna = (() => {
  'use strict';

  // ==========================================================================
  // 1. Komunikat w #status
  // ==========================================================================

  // Bledy zostaja dluzej - warto je przeczytac.
  const CZAS_OK = 1500;
  const CZAS_BLEDU = 8000;
  let zegarKomunikatu = null;

  function schowajKomunikat() {
    const el = document.getElementById('status');
    if (!el) return;
    clearTimeout(zegarKomunikatu);
    el.textContent = '';
    el.className = 'status';
  }

  /**
   * Pokazuje komunikat i chowa go po czasie.
   * @param {string} tekst
   * @param {'ok'|'blad'} [typ]
   */
  function komunikat(tekst, typ) {
    const el = document.getElementById('status');
    if (!el) return;
    el.textContent = tekst;
    el.className = 'status ' + (typ || '');
    clearTimeout(zegarKomunikatu);
    zegarKomunikatu = setTimeout(schowajKomunikat, typ === 'blad' ? CZAS_BLEDU : CZAS_OK);
  }

  // Na telefonie komunikat to okienko nad dolnym paskiem - dotkniecie go zamyka
  // (blad wisi 8 s i moze zaslaniac to, czego wlasnie potrzeba).
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#status')) schowajKomunikat();
  });

  // ==========================================================================
  // 2. Okna: potwierdzenie i pytanie o tekst
  // ==========================================================================

  let otwarte = null;

  /** Czy jakies okno jest otwarte? Skroty klawiszowe i panele maja wtedy milczec. */
  function jestOtwarte() {
    return otwarte !== null;
  }

  function przycisk(tekst, klasa) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = tekst;
    if (klasa) b.className = klasa;
    return b;
  }

  /*
    Wspolny szkielet. Wynik: wartosc pola (zapytaj), true (potwierdz) albo null,
    gdy okno zamknieto bez zgody (Cancel, Escape, dotkniecie tla).

    <dialog> z showModal() daje za darmo: blokade reszty strony, Escape, powrot
    fokusu do elementu, z ktorego okno otwarto, i role dialogu dla czytnikow ekranu.
  */
  function otworz({ tytul, tresc, pole, tak, nie, niebezpieczne }) {
    // Drugie okno na pierwszym (np. podwojne dotkniecie "Delete") - drugie odpada.
    if (otwarte) return Promise.resolve(null);

    const okno = document.createElement('dialog');
    okno.className = 'okno';
    const id = 'okno-tytul';
    okno.setAttribute('aria-labelledby', id);

    const naglowek = document.createElement('h2');
    naglowek.id = id;
    naglowek.textContent = tytul;
    okno.appendChild(naglowek);

    if (tresc) {
      const p = document.createElement('p');
      // textContent: w tresci bywaja nazwy wpisane przez uzytkownika.
      p.textContent = tresc;
      okno.appendChild(p);
    }

    /*
      Formularz, bo Enter w polu tekstowym ma zatwierdzic. Jedynym przyciskiem
      typu submit jest "tak" - Cancel ma type=button, inaczej Enter w polu
      wybralby pierwszy przycisk w formularzu, czyli Cancel.
    */
    const formularz = document.createElement('form');
    let input = null;
    if (pole) {
      input = document.createElement('input');
      input.type = 'text';
      input.value = pole.wartosc ?? '';
      input.setAttribute('aria-labelledby', id);
      formularz.appendChild(input);
    }

    const przyciski = document.createElement('div');
    przyciski.className = 'okno-przyciski';
    const bNie = przycisk(nie, 'okno-nie');
    const bTak = przycisk(tak, niebezpieczne ? 'okno-tak przycisk-niebezpieczny' : 'okno-tak przycisk-glowny-okna');
    bTak.type = 'submit';
    przyciski.append(bNie, bTak);
    formularz.appendChild(przyciski);
    okno.appendChild(formularz);

    return new Promise((rozwiaz) => {
      let wynik = null;
      const zamknij = (w) => {
        wynik = w;
        okno.close();
      };

      formularz.addEventListener('submit', (e) => {
        e.preventDefault();
        zamknij(input ? input.value : true);
      });
      bNie.addEventListener('click', () => zamknij(null));
      // Dotkniecie przyciemnionego tla (poza ramka okna) = Cancel.
      okno.addEventListener('click', (e) => {
        if (e.target === okno) zamknij(null);
      });
      // Escape: przegladarka zamyka okno sama, wynik zostaje null.
      okno.addEventListener('close', () => {
        okno.remove();
        otwarte = null;
        rozwiaz(wynik);
      });

      document.body.appendChild(okno);
      otwarte = okno;
      okno.showModal();

      /*
        Fokus: przy operacji niszczacej na Cancel - Enter albo przypadkowe
        dotkniecie nie usuwa niczego. W pytaniu o tekst - w polu, z zaznaczona
        trescia, zeby pisanie od razu ja zastapilo.
      */
      if (input) {
        input.focus();
        input.select();
      } else if (niebezpieczne) {
        bNie.focus();
      } else {
        bTak.focus();
      }
    });
  }

  /**
   * Okno z pytaniem tak/nie zamiast confirm().
   * @returns {Promise<boolean>} true tylko po wybraniu przycisku `tak`
   */
  function potwierdz({ tytul, tresc = '', tak = 'OK', nie = 'Cancel', niebezpieczne = false }) {
    return otworz({ tytul, tresc, tak, nie, niebezpieczne }).then((w) => w === true);
  }

  /**
   * Okno z polem tekstowym zamiast prompt().
   * @returns {Promise<string|null>} wpisany tekst albo null po Cancel / Escape
   */
  function zapytaj({ tytul, tresc = '', wartosc = '', tak = 'Save', nie = 'Cancel' }) {
    return otworz({ tytul, tresc, pole: { wartosc }, tak, nie, niebezpieczne: false });
  }

  // ==========================================================================
  // 3. Dymki z `title` na ekranie dotykowym
  // ==========================================================================

  /*
    Elementy, ktore same cos robia. Dotkniecie ich wykonuje akcje - dymka nie
    pokazujemy, nawet gdy maja `title` (opis przycisku zastepuje na telefonie
    napis na przycisku albo jego oczywista ikona). Naglowek z data-kolumna sortuje.
  */
  const AKCJA = 'a, button, select, input, textarea, summary, label, [contenteditable="true"], dialog, th[data-kolumna]';

  let dymek = null;
  let wlasciciel = null;
  let zegarDymka = null;
  const CZAS_DYMKA = 6000;

  function schowajDymek() {
    clearTimeout(zegarDymka);
    if (dymek) dymek.hidden = true;
    wlasciciel = null;
  }

  function pokazDymek(el) {
    if (!dymek) {
      dymek = document.createElement('div');
      dymek.className = 'dymek';
      dymek.setAttribute('role', 'tooltip');
      document.body.appendChild(dymek);
    }
    dymek.textContent = el.title;
    dymek.hidden = false;
    wlasciciel = el;

    // Pod elementem; gdy brak miejsca - nad nim. Zawsze w szerokosci ekranu.
    const r = el.getBoundingClientRect();
    const margines = 8;
    const szer = dymek.offsetWidth;
    const wys = dymek.offsetHeight;
    const lewo = Math.min(Math.max(margines, r.left + r.width / 2 - szer / 2), window.innerWidth - szer - margines);
    // Dolny pasek nawigacji zajmuje dol ekranu - liczymy go jako zajety.
    const pasek = document.querySelector('.nawigacja');
    const dol = pasek && getComputedStyle(pasek).position === 'fixed' ? pasek.getBoundingClientRect().top : window.innerHeight;
    let gora = r.bottom + margines;
    if (gora + wys > dol - margines) gora = Math.max(margines, r.top - wys - margines);
    dymek.style.left = `${Math.round(lewo)}px`;
    dymek.style.top = `${Math.round(gora)}px`;

    clearTimeout(zegarDymka);
    zegarDymka = setTimeout(schowajDymek, CZAS_DYMKA);
  }

  /**
   * Decyzja bez DOM-u stron: czy dotkniecie `cel` ma pokazac dymek elementu `zTytulem`?
   * Wydzielone, zeby dalo sie ja sprawdzic w smoke tescie na atrapach.
   */
  function czyDymek(cel, zTytulem) {
    if (!zTytulem || !zTytulem.getAttribute('title')) return false;
    return !cel.closest(AKCJA);
  }

  const dotyk = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: none)').matches;
  if (dotyk) {
    document.addEventListener('click', (e) => {
      if (!e.target.closest) return;
      const zTytulem = e.target.closest('[title]');
      // Drugie dotkniecie tego samego elementu chowa dymek.
      if (zTytulem && zTytulem === wlasciciel) {
        schowajDymek();
        return;
      }
      if (czyDymek(e.target, zTytulem)) pokazDymek(zTytulem);
      else schowajDymek();
    });
    // Dymek stoi w miejscu ekranu, a tresc sie przesuwa - przy przewijaniu znika.
    window.addEventListener('scroll', schowajDymek, { passive: true, capture: true });
  }

  return { komunikat, potwierdz, zapytaj, jestOtwarte, czyDymek, AKCJA, CZAS_OK, CZAS_BLEDU };
})();
