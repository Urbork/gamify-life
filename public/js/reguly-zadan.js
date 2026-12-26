/*
  Czyste reguly modulu zadan: kolumny wyliczane, filtrowanie, sortowanie.

  DLACZEGO OSOBNY PLIK
  Te reguly to sedno zachowania aplikacji, wiec musza dac sie przetestowac.
  Dopoki siedzialy w domknieciu zadania.js - ktore przy starcie siega do
  document.getElementById - nie dalo sie ich uruchomic poza przegladarka,
  a predykaty byly prywatne. Test moglby wtedy najwyzej powtorzyc te sama
  logike u siebie, czyli przechodzic tez wtedy, gdy aplikacja jest zepsuta.

  Tutaj nie ma ani jednego odwolania do DOM. Plik laduje sie normalnym <script>
  w przegladarce, a skrypt testowy wczytuje go w sandboksie (vm) - dzieki temu
  test sprawdza DOKLADNIE ten kod, ktory wykonuje przegladarka.

  ZASADA: wszystko, co zmienne (filtry, sortowanie, slowniki), wchodzi
  ARGUMENTEM. Modul nie trzyma zadnego stanu.
*/

const regulyZadan = (() => {
  'use strict';

  const { numerDnia, dataPlusDni } = filtrDat;

  // ==========================================================================
  // Kolumny wyliczane
  // ==========================================================================

  /*
    Obie licza w PELNYCH DNIACH KALENDARZOWYCH i CALKOWICIE ignoruja godzine
    (numerDnia bierze pierwsze 10 znakow znacznika). To swiadoma decyzja:
    start 10.08 23:59 i koniec 12.08 00:01 daja 2 dni, mimo ze minelo
    nieco ponad 24 godziny.
  */

  /**
   * Ile pelnych dni dzieli termin od punktu odniesienia (ujemne = po terminie).
   *
   * PUNKT ODNIESIENIA ZALEZY OD TEGO, CZY ZADANIE JEST ZAMKNIETE:
   *   czas_zakonczenia WYPELNIONY -> termin - czas_zakonczenia  (wartosc ZAMROZONA)
   *   czas_zakonczenia PUSTY      -> termin - dzisiaj           (wartosc biezaca)
   *   termin pusty                -> null
   *
   * Wczesniej kolumna zawsze liczyla 'termin - dzisiaj', wiec dla zadan zamknietych
   * rosla w nieskonczonosc (-451 przy zadaniu sprzed roku) i nie niosla zadnej
   * informacji - odleglosc od dzisiaj nic nie mowi o czyms, co juz sie skonczylo.
   *
   * DLACZEGO AKURAT termin - czas_zakonczenia
   * Dokladnie te dwie daty porownuje mnoznikTerminowosci w lib/nagrody.js, decydujac
   * o premii albo karze w XP. Po tej zmianie kolumna pokazuje TE SAMA wielkosc,
   * na ktorej opiera sie punktacja - wczesniej pokazywala co innego.
   *
   * Obie postacie to ten sam zapas wzgledem terminu, wiec sortowanie po tej kolumnie
   * pozostaje sensowne. Dodatkowo grupa() i tak spycha zadania zakonczone na dol,
   * wiec wartosci zamrozone i biezace nie przeplataja sie na ekranie.
   */
  function dniDoTerminu(z, dzisiaj) {
    const termin = numerDnia(z.termin);
    if (termin === null) return null;

    // Zamkniete zadanie: liczymy wzgledem dnia zamkniecia, nie wzgledem dzisiaj.
    const zakonczenie = numerDnia(z.czas_zakonczenia);
    if (zakonczenie !== null) return termin - zakonczenie;

    const dzien = numerDnia(dzisiaj);
    if (dzien === null) return null;

    return termin - dzien;
  }

  /**
   * Czy wartosc kolumny "Dni do terminu" jest ZAMROZONA (policzona w chwili
   * zamkniecia zadania), a nie biezaca. Interfejs wyswietla ja wtedy przygaszona,
   * zeby przy skanowaniu wzrokiem nie mylila sie z licznikiem, ktory jeszcze biegnie.
   */
  function dniDoTerminuZamrozone(z) {
    return numerDnia(z.termin) !== null && numerDnia(z.czas_zakonczenia) !== null;
  }

  /*
    USUNIETE: czasTrwania(z) liczone z dat start/koniec.

    Zastapilo je RECZNE pole `czas_trwania_godziny`, wpisywane przy zadaniu.
    Powod: roznica dat mowila tylko, ile dni zadanie bylo otwarte, a nie ile
    faktycznie zajelo pracy - a to drugie jest potrzebne do naliczania XP.
  */

  /**
   * Czy zadanie ma komplet danych potrzebnych do naliczenia XP?
   *
   * Sam wynik XP liczy serwer (lib/nagrody.js) - tutaj sprawdzamy wylacznie
   * OBECNOSC pol, zeby interfejs mogl pokazac wskazowke. Powielanie calego
   * silnika w przegladarce dalo by dwie implementacje tych samych regul.
   */
  function maDaneDoXp(z) {
    const wypelnione = (w) => w !== null && w !== undefined && String(w).trim() !== '';
    return wypelnione(z.trudnosc) && wypelnione(z.czas_trwania_godziny);
  }

  // ==========================================================================
  // Filtrowanie
  // ==========================================================================

  /*
    Ksztalt obiektu `filtry`:
      { nazwa: string, stany: Set, priorytety: Set, klienci: Set, od: string, do: string }
    Pusty zbior = "nie filtruj po tym polu". Pola lacza sie przez ORAZ,
    zaznaczenia w obrebie jednego pola przez LUB.
  */

  function pasujeNazwa(z, filtry) {
    if (!filtry.nazwa) return true;
    // Zwykly "zawiera", bez rozrozniania wielkosci liter.
    return (z.nazwa || '').toLocaleLowerCase('pl').includes(filtry.nazwa);
  }

  function pasujeStan(z, filtry) {
    return filtry.stany.size === 0 || filtry.stany.has(z.stan);
  }

  function pasujePriorytet(z, filtry) {
    return filtry.priorytety.size === 0 || filtry.priorytety.has(z.priorytet);
  }

  /*
    Wspolna regula dla filtrow, ktore moga dzialac w dwoch trybach.

    'uwzglednij' (domyslny) - zostaw tylko zaznaczone wartosci,
    'wyklucz'               - zostaw wszystko OPROCZ zaznaczonych.

    Tryb wykluczania istnieje dla pol o wielu wartosciach: przy 41 projektach
    zaznaczenie 40, zeby ukryc jeden, jest bezuzyteczne.

    Pusty zbior znaczy "brak filtra" w OBU trybach - inaczej przelaczenie na
    "wyklucz" bez zaznaczenia czegokolwiek chowaloby cala tabele.

    Wartosc nie moze byc jednoczesnie zaznaczona i wykluczona: tryb jest jeden
    dla calej listy, wiec konflikt, ktory trzeba by rozstrzygac pierwszenstwem,
    nie ma jak powstac.
  */
  function pasujeZbior(wartosc, zbior, tryb) {
    if (!zbior || zbior.size === 0) return true;
    const zaznaczona = zbior.has(wartosc);
    return tryb === 'wyklucz' ? !zaznaczona : zaznaczona;
  }

  function pasujeObszar(z, filtry) {
    // Zadanie bez obszaru ma null - Set go nie zawiera, wiec w trybie
    // "uwzglednij" odpada, a w trybie "wyklucz" zostaje. Oba wyniki sa poprawne.
    return pasujeZbior(z.obszar, filtry.obszary, filtry.obszaryTryb);
  }

  /*
    Filtr po projekcie. Zbior zawiera ID projektow (liczby), nie nazwy:
    nazwa moze sie zmienic albo powtorzyc, id jest stabilne.

    Sprawdzenie `filtry.projekty` na istnienie, bo starsze wywolania (i testy)
    moga podawac obiekt filtrow bez tego pola.
  */
  function pasujeProjekt(z, filtry) {
    return pasujeZbior(z.projekt_id, filtry.projekty, filtry.projektyTryb);
  }

  /*
    Gorna granica TERMINU - podstawa domyslnego widoku "najblizszy tydzien".

    Rozni sie od filtra "Zakres dat" dwiema rzeczami i dlatego jest osobna regula,
    a nie jego konfiguracja:

    1. ZAKRES OTWARTY Z LEWEJ. Nie ma dolnej granicy, wiec zadania PRZETERMINOWANE
       zostaja widoczne. Ukrycie zaleglosci byloby gorsze niz problem, ktory
       domyslny widok rozwiazuje.

    2. ZADANIE BEZ TERMINU PRZECHODZI. "Zakres dat" odsiewa zadania bez zadnej
       z trzech dat (patrz pasujeZakresDat) - tutaj byloby to szkodliwe, bo
       zadanie bez terminu to wlasnie takie, o ktorym najlatwiej zapomniec,
       a zniknieloby bez sladu.

    Patrzymy WYLACZNIE na termin. "Zakres dat" dopuszcza dopasowanie takze przez
    okres aktywnosci (start/zakonczenie), przez co zadanie z odleglym terminem,
    ale wypelnionym startem, wchodziloby do widoku "najblizszy tydzien" wbrew nazwie.
  */
  function pasujeTerminDo(z, filtry) {
    const granica = numerDnia(filtry.terminDo);
    if (granica === null) return true; // brak granicy = brak filtra

    const termin = numerDnia(z.termin);
    if (termin === null) return true; // bez terminu - patrz punkt 2 wyzej

    return termin <= granica;
  }

  /*
    Dopasowanie do zakresu dat [OD, DO].

    Zadanie pasuje, jesli spelnia CO NAJMNIEJ JEDEN z dwoch warunkow:

      a) TERMIN jest wypelniony i miesci sie w zakresie;
      b) AKTYWNOSC zadania nachodzi na zakres, czyli start jest wypelniony,
         zaczyna sie nie pozniej niz DO, a konczy nie wczesniej niz OD.

    Kazdy warunek sprawdzany jest NIEZALEZNIE - zadanie bez terminu moze pasowac
    przez b), a zadanie bez startu przez a). Zadanie bez zadnej z trzech dat
    nie pasuje nigdy (oba warunki wymagaja swojej daty).

    PUSTY czas_zakonczenia = zadanie wciaz trwa, wiec warunek konca jest spelniony
    (zadanie traktujemy jako otwarte, bez daty zamkniecia). Praktyczna roznica wobec
    wariantu "trwa dokladnie do dzisiaj" pojawia sie tylko dla zakresu w calosci
    w przyszlosci (OD > dzisiaj); zaden z presetow takiego zakresu nie tworzy.

    Porownania ida na PELNYCH DNIACH KALENDARZOWYCH - tak samo jak kolumny wyliczane.
  */
  function pasujeZakresDat(z, filtry) {
    const od = numerDnia(filtry.od);
    const doDnia = numerDnia(filtry.do);
    if (od === null && doDnia === null) return true; // zakres nieustawiony = brak filtra

    const termin = numerDnia(z.termin);
    const start = numerDnia(z.start_zadania);
    const koniec = numerDnia(z.czas_zakonczenia);

    const przezTermin =
      termin !== null && (od === null || termin >= od) && (doDnia === null || termin <= doDnia);

    const przezAktywnosc =
      start !== null &&
      (doDnia === null || start <= doDnia) &&
      (koniec === null || od === null || koniec >= od);

    return przezTermin || przezAktywnosc;
  }

  /** Zadania spelniajace WSZYSTKIE aktywne filtry. */
  function filtrowane(lista, filtry) {
    return lista.filter(
      (z) =>
        pasujeNazwa(z, filtry) &&
        pasujeStan(z, filtry) &&
        pasujePriorytet(z, filtry) &&
        pasujeObszar(z, filtry) &&
        pasujeProjekt(z, filtry) &&
        pasujeTerminDo(z, filtry) &&
        pasujeZakresDat(z, filtry)
    );
  }

  /** Ile pol filtrow jest aktywnych (do znacznika przy zwinietym panelu). */
  function ileAktywnych(filtry) {
    return [
      filtry.nazwa !== '',
      filtry.stany.size > 0,
      filtry.priorytety.size > 0,
      filtry.obszary.size > 0,
      Boolean(filtry.projekty && filtry.projekty.size > 0),
      Boolean(filtry.terminDo),
      filtry.od !== '' || filtry.do !== '',
    ].filter(Boolean).length;
  }

  // ==========================================================================
  // Sortowanie
  // ==========================================================================

  /*
    REGULY (w tej kolejnosci):
    1. Zadania zakonczone zawsze na dole - niezaleznie od wybranej kolumny i kierunku.
    2. W obrebie grupy: wybrana kolumna, rosnaco albo malejaco.
    3. Puste wartosci zawsze na koncu swojej grupy, TAKZE przy sortowaniu malejaco.
    4. Remisy rozstrzyga id rosnaco - kolejnosc ma byc powtarzalna.
  */

  /**
   * Definicje kolumn sortowania. Klucz odpowiada atrybutowi data-kolumna
   * w naglowku tabeli (public/zadania.html).
   *
   * Zwracamy je z funkcji, bo czesc potrzebuje slownikow (kolejnosc stanow)
   * i biezacej daty (kolumna "Dni do terminu").
   *
   * Typy: 'liczba' - odejmowanie, 'tekst' - localeCompare('pl'),
   *       'znacznik' - data, porownanie TEKSTOWE.
   *
   * Znacznik wystepuje w dwoch postaciach: 'YYYY-MM-DD' (calodzienne)
   * i 'YYYY-MM-DDTHH:MM'. Porownanie tekstowe dziala dla obu, bo pierwsze
   * 10 znakow to zawsze data o stalej szerokosci - a przy tym samym dniu
   * krotsza postac jest prefiksem dluzszej, wiec zadanie calodzienne wypada
   * PRZED zadaniem o konkretnej godzinie. Taka kolejnosc jest zamierzona:
   * "caly dzien" zaczyna sie nie pozniej niz jakakolwiek godzina w tym dniu.
   */
  function kolumnySortowania(slowniki, dzisiaj) {
    return {
      id: { typ: 'liczba', wartosc: (z) => z.id },
      // Stan wedlug kolejnosci ze slownika (Plan, Czeka, W trakcie...),
      // a nie alfabetycznie - alfabetyczna kolejnosc stanow nic nie znaczy.
      stan: {
        typ: 'liczba',
        wartosc: (z) => {
          const i = slowniki.stany.indexOf(z.stan);
          return i === -1 ? slowniki.stany.length : i; // stan spoza slownika laduje na koncu
        },
      },
      nazwa: { typ: 'tekst', wartosc: (z) => z.nazwa },
      // Po NUMERZE priorytetu, nie po etykiecie - alfabetycznie wyszloby
      // Brak, Niski, Pilne, Sredni, Wysoki, czyli kolejnosc bez sensu.
      priorytet: { typ: 'liczba', wartosc: (z) => z.priorytet },
      obszar: { typ: 'tekst', wartosc: (z) => z.obszar },
      projekt_id: { typ: 'liczba', wartosc: (z) => z.projekt_id },
      start_zadania: { typ: 'znacznik', wartosc: (z) => z.start_zadania },
      termin: { typ: 'znacznik', wartosc: (z) => z.termin },
      dni_do_terminu: { typ: 'liczba', wartosc: (z) => dniDoTerminu(z, dzisiaj) },
      czas_zakonczenia: { typ: 'znacznik', wartosc: (z) => z.czas_zakonczenia },
      czas_trwania_godziny: { typ: 'liczba', wartosc: (z) => z.czas_trwania_godziny },
      trudnosc: { typ: 'liczba', wartosc: (z) => z.trudnosc },
      /*
        XP przychodzi z serwera gotowe (routes/zadania.js) - tutaj tylko wybieramy
        te sama liczbe, ktora widac w kolumnie: przyznane dla zadan zrobionych,
        wartosc bazowa dla otwartych. Sortowanie po innej wartosci niz wyswietlana
        wygladaloby jak usterka, bo wiersze ustawialyby sie wbrew temu, co widac.

        Zadnego wzoru tu NIE ma i byc nie moze - silnik XP zyje wylacznie
        w lib/nagrody.js po stronie serwera.
      */
      xp: {
        typ: 'liczba',
        wartosc: (z) => (z.stan === slowniki.stanZakonczony ? z.xp : z.xp_bazowe),
      },
    };
  }

  /**
   * Brak wartosci: null, undefined albo pusty tekst.
   * Zero NIE jest brakiem - priorytet 0 ("Brak") to prawidlowa wartosc do sortowania.
   */
  function pusta(w) {
    return w === null || w === undefined || w === '';
  }

  /** Numer grupy: 0 = aktywne, 1 = zakonczone. Grupa ma pierwszenstwo przed kolumna. */
  function grupa(z, slowniki) {
    return z.stan === slowniki.stanZakonczony ? 1 : 0;
  }

  /**
   * Zwraca zadania w kolejnosci wyswietlania.
   * @param {Array} lista
   * @param {{kolumna: string, kierunek: string}} sortowanie
   * @param {object} slowniki
   * @param {string} dzisiaj 'YYYY-MM-DD' - potrzebne kolumnie "Dni do terminu"
   */
  function posortowane(lista, sortowanie, slowniki, dzisiaj) {
    const kolumny = kolumnySortowania(slowniki, dzisiaj);
    const definicja = kolumny[sortowanie.kolumna];

    const porownajWKolumnie = (a, b) => {
      if (!definicja) return 0;

      const wa = definicja.wartosc(a);
      const wb = definicja.wartosc(b);

      const pustaA = pusta(wa);
      const pustaB = pusta(wb);
      if (pustaA && pustaB) return 0;
      if (pustaA) return 1; // puste na koniec - przed zwrotem kierunku, wiec go nie dotyczy
      if (pustaB) return -1;

      let wynik;
      if (definicja.typ === 'tekst') wynik = String(wa).localeCompare(String(wb), 'pl');
      else if (definicja.typ === 'znacznik') wynik = wa < wb ? -1 : wa > wb ? 1 : 0;
      else wynik = wa - wb;

      return sortowanie.kierunek === 'malejaco' ? -wynik : wynik;
    };

    return [...lista].sort((a, b) => {
      const roznicaGrup = grupa(a, slowniki) - grupa(b, slowniki);
      if (roznicaGrup !== 0) return roznicaGrup;

      const wynik = porownajWKolumnie(a, b);
      if (wynik !== 0) return wynik;

      return a.id - b.id;
    });
  }

  // ==========================================================================
  // Domyslne ograniczenie widoku
  // ==========================================================================

  /*
    Ktore stany sa zaznaczone przy otwarciu strony.

    Tabela z 537 wierszami buduje ~37 000 elementow <option> (piec list rozwijanych
    na wiersz, w tym lista projektow), co daje ~290 ms na KAZDE przerysowanie -
    a renderuj() leci przy kazdym nacisnieciu klawisza w filtrze nazwy.
    Ograniczenie do samych aktywnych schodzi do ~30 ms.

    Ograniczenie realizujemy ZWYKLYM FILTREM STANU, a nie osobna warstwa nad nim:
    dzieki temu panel filtrow pokazuje prawde o tym, co widac, znacznik filtrow
    sie zapala, a "Wyczysc filtry" dziala jako pokazanie wszystkiego. Gdyby odsiew
    siedzial obok filtrow, po pol roku wygladaloby to jak zgubione dane.

    Zwracamy WSZYSTKIE stany poza koncowym - a nie sztywna liste - zeby dopisanie
    stanu do config/slowniki.js od razu wchodzilo do widoku domyslnego.
  */
  function domyslneStany(slowniki) {
    return (slowniki.stany || []).filter((s) => s !== slowniki.stanZakonczony);
  }

  /*
    Ile dni do przodu siega widok domyslny. Razem z domyslneStany daje regule
    "aktywne zadania na najblizszy tydzien".
  */
  const DNI_DOMYSLNEGO_WIDOKU = 7;

  /**
   * Gorna granica terminu w widoku domyslnym: dzisiaj + 7 dni.
   *
   * Dolnej granicy NIE MA i to jest celowe - zadania po terminie zostaja widoczne.
   * Zadania bez terminu tez przechodza (patrz pasujeTerminDo).
   */
  /*
    Doklada do wyniku filtrowania zadania WYMUSZONE - pokazywane mimo filtrow.

    Sluzy nowo utworzonym i zduplikowanym zadaniom: widok domyslny odsiewa po stanie
    i terminie, wiec kopia zadania zrobionego albo zadania z odleglym terminem znikala
    natychmiast po powstaniu i nie bylo jak do niej dotrzec.

    NIE zmienia filtrow - to wyjatek dolozony do wyniku, zeby nie mieszac
    uzytkownikowi w ustawieniach, ktorych sam nie ruszal. Kolejnosc ustala
    dopiero sortowanie, wiec wiersz ląduje w swoim NATURALNYM miejscu:
    duplikat obok oryginalu, nowe zadanie tam, gdzie wynika z terminu.
  */
  function zWymuszonymi(przefiltrowane, wszystkie, wymuszoneId) {
    if (!wymuszoneId || wymuszoneId.size === 0) return przefiltrowane;

    const juzSa = new Set(przefiltrowane.map((z) => z.id));
    const dolozone = wszystkie.filter((z) => wymuszoneId.has(z.id) && !juzSa.has(z.id));
    return dolozone.length === 0 ? przefiltrowane : [...przefiltrowane, ...dolozone];
  }

  function domyslnyTerminDo(dzisiaj) {
    return dataPlusDni(dzisiaj, DNI_DOMYSLNEGO_WIDOKU);
  }

  return {
    dniDoTerminu,
    dniDoTerminuZamrozone,
    maDaneDoXp,
    filtrowane,
    ileAktywnych,
    posortowane,
    kolumnySortowania,
    domyslneStany,
    domyslnyTerminDo,
    zWymuszonymi,
    DNI_DOMYSLNEGO_WIDOKU,
    // eksportowane do testow
    pasujeZbior,
    pasujeTerminDo,
  };
})();
