/**
 * REST API dla tabeli `zadania`.
 *
 *   GET    /api/zadania       - wszystkie zadania
 *   POST   /api/zadania       - nowy rekord z wartosciami domyslnymi, zwraca gotowy wiersz
 *   POST   /api/zadania/szybkie - zadanie z jednego zdania, termin z jego poczatku
 *   PATCH  /api/zadania/:id   - aktualizacja wybranych pol (edycja inline w tabeli)
 *   DELETE /api/zadania/:id   - usuniecie
 *
 * Kolumny wyliczane ("Dni do terminu") powstaja w przegladarce przy renderowaniu
 * (public/js/zadania.js) i NIE sa tu liczone ani przechowywane.
 *
 * WYJATKIEM jest XP: kazde zadanie wyjezdza stad z polami xp, xp_bazowe
 * i xp_brakuje_danych. Powod przy funkcji zXp() nizej - w skrocie: silnik XP ma
 * miec jedna implementacje, a jest nia lib/nagrody.js po stronie serwera.
 */

const express = require('express');
const db = require('../db');
const { STANY, PRIORYTETY, STAN_ZAKONCZONY } = require('../config/slowniki');
const nagrody = require('../lib/nagrody');
// Normalizacja dat siedzi w lib/daty.js, bo korzysta z niej takze import z pliku.
const { znormalizujZnacznikCzasu } = require('../lib/daty');
const { rozpoznajTermin, potwierdzenie } = require('../lib/termin-z-tekstu');

const router = express.Router();

// Kolumny, ktore wolno zmieniac przez API. Whitelist, a nie blacklist:
// nic spoza tej listy nie trafi do zapytania SQL (id i created_at sa nietykalne).
// Kolejnosc odpowiada kolejnosci kolumn w tabeli na ekranie.
const POLA_EDYTOWALNE = [
  'stan',
  'nazwa',
  'priorytet',
  // trudnosc jest NIEZALEZNA od priorytetu: priorytet mowi jak pilne,
  // trudnosc - ile zadanie bylo warte przy naliczaniu XP.
  'trudnosc',
  'czas_trwania_godziny',
  'obszar',
  // Przypisanie do projektu. FK z ON DELETE SET NULL - patrz migracja 6.
  'projekt_id',
  'start_zadania',
  'termin',
  'czas_zakonczenia',
];

// Pola przechowujace znacznik czasu ISO 8601 w postaci YYYY-MM-DDTHH:MM.
const POLA_CZASOWE = ['start_zadania', 'termin', 'czas_zakonczenia'];

const DOZWOLONE_PRIORYTETY = PRIORYTETY.map((p) => p.numer);

// Nazwa nadawana nowo dodanemu zadaniu. Pusty string tez jest dozwolony w bazie
// (kolumna ma DEFAULT ''), ale wiersz z nazwa zastepcza latwiej odnalezc wzrokiem.
const NAZWA_DOMYSLNA = 'Nowe zadanie';

// --- pomocnicze -----------------------------------------------------------

/** Blad z kodem HTTP - lapie go middleware bledow w server.js. */
function blad(status, wiadomosc) {
  const e = new Error(wiadomosc);
  e.status = status;
  return e;
}

/**
 * Sprowadza wartosc z requestu do postaci gotowej do zapisu w SQLite.
 * Rzuca bledem 400, jesli wartosc jest niepoprawna.
 */
function znormalizuj(pole, wartosc) {
  // Priorytet jest liczba, wiec ma wlasna sciezke - reszta funkcji operuje na tekstach.
  if (pole === 'priorytet') {
    /*
      Zawezamy typ PRZED konwersja, bo Number() jest zbyt uczynne:
      Number('') i Number(null) daja 0, a Number(true) daje 1 - wszystkie trzy
      wpadlyby na liste dozwolonych priorytetow jako poprawna wartosc.
      Priorytet nie ma stanu "pusty" - kazde zadanie ma jakis (domyslnie 2).
    */
    const typPoprawny =
      typeof wartosc === 'number' || (typeof wartosc === 'string' && wartosc.trim() !== '');
    const numer = typPoprawny ? Number(wartosc) : NaN;

    if (!Number.isInteger(numer) || !DOZWOLONE_PRIORYTETY.includes(numer)) {
      throw blad(
        400,
        `Invalid priority "${wartosc}". Allowed: ${DOZWOLONE_PRIORYTETY.join(', ')}.`
      );
    }
    return numer;
  }

  /*
    Trudnosc i czas trwania sa OPCJONALNE - w odroznieniu od priorytetu wolno je
    wyczyscic. Puste pole oznacza po prostu, ze zadanie nie liczy sie do XP.
  */
  if (pole === 'trudnosc' || pole === 'czas_trwania_godziny') {
    if (wartosc === null || wartosc === undefined || wartosc === '') return null;

    // To samo zawezenie typu co wyzej: Number('') i Number(null) daja 0.
    const typPoprawny =
      typeof wartosc === 'number' || (typeof wartosc === 'string' && wartosc.trim() !== '');
    const liczba = typPoprawny ? Number(wartosc) : NaN;

    if (pole === 'trudnosc') {
      if (!Number.isInteger(liczba) || liczba < 1 || liczba > 3) {
        throw blad(400, `Difficulty must be an integer 1-3, got "${wartosc}".`);
      }
      return liczba;
    }

    // Czas trwania jest REAL - dopuszczamy ulamki godzin (0.5h itd.).
    if (!Number.isFinite(liczba) || liczba < 0) {
      throw blad(400, `Duration must be a non-negative number, got "${wartosc}".`);
    }
    return liczba;
  }

  /*
    Przypisanie do projektu. Puste = zadanie luzne, poza projektem.
    Istnienie projektu pilnuje klucz obcy w bazie - blad SQLite zamieniamy
    nizej na czytelna odpowiedz 400.
  */
  if (pole === 'projekt_id') {
    if (wartosc === null || wartosc === undefined || wartosc === '') return null;

    const typPoprawny =
      typeof wartosc === 'number' || (typeof wartosc === 'string' && wartosc.trim() !== '');
    const numer = typPoprawny ? Number(wartosc) : NaN;

    if (!Number.isInteger(numer) || numer <= 0) {
      throw blad(400, `Invalid project id "${wartosc}".`);
    }
    return numer;
  }

  // Puste pole = brak wartosci = NULL w bazie (dotyczy dat i obszaru).
  if (wartosc === null || wartosc === undefined || wartosc === '') {
    if (pole === 'nazwa') return '';
    if (pole === 'stan') throw blad(400, 'Field "stan" cannot be empty.');
    return null;
  }

  if (typeof wartosc !== 'string') {
    throw blad(400, `Field "${pole}" must be text.`);
  }

  const tekst = wartosc.trim();
  if (tekst === '') return pole === 'nazwa' ? '' : null;

  if (POLA_CZASOWE.includes(pole)) {
    const znacznik = znormalizujZnacznikCzasu(tekst);
    if (!znacznik) {
      throw blad(
        400,
        `Field "${pole}": expected a YYYY-MM-DDTHH:MM timestamp, got "${tekst}".`
      );
    }
    return znacznik;
  }

  // `stan` walidujemy twardo - to zamknieta lista, od ktorej zaleza przyszle statystyki.
  if (pole === 'stan' && !STANY.includes(tekst)) {
    throw blad(400, `Unknown status "${tekst}". Allowed: ${STANY.join(', ')}.`);
  }

  // `obszar` NIE jest walidowany wobec listy - to lista podpowiedzi,
  // a stare rekordy maja prawo zawierac wartosci, ktorych juz nie ma w slowniku.

  return tekst;
}

/** Zamienia :id z URL-a na liczbe albo rzuca bledem 400. */
function idZParametru(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw blad(400, 'Invalid task id.');
  return id;
}

// --- zapytania SQL (przygotowane raz, potem tylko wykonywane) --------------

// Sortowanie dzieje sie w przegladarce (public/js/zadania.js), wiec z bazy bierzemy
// dane w najprostszej, przewidywalnej kolejnosci - po id.
const pobierzWszystkie = db.prepare('SELECT * FROM zadania ORDER BY id');
const pobierzJedno = db.prepare('SELECT * FROM zadania WHERE id = ?');
/*
  Nowe zadanie dostaje TERMIN na dzisiaj, a start_zadania zostaje PUSTY.

  Odwrocenie wczesniejszej decyzji (domyslny byl start). Powod jest praktyczny:
  zadanie prawie zawsze dopisuje sie po to, zeby cos zrobic NA jakis dzien,
  a nie po to, by odnotowac, kiedy sie zaczelo. Data startu bywa nieznana albo
  nieistotna, wiec wypelniona z gory tylko zasmiecala rekord.

  Date wyznacza SQLite po stronie SERWERA (strftime z 'localtime'), a nie
  przegladarka - dzieki temu wynik nie zalezy od strefy czasowej ani od zegara
  komputera, z ktorego akurat korzystasz.

  BEZ GODZINY: nowe zadanie jest calodzienne. Konkretna pora to swiadomy wybor,
  ktory robi sie ikona zegara w komorce daty.
*/
const wstawNowe = db.prepare(`
  INSERT INTO zadania (nazwa, termin)
  VALUES (?, strftime('%Y-%m-%d', 'now', 'localtime'))
`);

// Ten sam zegar i ta sama strefa co termin domyslny wyzej.
const dzisiaj = db.prepare("SELECT strftime('%Y-%m-%d', 'now', 'localtime')").pluck();

/*
  Szybkie zadanie z telefonu. Trudnosc i czas sa wpisane z gory, bo bez nich zadanie
  nie liczy sie do XP, a przy dyktowaniu nikt ich nie poda.
*/
const wstawSzybkie = db.prepare(`
  INSERT INTO zadania (nazwa, termin, trudnosc, czas_trwania_godziny)
  VALUES (@nazwa, @termin, 1, 0.5)
`);

/*
  Duplikat zadania.

  Kopiujemy opis PRACY DO WYKONANIA, a nie jej historii - stad dwa swiadome wyjatki:
  - `stan` startuje od domyslnego z kolumny (Plan), nie z oryginalu,
  - `czas_zakonczenia` zostaje pusty.

  To nie jest kosmetyka. XP liczy sie z zadan zakonczonych, wiec skopiowanie
  "Zrobione" razem z data zamkniecia doliczyloby punkty za prace, ktorej nikt
  nie wykonal - i to od razu, bez zadnej akcji uzytkownika. Regula siedzi
  w SQL-u, a nie w przegladarce, zeby nie dalo sie jej obejsc.
*/
const wstawDuplikat = db.prepare(`
  INSERT INTO zadania
    (nazwa, obszar, projekt_id, priorytet, trudnosc, czas_trwania_godziny, termin, start_zadania)
  SELECT
    nazwa || ' (kopia)', obszar, projekt_id, priorytet, trudnosc,
    czas_trwania_godziny, termin, start_zadania
  FROM zadania WHERE id = ?
`);
const usun = db.prepare('DELETE FROM zadania WHERE id = ?');

// --- trasy ----------------------------------------------------------------

/*
  XP DOKLADANE DO KAZDEJ ODPOWIEDZI

  Kolumna "XP" w tabeli zadan pokazuje wynik silnika z lib/nagrody.js. Liczy go
  SERWER, a nie przegladarka, i to jest decyzja, nie wygoda: reguly naliczania
  maja miec JEDNA implementacje. Przepisanie ich do public/js dalo by druga kopie,
  ktora rozjezdza sie po cichu - dokladnie tak, jak rozjechal sie kiedys numerDnia.
  Granica jest zapisana takze przy maDaneDoXp() w public/js/reguly-zadan.js.

  Doklejamy dwie liczby, bo odpowiadaja na dwa rozne pytania:

    xp        - ile zadanie NAPRAWDE dalo. Zero, dopoki nie jest zrobione.
    xp_bazowe - ile jest warte samo w sobie: godziny x przelicznik trudnosci,
                BEZ mnoznika za termin.

  xp_bazowe celowo nie uwzglednia terminowosci. Mnoznik zalezy od daty zakonczenia,
  ktorej jeszcze nie ma, wiec kazda jego prognoza byla by zgadywaniem - a liczba
  w tabeli zmienialaby sie sama z uplywem dni, mimo ze nikt nic nie tknal.

  Koszt jest zerowy: to czysta arytmetyka na polach, ktore i tak sa juz w pamieci.
*/
function zXp(zadanie) {
  const { xp, brakujaceDane } = nagrody.xpZadania(zadanie, STAN_ZAKONCZONY);

  /*
    Wartosc bazowa liczymy przez ten sam silnik - podstawiamy zadanie zrobione
    i bez dat, zeby dostac sama podstawe. Gdybysmy przepisali tu wzor recznie,
    powstalaby ta druga implementacja, ktorej caly ten komentarz zabrania.
  */
  const bazowe = nagrody.xpZadania(
    {
      stan: STAN_ZAKONCZONY,
      trudnosc: zadanie.trudnosc,
      czas_trwania_godziny: zadanie.czas_trwania_godziny,
      termin: null,
      czas_zakonczenia: null,
    },
    STAN_ZAKONCZONY
  );

  return {
    ...zadanie,
    xp,
    xp_bazowe: bazowe.brakujaceDane ? null : bazowe.xp,
    xp_brakuje_danych: brakujaceDane,
  };
}


router.get('/', (req, res) => {
  res.json(pobierzWszystkie.all().map(zXp));
});

router.post('/', (req, res) => {
  // Nowy wiersz dostaje nazwe zastepcza, stan i priorytet domyslny (z DEFAULT kolumny)
  // oraz dzisiejszy TERMIN (calodzienny). Reszte uzupelniasz w tabeli.
  // Frontend po dodaniu zaznacza nazwe, wiec pierwsze wpisane znaki ja nadpisuja.
  const wynik = wstawNowe.run(NAZWA_DOMYSLNA);
  res.status(201).json(zXp(pobierzJedno.get(wynik.lastInsertRowid)));
});

/*
  POST /api/zadania/szybkie {"tekst": "jutro nadac paczke"} -> 201 z nowym rekordem
  i polem `potwierdzenie` ("Nadac paczke, jutro") do odczytania na telefonie.

  Osobna trasa, a nie POST + PATCH: zadanie powstaje jednym zapytaniem, wiec przerwane
  polaczenie nie zostawia pustego "Nowe zadanie". Reguly sa w lib/termin-z-tekstu.js.
*/
router.post('/szybkie', (req, res) => {
  const tekst = req.body?.tekst;
  if (typeof tekst !== 'string') throw blad(400, 'Field "tekst" must be text.');

  const dzis = dzisiaj.get();
  const zadanie = rozpoznajTermin(tekst, dzis);
  if (!zadanie) throw blad(400, 'Field "tekst" cannot be empty.');

  const wynik = wstawSzybkie.run(zadanie);
  res.status(201).json({ ...zXp(pobierzJedno.get(wynik.lastInsertRowid)), potwierdzenie: potwierdzenie(zadanie, dzis) });
});

/*
  POST /api/zadania/:id/duplikuj -> 201 z nowym rekordem.

  Osobna trasa, a nie POST + PATCH z przegladarki: kopia powstaje jednym
  zapytaniem, wiec nie ma momentu, w ktorym w bazie siedzi rekord w polowie
  przepisany. Zasada "duplikat nie dziedziczy stanu ani daty zakonczenia"
  jest tym samym wymuszona po stronie serwera.
*/
router.post('/:id/duplikuj', (req, res) => {
  const id = idZParametru(req);

  if (!pobierzJedno.get(id)) throw blad(404, `There is no task with id ${id}.`);

  const wynik = wstawDuplikat.run(id);
  res.status(201).json(zXp(pobierzJedno.get(wynik.lastInsertRowid)));
});

router.patch('/:id', (req, res) => {
  const id = idZParametru(req);

  if (!pobierzJedno.get(id)) throw blad(404, `There is no task with id ${id}.`);

  // Bierzemy z body tylko pola z whitelisty i normalizujemy ich wartosci.
  const doZapisu = {};
  for (const pole of POLA_EDYTOWALNE) {
    if (Object.prototype.hasOwnProperty.call(req.body, pole)) {
      doZapisu[pole] = znormalizuj(pole, req.body[pole]);
    }
  }

  const pola = Object.keys(doZapisu);
  if (pola.length === 0) throw blad(400, 'No fields to update.');

  // Nazwy kolumn pochodza z whitelisty, wiec sklejenie ich w SQL jest bezpieczne.
  // Wartosci ida wylacznie przez parametry (@pole), nigdy przez konkatenacje.
  const przypisania = pola.map((p) => `${p} = @${p}`).join(', ');

  try {
    db.prepare(`UPDATE zadania SET ${przypisania} WHERE id = @id`).run({ ...doZapisu, id });
  } catch (e) {
    // Klucz obcy odrzuca przypisanie do nieistniejacego projektu - zamieniamy
    // surowy blad SQLite na czytelny komunikat dla interfejsu.
    if (e.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      throw blad(400, `There is no project with id ${doZapisu.projekt_id}.`);
    }
    throw e;
  }

  res.json(zXp(pobierzJedno.get(id)));
});

router.delete('/:id', (req, res) => {
  const id = idZParametru(req);
  const wynik = usun.run(id);
  if (wynik.changes === 0) throw blad(404, `There is no task with id ${id}.`);
  res.status(204).end();
});

module.exports = router;
