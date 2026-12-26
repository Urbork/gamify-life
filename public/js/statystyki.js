/*
  Widok statystyk: pobranie danych i zbudowanie tabel.

  Wszystkie obliczenia siedza w public/js/reguly-statystyk.js - tutaj jest
  wylacznie budowanie DOM. Zadnych nowych endpointow: korzystamy z istniejacych
  GET /api/zadania, GET /api/dziennik i GET /api/slowniki.

  BEZ CACHE: strona liczy wszystko od nowa przy kazdym wejsciu. Dane zrodlowe
  sa jedyna prawda, wiec nie ma czego uniewazniac.
*/

(() => {
  'use strict';

  const elTresc = document.getElementById('tresc');

  /*
    Etykiety pol refleksyjnych. Nazwy kolumn w bazie zostaja polskie (wdziecznosc,
    bledy...), wiec bez tej mapy lista w sekcji Konsekwencja pokazywalaby surowe
    identyfikatory zamiast nazw, ktore uzytkownik widzi w naglowkach dziennika.
  */
  const ETYKIETY_POL = {
    wdziecznosc: 'Gratitude',
    bledy: 'Mistakes',
    rozmowa: 'Conversation',
    co_poszlo_dobrze: 'What went well',
    jutro_wazne: 'Important tomorrow',
    do_przemyslenia: 'To think about',
  };

  // Etykiety kolumn ocen - klucz z bazy nie nadaje sie na naglowek.
  const ETYKIETY_OCEN = {
    jakosc_snu: 'Sleep quality',
    stres: 'Calm',
    nastroj: 'Mood',
    intencjonalnosc: 'Intentionality',
  };

  // ==========================================================================
  // Formatowanie
  // ==========================================================================

  /** Liczba z jednym miejscem po przecinku albo kreska, gdy brak danych. */
  function liczba(wartosc, miejsc = 1) {
    if (wartosc === null || wartosc === undefined || Number.isNaN(wartosc)) return '—';
    // Za jezykiem interfejsu: separator dziesietny to kropka, tysiecy - przecinek.
    return wartosc.toLocaleString('en-GB', {
      minimumFractionDigits: miejsc,
      maximumFractionDigits: miejsc,
    });
  }

  function procent(wartosc) {
    return wartosc === null || wartosc === undefined ? '—' : liczba(wartosc, 1) + '%';
  }

  /*
    Slowniki z /api/slowniki - trzymane w module, bo korzysta z nich kilka sekcji
    (opisy ocen w rozkladach, obszary w statystykach zadan). Wypelnia je start().
  */
  let slowniki = { oceny: {} };

  /*
    Wartosc oceny z opisem slownym i emoji: "3 😐 Przeciętny".

    Sama cyfra w rozkladzie nie mowi nic - "3" przy Spokoju i przy Nastroju znaczy
    co innego, a przy Spokoju skala zaczyna sie od zera. Opisy sa tam, gdzie
    zawsze: w config/mapowanie-ocen.js, wystawione przez /api/slowniki.
  */
  function opisOceny(pole, wartosc) {
    const skala = (slowniki.oceny && slowniki.oceny[pole]) || [];
    const poz = skala.find((o) => o.wartosc === wartosc);
    if (!poz) return String(wartosc);
    return `${wartosc} ${poz.emoji} ${poz.opis}`;
  }

  // ==========================================================================
  // Budowanie elementow
  // ==========================================================================

  function el(tag, klasa, tekst) {
    const e = document.createElement(tag);
    if (klasa) e.className = klasa;
    // textContent, nie innerHTML - w danych sa nazwy klientow i tresci od uzytkownika.
    if (tekst !== undefined) e.textContent = tekst;
    return e;
  }

  /** Karta z pojedyncza liczba: etykieta, wartosc i (opcjonalnie) podstawa obliczenia. */
  function karta(etykieta, wartosc, podstawa) {
    const k = el('div', 'karta');
    k.append(el('span', 'etykieta', etykieta), el('span', 'liczba', wartosc));
    if (podstawa) k.append(el('span', 'podstawa', podstawa));
    return k;
  }

  /**
   * Prosta tabela.
   * @param {Array<string>} naglowki
   * @param {Array<Array>} wiersze komorka moze byc tekstem albo elementem DOM
   * @param {Array<boolean>} liczbowe ktore kolumny wyrownac do prawej
   */
  function tabela(naglowki, wiersze, liczbowe = []) {
    const t = el('table');

    const thead = el('thead');
    const trNag = el('tr');
    naglowki.forEach((n, i) => {
      const th = el('th', liczbowe[i] ? 'liczbowa' : null, n);
      trNag.appendChild(th);
    });
    thead.appendChild(trNag);

    const tbody = el('tbody');
    for (const wiersz of wiersze) {
      const tr = el('tr');
      wiersz.forEach((komorka, i) => {
        const td = el('td', liczbowe[i] ? 'liczbowa' : null);
        if (komorka instanceof Node) td.appendChild(komorka);
        else td.textContent = komorka;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }

    t.append(thead, tbody);
    return t;
  }

  /**
   * Slupek proporcjonalny (0-100%) - zwykly element o zadanej szerokosci, bez biblioteki.
   * Klasa "slupek", a NIE "pasek": ta druga nalezy do <header class="pasek">
   * na wszystkich stronach i uzycie jej tutaj rozjezdzalo naglowek.
   */
  function slupek(procentWartosc) {
    const tlo = el('span', 'slupek slupek-tlo');
    const wypelnienie = el('span', 'slupek');
    wypelnienie.style.width = `${Math.max(0, Math.min(100, procentWartosc))}%`;
    tlo.appendChild(wypelnienie);
    return tlo;
  }

  // ==========================================================================
  // Sekcja: zadania
  // ==========================================================================

  function sekcjaZadan(s, zadania) {
    const sekcja = naglowekSekcji('zadania', 'Tasks', null);

    if (s.lacznie === 0) {
      sekcja.appendChild(el('p', 'brak-danych', 'No tasks in the database.'));
      return sekcja;
    }

    const karty = el('div', 'karty');
    karty.appendChild(karta('Tasks in total', String(s.lacznie)));

    karty.appendChild(
      karta(
        'Average duration',
        s.czasTrwania.srednia === null ? '—' : liczba(s.czasTrwania.srednia) + ' h',
        s.czasTrwania.ile > 0
          ? `from ${s.czasTrwania.ile} tasks with time entered`
          : 'no tasks with time entered (h)'
      )
    );

    /*
      Procent NIGDY nie stoi sam - obok zawsze mianownik. Przy trzech zadaniach
      "33%" brzmi jak wniosek, a jest szumem.
    */
    const pt = s.poTerminie;
    karty.appendChild(
      karta(
        'Completed after due date',
        pt.procent === null ? '—' : procent(pt.procent),
        pt.zBadanych === 0
          ? 'no tasks with both a due date and a completion date'
          : `${pt.ile} of ${pt.zBadanych} tasks with both dates`
      )
    );
    sekcja.appendChild(karty);

    sekcja.appendChild(el('h3', null, 'By status'));
    sekcja.appendChild(
      tabela(
        ['Status', 'Tasks', 'Share'],
        s.wgStanu.map((w) => [
          // Stan siedzi w bazie po polsku - pokazujemy etykiete, wartosci nie ruszamy.
          (slowniki.etykiety && slowniki.etykiety.stany && slowniki.etykiety.stany[w.klucz]) ||
            w.klucz,
          String(w.ile),
          procent((100 * w.ile) / s.lacznie),
        ]),
        [false, true, true]
      )
    );

    sekcja.appendChild(el('h3', null, 'By area'));
    sekcja.appendChild(
      tabela(
        ['Area', 'Tasks', 'Share'],
        s.wgObszaru.map((w) => [
          (slowniki.etykiety && slowniki.etykiety.obszary && slowniki.etykiety.obszary[w.klucz]) ||
            w.klucz,
          String(w.ile),
          procent((100 * w.ile) / s.lacznie),
        ]),
        [false, true, true]
      )
    );

    /*
      Terminowosc w rozbiciu na obszar i priorytet. Liczy sie WYLACZNIE z zadan
      majacych obie daty - bez terminu albo bez zakonczenia nie ma czego porownac,
      a doliczenie ich jako "na czas" zanizaloby odsetek spoznien tam, gdzie
      po prostu brakuje danych. Mianownik stoi obok procentu z tego samego powodu.
    */
    for (const [pole, etykieta, prog] of [
      ['obszar', 'area', PROG_TERMINOWOSCI],
      ['priorytet', 'priority', PROG_TERMINOWOSCI],
    ]) {
      const dane = regulyStatystyk.terminowoscWedlug(zadania, pole, prog);
      if (dane.length === 0) continue;

      sekcja.appendChild(el('h3', null, `After due date — by ${etykieta} (min. ${prog} tasks)`));
      sekcja.appendChild(
        tabela(
          [pole === 'obszar' ? 'Area' : 'Priority', 'With both dates', 'After due date', 'Share', ''],
          dane.map((g) => [
            pole === 'priorytet' ? etykietaPriorytetu(g.klucz) : g.klucz,
            String(g.zBadanych),
            String(g.poTerminie),
            procent(g.procent),
            slupek(g.procent),
          ]),
          [false, true, true, true, false]
        )
      );
    }

    const miesiace = regulyStatystyk.zadaniaWedlugMiesiecy(zadania);
    if (miesiace.length > 0) {
      const najwiecej = Math.max(...miesiace.map((m) => m.ile));
      sekcja.appendChild(el('h3', null, 'Completed by month'));
      sekcja.appendChild(
        tabela(
          ['Month', 'Completed', ''],
          miesiace.map((m) => [m.miesiac, String(m.ile), slupek((100 * m.ile) / najwiecej)]),
          [false, true, false]
        )
      );
    }

    return sekcja;
  }

  const PROG_TERMINOWOSCI = 10;

  /** Priorytet jest liczba - etykiete bierzemy ze slownika, tak jak w tabeli zadan. */
  function etykietaPriorytetu(numer) {
    const poz = (slowniki.priorytety || []).find((p) => String(p.numer) === String(numer));
    return poz ? `${numer} — ${poz.etykieta}` : String(numer);
  }

  // ==========================================================================
  // Sekcje - wspolne elementy
  // ==========================================================================

  /*
    Kolejnosc sekcji = kolejnosc na stronie i w nawigacji kotwicowej.

    Ulozona od PYTAN NAJPROSTSZYCH do najbardziej wnioskowych: najpierw czy w ogole
    piszesz (konsekwencja), potem jak wyglada typowy tydzien, potem jak sie czujesz,
    a dopiero na koncu co z czym wspolwystepuje. Zadania sa nizej niz dziennik,
    bo dziennik ma 843 wpisy, a ukonczenia zadan potrafia miec 1 na miesiac -
    ladniejszy wykres nie znaczy wazniejszej informacji.
  */
  const SEKCJE = [
    { id: 'konsekwencja', tytul: 'Consistency' },
    { id: 'tydzien', tytul: 'Weekly rhythm' },
    { id: 'samopoczucie', tytul: 'Wellbeing' },
    { id: 'wplyw', tytul: 'What works for you' },
    { id: 'zadania', tytul: 'Tasks' },
    { id: 'postep', tytul: 'Progress' },
    { id: 'porownania', tytul: 'Comparisons' },
  ];

  function naglowekSekcji(id, tytul, podtytul) {
    const sekcja = document.createElement('section');
    sekcja.id = id;
    sekcja.className = 'sekcja-statystyk';
    sekcja.appendChild(el('h2', null, tytul));
    if (podtytul) sekcja.appendChild(el('p', 'podstawa', podtytul));
    return sekcja;
  }

  /*
    ZAKLADKI ZAMIAST JEDNEGO DLUGIEGO PRZEWIJANIA.

    Siedem sekcji i kilkanascie tabel na jednej stronie znaczylo, ze dojscie
    do "Tasks" wymagalo przewiniecia przez caly dziennik. Teraz widac jedna sekcje
    naraz, a reszta czeka schowana (hidden), nie usunieta - przelaczenie jest
    natychmiastowe i nie przelicza niczego od nowa.

    WYBOR SIEDZI W HASHU URL-a. Dzieki temu odswiezenie strony wraca na te sama
    zakladke, a stare linki kotwicowe (#wplyw) nadal prowadza tam, gdzie prowadzily.
    Kazda zmiana zakladki to osobny wpis w historii (pushState, nie replaceState),
    wiec "wstecz" wraca do poprzedniej zakladki. Nie przez location.hash = ...,
    bo to przewija strone do sekcji.

    Klawiatura: strzalki w bok, Home i End - tak jak w kazdym innym tablist.
  */
  function zbudujZakladki(panele) {
    const nav = el('nav', 'zakladki');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Stats sections');

    const przyciski = new Map();

    /** Zakladka z adresu. Bez hasha, z nieznanym albo uszkodzonym - pierwsza. */
    function zAdresu() {
      const hash = location.hash.slice(1);
      const s = SEKCJE.find((x) => x.id === hash);
      return s ? s.id : SEKCJE[0].id;
    }

    function pokaz(id, zapiszWHistorii) {
      for (const s of SEKCJE) {
        const wybrana = s.id === id;
        const przycisk = przyciski.get(s.id);
        przycisk.setAttribute('aria-selected', wybrana ? 'true' : 'false');
        // Tylko aktywna zakladka lapie Tab - reszta jest dostepna strzalkami.
        przycisk.tabIndex = wybrana ? 0 : -1;
        panele.get(s.id).hidden = !wybrana;
      }
      // Klikniecie zakladki, ktora juz widac, nie doklada pustego kroku "wstecz".
      if (zapiszWHistorii && zAdresu() !== id) history.pushState(null, '', '#' + id);
      // Po zbudowaniu strony - przy pierwszym wywolaniu pasek nie jest jeszcze w dokumencie.
      requestAnimationFrame(() => pokazZakladke(przyciski.get(id)));
    }

    /*
      Na telefonie zakladki to jeden rzad przewijany w bok. Wybrana zakladka
      (np. z adresu #porownania) moze stac poza ekranem - przewijamy WYLACZNIE
      pasek zakladek, nigdy strone. Na komputerze pasek sie nie przewija
      (zakladki sie zawijaja), wiec scrollLeft zostaje 0.
    */
    function pokazZakladke(przycisk) {
      const lewo = przycisk.offsetLeft - nav.offsetLeft;
      const prawo = lewo + przycisk.offsetWidth;
      if (lewo < nav.scrollLeft || prawo > nav.scrollLeft + nav.clientWidth) {
        nav.scrollLeft = Math.max(0, lewo - 24);
      }
    }

    SEKCJE.forEach((s) => {
      const przycisk = el('button', 'zakladka', s.tytul);
      przycisk.type = 'button';
      przycisk.id = `zakladka-${s.id}`;
      przycisk.setAttribute('role', 'tab');
      przycisk.setAttribute('aria-controls', s.id);
      przycisk.addEventListener('click', () => pokaz(s.id, true));
      przyciski.set(s.id, przycisk);
      nav.appendChild(przycisk);

      /*
        Panel bierze nazwe od swojej zakladki i sam lapie Tab: w wiekszosci sekcji
        jest tylko tekst i tabele, wiec bez tego klawiatura przeskakiwalaby cala tresc.
      */
      const panel = panele.get(s.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', przycisk.id);
      panel.tabIndex = 0;
    });

    nav.addEventListener('keydown', (e) => {
      const kolejnosc = SEKCJE.map((s) => s.id);
      const teraz = kolejnosc.findIndex((id) => przyciski.get(id).tabIndex === 0);
      let cel = null;

      if (e.key === 'ArrowRight') cel = (teraz + 1) % kolejnosc.length;
      else if (e.key === 'ArrowLeft') cel = (teraz - 1 + kolejnosc.length) % kolejnosc.length;
      else if (e.key === 'Home') cel = 0;
      else if (e.key === 'End') cel = kolejnosc.length - 1;
      else return;

      e.preventDefault();
      pokaz(kolejnosc[cel], true);
      przyciski.get(kolejnosc[cel]).focus();
    });

    pokaz(zAdresu(), false);

    // Wstecz/dalej (i reczna zmiana adresu) przelacza zakladke, ale nie dopisuje historii.
    window.addEventListener('hashchange', () => pokaz(zAdresu(), false));

    return nav;
  }

  /** Liczba z jawnym znakiem - do odchylen, gdzie kierunek jest cala trescia. */
  function zeZnakiem(wartosc, miejsc = 2) {
    if (wartosc === null || wartosc === undefined || Number.isNaN(wartosc)) return '—';
    return (wartosc > 0 ? '+' : '') + liczba(wartosc, miejsc);
  }

  // ==========================================================================
  // 1. Konsekwencja
  // ==========================================================================

  function sekcjaKonsekwencji(wpisy, statDziennika) {
    const s = naglowekSekcji('konsekwencja', 'Consistency', 'How regularly you keep the journal.');

    const serie = regulyStatystyk.serieDni(wpisy);
    const pok = regulyStatystyk.pokrycie(wpisy);

    const karty = el('div', 'karty');
    karty.append(
      karta('Entries in total', liczba(statDziennika.lacznie, 0), `${statDziennika.odDaty} → ${statDziennika.doDaty}`),
      karta(
        'Coverage',
        procent(pok.procent),
        `${liczba(pok.dniZWpisem, 0)} of ${liczba(pok.dniWZakresie, 0)} days in range`
      ),
      karta('Longest streak', `${liczba(serie.najdluzsza, 0)} days`, `${serie.odDnia} → ${serie.doDnia}`),
      /*
        Seria "obecna" liczy sie od OSTATNIEGO wpisu, nie od dzisiaj - stad data
        w podstawie karty. Bez niej liczba klamalaby po kilku dniach przerwy.
      */
      karta('Streak at the end', `${liczba(serie.obecna, 0)} days`, `up to ${serie.ostatniDzien}`)
    );
    s.appendChild(karty);

    s.appendChild(el('h3', null, 'Months — entries and share with reflection'));
    s.appendChild(
      el(
        'p',
        'podstawa',
        'Reflection = at least one of these fields filled: ' +
          regulyStatystyk.POLA_REFLEKSYJNE.map((p) => ETYKIETY_POL[p] || p).join(', ') +
          '.'
      )
    );
    s.appendChild(
      tabela(
        ['Month', 'Entries', 'With reflection', 'Share', ''],
        statDziennika.miesiace.map((m) => [
          m.miesiac,
          String(m.wpisow),
          String(m.zRefleksja),
          procent(m.procent),
          slupek(m.procent),
        ]),
        [false, true, true, true, false]
      )
    );

    return s;
  }

  // ==========================================================================
  // 2. Rytm tygodnia
  // ==========================================================================

  function sekcjaTygodnia(wpisy) {
    const s = naglowekSekcji(
      'tydzien',
      'Weekly rhythm',
      'Averages by day of the week. Weekend highlighted.'
    );

    const dni = regulyStatystyk.wedlugDniTygodnia(wpisy);

    const wiersze = dni.map((d) => {
      const komorki = [
        d.nazwa,
        String(d.wpisow),
        liczba(d.sen),
        liczba(d.jakosc_snu, 2),
        liczba(d.stres, 2),
        liczba(d.nastroj, 2),
        d.pobudka ?? '—',
      ];
      return { komorki, weekend: d.weekend };
    });

    const t = tabela(
      ['Day', 'Entries', 'Sleep (h)', 'Sleep quality', 'Calm', 'Mood', 'Wake-up'],
      wiersze.map((w) => w.komorki),
      [false, true, true, true, true, true, true]
    );
    // Wyroznienie weekendu robi klasa na wierszu, nie osobna tabela.
    [...t.querySelectorAll('tbody tr')].forEach((tr, i) => {
      if (wiersze[i].weekend) tr.className = 'weekend';
    });
    s.appendChild(t);

    return s;
  }

  // ==========================================================================
  // 3. Samopoczucie
  // ==========================================================================

  function sekcjaSamopoczucia(wpisy, s0) {
    const s = naglowekSekcji('samopoczucie', 'Wellbeing', 'Daily ratings: averages, distributions and trend.');

    const karty = el('div', 'karty');
    karty.appendChild(
      karta(
        'Sleep — average',
        s0.sen.srednia === null ? '—' : liczba(s0.sen.srednia) + ' h',
        `min ${liczba(s0.sen.min, 0)} h, max ${liczba(s0.sen.max, 0)} h`
      )
    );
    karty.appendChild(
      karta(
        'Sleep — filled in',
        procent(s0.sen.procentWypelnienia),
        `${s0.sen.ile} of ${s0.lacznie} entries`
      )
    );
    s.appendChild(karty);

    /*
      Tabela srednich zostaje w calosci ze starego widoku - min, max i odsetek
      wypelnienia niosa informacje, ktorej sama srednia nie ma. Kolumna "Skala"
      mowi o zakresie (Spokoj ma 0-5, reszta 1-5); to fakt o skali, nie pulapka,
      dlatego kolumna, a nie baner.
    */
    s.appendChild(el('h3', null, 'Averages'));
    s.appendChild(
      tabela(
        ['Rating', 'Scale', 'Average', 'Min', 'Max', 'Filled in'],
        s0.oceny.map((o) => [
          ETYKIETY_OCEN[o.pole],
          o.pole === 'stres' ? '0–5' : '1–5',
          liczba(o.srednia, 2),
          o.min === null ? '—' : String(o.min),
          o.max === null ? '—' : String(o.max),
          `${o.ile} (${procent(o.procentWypelnienia)})`,
        ]),
        [false, false, true, true, true, true]
      )
    );

    s.appendChild(el('h3', null, 'Monthly trend'));
    const oceny = ['jakosc_snu', 'stres', 'nastroj', 'intencjonalnosc'];
    const trend = regulyStatystyk.trendMiesieczny(wpisy, oceny);
    s.appendChild(
      tabela(
        ['Month', 'Entries', ...oceny.map((o) => ETYKIETY_OCEN[o])],
        trend.map((m) => [m.miesiac, String(m.wpisow), ...oceny.map((o) => liczba(m[o], 2))]),
        [false, true, true, true, true, true]
      )
    );

    s.appendChild(el('h3', null, 'Value distribution'));
    for (const o of s0.oceny) {
      s.appendChild(
        el('h3', 'podnaglowek', ETYKIETY_OCEN[o.pole] + (o.pole === 'stres' ? ' — scale 0–5 (0 = extremely stressed)' : ''))
      );
      if (o.rozklad.length === 0) {
        s.appendChild(el('p', 'brak-danych', 'No values filled in.'));
        continue;
      }
      const suma = o.rozklad.reduce((a, r) => a + r.ile, 0);
      s.appendChild(
        tabela(
          ['Value', 'Days', 'Share', ''],
          o.rozklad.map((r) => [
            opisOceny(o.pole, r.wartosc),
            String(r.ile),
            procent((100 * r.ile) / suma),
            slupek((100 * r.ile) / suma),
          ]),
          [false, true, true, false]
        )
      );
    }

    return s;
  }

  // ==========================================================================
  // 4. Co Ci sluzy
  // ==========================================================================

  const PROG_SLOWA = 20;
  const PROG_NAWYKI = 30;

  function tabelaWplywu(dane, pole) {
    const pozycje = [...dane.pozycje].sort(
      (a, b) => (b.oceny[pole].odchylenie ?? 0) - (a.oceny[pole].odchylenie ?? 0)
    );

    return tabela(
      ['Value', 'Days', 'Calm', 'Mood', 'Deviation'],
      pozycje.map((p) => [
        p.nazwa,
        String(p.wystapien),
        liczba(p.oceny.stres.srednia, 2),
        liczba(p.oceny.nastroj.srednia, 2),
        zeZnakiem(p.oceny[pole].odchylenie),
      ]),
      [false, true, true, true, true]
    );
  }

  function sekcjaWplywu(wpisy) {
    const s = naglowekSekcji('wplyw', 'What works for you', null);

    /*
      OSTRZEZENIE STOI PRZED TABELAMI, nie pod nimi - czytane po liczbach byloby
      juz spoznione. Cala sekcja pokazuje WSPOLWYSTEPOWANIE: slowo "Difficult"
      nie obniza spokoju, tylko opisuje dzien, w ktorym spokoju bylo mniej.
      Kierunek przyczyny moze byc dowolny albo moze go nie byc wcale.
    */
    s.appendChild(
      el(
        'p',
        'uwaga-korelacja',
        'This is co-occurrence, not causation. The numbers say what the days looked like ' +
          'on which a given value appeared — not what caused it or what follows from it. ' +
          `Only values with at least ${PROG_SLOWA} days (words) ` +
          `and ${PROG_NAWYKI} (habits) are shown; below that an average is a single day.`
      )
    );

    const slowa = regulyStatystyk.wplywWartosci(wpisy, 'trzy_slowa', ['stres', 'nastroj'], PROG_SLOWA);
    const nawyki = regulyStatystyk.wplywWartosci(wpisy, 'nawyki', ['stres', 'nastroj'], PROG_NAWYKI);

    s.appendChild(
      el(
        'p',
        'podstawa',
        `Your averages: Calm ${liczba(slowa.bazowe.stres, 2)}, Mood ${liczba(slowa.bazowe.nastroj, 2)}. ` +
          'Deviation is measured against them.'
      )
    );

    s.appendChild(el('h3', null, `Words (min. ${PROG_SLOWA} days) — by Calm`));
    if (slowa.pozycje.length === 0) {
      s.appendChild(el('p', 'brak-danych', 'Not enough data.'));
    } else {
      s.appendChild(tabelaWplywu(slowa, 'stres'));
    }

    s.appendChild(el('h3', null, `Habits (min. ${PROG_NAWYKI} days) — by Mood`));
    if (nawyki.pozycje.length === 0) {
      s.appendChild(el('p', 'brak-danych', 'Not enough data.'));
    } else {
      s.appendChild(tabelaWplywu(nawyki, 'nastroj'));
    }

    return s;
  }

  // ==========================================================================
  // 6. Postep
  // ==========================================================================

  function sekcjaPostepu(wpisy, zadania) {
    const s = naglowekSekcji(
      'postep',
      'Progress',
      'XP earned month by month, split by source.'
    );

    const miesiace = regulyStatystyk.xpWedlugMiesiecy(wpisy, zadania);
    if (miesiace.length === 0) {
      s.appendChild(el('p', 'brak-danych', 'No data.'));
      return s;
    }

    const najwiekszy = Math.max(...miesiace.map((m) => m.razem));
    s.appendChild(
      tabela(
        ['Month', 'Journal', 'Tasks', 'Total', ''],
        miesiace.map((m) => [
          m.miesiac,
          liczba(m.dziennik, 0),
          liczba(m.zadania, 0),
          liczba(m.razem, 0),
          slupek(najwiekszy === 0 ? 0 : (100 * m.razem) / najwiekszy),
        ]),
        [false, true, true, true, false]
      )
    );

    return s;
  }

  // ==========================================================================
  // Start
  // ==========================================================================

  // ==========================================================================
  // 7. Porownania okresow
  // ==========================================================================

  const OKNA_POROWNANIA = [7, 30, 365];
  const OCENY_POROWNANIA = ['jakosc_snu', 'stres', 'nastroj', 'intencjonalnosc'];

  /** Liczba wpisow obok pokrycia - tylko gdy rozni sie od liczby dni (kilka wpisow jednego dnia). */
  function wpisowOsobno(okres) {
    return okres.wpisow === okres.dniZWpisem ? '' : `, ${okres.wpisow} entries`;
  }

  const NAZWY_OKIEN = { 7: 'Last 7 days', 30: 'Last 30 days', 365: 'Last 365 days' };

  /*
    Roznica z jawnym znakiem i kierunkiem. Przy wszystkich czterech ocenach
    WYZSZA WARTOSC ZNACZY LEPIEJ (po zmianie nazwy "Stres" na "Calm"), wiec jeden
    kolor dla dodatnich wystarczy - nie trzeba pamietac, ktora skala leci odwrotnie.
  */
  function komorkaRoznicy(wartosc) {
    const td = el('span', 'roznica');
    if (wartosc === null || wartosc === undefined) {
      td.textContent = '—';
      td.title = 'Not enough data on one side';
      return td;
    }
    td.classList.add(wartosc > 0 ? 'roznica-lepiej' : wartosc < 0 ? 'roznica-gorzej' : 'roznica-bez');
    td.textContent = (wartosc > 0 ? '+' : '') + liczba(wartosc, 2);
    return td;
  }

  /** "3,41 (n=23)" - srednia nigdy nie stoi bez licznika. */
  function sredniaZLicznikiem(pozycja) {
    if (!pozycja || pozycja.srednia === null) return '— (n=0)';
    return `${liczba(pozycja.srednia, 2)} (n=${pozycja.ile})`;
  }

  function tabelaOkna(okno) {
    const wiersze = OCENY_POROWNANIA.map((pole) => [
      ETYKIETY_OCEN[pole],
      sredniaZLicznikiem(okno.biezacy.oceny[pole]),
      sredniaZLicznikiem(okno.poprzedni.oceny[pole]),
      komorkaRoznicy(okno.roznice[pole].wobecPoprzedniego),
      okno.tlo ? sredniaZLicznikiem(okno.tlo.oceny[pole]) : '—',
      komorkaRoznicy(okno.roznice[pole].wobecTla),
    ]);

    return tabela(
      ['Rating', 'This period', 'Previous', 'Δ', 'Rest of history', 'Δ'],
      wiersze,
      [false, true, true, true, true, true]
    );
  }

  function sekcjaPorownan(wpisy, dzisiaj) {
    const s = naglowekSekcji(
      'porownania',
      'Comparisons',
      'Each window against the one before it and against the rest of the history.'
    );

    const okna = regulyStatystyk.porownanieOkien(
      wpisy,
      dzisiaj,
      OKNA_POROWNANIA,
      OCENY_POROWNANIA
    );

    /*
      OSTRZEZENIE O PROBIE STOI RAZ, NA GORZE. Kazda srednia niesie swoje n,
      ale to nie wystarczy: przy dwoch oknach o podobnej sredniej i rozniacych
      sie licznikach oko i tak porownuje same liczby.
    */
    s.appendChild(
      el(
        'p',
        'uwaga-korelacja',
        'Averages only describe the days that were actually filled in. Check the n ' +
          'next to each one and the coverage above the table — a period with 5 entries ' +
          'and one with 30 are not the same measurement.'
      )
    );

    for (const okno of okna) {
      s.appendChild(el('h3', null, NAZWY_OKIEN[okno.dlugosc] || `Last ${okno.dlugosc} days`));

      const b = okno.biezacy;
      const p = okno.poprzedni;
      s.appendChild(
        el(
          'p',
          'podstawa',
          `${b.od} → ${b.do}: ${b.dniZWpisem}/${b.dniWOkresie} days (${procent(b.pokrycie)})${wpisowOsobno(b)} · ` +
            `previous: ${p.dniZWpisem}/${p.dniWOkresie} (${procent(p.pokrycie)})${wpisowOsobno(p)}` +
            (okno.tlo ? ` · rest of history: ${okno.tlo.wpisow} entries` : '')
        )
      );

      /*
        Znacznik kalibracji pojawia sie tylko tam, gdzie faktycznie cos miesza -
        stala data i wyjasnienie siedza w regulach, tu jest sama informacja.
      */
      if (okno.mieszaneZestawienie.zPoprzednim || okno.mieszaneZestawienie.zTlem) {
        s.appendChild(
          el(
            'p',
            'uwaga-kalibracja',
            'This comparison crosses the rating-label change of ' +
              regulyStatystyk.DATA_ZMIANY_KALIBRACJI +
              '. The stored numbers mean the same, but the reference point for entering ' +
              'them shifted — treat the difference as a hint, not a measurement.'
          )
        );
      }

      s.appendChild(tabelaOkna(okno));
    }

    return s;
  }

  async function start() {
    try {
      // Data DZISIAJ wedlug SERWERA - okna kroczace musza liczyc sie od tej samej
      // daty co reszta aplikacji, niezaleznie od zegara i strefy przegladarki.
      const [zadania, wpisy, pobraneSlowniki, czas] = await Promise.all([
        api.get('/api/zadania'),
        api.get('/api/dziennik'),
        api.get('/api/slowniki'),
        api.get('/api/czas'),
      ]);
      slowniki = pobraneSlowniki;

      const statZadan = regulyStatystyk.statystykiZadan(zadania, slowniki);
      const statDziennika = regulyStatystyk.statystykiDziennika(wpisy);

      /*
        JEDNA LISTA, NIE DWIE.

        Spis tresci i kolejnosc sekcji na stronie bralyby sie z dwoch osobnych
        miejsc - a rownolegle listy w tym projekcie rozjezdzaja sie po cichu
        (numerDnia w trzech kopiach, licznik refleksji pod zla kolumna).
        Dlatego sekcje POWSTAJA Z tablicy SEKCJE: dopisanie pozycji tam i tylko tam
        dodaje zarowno link, jak i tresc, a pominiecie budowniczego jest bledem,
        ktory widac od razu.
      */
      const budowniczowie = {
        konsekwencja: () => sekcjaKonsekwencji(wpisy, statDziennika),
        tydzien: () => sekcjaTygodnia(wpisy),
        samopoczucie: () => sekcjaSamopoczucia(wpisy, statDziennika),
        wplyw: () => sekcjaWplywu(wpisy),
        zadania: () => sekcjaZadan(statZadan, zadania),
        postep: () => sekcjaPostepu(wpisy, zadania),
        porownania: () => sekcjaPorownan(wpisy, czas.dzisiaj),
      };

      const brakujacy = SEKCJE.filter((s) => !budowniczowie[s.id]).map((s) => s.id);
      if (brakujacy.length > 0) {
        throw new Error(`Sections without a builder: ${brakujacy.join(', ')}.`);
      }

      /*
        Panele powstaja WSZYSTKIE naraz i sa chowane, a nie budowane na zadanie.
        Przelaczanie zakladek nie przelicza wtedy niczego, a caly koszt renderowania
        placimy raz - tak samo jak przed podzialem na zakladki.
      */
      const panele = new Map(SEKCJE.map((s) => [s.id, budowniczowie[s.id]()]));

      elTresc.replaceChildren(zbudujZakladki(panele), ...panele.values());

      pokazStatus(`recalculated ${zadania.length} tasks and ${wpisy.length} entries`, 'ok');
    } catch (e) {
      elTresc.replaceChildren(el('p', 'brak-danych', 'Could not load data.'));
      pokazStatus(e.message, 'blad');
    }
  }

  // Komunikat w #status: wspolny dla stron, zob. okna.js.
  function pokazStatus(tekst, typ) {
    okna.komunikat(tekst, typ);
  }

  start();
})();
