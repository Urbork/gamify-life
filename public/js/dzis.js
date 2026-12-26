/*
  Ekran "Today" (index.html) - start aplikacji.

  Pokazuje to, co w dzienniku, zadaniach i postaci dotyczy DZISIAJ. Nie ma wlasnych
  danych ani wlasnych sciezek API: zapisuje te same pola co strona Journal i ten sam
  stan zadania co strona Tasks.

  Trzy zasady, na ktorych stoi ten plik:

  1. ZAPIS OD RAZU, KOLEJKA JEDNA. Dotkniecie zmienia ekran natychmiast, a wartosc
     czeka w `niezapisane`, dopoki serwer jej nie potwierdzi. Zapisy ida po kolei,
     wiec szybkie dotkniecia nie wyprzedzaja sie nawzajem. Nieudany zapis niczego nie
     gubi: wartosc zostaje w `niezapisane`, a na gorze pojawia sie "Try again".

  2. WPIS POWSTAJE PRZY PIERWSZEJ WARTOSCI, nie przy otwarciu strony - samo zajrzenie
     tutaj nie zostawia pustych wpisow w dzienniku.

  3. KARTA NIE PRZEBUDOWUJE SIE POD PALCEM. Zmiana pola odswieza przyciski i gore
     ekranu; cala karta powstaje od nowa tylko przy zmianie dnia, zwinieciu albo
     swiezych danych po powrocie do strony.

  Reguly (szlak, podpowiedzi, wybor zadan) sa w reguly-dzis.js i testuje je smoke test.
*/
(function () {
  'use strict';

  const { wypelnione } = regulyStatystyk;
  const elEkran = document.getElementById('dzis');

  // ==========================================================================
  // Narzedzia
  // ==========================================================================

  const SVG = 'http://www.w3.org/2000/svg';
  const bezPustych = (dzieci) => dzieci.flat(3).filter((d) => d !== null && d !== undefined && d !== false);

  /** Element z cechami i dziecmi. on* to sluchacz, reszta to atrybuty; tekst zawsze jako tekst. */
  function el(tag, cechy = {}, ...dzieci) {
    const e = tag.startsWith('svg:') ? document.createElementNS(SVG, tag.slice(4)) : document.createElement(tag);
    for (const [nazwa, wartosc] of Object.entries(cechy)) {
      if (wartosc === null || wartosc === undefined || wartosc === false) continue;
      if (nazwa.startsWith('on')) e.addEventListener(nazwa.slice(2), wartosc);
      else e.setAttribute(nazwa, wartosc === true ? '' : wartosc);
    }
    e.append(...bezPustych(dzieci));
    return e;
  }

  const przycisk = (klasa, onclick, cechy, ...dzieci) => el('button', { type: 'button', class: klasa, onclick, ...cechy }, ...dzieci);
  const emoji = (znak) => (znak ? el('span', { class: 'dzis-emoji', 'aria-hidden': 'true' }, znak) : null);

  /**
   * Podmiana zawartosci. Dwie ostroznosci:
   * - taka sama zawartosc zostaje nietknieta: przycisk podmieniony miedzy dotknieciem
   *   a puszczeniem palca nie dostalby klikniecia,
   * - fokus wraca na element o tym samym numerze, inaczej Enter na podpowiedzi kasowalby
   *   wcisniety przycisk i Tab zaczynal od poczatku strony.
   */
  const KLIKALNE = 'a[href], button, input, textarea, summary';
  function podmien(pojemnik, ...dzieci) {
    const nowa = el(pojemnik.localName, {}, dzieci);
    if (nowa.innerHTML === pojemnik.innerHTML) return;
    const nr = [...pojemnik.querySelectorAll(KLIKALNE)].indexOf(document.activeElement);
    pojemnik.replaceChildren(...nowa.childNodes);
    if (nr < 0) return;
    const nowe = pojemnik.querySelectorAll(KLIKALNE);
    if (nowe.length > 0) nowe[Math.min(nr, nowe.length - 1)].focus({ preventScroll: true });
  }

  // Poludnie, zeby strefa czasu nie przesunela dnia.
  const data = (d, format) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', format);
  const pelnaData = (d) => data(d, { weekday: 'long', day: 'numeric', month: 'long' });
  const liczba = (n) => Number(n).toLocaleString('en-GB');
  const ile = (n, jeden) => `${liczba(n)} ${n === 1 ? jeden : jeden + 's'}`;

  // Komunikat w #status: wspolny dla stron, zob. okna.js.
  function pokazStatus(tekst, typ) {
    okna.komunikat(tekst, typ);
  }

  // ==========================================================================
  // Dane
  // ==========================================================================

  const wpisy = new Map();
  let zadania = [];
  let slowniki = {};
  let slownikNawykow = [];
  let slownikSlow = [];
  let postac = null;
  let dzisiaj = null; // wedlug serwera
  let odcisk = ''; // ostatnio pobrane dane jako tekst - identycznych nie rysujemy od nowa

  const listaWpisow = () => [...wpisy.values()];

  /** Pobiera wszystko i zwraca funkcje, ktora to wprowadza - decyzja zapada po pobraniu. */
  async function pobierz() {
    const odpowiedzi = await Promise.all(
      ['/api/czas', '/api/dziennik', '/api/zadania', '/api/slowniki', '/api/nawyki', '/api/slowa', '/api/postac'].map(api.get)
    );
    return {
      odcisk: JSON.stringify(odpowiedzi),
      wprowadz() {
        const [czas, dziennik, z, s, n, w, p] = odpowiedzi;
        odcisk = this.odcisk;
        dzisiaj = czas.dzisiaj;
        ustawWpisy(dziennik);
        zadania = z;
        slowniki = s;
        slownikNawykow = n.map((x) => x.nazwa);
        slownikSlow = w.map((x) => x.nazwa);
        postac = p;
      },
    };
  }

  function ustawWpisy(lista) {
    wpisy.clear();
    for (const w of lista) wpisy.set(w.id, w);
  }

  // ==========================================================================
  // Zapis dziennika
  // ==========================================================================

  // dzien -> Map(pole -> wartosc). Wartosc znika stad dopiero po potwierdzeniu serwera.
  const niezapisane = new Map();
  let zegarZapisu = null;
  let zapisTrwa = null; // Promise biezacego zapisu
  let bladZapisu = false;
  let licznikZmian = 0;
  // Wpisy utworzone przez ten ekran. Tylko takie wolno mu usunac, gdy znow sa puste.
  const utworzone = new Set();
  // Wpis utworzony dla innego dnia, ktoremu nie udalo sie nadac daty (zob. zapiszDzien).
  let zapasowy = null;

  const PISANIE_MS = 800;

  /** Wpis dnia z naniesionymi zmianami, ktore jeszcze sie zapisuja. */
  function wpisDnia(d) {
    const { wpis } = polaDziennika.wpisDnia(listaWpisow(), d);
    const zmiany = niezapisane.get(d);
    return zmiany ? { data: d, ...wpis, ...Object.fromEntries(zmiany) } : wpis;
  }

  const wartosc = (d, pole) => (wpisDnia(d) || {})[pole] ?? null;
  const maWpis = (d) => {
    const w = wpisDnia(d);
    return Boolean(w) && (Boolean(w.id) || regulyDzis.maTresc(w));
  };

  /** Jedyna droga zapisu pola dziennika. `odloz` - przy pisaniu, zeby nie wysylac kazdej litery. */
  function ustaw(d, pole, nowa, odloz = 0) {
    if (!niezapisane.has(d)) niezapisane.set(d, new Map());
    niezapisane.get(d).set(pole, wypelnione(nowa) ? nowa : null);
    licznikZmian++;
    odswiez();
    clearTimeout(zegarZapisu);
    if (odloz > 0) zegarZapisu = setTimeout(zapisz, odloz);
    else zapisz();
  }

  /** Wysyla wszystko, co czeka. Wolane drugi raz w trakcie zwraca ten sam Promise. */
  function zapisz() {
    clearTimeout(zegarZapisu);
    if (zapisTrwa) return zapisTrwa;
    if (niezapisane.size === 0) return Promise.resolve();
    const doSkutku = async () => {
      // Petla, bo zmiana moze dojsc juz po wyslaniu ostatniej, w trakcie pobierania poziomu.
      do await wyslijWszystko();
      while (niezapisane.size > 0 && !bladZapisu);
      zapisTrwa = null;
      odswiez();
    };
    zapisTrwa = doSkutku();
    return zapisTrwa;
  }

  async function wyslijWszystko() {
    try {
      // Po bledzie nie wiadomo, co doszlo do serwera - najpierw pytamy, co tam jest.
      if (bladZapisu) {
        ustawWpisy(await api.get('/api/dziennik'));
        if (zapasowy && !wpisy.has(zapasowy.id)) zapasowy = null;
      }
      while (niezapisane.size > 0) {
        const [d] = niezapisane.keys();
        await zapiszDzien(d, new Map(niezapisane.get(d)));
      }
      bladZapisu = false;
    } catch (e) {
      bladZapisu = true;
      pokazStatus(e.message, 'blad');
      return;
    }
    // Poziom liczy serwer. Gdy to sie nie uda, wpis i tak jest zapisany - zostaje stary pasek.
    await odswiezPostac();
  }

  async function odswiezPostac() {
    try {
      postac = await api.get('/api/postac');
    } catch (_) {
      /* pokazemy przy nastepnym zapisie */
    }
  }

  async function zapiszDzien(d, zmiany) {
    let { wpis } = polaDziennika.wpisDnia(listaWpisow(), d);
    const pola = Object.fromEntries(zmiany);

    // Wybrane i od razu odznaczone, zanim powstal wpis - nie ma czego zapisywac.
    if (!wpis && [...zmiany.values()].every((w) => w === null)) {
      potwierdz(d, zmiany);
      return;
    }

    if (wpis) {
      wpis = await api.patch(`/api/dziennik/${wpis.id}`, pola);
    } else {
      /*
        POST zawsze tworzy wpis z DZISIEJSZA data serwera, wiec dla innego dnia date
        nadaje PATCH - razem z wartosciami. Gdy ten drugi krok sie nie uda, pusty wpis
        z dzisiejsza data usuwamy, a jesli i to sie nie uda - uzywamy go przy ponowieniu.
      */
      const nowy = zapasowy || (await api.post('/api/dziennik'));
      zapasowy = nowy;
      try {
        wpis = await api.patch(`/api/dziennik/${nowy.id}`, nowy.data === d ? pola : { data: d, ...pola });
      } catch (e) {
        try {
          await api.usun(`/api/dziennik/${nowy.id}`);
          zapasowy = null;
        } catch (_) {
          /* zostaje na ponowienie */
        }
        throw e;
      }
      zapasowy = null;
      utworzone.add(wpis.id);
    }

    wpisy.set(wpis.id, wpis);
    potwierdz(d, zmiany);

    // Wszystko odklikniete z powrotem: wpis, ktory sami utworzylismy, znika.
    if (utworzone.has(wpis.id) && !regulyDzis.maTresc(wpis) && !niezapisane.has(d)) {
      await api.usun(`/api/dziennik/${wpis.id}`);
      wpisy.delete(wpis.id);
    }
  }

  /** Zdejmuje z oczekujacych to, co wyslano - chyba ze w miedzyczasie ktos wpisal co innego. */
  function potwierdz(d, wyslane) {
    const zmiany = niezapisane.get(d);
    for (const [pole, w] of wyslane) if (zmiany.get(pole) === w) zmiany.delete(pole);
    if (zmiany.size === 0) niezapisane.delete(d);
  }

  // ==========================================================================
  // Stan ekranu
  // ==========================================================================

  let dzien = null; // dzien na karcie ('YYYY-MM-DD')
  const rozwiniete = new Set(); // dni, ktorych wypelniona karta ma zostac otwarta
  let wszystkieNawyki = false;
  let notatkiOtwarte = false;
  const przesunieciePytania = new Map();
  let zmienneCzesci = []; // funkcje, ktore dopasowuja widoczne elementy do danych

  /** Dopasowuje ekran do danych bez przebudowy karty. */
  function odswiez() {
    for (const f of zmienneCzesci) f();
  }

  function rysuj() {
    zmienneCzesci = [];
    const uwaga = el('div', { class: 'dzis-uwaga', role: 'alert' });
    const gora = el('section', { class: 'dzis-postep', 'aria-label': 'Progress' });
    const szlak = el('section', { class: 'dzis-karta dzis-szlak', 'aria-label': 'Last seven days' });
    zmienneCzesci.push(
      () => rysujUwage(uwaga),
      () => podmien(gora, trescPostepu()),
      () => podmien(szlak, trescSzlaku())
    );
    elEkran.replaceChildren(
      uwaga,
      gora,
      el(
        'div',
        { class: 'dzis-kolumny' },
        el('div', { class: 'dzis-kolumna' }, szlak, kartaDnia(dzien)),
        el('div', { class: 'dzis-kolumna' }, bezPustych([kartaPytania(dzien), kartaZadan(), kartaSprzedLat()]))
      )
    );
    odswiez();
  }

  function pokazDzien(d) {
    dzien = d;
    rozwiniete.add(d);
    rysuj();
  }

  /** Nieudany zapis: wartosci sa na ekranie, ale jeszcze nie w bazie. */
  function rysujUwage(pojemnik) {
    if (!bladZapisu) {
      pojemnik.replaceChildren();
      return;
    }
    if (pojemnik.children.length > 0) return;
    pojemnik.append(
      el('span', {}, 'Not saved yet. What you entered is still here.'),
      przycisk('dzis-przycisk', () => zapisz(), {}, 'Try again')
    );
  }

  // --- poziom ---------------------------------------------------------------

  const SZESCIOKAT = 'M24 3L44 14.5V37.5L24 49L4 37.5V14.5Z';

  function odznaka(poziom, procent) {
    return el(
      'svg:svg',
      { width: 52, height: 56, viewBox: '0 0 48 52', 'aria-hidden': 'true' },
      el('svg:path', { d: SZESCIOKAT, class: 'dzis-odznaka-tlo' }),
      // Koncowka kreski jest zaokraglona, wiec przy zerze zostawalaby kropka.
      procent > 0
        ? el('svg:path', { d: SZESCIOKAT, class: 'dzis-odznaka-postep', pathLength: 100, 'stroke-dasharray': `${procent} 100` })
        : null,
      el('svg:text', { x: 24, y: 26, class: 'dzis-odznaka-liczba' }, String(poziom))
    );
  }

  function trescPostepu() {
    const brakuje = postac.xp_do_nastepnego_poziomu;
    const prog = postac.prog_poziomu;
    const dzisXp = regulyDzis.xpDnia(listaWpisow(), zadania, dzisiaj);
    return [
      el(
        'a',
        { href: '/postac.html', class: 'dzis-odznaka', 'aria-label': `Level ${postac.poziom}, open Character` },
        odznaka(postac.poziom, Math.round((100 * (prog - brakuje)) / prog))
      ),
      el(
        'div',
        {},
        el('p', { class: 'dzis-data' }, pelnaData(dzisiaj)),
        el(
          'p',
          { class: 'dzis-xp' },
          `${brakuje} XP to the next level`,
          dzisXp > 0 ? el('b', { class: 'dzis-plus' }, `+${dzisXp} today`) : null
        )
      ),
    ];
  }

  // --- siedem dni -----------------------------------------------------------

  /** Siedem lukow = siedem podstawowych pol dzisiejszego dnia. */
  function pierscien(n) {
    const luki = Array.from({ length: 7 }, (_, i) =>
      el('svg:circle', {
        cx: 22,
        cy: 22,
        r: 19,
        class: i < n ? 'dzis-luk pelny' : 'dzis-luk',
        pathLength: 70,
        'stroke-dasharray': '7 63',
        'stroke-dashoffset': -(i * 10 + 1.5),
      })
    );
    return el('span', { class: 'dzis-wezel dzis-pierscien' }, el('svg:svg', { viewBox: '0 0 44 44', 'aria-hidden': 'true' }, luki), el('b', {}, n));
  }

  function wezel(d) {
    const w = wpisDnia(d);
    const n = regulyDzis.ileWypelnionych(w);
    if (d === dzisiaj && n < 7) return pierscien(n);
    if (!maWpis(d)) return el('span', { class: 'dzis-wezel' }, '+');
    const nastroj = stopnie('nastroj').find((s) => s.wartosc === w.nastroj);
    return el('span', { class: 'dzis-wezel pelny' }, nastroj ? emoji(nastroj.emoji) : '✓');
  }

  function trescSzlaku() {
    const { dni, odPowrotu } = regulyDzis.dniSzlaku(maWpis, dzisiaj);
    const wszystkie = new Set(listaWpisow().map((w) => w.data));
    for (const d of niezapisane.keys()) if (maWpis(d)) wszystkie.add(d);
    const lacznie = wszystkie.size;
    const wolne = dni.filter((d) => d < dzisiaj && !maWpis(d)).length;
    // Dwa dni wolne w tygodniu to dalej rytm - zerwana seria zniecheca bardziej niz jej brak.
    const naSzlaku = !odPowrotu && wolne <= 2 && lacznie > 6;
    const kamien = regulyDzis.nastepnyKamien(lacznie);
    const wczoraj = filtrDat.dataPlusDni(dzisiaj, -1);
    const powrot =
      regulyDzis.ileWypelnionych(wpisDnia(dzisiaj)) === 0 &&
      regulyDzis.dlugoscPrzerwy([...wszystkie], dzisiaj) >= regulyDzis.PRZERWA;
    const bezDzisiaj = lacznie - (wszystkie.has(dzisiaj) ? 1 : 0);

    return [
      el(
        'ol',
        {},
        dni.map((d, i) => {
          const napis = el('span', { class: 'dzis-szlak-dzien' }, d === dzisiaj ? 'Today' : data(d, { weekday: 'short' }));
          if (d > dzisiaj) return el('li', { class: 'dzis-przed-nami' }, el('div', {}, napis, el('span', { class: 'dzis-wezel' })));
          const n = regulyDzis.ileWypelnionych(wpisDnia(d));
          return el(
            'li',
            { class: i > 0 && maWpis(d) && maWpis(dni[i - 1]) ? 'dzis-polaczony' : null },
            przycisk(
              '',
              () => pokazDzien(d),
              { 'aria-pressed': String(dzien === d), 'aria-label': `${pelnaData(d)}: ${maWpis(d) ? `${n} of 7 filled in` : 'no entry, fill in'}` },
              napis,
              wezel(d)
            )
          );
        })
      ),
      powrot
        ? el('p', { class: 'dzis-szlak-opis' }, `Good to see you. Your ${ile(bezDzisiaj, 'day')} are safe, and today is day ${liczba(bezDzisiaj + 1)}.`)
        : el(
            'p',
            { class: 'dzis-szlak-opis' },
            naSzlaku ? el('span', {}, el('b', {}, 'On track'), wolne > 0 ? `, ${ile(wolne, 'day')} off` : '') : null,
            el('span', {}, el('b', {}, liczba(lacznie)), ` ${lacznie === 1 ? 'day' : 'days'} in total, ${liczba(kamien - lacznie)} to ${liczba(kamien)}`)
          ),
      !maWpis(wczoraj) && dzien !== wczoraj && dni.includes(wczoraj)
        ? przycisk('dzis-cichy', () => pokazDzien(wczoraj), {}, 'Fill in yesterday')
        : null,
    ];
  }

  // --- karta dnia -----------------------------------------------------------

  const kolumna = (pole) => polaDziennika.KOLUMNY.find((k) => k.pole === pole);
  const stopnie = (pole) => [...((slowniki.oceny || {})[pole] || [])].sort((a, b) => a.wartosc - b.wartosc);

  /** Pole karty: podpis i kontrolka. Zwraca pojemnik i miejsce na opis obok podpisu. */
  function pole(nazwa, etykieta) {
    const opis = el('b', {});
    const pojemnik = el('div', { class: 'dzis-pole' }, el('span', { class: 'dzis-podpis', id: `n-${nazwa}` }, etykieta, ' ', opis));
    return { pojemnik, opis };
  }

  /**
   * Godzina pobudki i dlugosc snu: cztery najczestsze wartosci i "Other".
   *
   * iPhone zglasza zmiane przy KAZDYM ruchu kolka z godzina. Dlatego zmiana odswieza tylko
   * podpowiedzi, a samo pole zostaje - inaczej okienko wyboru znikaloby po pierwszym ruchu.
   */
  function poleZPodpowiedzia(d, nazwa, format, cechyPola, czytaj) {
    const { pojemnik } = pole(nazwa, kolumna(nazwa).etykieta);
    const rzad = el('div', { class: 'dzis-podpowiedzi', role: 'group', 'aria-labelledby': `n-${nazwa}` });
    pojemnik.append(rzad);
    let reczne = null;

    const przelaczReczne = (otworz) => {
      if (reczne) reczne.remove();
      reczne = null;
      if (otworz) {
        reczne = el('input', {
          ...cechyPola,
          'aria-label': kolumna(nazwa).etykieta,
          value: wartosc(d, nazwa) ?? '',
          onchange: () => {
            // Liczby spoza zakresu serwer nie przyjmie - przegladarka mowi, co poprawic.
            if (reczne.reportValidity()) ustaw(d, nazwa, czytaj(reczne.value));
          },
        });
        pojemnik.append(reczne);
      }
      odswiezRzad();
    };

    const odswiezRzad = () => {
      const wybrana = wartosc(d, nazwa);
      const lista = regulyDzis.podpowiedzi(listaWpisow(), nazwa, d, wybrana);
      // Bez historii nie ma czego podpowiadac - od razu zwykle pole.
      if (lista.length === 0 && !reczne) {
        przelaczReczne(true);
        return;
      }
      podmien(
        rzad,
        lista.map((x) =>
          przycisk(
            '',
            () => {
              ustaw(d, nazwa, x === wartosc(d, nazwa) ? null : x);
              przelaczReczne(false);
            },
            { 'aria-pressed': String(x === wybrana) },
            format(x)
          )
        ),
        przycisk(
          'dzis-inna',
          () => {
            przelaczReczne(!reczne);
            if (!reczne) return;
            reczne.focus();
            try {
              reczne.showPicker();
            } catch (_) {
              /* przegladarka bez okienka wyboru: zostaje zwykle pole */
            }
          },
          { 'aria-expanded': String(Boolean(reczne)) },
          'Other'
        )
      );
    };
    zmienneCzesci.push(odswiezRzad);
    return pojemnik;
  }

  /** Ocena jednym dotknieciem; ponowne dotkniecie wybranej ja czysci. */
  function poleOceny(d, nazwa) {
    const { pojemnik, opis } = pole(nazwa, kolumna(nazwa).etykieta);
    const lista = stopnie(nazwa);
    const przyciski = lista.map((s) =>
      przycisk(
        '',
        () => ustaw(d, nazwa, wartosc(d, nazwa) === s.wartosc ? null : s.wartosc),
        { 'aria-label': `${s.wartosc}, ${s.opis}` },
        emoji(s.emoji),
        el('small', {}, s.wartosc)
      )
    );
    pojemnik.append(el('div', { class: 'dzis-skala', role: 'group', 'aria-labelledby': `n-${nazwa}` }, przyciski));
    zmienneCzesci.push(() => {
      const w = wartosc(d, nazwa);
      przyciski.forEach((p, i) => p.setAttribute('aria-pressed', String(lista[i].wartosc === w)));
      const wybrany = lista.find((s) => s.wartosc === w);
      opis.textContent = wybrany ? wybrany.opis : '';
    });
    return pojemnik;
  }

  /** Pigulki pola wielokrotnego wyboru (nawyki, slowa). `ktore` wybiera nazwy do pokazania. */
  function pigulki(d, nazwa, ktore, wyglad, dodatek = () => null) {
    const { pojemnik } = pole(nazwa, kolumna(nazwa).etykieta);
    const lista = el('div', { class: 'dzis-pigulki', role: 'group', 'aria-labelledby': `n-${nazwa}` });
    pojemnik.append(lista);
    let pokazane = null;
    zmienneCzesci.push(() => {
      const wybrane = polaDziennika.tokeny(wartosc(d, nazwa));
      const nazwy = ktore(wybrane);
      // Te same nazwy - zmieniamy tylko stan, zeby nie przebudowywac przycisku pod palcem.
      if (JSON.stringify(nazwy) !== pokazane) {
        pokazane = JSON.stringify(nazwy);
        podmien(
          lista,
          nazwy.map((n) => {
            const { znak, klasa } = wyglad(n);
            const przelacz = () => {
              const teraz = polaDziennika.tokeny(wartosc(d, nazwa));
              ustaw(d, nazwa, polaDziennika.przelacz(teraz, n, !teraz.includes(n)).join(', '));
            };
            return przycisk(`dzis-pigulka ${klasa}`, przelacz, { 'data-nazwa': n }, emoji(znak), n);
          }),
          dodatek(nazwy)
        );
      }
      for (const p of lista.querySelectorAll('[data-nazwa]')) p.setAttribute('aria-pressed', String(wybrane.includes(p.dataset.nazwa)));
    });
    return pojemnik;
  }

  /** Slownik plus nazwy obecne we wpisie, ktorych w slowniku juz nie ma. */
  const zWybranymi = (slownik, wybrane) => [...slownik, ...wybrane.filter((n) => !slownik.includes(n))];

  function poleNawykow(d) {
    const kolejnosc = regulyDzis.kolejnoscNawykow(slownikNawykow, listaWpisow(), d);
    const wygladNawyku = (n) => ({ znak: (slowniki.nawykiEmoji || {})[n], klasa: '' });
    const ktore = (wybrane) => zWybranymi(kolejnosc, wybrane).filter((n, i) => wszystkieNawyki || i < 5 || wybrane.includes(n));
    return pigulki(d, 'nawyki', ktore, wygladNawyku, (nazwy) => {
      const ukryte = kolejnosc.filter((n) => !nazwy.includes(n)).length;
      const pokaz = () => {
        wszystkieNawyki = true;
        odswiez();
      };
      return ukryte > 0 ? przycisk('dzis-pigulka dzis-inna', pokaz, {}, `${ukryte} more`) : null;
    });
  }

  function kartaDnia(d) {
    const w = wpisDnia(d);
    const karta = el('section', { class: 'dzis-karta', 'aria-labelledby': 'tytul-dnia' });
    const tytul = d === dzisiaj ? 'How was today?' : data(d, { weekday: 'long', day: 'numeric', month: 'short' });
    const naglowek = el('h2', { id: 'tytul-dnia', tabindex: '-1' }, tytul);

    if (regulyDzis.ileWypelnionych(w) === 7 && !rozwiniete.has(d)) {
      const zapisany = el('p', { class: 'dzis-zapisany' });
      // XP wpisu przychodzi z serwera razem z zapisem, wiec tuz po "Done" moze jeszcze isc.
      zmienneCzesci.push(() => {
        zapisany.textContent = `✓ Day logged, +${wpisDnia(d).xp} XP`;
      });
      karta.append(
        el('div', { class: 'dzis-gora' }, naglowek, przycisk('dzis-cichy', () => pokazDzien(d), {}, 'Edit')),
        zapisany,
        skrot(w)
      );
      return karta;
    }

    const licznik = el('span', { class: 'dzis-licznik' });
    const koniec = el('div', { class: 'dzis-koniec' });
    const inne = polaDziennika.wpisDnia(listaWpisow(), d).inne;
    const { min, max, krok } = kolumna('godziny_snu');

    karta.append(
      el('div', { class: 'dzis-gora' }, naglowek, licznik),
      ...bezPustych([
        inne.length > 0
          ? el('p', { class: 'dzis-drobne' }, `This day has ${inne.length + 1} entries. You are editing the newest one; the rest are in the journal.`)
          : null,
      ]),
      poleZPodpowiedzia(d, 'pobudka', (x) => x, { type: 'time' }, (tekst) => tekst),
      poleZPodpowiedzia(d, 'godziny_snu', (x) => `${x} h`, { type: 'number', inputmode: 'decimal', min, max, step: krok, placeholder: 'hours' }, (tekst) => (tekst === '' ? null : Number(tekst))),
      ...['jakosc_snu', 'stres', 'nastroj', 'intencjonalnosc'].map((p) => poleOceny(d, p)),
      poleNawykow(d),
      koniec
    );

    /*
      Wszystko zapisuje sie od razu. "Done" niczego nie zapisuje: konczy dzien i zwija
      karte. Karta nie zwija sie sama, bo siodme pole to zwykle pierwszy z kilku nawykow.
    */
    const zakoncz = async () => {
      await zapisz();
      if (bladZapisu) return;
      rozwiniete.delete(d);
      dzien = dzisiaj;
      rysuj();
      window.scrollTo(0, 0);
      document.getElementById('tytul-dnia').focus({ preventScroll: true });
    };
    zmienneCzesci.push(() => {
      const n = regulyDzis.ileWypelnionych(wpisDnia(d));
      licznik.textContent = `${n} of 7`;
      if (n === 7) podmien(koniec, przycisk('dzis-glowny', zakoncz, {}, 'Done'));
      else podmien(koniec, d !== dzisiaj && przycisk('dzis-cichy', () => pokazDzien(dzisiaj), {}, 'Back to today'));
    });
    return karta;
  }

  /** Dzien w kilku slowach: sen, oceny i nawyki. */
  function skrot(w) {
    const pary = [];
    if (wypelnione(w.godziny_snu)) pary.push(['Slept', `${w.godziny_snu} h${w.pobudka ? `, up at ${w.pobudka}` : ''}`]);
    for (const p of ['jakosc_snu', 'stres', 'nastroj', 'intencjonalnosc']) {
      const s = stopnie(p).find((x) => x.wartosc === w[p]);
      if (s) pary.push([kolumna(p).etykieta, `${s.emoji} ${s.opis}`]);
    }
    const nawyki = polaDziennika.tokeny(w.nawyki);
    if (nawyki.length > 0) pary.push(['Habits', nawyki.join(', ')]);
    return el('dl', { class: 'dzis-skrot' }, pary.map(([a, b]) => el('div', {}, el('dt', {}, a), el('dd', {}, b))));
  }

  // --- pytanie dnia i pozostale pola -----------------------------------------

  /** Pole tekstowe. Zapis chwile po ostatniej literze i od razu po wyjsciu z pola. */
  function poleTekstu(d, dajPole, cechy) {
    const t = el('textarea', {
      ...cechy,
      oninput: () => ustaw(d, dajPole(), t.value.trim(), PISANIE_MS),
      onchange: () => zapisz(),
      // Jak w dzienniku: wartosci nie maja lamania linii, Enter konczy pisanie.
      onkeydown: (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        t.blur();
      },
    });
    return t;
  }

  function kartaPytania(d) {
    const { PYTANIA } = regulyDzis;
    const pierwsze = regulyDzis.pytanieDnia(d, wpisDnia(d));
    const biezace = () => PYTANIA[(pierwsze + (przesunieciePytania.get(d) || 0)) % PYTANIA.length];

    const napis = el('label', { for: 'odpowiedz' });
    const odpowiedz = poleTekstu(d, () => biezace().pole, { id: 'odpowiedz', rows: 2, placeholder: 'One sentence is enough' });
    const pokazPytanie = () => {
      napis.textContent = biezace().pytanie;
      odpowiedz.value = wartosc(d, biezace().pole) ?? '';
      // Pole widoczne jako pytanie nie powtarza sie na liscie ponizej.
      for (const [nazwa, e] of teksty) e.pojemnik.hidden = nazwa === biezace().pole;
      for (const [nazwa, e] of teksty) e.pole.value = wartosc(d, nazwa) ?? '';
    };

    // Pozostale pola dziennika, w kolejnosci dziennika.
    const teksty = new Map();
    const reszta = polaDziennika
      .ukladKarty()
      .find((s) => s.sekcja === 'wiecej')
      .kolumny.filter((k) => k.pole !== 'data')
      .map((k) => {
        if (k.typ === 'wybor') {
          const { opisy = {}, kategoriaDomyslna } = slowniki.slowa || {};
          return pigulki(d, k.pole, (wybrane) => zWybranymi(slownikSlow, wybrane), (n) => ({
            znak: (opisy[n] || {}).emoji,
            klasa: `slowo-${(opisy[n] || {}).kategoria || kategoriaDomyslna}`,
          }));
        }
        const t = poleTekstu(d, () => k.pole, { rows: 2, id: `p-${k.pole}` });
        const pojemnik = el('div', { class: 'dzis-pole' }, el('label', { class: 'dzis-podpis', for: `p-${k.pole}` }, k.etykieta), t);
        teksty.set(k.pole, { pojemnik, pole: t });
        return pojemnik;
      });

    const podsumowanie = el('summary', {});
    const nazwyReszty = polaDziennika.KOLUMNY.filter((k) => k.pole !== 'data' && !polaDziennika.PODSTAWOWE.includes(k.pole)).map((k) => k.pole);
    zmienneCzesci.push(() => {
      const n = nazwyReszty.filter((p) => wypelnione(wartosc(d, p))).length;
      podsumowanie.textContent = `All notes, words and meals${n > 0 ? ` (${n} filled in)` : ''}`;
    });

    const szczegoly = el('details', { open: notatkiOtwarte, ontoggle: () => (notatkiOtwarte = szczegoly.open) }, podsumowanie, reszta);
    pokazPytanie();
    return el(
      'section',
      { class: 'dzis-karta', 'aria-label': 'Question of the day' },
      el('div', { class: 'dzis-gora' }, el('h2', {}, napis)),
      odpowiedz,
      przycisk(
        'dzis-cichy',
        () => {
          przesunieciePytania.set(d, (przesunieciePytania.get(d) || 0) + 1);
          pokazPytanie();
        },
        {},
        'Another question'
      ),
      szczegoly
    );
  }

  // --- zadania ----------------------------------------------------------------

  let pokazaneZadania = []; // id - lista stoi w miejscu, takze gdy zadanie jest juz zrobione

  function kartaZadan() {
    for (const id of [...cofniecia.keys()]) {
      // Zadanie ponownie otwarte (albo usuniete) na innej stronie - nie ma juz czego cofac.
      if (!zadania.some((z) => z.id === id && z.stan === slowniki.stanZakonczony)) cofniecia.delete(id);
    }
    // Zrobione przed chwila zostaje na liscie (mozna cofnac), reszte uzupelniaja nastepne.
    const swieze = regulyDzis.najblizszeZadania(zadania, dzisiaj, slowniki.stanZakonczony).map((z) => z.id);
    const zrobione = pokazaneZadania.filter((id) => cofniecia.has(id));
    pokazaneZadania = [...zrobione, ...swieze].slice(0, 3);
    if (pokazaneZadania.length === 0) return null;

    return el(
      'section',
      { class: 'dzis-karta', 'aria-labelledby': 'tytul-zadan' },
      el(
        'div',
        { class: 'dzis-gora' },
        el('h2', { id: 'tytul-zadan' }, 'Due soon'),
        el('a', { class: 'dzis-cichy', href: '/zadania.html' }, 'All tasks')
      ),
      el('ul', { class: 'dzis-zadania' }, pokazaneZadania.map(wierszZadania))
    );
  }

  const cofniecia = new Map(); // id -> stan i data zakonczenia sprzed odhaczenia

  function wierszZadania(id) {
    const znacznik = przycisk('dzis-odhacz', () => przelacz(), {}, el('span', { 'aria-hidden': 'true' }, '✓'));
    const nazwa = el('span', { class: 'dzis-zadanie-nazwa' });
    const opis = el('span', { class: 'dzis-drobne' });
    const wiersz = el('li', {}, znacznik, el('div', {}, nazwa, opis));

    const pokaz = () => {
      const z = zadania.find((x) => x.id === id);
      const zrobione = z.stan === slowniki.stanZakonczony;
      const termin = polaZadan.opisTerminu(regulyZadan.dniDoTerminu(z, dzisiaj), zrobione, z.termin);
      nazwa.textContent = z.nazwa || 'Untitled';
      wiersz.classList.toggle('zrobione', zrobione);
      znacznik.setAttribute('aria-pressed', String(zrobione));
      znacznik.setAttribute('aria-label', `Done: ${z.nazwa || 'Untitled'}`);
      opis.classList.toggle('dzis-po-terminie', Boolean(termin && termin.poTerminie));
      opis.textContent = !zrobione ? (termin ? termin.tekst : '') : z.xp_brakuje_danych ? 'done, no XP: difficulty or time is missing' : `done, +${z.xp} XP`;
    };

    let trwa = false;
    async function przelacz() {
      if (trwa) return;
      trwa = true;
      const z = zadania.find((x) => x.id === id);
      const zmiana = cofniecia.get(id) || { stan: slowniki.stanZakonczony, czas_zakonczenia: dzisiaj };
      try {
        const nowe = await api.patch(`/api/zadania/${id}`, zmiana);
        if (cofniecia.has(id)) cofniecia.delete(id);
        else cofniecia.set(id, { stan: z.stan, czas_zakonczenia: z.czas_zakonczenia });
        zadania = zadania.map((x) => (x.id === id ? nowe : x));
        licznikZmian++;
        pokaz();
        await odswiezPostac();
        odswiez();
      } catch (e) {
        pokazStatus(e.message, 'blad');
      } finally {
        trwa = false;
      }
    }

    pokaz();
    return wiersz;
  }

  // --- ten sam dzien rok temu ---------------------------------------------------

  function kartaSprzedLat() {
    const znalezione = regulyDzis.sprzedLat(listaWpisow(), dzisiaj);
    if (!znalezione) return null;
    const { lata, wpis } = znalezione;
    const notatka = regulyDzis.PYTANIA.map((p) => p.pole).find((p) => wypelnione(wpis[p]));
    return el(
      'section',
      { class: 'dzis-karta', 'aria-labelledby': 'tytul-lat' },
      el('div', { class: 'dzis-gora' }, el('h2', { id: 'tytul-lat' }, lata === 1 ? 'A year ago today' : `${lata} years ago today`)),
      notatka ? el('figure', { class: 'dzis-cytat' }, el('blockquote', {}, wpis[notatka]), el('figcaption', { class: 'dzis-drobne' }, kolumna(notatka).etykieta)) : null,
      skrot(wpis)
    );
  }

  // ==========================================================================
  // Start i powrot do strony
  // ==========================================================================

  /** Czy ktos wlasnie pisze? Przebudowa zabralaby mu pole. */
  const pisze = () => elEkran.contains(document.activeElement) && document.activeElement.matches('input, textarea');

  /*
    Aplikacja na telefonie potrafi lezec otwarta kilka dni. Po powrocie: najpierw to,
    co sie nie zapisalo, a potem swieze dane - i nowy dzien, jesli minela polnoc.
  */
  async function odswiezPoPowrocie() {
    if (dzisiaj === null) return start();
    await zapisz();
    if (niezapisane.size > 0 || pisze()) return undefined;
    const przed = licznikZmian;
    let nowe;
    try {
      nowe = await pobierz();
    } catch (_) {
      return undefined; // bez sieci zostaje to, co jest
    }
    // Cos zmieniono w czasie pobierania - pobrane dane sa juz stare.
    if (licznikZmian !== przed || niezapisane.size > 0 || pisze() || nowe.odcisk === odcisk) return undefined;
    const wczorajszy = dzisiaj;
    nowe.wprowadz();
    if (dzisiaj !== wczorajszy) {
      dzien = dzisiaj;
      rozwiniete.clear();
      cofniecia.clear();
    }
    rysuj();
    return undefined;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) zapisz();
    else odswiezPoPowrocie();
  });
  // Gest "wstecz" na iPhonie przywraca strone z pamieci, bez ponownego ladowania.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) odswiezPoPowrocie();
  });
  window.addEventListener('online', () => {
    if (niezapisane.size > 0) zapisz();
  });

  // Przejscie na inna strone przerwaloby zapis w polowie, wiec najpierw go konczymy.
  document.addEventListener('click', async (e) => {
    const a = e.target.closest('a[href]');
    if (!a || niezapisane.size === 0 || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    await zapisz();
    const wyjdz =
      niezapisane.size === 0 ||
      (await okna.potwierdz({
        tytul: 'Leave without saving?',
        tresc: 'Your last changes have not reached the server.',
        tak: 'Leave',
        nie: 'Stay',
        niebezpieczne: true,
      }));
    if (wyjdz) location.href = a.href;
  });

  async function start() {
    try {
      (await pobierz()).wprowadz();
      dzien = dzisiaj;
      rysuj();
    } catch (e) {
      elEkran.replaceChildren(
        el('p', { class: 'brak-danych' }, 'Could not load data.'),
        przycisk('dzis-przycisk', () => start(), {}, 'Try again')
      );
      pokazStatus(e.message, 'blad');
    }
  }

  start();
})();
