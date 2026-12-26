/*
  Reguly ekranu "Today" - czyste funkcje, bez DOM i bez zapytan.

  Laduje je przegladarka (przed dzis.js) i smoke test (przez vm), wiec test sprawdza
  ten sam kod, ktory wykonuje strona. Daty, lista pol i refleksje pochodza z istniejacych
  modulow (filtrDat, polaDziennika, regulyStatystyk) - tu nie ma zadnej ich kopii.
*/
const regulyDzis = (() => {
  'use strict';

  const { numerDnia, dataPlusDni } = filtrDat;
  const { wypelnione } = regulyStatystyk;

  /*
    Pytania dnia: te same pola co refleksje w dzienniku, tylko zadane pojedynczo.
    Komplet i zgodnosc z POLA_REFLEKSYJNE pilnuje smoke test.
  */
  const PYTANIA = [
    { pole: 'co_poszlo_dobrze', pytanie: 'What went well today?' },
    { pole: 'wdziecznosc', pytanie: 'What are you grateful for today?' },
    { pole: 'jutro_wazne', pytanie: 'What matters most tomorrow?' },
    { pole: 'bledy', pytanie: 'What would you do differently?' },
    { pole: 'rozmowa', pytanie: 'Which conversation do you want to remember?' },
    { pole: 'do_przemyslenia', pytanie: 'What do you need to think through?' },
  ];

  /** Tyle pustych dni pod rzad to juz przerwa, a nie dzien wolny. */
  const PRZERWA = 3;

  /** Ile z siedmiu podstawowych pol ma wartosc. */
  function ileWypelnionych(wpis) {
    return wpis ? polaDziennika.PODSTAWOWE.filter((p) => wypelnione(wpis[p])).length : 0;
  }

  /** Czy wpis niesie cokolwiek poza sama data. */
  function maTresc(wpis) {
    return polaDziennika.KOLUMNY.some((k) => k.pole !== 'data' && wypelnione(wpis[k.pole]));
  }

  /**
   * Siedem dni szlaku. Zwykle dzisiaj i szesc poprzednich. Po przerwie (PRZERWA dni lub
   * dluzej) szlak zaczyna sie od dnia powrotu i patrzy w przod: rzad pustych kolek
   * zniecheca do powrotu bardziej niz brak historii.
   *
   * @param {(data: string) => boolean} maWpis
   * @returns {{dni: string[], odPowrotu: boolean}}
   */
  function dniSzlaku(maWpis, dzisiaj) {
    const odDnia = (d) => Array.from({ length: 7 }, (_, i) => dataPlusDni(d, i));
    const najdalej = dataPlusDni(dzisiaj, -6);
    let powrot = dzisiaj;
    let puste = 0;

    for (let i = 1; i <= 6 + PRZERWA; i++) {
      const d = dataPlusDni(dzisiaj, -i);
      if (maWpis(d)) {
        powrot = d;
        puste = 0;
      } else if (++puste >= PRZERWA) {
        // Przerwa skonczyla sie dawniej niz tydzien temu - to juz zwykly tydzien.
        return powrot > najdalej ? { dni: odDnia(powrot), odPowrotu: true } : { dni: odDnia(najdalej), odPowrotu: false };
      }
    }
    return { dni: odDnia(najdalej), odPowrotu: false };
  }

  /** Nastepna okragla liczba dni w dzienniku: co 50 do 500, dalej co 100. */
  function nastepnyKamien(ile) {
    const krok = ile < 500 ? 50 : 100;
    return (Math.floor(ile / krok) + 1) * krok;
  }

  /** Ile pelnych dni minelo miedzy ostatnim wpisem przed dzisiaj a dzisiaj. */
  function dlugoscPrzerwy(daty, dzisiaj) {
    const wczesniejsze = daty.filter((d) => d < dzisiaj).sort();
    if (wczesniejsze.length === 0) return 0;
    return numerDnia(dzisiaj) - numerDnia(wczesniejsze[wczesniejsze.length - 1]) - 1;
  }

  /** Wpisy sprzed danego dnia, od najstarszego. */
  const wczesniejsze = (wpisy, data) =>
    wpisy.filter((w) => w.data < data).sort((a, b) => (a.data === b.data ? a.id - b.id : a.data < b.data ? -1 : 1));

  const licz = (wartosci) => {
    const licznik = new Map();
    for (const w of wartosci) licznik.set(w, (licznik.get(w) || 0) + 1);
    return licznik;
  };

  const rosnaco = (a, b) => (a > b ? 1 : a < b ? -1 : 0);

  /**
   * Najczestsze wartosci pola z ostatnich 30 wypelnionych wpisow przed danym dniem, rosnaco.
   * Wartosc juz wybrana jest zawsze na liscie: zajmuje miejsce najrzadszej podpowiedzi.
   */
  function podpowiedzi(wpisy, pole, data, wybrana = null, ile = 4) {
    const ostatnie = wczesniejsze(wpisy, data).filter((w) => wypelnione(w[pole])).slice(-30);
    // Przy rownej liczbie wygrywa ta uzyta pozniej - stad odwrocenie przed liczeniem.
    const czeste = [...licz(ostatnie.map((w) => w[pole]).reverse())].sort((a, b) => b[1] - a[1]).map(([w]) => w);
    const lista = czeste.slice(0, ile);
    if (wypelnione(wybrana) && !lista.includes(wybrana)) {
      if (lista.length === ile) lista.pop();
      lista.push(wybrana);
    }
    return lista.sort(rosnaco);
  }

  /** Nawyki od najczesciej zaznaczanych w ostatnich 60 wpisach przed danym dniem; remisy alfabetycznie. */
  function kolejnoscNawykow(nazwy, wpisy, data) {
    const licznik = licz(wczesniejsze(wpisy, data).slice(-60).flatMap((w) => polaDziennika.tokeny(w.nawyki)));
    return [...nazwy].sort((a, b) => (licznik.get(b) || 0) - (licznik.get(a) || 0) || a.localeCompare(b));
  }

  /**
   * Numer pytania na dany dzien. Kazdy dzien ma swoje, zeby szesc pol zapelnialo sie po kolei.
   * Gdy na nie nie ma odpowiedzi, a na inne jest - pokazujemy to z odpowiedzia, zeby po
   * odswiezeniu strony napisany tekst nie znikal z oczu.
   */
  function pytanieDnia(data, wpis) {
    const pierwsze = numerDnia(data) % PYTANIA.length;
    if (!wpis) return pierwsze;
    for (let i = 0; i < PYTANIA.length; i++) {
      const nr = (pierwsze + i) % PYTANIA.length;
      if (wypelnione(wpis[PYTANIA[nr].pole])) return nr;
    }
    return pierwsze;
  }

  /**
   * Otwarte zadania z terminem od 14 dni temu do jutra, najpilniejsze pierwsze.
   * Starsze zaleglosci zostaja na stronie zadan - codzienne ich wypominanie nic nie daje.
   */
  function najblizszeZadania(zadania, dzisiaj, stanZakonczony, ile = 3) {
    const od = numerDnia(dzisiaj) - 14;
    const do_ = numerDnia(dzisiaj) + 1;
    return zadania
      .filter((z) => {
        const termin = numerDnia(z.termin);
        return z.stan !== stanZakonczony && termin !== null && termin >= od && termin <= do_;
      })
      .sort((a, b) => numerDnia(a.termin) - numerDnia(b.termin) || b.priorytet - a.priorytet || a.id - b.id)
      .slice(0, ile);
  }

  /** Wpis z tego samego dnia rok, dwa albo trzy lata temu - najswiezszy, ktory cos zawiera. */
  function sprzedLat(wpisy, dzisiaj) {
    for (let lata = 1; lata <= 3; lata++) {
      const { wpis } = polaDziennika.wpisDnia(wpisy, `${Number(dzisiaj.slice(0, 4)) - lata}${dzisiaj.slice(4)}`);
      if (wpis && maTresc(wpis)) return { lata, wpis };
    }
    return null;
  }

  /** XP zdobyte danego dnia: jego wpisy i zadania skonczone tego dnia. Samo XP liczy serwer. */
  function xpDnia(wpisy, zadania, data) {
    const suma = (lista) => lista.reduce((s, x) => s + (x.xp || 0), 0);
    return (
      suma(wpisy.filter((w) => w.data === data)) + suma(zadania.filter((z) => (z.czas_zakonczenia || '').slice(0, 10) === data))
    );
  }

  return {
    PYTANIA,
    PRZERWA,
    ileWypelnionych,
    maTresc,
    dniSzlaku,
    nastepnyKamien,
    dlugoscPrzerwy,
    podpowiedzi,
    kolejnoscNawykow,
    pytanieDnia,
    najblizszeZadania,
    sprzedLat,
    xpDnia,
  };
})();
