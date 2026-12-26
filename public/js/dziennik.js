/*
  Dziennik: tabela (sortowanie, filtry, edycja inline, eksport CSV) i karta jednego
  dnia (na telefonie). Lista pol i ich kolejnosc: public/js/pola-dziennika.js.

  OBA WIDOKI ZAPISUJA TA SAMA DROGA: kazda kontrolka - w komorce tabeli czy na
  karcie - wola zapiszPole(id, pole, wartosc), a po odpowiedzi serwera oba widoki
  odswieza ta sama funkcja ustawWartoscPola(). Dzieki temu zmiana na karcie od razu
  widac w tabeli i odwrotnie, a nieudany zapis cofa pole w obu miejscach.

  Ten sam wzorzec co public/js/zadania.js:
  - `wpisy` to lokalna kopia bazy (Map: id -> rekord), pobierana raz przy starcie;
  - kazda zmiana w komorce leci PATCH-em, a odpowiedz serwera nadpisuje kopie;
  - nieudany zapis cofa komorke, zeby tabela nigdy nie pokazywala czegos,
    czego nie ma w bazie;
  - przebudowa tabeli tylko wtedy, gdy zmiana faktycznie przesuwa wiersze.
*/

(() => {
  'use strict';

  // Lokalna kopia stanu bazy.
  const wpisy = new Map();

  // Domyslnie najnowszy wpis u gory - dziennik czyta sie od konca.
  const sortowanie = { kolumna: 'data', kierunek: 'malejaco' };

  const elWiersze = document.getElementById('wiersze');
  const elNaglowki = document.getElementById('naglowki');
  const elPodsumowanie = document.getElementById('podsumowanie');
  const elDodaj = document.getElementById('przycisk-dodaj');
  const elEksport = document.getElementById('przycisk-eksport');

  // Panel filtrow
  const elPanelFiltrow = document.getElementById('panel-filtrow');
  const elZnacznikFiltrow = document.getElementById('znacznik-filtrow');
  const elFiltrSzukaj = document.getElementById('filtr-szukaj');
  const elFiltrNawyki = document.getElementById('filtr-nawyki');
  const elPresety = document.getElementById('presety-dat');
  const elFiltrOd = document.getElementById('filtr-od');
  const elFiltrDo = document.getElementById('filtr-do');
  const elWyczysc = document.getElementById('przycisk-wyczysc');
  const elDoladowanie = document.getElementById('doladowanie');
  const elDoladuj = document.getElementById('przycisk-doladuj');

  /*
    DOLADOWANIE LISTY - to samo rozwiazanie co na stronie zadan i z tego samego
    powodu: ograniczamy RYSOWANIE, nie zbior danych. Podsumowanie, eksport CSV
    i kopia zapasowa nadal widza wszystkie wpisy.
  */
  const PORCJA_WIDOKU = 20;
  let limitWidoku = PORCJA_WIDOKU;

  /*
    Powyzej tylu wpisow dziennik startuje ograniczony do ostatnich DNI_DOMYSLNEGO_WIDOKU.
    Ponizej pokazuje wszystko - przy krotkiej liscie ograniczenie nic nie daje,
    a wypelnione pole "od" na starcie tylko myli.
  */
  const PROG_OGRANICZENIA_WIDOKU = 100;
  const DNI_DOMYSLNEGO_WIDOKU = 30;

  // Slowniki z /api/slowniki - stad biora sie opisy ocen (plakietki w dropdownach).
  let slowniki = { oceny: {} };

  /*
    Slowniki pol WIELOKROTNEGO WYBORU. Oba dzialaja identycznie: kolumna dziennika
    trzyma nazwy rozdzielone przecinkami, a slownik sluzy do zbudowania listy.

    Jeden opis zamiast dwoch bliznianych - inaczej dopisanie trzeciego takiego pola
    znaczyloby trzecia kopie panelu, filtra i obslugi zapisu.
  */
  const POLA_WYBORU = {
    nawyki: {
      endpoint: '/api/nawyki',
      tytul: 'Habits',
      podpowiedzKomorki: 'Click to pick habits',
      placeholderDodaj: 'new habit name',
      etykietaDodaj: '+ Add habit',
      elementFiltra: 'filtr-nawyki',
      elementPodsumowania: null, // filtr nawykow nie jest zwiniety
      nazwaFiltra: 'Habit',
    },
    trzy_slowa: {
      endpoint: '/api/slowa',
      tytul: 'Words describing the day',
      /*
        "Trzy slowa" to SUGESTIA, nie limit - stad brak licznika i brak gornej
        granicy. Do XP pole liczy sie jako jedno, tak samo jak nawyki, wiec
        zaznaczenie dziesieciu slow nie daje wiecej punktow niz jednego.
      */
      podpowiedzKomorki: 'Click to pick words describing the day',
      placeholderDodaj: 'new word',
      etykietaDodaj: '+ Add word',
      elementFiltra: 'filtr-slowa',
      elementPodsumowania: 'podsumowanie-slowa',
      nazwaFiltra: 'Words',
    },
  };

  // Zawartosc slownikow z serwera - [{ id, nazwa }] dla kazdego pola.
  const slownikiWyboru = { nawyki: [], trzy_slowa: [] };

  /*
    WYGLAD WARTOSCI - emoji i kategoria (kolor). Dotyczy na razie wylacznie slow;
    nawyki nie maja kategorii i renderuja sie samym tekstem.

    Emoji NIE JEST czescia nazwy - w bazie siedzi samo slowo. Dlatego moze stac
    z przodu etykiety i nie psuje ani sortowania, ani porownan (migracja 10).
  */
  function wygladWartosci(pole, nazwa) {
    if (pole === 'trzy_slowa') {
      const opis = (slowniki.slowa && slowniki.slowa.opisy && slowniki.slowa.opisy[nazwa]) || null;
      return {
        emoji: opis ? opis.emoji : '',
        kategoria:
          (opis && opis.kategoria) ||
          (slowniki.slowa && slowniki.slowa.kategoriaDomyslna) ||
          'neutralne',
      };
    }

    /*
      Nawyki maja emoji, ale NIE MAJA kategorii - stad wspolna klasa 'slowo-nawyk'
      zamiast koloru grupy. Uzasadnienie podzialu w config/nawyki.js: slowo mowi,
      jaki byl dzien, a nawyk to czynnosc - kolorowanie czynnosci byloby podzialem
      wymyslonym, a nie odczytanym.
    */
    if (pole === 'nawyki') {
      const emoji = (slowniki.nawykiEmoji && slowniki.nawykiEmoji[nazwa]) || '';
      return { emoji, kategoria: 'nawyk' };
    }

    return null;
  }

  /**
   * Etykieta wartosci jako element: emoji z przodu, nazwa, kolor kategorii.
   * Slowo spoza konfiguracji dostaje kategorie domyslna i zadnego emoji -
   * to normalna sytuacja, bo uzytkownik moze dopisac wlasne z panelu.
   */
  function etykietaWartosci(pole, nazwa) {
    const wygl = wygladWartosci(pole, nazwa);
    if (!wygl) return document.createTextNode(nazwa);

    const span = document.createElement('span');
    span.className = 'slowo slowo-' + wygl.kategoria;
    if (wygl.emoji) span.append(wygl.emoji + ' ');
    span.append(nazwa);
    return span;
  }

  // Panel wyboru - JEDEN dla obu pol.
  const elPanelWyboru = document.getElementById('panel-wyboru');
  const elTytulWyboru = document.getElementById('tytul-wyboru');
  const elListaWyboru = document.getElementById('lista-wyboru');
  const elNowaWartosc = document.getElementById('nowa-wartosc');
  const elDodajWartosc = document.getElementById('dodaj-wartosc');
  const elZamknijWybor = document.getElementById('zamknij-wybor');

  // Komorka, dla ktorej panel jest aktualnie otwarty (null = panel zamkniety).
  let komorkaPanelu = null;
  // Ktore pole edytuje otwarty panel ('nawyki' albo 'trzy_slowa').
  let poleWyboru = null;

  // Dzisiejsza data wedlug SERWERA (GET /api/czas) - od niej licza sie presety.
  let dzisiajSerwera = null;

  // ==========================================================================
  // Definicje kolumn
  // ==========================================================================

  /*
    Lista pol (typ kontrolki, klasa CSS, zakres, podpis) i kolumna, za ktora stoi
    licznik refleksji, siedza w public/js/pola-dziennika.js - wspolnie dla tabeli,
    karty dnia i eksportu CSV. Tu NIE MA drugiej kopii (pilnuje tego smoke test).
  */
  const { KOLUMNY, POLE_PRZED_REFLEKSJAMI } = polaDziennika;

  // ==========================================================================
  // Filtrowanie
  // ==========================================================================

  /*
    Stan filtrow. Pusty zbior nawykow oznacza "nie filtruj po nawyku" - to naturalne
    zachowanie listy checkboxow: nic nie zaznaczone = wszystko przechodzi.
    Wszystkie pola lacza sie przez ORAZ, zaznaczenia w obrebie nawykow przez LUB.
  */
  const filtry = {
    szukaj: '',
    nawyki: new Set(),
    trzy_slowa: new Set(),
    od: '', // 'YYYY-MM-DD' albo '' = brak dolnej granicy
    do: '',
  };

  const P = filtrDat.PRESETY;
  /*
    Presety dziennika licza WSTECZ (dzis-6 .. dzis), inaczej niz w zadaniach.

    Dziennik opisuje PRZESZLOSC - wpisu z jutra po prostu nie ma. Warianty liczace
    w przod pokazywaly wiec najwyzej dzisiejszy wpis i byly bezuzyteczne.
    Z tego samego powodu nie ma tu presetu "Dziś + jutro".

    "Dziś" i "Wszystkie" sa kierunkowo neutralne, wiec zostaja wspolne z zadaniami.
  */
  const PRESETY_DAT = [P.WSZYSTKIE, P.DZIS, P.OSTATNIE_7_DNI, P.OSTATNIE_30_DNI];

  /*
    Predykaty filtrow siedza w public/js/reguly-dziennika.js - to czyste funkcje
    bez DOM, wiec da sie je przetestowac skryptem (npm run test:smoke).
  */

  /** Wpisy spelniajace WSZYSTKIE aktywne filtry. */
  function filtrowane(lista = [...wpisy.values()]) {
    return regulyDziennika.filtrowane(lista, filtry);
  }

  /** Ile pol filtrow jest aktywnych (do znacznika przy zwinietym panelu). */
  function ileAktywnychFiltrow() {
    return regulyDziennika.ileAktywnych(filtry);
  }

  // ==========================================================================
  // Sortowanie
  // ==========================================================================

  /*
    Reguly (puste na koncu takze przy malejaco, remisy po id) siedza
    w public/js/reguly-dziennika.js.
  */
  function posortowane(lista = [...wpisy.values()]) {
    return regulyDziennika.posortowane(lista, sortowanie);
  }

  function przelaczSortowanie(kolumna) {
    if (sortowanie.kolumna === kolumna) {
      sortowanie.kierunek = sortowanie.kierunek === 'rosnaco' ? 'malejaco' : 'rosnaco';
    } else {
      sortowanie.kolumna = kolumna;
      // Daty domyslnie od najnowszej, reszta od najmniejszej.
      sortowanie.kierunek = kolumna === 'data' ? 'malejaco' : 'rosnaco';
    }
    // Po zmianie porzadku pokazujemy nowy poczatek listy, nie tyle samo wierszy.
    odLiczOdNowa();
    renderuj();
  }

  function odswiezNaglowki() {
    for (const th of elNaglowki.querySelectorAll('th[data-kolumna]')) {
      const aktywna = th.dataset.kolumna === sortowanie.kolumna;
      th.dataset.kierunek = aktywna ? sortowanie.kierunek : '';
      th.setAttribute(
        'aria-sort',
        aktywna ? (sortowanie.kierunek === 'rosnaco' ? 'ascending' : 'descending') : 'none'
      );
    }
  }

  // ==========================================================================
  // Budowanie komorek
  // ==========================================================================

  function komorkaId(w) {
    const td = document.createElement('td');
    td.className = 'kol-id';
    td.textContent = w.id;
    return td;
  }

  /*
    WSPOLNE KONTROLKI - tworza je te same funkcje dla tabeli i dla karty dnia.

    Kazda kontrolka zapisuje przez zapiszPole(), a jej "pojemnik" (komorka tabeli
    albo pole karty) ma data-pole i data-rodzaj. Po tym ustawWartoscPola() wie,
    jak wpisac do niego wartosc po zapisie albo cofnac ja po bledzie - jedna
    funkcja dla obu widokow, wiec nie moga sie rozjechac.

    data-rodzaj:
      kontrolka  - <input>/<select>/<textarea> w srodku pojemnika
      tekst      - sam pojemnik jest edytowalny (contenteditable, tylko tabela)
      wybor      - nawyki/slowa: plakietki, wartosc w data-wartosc
      oceny      - rzad przyciskow oceny (karta), wartosc w data-wartosc
  */

  /** Pole daty, godziny albo liczby. */
  function utworzInput(w, kolumna) {
    const input = document.createElement('input');
    input.type = { data: 'date', godzina: 'time', liczba: 'number' }[kolumna.typ];
    if (kolumna.min !== undefined) input.min = kolumna.min;
    if (kolumna.max !== undefined) input.max = kolumna.max;
    if (kolumna.krok !== undefined) input.step = kolumna.krok;
    // Klawiatura z przecinkiem/kropka na telefonie (godziny snu bywaja polowkowe).
    if (kolumna.typ === 'liczba') input.inputMode = 'decimal';
    input.value = w[kolumna.pole] ?? '';
    input.addEventListener('change', () => zapiszPole(w.id, kolumna.pole, input.value));
    return input;
  }

  /**
   * Opcje oceny: { wartosc, emoji, opis } rosnaco. Wspolne dla listy rozwijanej
   * w tabeli i rzedu przyciskow na karcie - opisy przychodza z /api/slowniki
   * (config/mapowanie-ocen.js). Zapasowo gole liczby z zakresu kolumny.
   */
  function opcjeOceny(kolumna) {
    const opisy = (slowniki.oceny && slowniki.oceny[kolumna.pole]) || null;
    if (opisy) return [...opisy].sort((a, b) => a.wartosc - b.wartosc);
    const liczby = [];
    for (let i = kolumna.min; i <= kolumna.max; i++) liczby.push({ wartosc: i, emoji: '', opis: '' });
    return liczby;
  }

  /** Komorka tekstowa (contenteditable). Zapis przy opuszczeniu pola. */
  function komorkaTekst(w, kolumna) {
    const td = document.createElement('td');
    td.className = kolumna.klasa;
    td.dataset.pole = kolumna.pole;
    td.dataset.rodzaj = 'tekst';
    td.contentEditable = 'true';
    // textContent, nie innerHTML - tresc od uzytkownika nigdy nie jest HTML-em.
    td.textContent = w[kolumna.pole] ?? '';

    td.addEventListener('blur', () => {
      const nowa = td.textContent.trim();
      const rekord = wpisy.get(w.id);
      if (!rekord) return;
      if (nowa === (rekord[kolumna.pole] ?? '')) return;
      zapiszPole(w.id, kolumna.pole, nowa);
    });

    td.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        td.blur();
      }
      if (e.key === 'Escape') {
        const rekord = wpisy.get(w.id);
        td.textContent = rekord ? rekord[kolumna.pole] ?? '' : '';
        td.blur();
      }
    });

    return td;
  }

  /** Komorka z kontrolka (data / godzina / liczba). */
  function komorkaInput(w, kolumna) {
    const td = document.createElement('td');
    td.className = kolumna.klasa;
    td.dataset.pole = kolumna.pole;
    td.dataset.rodzaj = 'kontrolka';
    td.appendChild(utworzInput(w, kolumna));
    return td;
  }

  /**
   * Komorka z ocena - lista rozwijana z plakietka "liczba emoji opis".
   *
   * ZAPISYWANA WARTOSC TO NADAL SAMA LICZBA. Emoji i opis sa wylacznie etykieta
   * opcji; kolumny w bazie zostaja INTEGER-ami, wiec statystyki i sortowanie
   * dzialaja bez zmian.
   *
   * Przy Spokoju opis slowny jest szczegolnie potrzebny, bo jako jedyna ocena
   * zaczyna sie od 0, a nie od 1 - sama cyfra nie mowi, gdzie jest dno skali.
   */
  function komorkaOcena(w, kolumna) {
    const td = document.createElement('td');
    td.className = kolumna.klasa;
    td.dataset.pole = kolumna.pole;
    td.dataset.rodzaj = 'kontrolka';

    const select = document.createElement('select');
    select.className = 'plakietka';
    select.appendChild(new Option('', '')); // brak oceny jest dozwolony, nie wymuszamy wyboru

    // Lista rozwijana zostaje w dotychczasowej kolejnosci (od najlepszej), stad reverse.
    for (const o of [...opcjeOceny(kolumna)].reverse()) {
      select.appendChild(new Option(o.opis ? `${o.wartosc} ${o.emoji} ${o.opis}` : String(o.wartosc), o.wartosc));
    }

    // ?? zamiast || - ocena 0 (stres "bardzo wysoki") jest w JS falszywa.
    const wartosc = w[kolumna.pole] ?? '';

    // Wartosc spoza mapowania (np. po recznej zmianie w bazie) dopisujemy,
    // zeby edycja innej kolumny nie podmienila jej po cichu.
    if (wartosc !== '' && !select.querySelector(`option[value="${wartosc}"]`)) {
      select.appendChild(new Option(`${wartosc} (spoza skali)`, wartosc));
    }

    select.value = wartosc;
    select.addEventListener('change', () => zapiszPole(w.id, kolumna.pole, select.value));

    td.appendChild(select);
    return td;
  }

  /**
   * Komorka pola WIELOKROTNEGO WYBORU - klikniecie otwiera panel.
   *
   * Celowo NIE jest to pole tekstowe: lista jest edytowalna ze slownika, a reczne
   * wpisywanie nazw rozjezdzaloby sie z nim przy pierwszej literowce. Dokladnie
   * to sie dzialo z polem "trzy slowa", zanim dostalo slownik.
   */
  function komorkaWyboru(w, kolumna) {
    const opcje = POLA_WYBORU[kolumna.pole];

    const td = document.createElement('td');
    td.className = kolumna.klasa + ' komorka-wyboru';
    td.dataset.pole = kolumna.pole;
    td.dataset.rodzaj = 'wybor';
    td.tabIndex = 0; // dostepna z klawiatury
    td.title = opcje.podpowiedzKomorki;
    ustawTrescKomorkiWyboru(td, w[kolumna.pole] ?? '', kolumna.pole);

    const otworz = () => otworzPanelWyboru(td);
    td.addEventListener('click', otworz);
    td.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        otworz();
      }
    });

    return td;
  }

  /*
    Zawartosc komorki wyboru. Dla slow rysujemy kolorowe plakietki, dla nawykow
    zwykly tekst.

    UWAGA: emoji NIE MOZE trafic do zapisywanej wartosci. Plakietki zawieraja emoji,
    wiec textContent komorki to "🎨 Creative, …" - odczyt stamtad zapisalby emoji
    z powrotem do bazy i cofnal migracje 10. Pilnuje tego asercja w test/smoke.js.
  */
  function ustawTrescKomorkiWyboru(td, wartosc, pole) {
    /*
      SUROWA WARTOSC TRZYMAMY W data-wartosc, nie w textContent.
      Kazdy odczyt biezacej wartosci idzie przez ten atrybut.
    */
    td.dataset.wartosc = wartosc;

    const nazwy = tokenyNawykow(wartosc);
    if (nazwy.length === 0 || !POLA_WYBORU[pole]) {
      td.textContent = wartosc;
      return;
    }

    /*
      Miedzy plakietkami NIE MA przecinka - kolorowe pigulki rozdzielaja sie same,
      a przecinek dokladal szumu. Odstep robi CSS (gap na .komorka-wyboru).

      Przecinek pozostaje wylacznie w danych: surowa wartosc "A, B, C" siedzi
      w data-wartosc i to ona idzie do bazy.
    */
    td.replaceChildren(...nazwy.map((nazwa) => etykietaWartosci(pole, nazwa)));
  }

  function komorkaUsun(w) {
    const td = document.createElement('td');
    td.className = 'kol-akcje';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'usun';
    btn.textContent = '×';
    btn.title = 'Delete entry';
    btn.addEventListener('click', () => usunWpis(w.id));

    td.appendChild(btn);
    return td;
  }

  function komorkaDla(w, kolumna) {
    switch (kolumna.typ) {
      case 'data':
      case 'godzina':
      case 'liczba':
        return komorkaInput(w, kolumna);
      case 'ocena':
        return komorkaOcena(w, kolumna);
      case 'wybor':
        return komorkaWyboru(w, kolumna);
      default:
        return komorkaTekst(w, kolumna);
    }
  }

  /**
   * Wpisuje wartosc z danych do pojemnika pola - w tabeli i na karcie.
   *
   * Pola, w ktorym ktos wlasnie pisze, nie ruszamy (pomin = true): odpowiedz
   * serwera na zapis INNEGO pola nie moze nadpisac tekstu w trakcie wpisywania.
   * Przyciski (oceny, plakietki) aktualizujemy zawsze - fokus zostaje na nich
   * po dotknieciu, a stan "wcisniety" musi odpowiadac danym.
   */
  function ustawWartoscPola(pojemnik, wartosc, pomin = true) {
    const pole = pojemnik.dataset.pole;
    const aktywny = document.activeElement;

    switch (pojemnik.dataset.rodzaj) {
      case 'wybor':
        if (pojemnik.classList.contains('komorka-wyboru')) ustawTrescKomorkiWyboru(pojemnik, wartosc, pole);
        else ustawPlakietkiKarty(pojemnik, wartosc);
        return;
      case 'oceny':
        ustawPrzyciskiOceny(pojemnik, wartosc);
        return;
      case 'tekst':
        if (pomin && pojemnik === aktywny) return;
        pojemnik.textContent = wartosc;
        return;
      default: {
        const kontrolka = pojemnik.querySelector('select, input, textarea');
        if (!kontrolka || (pomin && kontrolka === aktywny)) return;
        kontrolka.value = wartosc;
      }
    }
  }

  // ==========================================================================
  // Karta dnia (telefon)
  // ==========================================================================

  /*
    Jeden wpis od gory do dolu: najczesciej wypelniane pola od razu, reszta pod
    "More fields". Pola i ich kolejnosc z polaDziennika.ukladKarty() - ta sama
    lista co kolumny tabeli. Na komputerze karta jest ukryta (CSS).
  */
  const elKarta = document.getElementById('karta-dnia');
  const elKartaTytul = document.getElementById('karta-tytul');
  const elKartaTresc = document.getElementById('karta-tresc');
  const elKartaPoprzedni = document.getElementById('karta-poprzedni');
  const elKartaNastepny = document.getElementById('karta-nastepny');

  // Dzien pokazywany na karcie ('YYYY-MM-DD') i id pokazanego wpisu (null = brak wpisu).
  let kartaData = null;
  let kartaId = null;

  /** "Today", "Yesterday" albo "Mon 10 Dec". Data jako poludnie, zeby strefa czasu nie przesunela dnia. */
  function opisDnia(data) {
    if (data === dzisiajSerwera) return 'Today';
    if (dzisiajSerwera && data === filtrDat.dataPlusDni(dzisiajSerwera, -1)) return 'Yesterday';
    return new Date(data + 'T12:00:00').toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: data.slice(0, 4) === String(dzisiajSerwera || '').slice(0, 4) ? undefined : 'numeric',
    });
  }

  /** Rzad przyciskow oceny: dotkniecie wybiera, ponowne dotkniecie wybranej czysci. */
  function przyciskiOceny(w, kolumna) {
    const rzad = document.createElement('div');
    rzad.className = 'oceny-przyciski';
    rzad.setAttribute('role', 'group');
    rzad.setAttribute('aria-label', kolumna.etykieta);

    for (const o of opcjeOceny(kolumna)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.wartosc = o.wartosc;
      btn.title = o.opis ? `${o.wartosc} — ${o.opis}` : String(o.wartosc);
      btn.setAttribute('aria-label', btn.title);
      const emoji = document.createElement('span');
      emoji.className = 'ocena-emoji';
      emoji.textContent = o.emoji || o.wartosc;
      const liczba = document.createElement('span');
      liczba.className = 'ocena-liczba';
      liczba.textContent = o.wartosc;
      btn.append(emoji, liczba);

      btn.addEventListener('click', () => {
        const pojemnik = btn.closest('[data-pole]');
        const nowa = pojemnik.dataset.wartosc === String(o.wartosc) ? '' : String(o.wartosc);
        // Od razu pokazujemy wybor; blad zapisu cofnie go przez ustawWartoscPola.
        ustawPrzyciskiOceny(pojemnik, nowa);
        zapiszPole(w.id, kolumna.pole, nowa);
      });
      rzad.appendChild(btn);
    }
    return rzad;
  }

  function ustawPrzyciskiOceny(pojemnik, wartosc) {
    const tekst = String(wartosc ?? '');
    pojemnik.dataset.wartosc = tekst;
    for (const btn of pojemnik.querySelectorAll('.oceny-przyciski button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.wartosc === tekst));
    }
    // Opis wybranej oceny pod przyciskami - sama emotka nie mowi, gdzie jest skala.
    const opis = pojemnik.querySelector('.opis-oceny');
    if (opis) {
      const kolumna = KOLUMNY.find((k) => k.pole === pojemnik.dataset.pole);
      const o = opcjeOceny(kolumna).find((x) => String(x.wartosc) === tekst);
      opis.textContent = tekst === '' ? 'not set' : o && o.opis ? `${o.wartosc} · ${o.opis}` : tekst;
    }
  }

  /** Plakietki pola wyboru na karcie: caly slownik plus nazwy spoza niego obecne we wpisie. */
  function ustawPlakietkiKarty(pojemnik, wartosc) {
    const pole = pojemnik.dataset.pole;
    pojemnik.dataset.wartosc = wartosc;
    const obecne = tokenyNawykow(wartosc);
    const wSlowniku = new Set(slownikiWyboru[pole].map((n) => n.nazwa));
    const nazwy = [...slownikiWyboru[pole].map((n) => n.nazwa), ...obecne.filter((n) => !wSlowniku.has(n))];

    const lista = pojemnik.querySelector('.plakietki-wyboru');

    /*
      Ta sama lista nazw (zwykle: dotkniecie plakietki) - zmieniamy tylko stan
      "wcisniety". Przebudowa przyciskow przy kazdym dotknieciu gubilaby fokus,
      a dotkniecie trafiajace w chwili przebudowy w przycisk juz usuniety - przepadaloby.
    */
    const istniejace = [...lista.children];
    if (istniejace.length === nazwy.length && istniejace.every((btn, i) => btn.dataset.nazwa === nazwy[i])) {
      for (const btn of istniejace) btn.setAttribute('aria-pressed', String(obecne.includes(btn.dataset.nazwa)));
      return;
    }

    lista.replaceChildren(
      ...nazwy.map((nazwa) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'plakietka-wyboru';
        btn.dataset.nazwa = nazwa;
        btn.setAttribute('aria-pressed', String(obecne.includes(nazwa)));
        btn.appendChild(etykietaWartosci(pole, nazwa));
        if (!wSlowniku.has(nazwa)) btn.title = 'Not on the list any more — tap to remove it from this entry';
        btn.addEventListener('click', () => {
          const teraz = tokenyNawykow(pojemnik.dataset.wartosc);
          const nowe = polaDziennika.przelacz(teraz, nazwa, !teraz.includes(nazwa));
          // Wartosc ustawiamy od razu, zeby kilka szybkich dotkniec liczylo sie
          // od siebie nawzajem, a nie od stanu sprzed odpowiedzi serwera.
          ustawPlakietkiKarty(pojemnik, nowe.join(', '));
          zapiszPole(Number(pojemnik.closest('[data-id]').dataset.id), pole, nowe.join(', '));
        });
        return btn;
      })
    );
  }

  /** Pole karty: podpis + kontrolka. Pojemnik ma data-pole i data-rodzaj jak komorka tabeli. */
  function poleKarty(w, kolumna) {
    const pojemnik = document.createElement('div');
    pojemnik.className = 'pole-karty';
    pojemnik.dataset.pole = kolumna.pole;

    const podpis = document.createElement('span');
    podpis.className = 'etykieta-pola';
    podpis.textContent = kolumna.etykieta;
    pojemnik.appendChild(podpis);

    if (kolumna.typ === 'ocena') {
      pojemnik.dataset.rodzaj = 'oceny';
      const opis = document.createElement('span');
      opis.className = 'opis-oceny';
      podpis.append(' ', opis);
      pojemnik.appendChild(przyciskiOceny(w, kolumna));
      ustawPrzyciskiOceny(pojemnik, w[kolumna.pole] ?? '');
      return pojemnik;
    }

    if (kolumna.typ === 'wybor') {
      pojemnik.dataset.rodzaj = 'wybor';
      const lista = document.createElement('div');
      lista.className = 'plakietki-wyboru';
      // Edycja slownika (dodanie, zmiana nazwy, usuniecie) - ten sam panel co w tabeli.
      const edytuj = document.createElement('button');
      edytuj.type = 'button';
      edytuj.className = 'otworz-liste';
      edytuj.textContent = 'Edit list…';
      edytuj.addEventListener('click', () => otworzPanelWyboru(pojemnik));
      pojemnik.append(lista, edytuj);
      ustawPlakietkiKarty(pojemnik, w[kolumna.pole] ?? '');
      return pojemnik;
    }

    pojemnik.dataset.rodzaj = 'kontrolka';
    const etykieta = document.createElement('label');
    // Podpis klikalny: dotkniecie przenosi do pola (label obejmuje kontrolke).
    pojemnik.replaceChildren(etykieta);
    etykieta.appendChild(podpis);

    if (kolumna.typ === 'tekst') {
      const pole = document.createElement('textarea');
      pole.rows = 2;
      pole.value = w[kolumna.pole] ?? '';
      // Jak w tabeli: Enter konczy edycje (wartosci nie maja lamania linii), Escape cofa.
      pole.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          pole.blur();
        }
        if (e.key === 'Escape') {
          const rekord = wpisy.get(w.id);
          pole.value = rekord ? rekord[kolumna.pole] ?? '' : '';
          pole.blur();
        }
      });
      pole.addEventListener('change', () => {
        const nowa = pole.value.trim();
        const rekord = wpisy.get(w.id);
        if (!rekord || nowa === (rekord[kolumna.pole] ?? '')) return;
        zapiszPole(w.id, kolumna.pole, nowa);
      });
      etykieta.appendChild(pole);
    } else {
      etykieta.appendChild(utworzInput(w, kolumna));
    }
    return pojemnik;
  }

  function przyciskUtworzenia(data) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'przycisk-glowny';
    btn.textContent = data === dzisiajSerwera ? "+ Start today's entry" : '+ Create an entry for this day';
    btn.addEventListener('click', () => utworzWpisDnia(data));
    return btn;
  }

  /** Przebudowa karty od zera - po zmianie dnia, dodaniu albo usunieciu wpisu. */
  function renderujKarte() {
    if (!elKarta || !kartaData) return;

    elKartaTytul.textContent = opisDnia(kartaData);
    elKartaTytul.title = kartaData;
    // W przyszlosc nie ma po co isc - dziennik opisuje przeszlosc.
    elKartaNastepny.disabled = Boolean(dzisiajSerwera) && kartaData >= dzisiajSerwera;

    const { wpis, inne } = polaDziennika.wpisDnia([...wpisy.values()], kartaData);
    kartaId = wpis ? wpis.id : null;
    elKarta.toggleAttribute('data-brak-wpisu', !wpis);

    if (!wpis) {
      const brak = document.createElement('p');
      brak.className = 'brak-danych';
      brak.textContent = 'No entry for this day yet.';
      elKartaTresc.replaceChildren(brak, przyciskUtworzenia(kartaData));
      return;
    }

    const wpisEl = document.createElement('div');
    wpisEl.className = 'wpis-karty';
    wpisEl.dataset.id = wpis.id;

    if (inne.length > 0) {
      const uwaga = document.createElement('p');
      uwaga.className = 'uwaga-karty';
      uwaga.textContent =
        `This day has more than one entry. Shown: #${wpis.id} (the newest). ` +
        `Others: ${inne.map((id) => '#' + id).join(', ')} — see the table below.`;
      wpisEl.appendChild(uwaga);
    }

    for (const { sekcja, kolumny } of polaDziennika.ukladKarty()) {
      const pola = kolumny.map((k) => poleKarty(wpis, k));
      if (sekcja === 'podstawowe') {
        wpisEl.append(...pola);
        continue;
      }
      const wiecej = document.createElement('details');
      wiecej.className = 'wiecej-pol';
      const naglowek = document.createElement('summary');
      wiecej.append(naglowek, ...pola);
      wpisEl.appendChild(wiecej);
    }

    elKartaTresc.replaceChildren(wpisEl);
    odswiezLicznikWiecej();
  }

  /*
    "More fields · 3 of 10 filled" - zwiniete pola nie moga udawac, ze sa puste.
    Data sie nie liczy: jest zawsze wypelniona i widac ja w naglowku karty.
  */
  function odswiezLicznikWiecej() {
    const naglowek = elKartaTresc.querySelector('.wiecej-pol > summary');
    const w = kartaId !== null ? wpisy.get(kartaId) : null;
    if (!naglowek || !w) return;
    const kolumny = polaDziennika
      .ukladKarty()
      .find((s) => s.sekcja === 'wiecej')
      .kolumny.filter((k) => k.pole !== 'data');
    const ile = kolumny.filter((k) => String(w[k.pole] ?? '').trim() !== '').length;
    naglowek.textContent = `More fields · ${ile} of ${kolumny.length} filled`;
  }

  /** Synchronizacja karty z danymi bez przebudowy (fokus i wpisywany tekst zostaja). */
  function zaktualizujKarte() {
    if (!elKarta || !kartaData) return;
    const w = kartaId !== null ? wpisy.get(kartaId) : null;

    // Wpis zmienil dzien (edycja daty) - karta idzie za nim: nowy naglowek, strzalki, uwagi.
    if (w && w.data !== kartaData) {
      kartaData = w.data;
      renderujKarte();
      return;
    }
    // Wpis zniknal albo na ten dzien pojawil sie nowszy - tez przebudowa.
    const { wpis } = polaDziennika.wpisDnia([...wpisy.values()], kartaData);
    if (!w || !wpis || wpis.id !== kartaId) {
      renderujKarte();
      return;
    }

    for (const pojemnik of elKartaTresc.querySelectorAll('[data-pole]')) {
      ustawWartoscPola(pojemnik, w[pojemnik.dataset.pole] ?? '');
    }
    elKartaTytul.textContent = opisDnia(kartaData);
    odswiezLicznikWiecej();
  }

  function przejdzDoDnia(data) {
    kartaData = data;
    renderujKarte();
  }

  /*
    Nowy wpis z karty. Serwer nadaje nowemu wpisowi dzisiejsza date (POST bez
    parametrow), wiec dla innego dnia od razu poprawiamy date PATCH-em - te same
    dwa wywolania API, ktorych uzywa tabela (dodanie, edycja daty).
  */
  async function utworzWpisDnia(data) {
    try {
      let nowy = await api.post('/api/dziennik');
      wpisy.set(nowy.id, nowy);
      if (nowy.data !== data) {
        nowy = await api.patch(`/api/dziennik/${nowy.id}`, { data });
        wpisy.set(nowy.id, nowy);
      }
      kartaData = data;
      renderuj();
      renderujKarte();
      pokazStatus('entry created', 'ok');
    } catch (e) {
      pokazStatus(e.message, 'blad');
      // Gdyby udal sie tylko POST, wpis z dzisiejsza data jest juz w bazie - pokazujemy go.
      renderuj();
      renderujKarte();
    }
  }

  // ==========================================================================
  // Renderowanie
  // ==========================================================================

  /*
    Licznik "4/6" - ile z szesciu pol refleksyjnych ma tresc.
    Informacyjny, tylko do odczytu; te same pola licza sie do XP na stronie Postać.
    Liste pol bierzemy z reguly-statystyk.js, zeby nie definiowac jej tu drugi raz.
  */
  function komorkaRefleksji(w) {
    const td = document.createElement('td');
    td.className = 'kol-refleksje';
    td.dataset.wyliczane = 'refleksje';

    const pola = regulyStatystyk.POLA_REFLEKSYJNE;
    const ile = pola.filter((p) => regulyStatystyk.wypelnione(w[p])).length;

    td.textContent = `${ile}/${pola.length}`;
    td.title = `Reflective fields filled: ${ile} of ${pola.length}`;
    return td;
  }

  function zbudujWiersz(w) {
    const tr = document.createElement('tr');
    tr.dataset.id = w.id;

    tr.appendChild(komorkaId(w));
    for (const kolumna of KOLUMNY) {
      tr.appendChild(komorkaDla(w, kolumna));
      /*
        Licznik refleksji stoi w naglowkach TUZ ZA ostatnim polem refleksyjnym,
        a nie na koncu wiersza. Wstawiony w zlym miejscu nie psuje liczby komorek
        (bo nadal jest ich tyle samo), tylko przesuwa o jedno wszystko za soba -
        dlatego blad byl niewidoczny dla kontroli liczacej kolumny.
        Zgodnosc kolejnosci z naglowkami pilnuje asercja w test/smoke.js.
      */
      if (kolumna.pole === POLE_PRZED_REFLEKSJAMI) tr.appendChild(komorkaRefleksji(w));
    }
    tr.appendChild(komorkaUsun(w));

    return tr;
  }

  // Zapamietanie i odtworzenie fokusu wokol przebudowy tabeli - inaczej Tab
  // miedzy komorkami gubilby sie, gdy w tle przyjdzie odpowiedz serwera.
  function zapamietajFokus() {
    const el = document.activeElement;
    if (!el || !elWiersze.contains(el)) return null;
    const tr = el.closest('tr');
    const td = el.closest('td');
    if (!tr || !td || !td.dataset.pole) return null;
    return { id: tr.dataset.id, pole: td.dataset.pole };
  }

  function odtworzFokus(zapamietany) {
    if (!zapamietany) return;
    const td = elWiersze.querySelector(
      `tr[data-id="${zapamietany.id}"] [data-pole="${zapamietany.pole}"]`
    );
    if (!td) return;
    (td.querySelector('select, input') || td).focus();
  }

  /*
    Potok wyswietlania: najpierw odsiew, potem porzadkowanie.
    Eksport CSV CELOWO go nie uzywa - wola posortowane() bez argumentu, czyli
    na calym zbiorze, zeby filtry nie okrajaly eksportowanego pliku.
  */
  function doWyswietlenia() {
    return posortowane(filtrowane());
  }

  function renderuj() {
    przebudowaCzeka = false;
    const fokus = zapamietajFokus();
    const wszystkie = doWyswietlenia();
    elWiersze.replaceChildren(...wszystkie.slice(0, limitWidoku).map(zbudujWiersz));
    odtworzFokus(fokus);
    odswiezNaglowki();
    odswiezDuplikatyDat();
    odswiezPodsumowanie();
    odswiezDoladowanie(wszystkie.length);
  }

  /** Przycisk pod tabela. Znika, gdy widac juz komplet tego, co przepuscily filtry. */
  function odswiezDoladowanie(ilePasuje) {
    const pozostalo = ilePasuje - limitWidoku;
    elDoladowanie.hidden = pozostalo <= 0;
    if (elDoladowanie.hidden) return;

    const porcja = Math.min(PORCJA_WIDOKU, pozostalo);
    elDoladuj.textContent = `Load ${porcja} more (showing ${limitWidoku} of ${ilePasuje})`;
  }

  function doladuj() {
    limitWidoku += PORCJA_WIDOKU;
    renderuj();
  }

  /** Powrot do pierwszej porcji - po kazdej zmianie filtrow i porzadku. */
  function odLiczOdNowa() {
    limitWidoku = PORCJA_WIDOKU;
  }

  /*
    MIEKKIE ostrzezenie o duplikacie daty.

    Kolumna `data` nie ma w bazie ograniczenia UNIQUE i to jest zamierzone -
    jeden dzien moze miec wiecej niz jeden wpis. Dlatego to UWAGA, a nie blad:
    zapis przechodzi normalnie, zmienia sie wylacznie wyglad komorki.

    Sprawdzamy WYLACZNIE lokalna kopie danych (`wpisy`) - zadnego zapytania do serwera.

    Przebiegamy po WSZYSTKICH wierszach, a nie tylko po edytowanym. Wymog
    "znika, gdy duplikat przestaje istniec" tego wymaga: gdy wpis A odsunie sie
    od daty wpisu B, to wlasnie B przestaje byc duplikatem. Sprawdzenie samego A
    zostawiloby przy B ostrzezenie na zawsze.
  */
  function odswiezDuplikatyDat() {
    // data -> lista id wszystkich wpisow z ta data (takze tych ukrytych przez filtry,
    // bo duplikat jest duplikatem niezaleznie od tego, co akurat widac na ekranie).
    const wgDaty = new Map();
    for (const w of wpisy.values()) {
      if (!w.data) continue;
      if (!wgDaty.has(w.data)) wgDaty.set(w.data, []);
      wgDaty.get(w.data).push(w.id);
    }

    for (const tr of elWiersze.children) {
      const td = tr.querySelector('[data-pole="data"]');
      if (!td) continue;

      const id = Number(tr.dataset.id);
      const w = wpisy.get(id);
      const inne = w && w.data ? (wgDaty.get(w.data) || []).filter((x) => x !== id) : [];

      td.classList.toggle('duplikat-daty', inne.length > 0);

      if (inne.length > 0) {
        const ktore = inne.length === 1 ? `id ${inne[0]}` : `id: ${inne.join(', ')}`;
        td.title = `Note: another entry already has this date (${ktore}). That is allowed — the save succeeded.`;
      } else {
        td.removeAttribute('title');
      }
    }
  }

  /**
   * Czy zawartosc tabeli rozni sie od tej, ktora powinna byc?
   * Wychwytuje nie tylko zmiane kolejnosci, ale i wypadniecie wiersza z filtra
   * (np. po edycji daty poza wybrany zakres) - listy maja wtedy rozne dlugosci.
   */
  function kolejnoscSieZmienila() {
    // Tylko tyle, ile tabela pokazuje. Porownanie z CALA lista przebudowywalo tabele po
    // kazdym zapisie, gdy wpisow bylo wiecej niz `limitWidoku`, i gubilo pisany wlasnie tekst.
    const oczekiwana = doWyswietlenia().slice(0, limitWidoku).map((w) => w.id);
    const obecna = [...elWiersze.children].map((tr) => Number(tr.dataset.id));
    return oczekiwana.length !== obecna.length || oczekiwana.some((id, i) => id !== obecna[i]);
  }

  /*
    PRZEBUDOWA PO ZAPISIE CZEKA, GDY KTOS PISZE W TABELI.

    renderuj() wyrzuca z dokumentu wszystkie wiersze, a litery, ktorych nie ma jeszcze
    w bazie, znikaja razem ze stara komorka. Odpowiedz na zapis przychodzi po sieci,
    wiec spoza domu potrafi trafic w srodek slowa pisanego juz w nastepnym polu.
    Zalegla przebudowa rusza przy nastepnym zapisie albo po wyjsciu z tabeli.
  */
  let przebudowaCzeka = false;
  let zapisyWToku = 0;

  function piszeWTabeli() {
    const el = document.activeElement;
    return Boolean(el) && elWiersze.contains(el) && el.isContentEditable;
  }

  /** Przebudowuje tabele, jesli kolejnosc sie zmienila i wolno. Zwraca, czy to zrobila. */
  function przebudujPoZapisie() {
    przebudowaCzeka = kolejnoscSieZmienila();
    if (!przebudowaCzeka || piszeWTabeli()) return false;
    renderuj();
    return true;
  }

  // setTimeout, bo w chwili `focusout` nastepne pole nie ma jeszcze fokusu.
  // Zapis w toku sam sprawdzi kolejnosc po odpowiedzi - wczesniej tabela pokazalaby stary tekst.
  elWiersze.addEventListener('focusout', () => {
    if (!przebudowaCzeka) return;
    setTimeout(() => {
      const wTabeli = elWiersze.contains(document.activeElement);
      if (przebudowaCzeka && zapisyWToku === 0 && !wTabeli) przebudujPoZapisie();
    });
  });

  /** Synchronizuje wiersz z lokalna kopia danych, bez przebudowy tabeli. */
  function zaktualizujWiersz(tr) {
    const w = wpisy.get(Number(tr.dataset.id));
    if (!w) return;

    for (const td of tr.querySelectorAll('[data-pole]')) {
      ustawWartoscPola(td, w[td.dataset.pole] ?? '');
    }

    // Licznik refleksji zalezy od tresci pol, wiec musi sie przeliczyc po zapisie.
    const tdRefleksje = tr.querySelector('[data-wyliczane="refleksje"]');
    if (tdRefleksje) tdRefleksje.replaceWith(komorkaRefleksji(w));
  }

  /** Po nieudanym zapisie: pole wraca do wartosci z danych - w tabeli i na karcie. */
  function przywrocPole(id, pole) {
    const w = wpisy.get(id);
    if (!w) return;
    for (const pojemnik of document.querySelectorAll(`[data-id="${id}"] [data-pole="${pole}"]`)) {
      ustawWartoscPola(pojemnik, w[pole] ?? '', false);
    }
  }

  /** Czerwone oznaczenie nieudanego zapisu - na wierszu i na karcie tego wpisu. */
  function oznaczBladZapisu(id, blad) {
    for (const el of document.querySelectorAll(`#wiersze tr[data-id="${id}"], .wpis-karty[data-id="${id}"]`)) {
      el.classList.toggle('blad-zapisu', blad);
    }
  }

  // ==========================================================================
  // Operacje na danych
  // ==========================================================================

  /*
    JEDYNA DROGA ZAPISU POLA - dla tabeli i karty.

    Zapisy ida PO KOLEI (kolejka). Kilka szybkich dotkniec plakietek albo ocen
    wysyla kilka PATCH-y; gdyby odpowiedzi wrocily w innej kolejnosci, starsza
    nadpisalaby nowsza w lokalnej kopii i na ekranie.
  */
  let kolejkaZapisow = Promise.resolve();

  function zapiszPole(id, pole, wartosc) {
    zapisyWToku++;
    kolejkaZapisow = kolejkaZapisow.then(() => wykonajZapis(id, pole, wartosc));
    return kolejkaZapisow;
  }

  async function wykonajZapis(id, pole, wartosc) {
    try {
      const zaktualizowany = await api.patch(`/api/dziennik/${id}`, { [pole]: wartosc });
      wpisy.set(id, zaktualizowany);
      oznaczBladZapisu(id, false);

      if (!przebudujPoZapisie()) {
        const tr = elWiersze.querySelector(`tr[data-id="${id}"]`);
        if (tr) zaktualizujWiersz(tr);
        // Sciezka bez przebudowy tabeli - to, co renderuj() odswieza samo, trzeba przeliczyc osobno.
        // Karta dnia edytuje tez wpisy spoza widocznych wierszy, wiec liczby pod tabela moga sie zmienic.
        odswiezDuplikatyDat();
        odswiezPodsumowanie();
        odswiezDoladowanie(doWyswietlenia().length);
      }
      zaktualizujKarte();

      pokazStatus('saved', 'ok');
    } catch (e) {
      oznaczBladZapisu(id, true);
      przywrocPole(id, pole);
      pokazStatus(e.message, 'blad');
    } finally {
      zapisyWToku--;
    }
  }

  async function dodajWpis() {
    try {
      // Date dzisiejsza nadaje serwer - patrz routes/dziennik.js.
      const nowy = await api.post('/api/dziennik');
      wpisy.set(nowy.id, nowy);
      renderuj();

      // Na telefonie nowy wpis wypelnia sie na karcie, a nie w szerokiej tabeli.
      if (naTelefonie()) {
        przejdzDoDnia(nowy.data);
        elKarta.scrollIntoView({ block: 'start' });
        return;
      }
      zaktualizujKarte();

      const tr = elWiersze.querySelector(`tr[data-id="${nowy.id}"]`);
      if (tr) {
        tr.scrollIntoView({ block: 'nearest' });
        tr.querySelector('[data-pole="pobudka"] input').focus();
      }
    } catch (e) {
      pokazStatus(e.message, 'blad');
    }
  }

  async function usunWpis(id) {
    const w = wpisy.get(id);
    const etykieta = w && w.data ? `from ${w.data}` : `#${id}`;
    const tak = await okna.potwierdz({
      tytul: 'Delete entry?',
      tresc: `Entry ${etykieta} will be deleted. This cannot be undone.`,
      tak: 'Delete',
      niebezpieczne: true,
    });
    if (!tak) return;

    try {
      await api.usun(`/api/dziennik/${id}`);
      wpisy.delete(id);
      renderuj();
      renderujKarte();
      pokazStatus('deleted', 'ok');
    } catch (e) {
      pokazStatus(e.message, 'blad');
    }
  }

  // ==========================================================================
  // Eksport CSV
  // ==========================================================================

  function eksportujCsv() {
    const wszystkie = posortowane();
    if (wszystkie.length === 0) {
      pokazStatus('Nothing to export.', 'blad');
      return;
    }

    const naglowki = KOLUMNY.map((k) => k.pole);
    const wiersze = wszystkie.map((w) => KOLUMNY.map((k) => w[k.pole]));

    // Data w nazwie pliku wg zegara przegladarki - tak samo jak przy eksporcie zadan.
    csv.pobierz(`dziennik-eksport-${filtrDat.dzisiajLokalnie()}.csv`, naglowki, wiersze);
    pokazStatus(`exported ${wszystkie.length}`, 'ok');
  }

  // ==========================================================================
  // Interfejs pomocniczy
  // ==========================================================================

  // Komunikat w #status: wspolny dla stron, zob. okna.js.
  function pokazStatus(tekst, typ) {
    okna.komunikat(tekst, typ);
  }

  function odswiezPodsumowanie() {
    const wszystkie = [...wpisy.values()];
    if (wszystkie.length === 0) {
      elPodsumowanie.textContent = 'No entries.';
      return;
    }

    const widoczne = filtrowane(wszystkie);
    const daty = widoczne
      .map((w) => w.data)
      .filter(Boolean)
      .sort();
    const zakres = daty.length > 0 ? ` (from ${daty[0]} to ${daty[daty.length - 1]})` : '';

    elPodsumowanie.textContent =
      `Filters pass ${widoczne.length} of ${wszystkie.length} entries${zakres}`;
  }

  // ==========================================================================
  // Panel wyboru wielokrotnego (nawyki i slowa)
  // ==========================================================================

  /** Rozbija wartosc pola wyboru na pojedyncze nazwy - ta sama zasada co na serwerze. */
  const tokenyNawykow = polaDziennika.tokeny;

  /**
   * Zapisuje nowa liste wartosci dla wpisu, do ktorego nalezy otwarty panel.
   * Panel obsluguje komorke tabeli i pole karty - oba maja data-pole i lezą
   * w elemencie z data-id (wiersz albo karta).
   */
  async function zapiszWartosci(nazwy) {
    if (!komorkaPanelu) return;
    const korzen = komorkaPanelu.closest('.wpis-karty') ? elKartaTresc : elWiersze;
    const id = komorkaPanelu.closest('[data-id]').dataset.id;
    const pole = poleWyboru;
    const wartosc = nazwy.join(', ');

    // Od razu: kolejne zaznaczenie w panelu liczy sie od tej wartosci, nie od starej.
    ustawWartoscPola(komorkaPanelu, wartosc);
    await zapiszPole(Number(id), pole, wartosc);

    /*
      Po zapisie wiersz albo karta mogly zostac przebudowane, a wtedy stara
      referencja wskazuje element wyrzucony z dokumentu. Odnajdujemy pojemnik
      po id wpisu w tym samym widoku i przestawiamy panel na niego.
    */
    komorkaPanelu = korzen.querySelector(`[data-id="${id}"] [data-pole="${pole}"]`) || null;

    if (!komorkaPanelu) zamknijPanelWyboru(); // wiersz wypadl z filtra
    else zbudujListeWyboru();
  }

  /*
    Buduje liste pozycji w panelu.

    KLUCZOWE: pokazujemy nie tylko slownik, ale takze nazwy obecne w TYM wierszu,
    a nieobecne w slowniku - czyli wartosci usuniete oraz historyczne (np. "Untitled").
    Gdyby ich tu nie bylo, zapis skladany z samych zaznaczonych checkboxow
    wykasowalby je po cichu przy pierwszej edycji wiersza.
  */
  function zbudujListeWyboru() {
    if (!komorkaPanelu || !poleWyboru) return;

    const slownik = slownikiWyboru[poleWyboru];
    const obecne = tokenyNawykow(komorkaPanelu.dataset.wartosc ?? komorkaPanelu.textContent);
    const wSlowniku = new Set(slownik.map((n) => n.nazwa));
    const spozaListy = obecne.filter((n) => !wSlowniku.has(n));

    const pozycje = [
      ...slownik.map((n) => ({ ...n, spoza: false })),
      ...spozaListy.map((nazwa) => ({ id: null, nazwa, spoza: true })),
    ];

    elListaWyboru.replaceChildren(
      ...pozycje.map((poz) => zbudujPozycjeWyboru(poz, obecne.includes(poz.nazwa)))
    );
  }

  function zbudujPozycjeWyboru(poz, zaznaczony) {
    const wiersz = document.createElement('div');
    wiersz.className = 'pozycja-wyboru';

    const etykieta = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = zaznaczony;

    checkbox.addEventListener('change', () => {
      const obecne = tokenyNawykow(komorkaPanelu.dataset.wartosc ?? komorkaPanelu.textContent);
      // Kolejnosc nazw we wpisie zostaje, nowa na koncu - ta sama regula co plakietki karty.
      zapiszWartosci(polaDziennika.przelacz(obecne, poz.nazwa, checkbox.checked));
    });

    etykieta.append(checkbox, ' ', etykietaWartosci(poleWyboru, poz.nazwa));
    if (poz.spoza) {
      const znacznik = document.createElement('span');
      znacznik.className = 'spoza-listy';
      znacznik.textContent = ' (not on the list)';
      znacznik.title =
        'This name is in the entry but no longer in the dictionary. Unchecking removes it from the entry.';
      etykieta.appendChild(znacznik);
    }
    wiersz.appendChild(etykieta);

    // Pozycji spoza slownika nie da sie przemianowac ani usunac - nie ma czego.
    if (!poz.spoza) {
      const akcje = document.createElement('span');
      akcje.className = 'akcje-wyboru';

      const zmien = document.createElement('button');
      zmien.type = 'button';
      zmien.textContent = '✏️';
      zmien.title = 'Rename';
      zmien.addEventListener('click', () => zmienNazweWartosci(poz));

      const usun = document.createElement('button');
      usun.type = 'button';
      usun.textContent = '🗑️';
      usun.title = 'Remove from the pick list';
      usun.addEventListener('click', () => usunZeSlownika(poz));

      akcje.append(zmien, usun);
      wiersz.appendChild(akcje);
    }

    return wiersz;
  }

  async function zmienNazweWartosci(poz) {
    const nowa = await okna.zapytaj({
      tytul: 'Rename',
      tresc: `New name for „${poz.nazwa}". Journal entries that use it are updated too.`,
      wartosc: poz.nazwa,
    });
    if (nowa === null || nowa.trim() === '' || nowa.trim() === poz.nazwa) return;

    try {
      const wynik = await api.patch(`${POLA_WYBORU[poleWyboru].endpoint}/${poz.id}`, {
        nazwa: nowa.trim(),
      });
      await przeladujSlownikIWidok(poleWyboru);
      pokazStatus(
        `renamed, entries updated: ${wynik.zaktualizowanychWpisow}`,
        'ok'
      );
    } catch (e) {
      pokazStatus(e.message, 'blad');
    }
  }

  async function usunZeSlownika(poz) {
    const tak = await okna.potwierdz({
      tytul: `Remove „${poz.nazwa}" from the pick list?`,
      tresc:
        'Existing journal entries WILL stay untouched — the name only disappears from the list, ' +
        'so filtering by it will no longer be possible.',
      tak: 'Remove',
      niebezpieczne: true,
    });
    if (!tak) return;

    try {
      await api.usun(`${POLA_WYBORU[poleWyboru].endpoint}/${poz.id}`);
      await przeladujSlownikIWidok(poleWyboru);
      pokazStatus('removed from the pick list', 'ok');
    } catch (e) {
      pokazStatus(e.message, 'blad');
    }
  }

  async function dodajWartosc() {
    const nazwa = elNowaWartosc.value.trim();
    if (nazwa === '' || !poleWyboru) return;

    try {
      await api.post(POLA_WYBORU[poleWyboru].endpoint, { nazwa });
      elNowaWartosc.value = '';
      await przeladujSlownikIWidok(poleWyboru);
      pokazStatus('added to the list', 'ok');
    } catch (e) {
      pokazStatus(e.message, 'blad');
    }
  }

  /** Po kazdej zmianie slownika: pobierz od nowa i odswiez OBA miejsca, ktore go uzywaja. */
  async function przeladujSlownikIWidok(pole) {
    slownikiWyboru[pole] = await api.get(POLA_WYBORU[pole].endpoint);
    zbudujCheckboxyWyboru(pole); // filtr nad tabela
    zbudujListeWyboru(); // otwarty panel
    renderuj(); // komorki moga pokazywac zmieniona nazwe
    zaktualizujKarte(); // plakietki karty to caly slownik - nowa pozycja albo nazwa
  }

  function otworzPanelWyboru(td) {
    // td: komorka tabeli albo pole karty (oba z data-pole i data-wartosc).
    komorkaPanelu = td;
    poleWyboru = td.dataset.pole;

    const opcje = POLA_WYBORU[poleWyboru];
    elTytulWyboru.textContent = opcje.tytul;
    elNowaWartosc.placeholder = opcje.placeholderDodaj;
    elDodajWartosc.textContent = opcje.etykietaDodaj;

    zbudujListeWyboru();
    elPanelWyboru.hidden = false;

    // Pozycjonowanie przy komorce, ze wzgledu na przewijanie strony.
    const r = td.getBoundingClientRect();
    const gora = window.scrollY + r.bottom + 2;
    const lewo = Math.min(
      window.scrollX + r.left,
      window.scrollX + document.documentElement.clientWidth - elPanelWyboru.offsetWidth - 8
    );
    elPanelWyboru.style.top = `${gora}px`;
    elPanelWyboru.style.left = `${Math.max(8, lewo)}px`;
  }

  function zamknijPanelWyboru() {
    elPanelWyboru.hidden = true;
    komorkaPanelu = null;
    poleWyboru = null;
  }

  // ==========================================================================
  // Panel filtrow
  // ==========================================================================

  function zbudujCheckboxyWyboru(pole) {
    /*
      Slownik moze sie zmienic w trakcie pracy (panel wyboru), a w filtrze moga
      byc juz zaznaczone nazwy. Przepisujemy stan zaznaczen, zeby przebudowa listy
      nie kasowala aktywnego filtra. Nazwy usuniete ze slownika znikaja takze
      z filtra - po nich nie da sie juz filtrowac.
    */
    const pojemnik = document.getElementById(POLA_WYBORU[pole].elementFiltra);
    const zaznaczone = new Set(filtry[pole]);
    filtry[pole].clear();

    pojemnik.replaceChildren(
      ...slownikiWyboru[pole].map(({ nazwa }) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = zaznaczone.has(nazwa);
        if (input.checked) filtry[pole].add(nazwa);

        input.addEventListener('change', () => {
          if (input.checked) filtry[pole].add(nazwa);
          else filtry[pole].delete(nazwa);
          zastosujFiltry();
        });

        label.append(input, ' ', etykietaWartosci(pole, nazwa));
        return label;
      })
    );
  }

  /*
    Podpis zwinietego pola filtra. Zwiniete pole nie moze ukrywac aktywnego filtra -
    ta sama zasada co przy Obszarze i Projekcie na stronie zadan.
  */
  function odswiezPodsumowaniaWyboru() {
    for (const [pole, opcje] of Object.entries(POLA_WYBORU)) {
      if (!opcje.elementPodsumowania) continue;
      const el = document.getElementById(opcje.elementPodsumowania);
      if (!el) continue;
      const ile = filtry[pole].size;
      el.textContent = ile === 0 ? `${opcje.nazwaFiltra} — all` : `${opcje.nazwaFiltra} — ${ile}`;
    }
  }

  function zbudujPresety() {
    // Zakres liczy sie od DZISIAJ WEDLUG SERWERA - stad funkcja, a nie wartosc:
    // data moze sie odswiezyc po powrocie do karty nastepnego dnia.
    filtrDat.zbudujPrzyciski(
      elPresety,
      PRESETY_DAT,
      (zakres) => {
        elFiltrOd.value = zakres.od;
        elFiltrDo.value = zakres.do;
        zastosujFiltry();
      },
      () => dzisiajSerwera
    );
  }

  function odswiezPresety() {
    filtrDat.odswiezPrzyciski(elPresety, {
      od: filtry.od,
      do: filtry.do,
      dzisiaj: dzisiajSerwera,
    });
  }

  /** Przepisuje stan kontrolek do obiektu `filtry` i przerysowuje tabele. */
  function zastosujFiltry() {
    filtry.szukaj = elFiltrSzukaj.value.trim().toLocaleLowerCase('pl');
    filtry.od = elFiltrOd.value;
    filtry.do = elFiltrDo.value;
    // Zbior nawykow aktualizuja na biezaco handlery checkboxow.

    const ile = ileAktywnychFiltrow();
    elZnacznikFiltrow.textContent = ile > 0 ? ` — active: ${ile}` : '';

    odswiezPodsumowaniaWyboru();
    odswiezPresety();
    odLiczOdNowa();
    renderuj();
  }

  function wyczyscFiltry() {
    elFiltrSzukaj.value = '';
    elFiltrOd.value = '';
    elFiltrDo.value = '';
    for (const input of elPanelFiltrow.querySelectorAll('input[type="checkbox"]')) {
      input.checked = false;
    }
    for (const pole of Object.keys(POLA_WYBORU)) filtry[pole].clear();
    zastosujFiltry();
  }

  // ==========================================================================
  // Start
  // ==========================================================================

  async function wczytaj() {
    const lista = await api.get('/api/dziennik');
    wpisy.clear();
    for (const w of lista) wpisy.set(w.id, w);
    renderuj();
    renderujKarte();
  }

  async function start() {
    try {
      // Slowniki, oba slowniki wyboru i data serwera musza byc PRZED zbudowaniem
      // tabeli i filtrow: z opisow ocen powstaja plakietki, a ze slownikow checkboxy.
      const [pobraneSlowniki, pobraneNawyki, pobraneSlowa, czas, lista] = await Promise.all([
        api.get('/api/slowniki'),
        api.get('/api/nawyki'),
        api.get('/api/slowa'),
        api.get('/api/czas'),
        api.get('/api/dziennik'),
      ]);
      slowniki = pobraneSlowniki;
      slownikiWyboru.nawyki = pobraneNawyki;
      slownikiWyboru.trzy_slowa = pobraneSlowa;
      dzisiajSerwera = czas.dzisiaj;

      /*
        DOMYSLNE OGRANICZENIE WIDOKU - ostatnie 30 dni.

        Przy 823 wpisach pelna tabela to ~45 000 elementow i ~250 ms na kazde
        przerysowanie, a renderuj() leci przy kazdym nacisnieciu klawisza
        w wyszukiwarce. Samo filtrowanie i sortowanie zajmuja ponizej 1 ms -
        koszt siedzi w budowaniu DOM, wiec pomaga wylacznie mniej wierszy.

        Ograniczenie robi ZWYKLY filtr zakresu dat, ten sam, ktory obsluguja presety:
        pole "od" jest widocznie wypelnione, wiec od razu widac, czemu starszych
        wpisow nie ma, a "Wyczysc filtry" pokazuje wszystko.

        Ustawiamy PRZED zbudowaniem presetow, zeby podswietlily wlasciwy zakres.
      */
      if (lista.length > PROG_OGRANICZENIA_WIDOKU && dzisiajSerwera) {
        elFiltrOd.value = filtrDat.dataPlusDni(dzisiajSerwera, -(DNI_DOMYSLNEGO_WIDOKU - 1));
      }

      for (const pole of Object.keys(POLA_WYBORU)) zbudujCheckboxyWyboru(pole);
      zbudujPresety();
      odswiezPresety();

      wpisy.clear();
      for (const w of lista) wpisy.set(w.id, w);

      /*
        Start idzie przez zastosujFiltry(), a nie prosto przez renderuj().
        Tutaj jest to WARUNEK DZIALANIA domyslnego ograniczenia: filtrowanie czyta
        zakres z obiektu `filtry`, a przepisuje go tam wylacznie zastosujFiltry().
        Samo wypelnienie pola "od" nie odsialoby ani jednego wiersza.
      */
      zastosujFiltry();

      // Karta startuje na dzisiejszym dniu wedlug serwera.
      kartaData = dzisiajSerwera;
      renderujKarte();
    } catch (e) {
      pokazStatus('Could not load data: ' + e.message, 'blad');
    }
  }

  /** Czy obowiazuje uklad telefonu - ten sam prog co blok TELEFON w style.css. */
  function naTelefonie() {
    return window.matchMedia('(max-width: 760px)').matches;
  }

  elDodaj.addEventListener('click', dodajWpis);
  if (elKarta) {
    elKartaPoprzedni.addEventListener('click', () => przejdzDoDnia(filtrDat.dataPlusDni(kartaData, -1)));
    elKartaNastepny.addEventListener('click', () => przejdzDoDnia(filtrDat.dataPlusDni(kartaData, 1)));
  }
  elEksport.addEventListener('click', eksportujCsv);
  elWyczysc.addEventListener('click', wyczyscFiltry);
  elDoladuj.addEventListener('click', doladuj);

  // 'input' zamiast 'change' - lista filtruje sie w trakcie pisania.
  elFiltrSzukaj.addEventListener('input', zastosujFiltry);
  elFiltrOd.addEventListener('change', zastosujFiltry);
  elFiltrDo.addEventListener('change', zastosujFiltry);

  // --- panel wyboru (nawyki i slowa) ---
  elZamknijWybor.addEventListener('click', zamknijPanelWyboru);
  elDodajWartosc.addEventListener('click', dodajWartosc);
  elNowaWartosc.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') dodajWartosc();
  });

  // Klikniecie poza panelem go zamyka. Klikniecie w komorke wyboru obslugujemy
  // osobno (otwiera panel dla innego wiersza), wiec je tu pomijamy. Okno z pytaniem
  // (np. "Remove from the pick list?") lezy poza panelem, ale panelu nie zamyka.
  document.addEventListener('mousedown', (e) => {
    if (elPanelWyboru.hidden || okna.jestOtwarte()) return;
    if (elPanelWyboru.contains(e.target)) return;
    if (e.target.closest('.komorka-wyboru, .otworz-liste')) return;
    zamknijPanelWyboru();
  });

  document.addEventListener('keydown', (e) => {
    // Escape w otwartym oknie zamyka tylko okno.
    if (e.key === 'Escape' && !elPanelWyboru.hidden && !okna.jestOtwarte()) zamknijPanelWyboru();
  });

  elNaglowki.addEventListener('click', (e) => {
    const th = e.target.closest('th[data-kolumna]');
    if (th) przelaczSortowanie(th.dataset.kolumna);
  });

  // Import zyje w osobnym module (public/js/csv-import.js) i po zapisie
  // wysyla to zdarzenie. Nazwa zawiera profil, wiec strona zadan go nie lapie.
  document.addEventListener('dane-dziennik-zmienione', () => {
    wczytaj().catch((e) => pokazStatus('Could not refresh: ' + e.message, 'blad'));
  });

  start();
})();
