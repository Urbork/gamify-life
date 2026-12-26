/*
  Smoke test - formalizacja sprawdzen, ktore wczesniej robilo sie recznie przy kazdej zmianie.

  URUCHOMIENIE:  npm run test:smoke

  CO SPRAWDZA
  1. Zadania:  presety zakresu dat, sortowanie po kazdej kolumnie w obu kierunkach
               (z regula "Zrobione zawsze na dole"), kolumny wyliczane.
  2. Dziennik: filtr nawyku, szukanie tekstowe (w tym wielkosc liter), wlasny zakres dat.
  3. Import:   oba profile odrzucaja te same wiersze z tymi samymi powodami (regresja).
  4. Endpointy: limit rozmiaru zadania - test KOLEJNOSCI middleware w server.js.

  IZOLACJA DANYCH
  Skrypt NIE dotyka data/baza.db. Tworzy wlasny plik w katalogu tymczasowym systemu,
  uruchamia na nim serwer jako osobny proces (BAZA_DANYCH + PORT), a na koniec kasuje
  plik razem z dziennikami WAL. Nawet przerwany w polowie nie zostawi sladu w danych.

  DLACZEGO OSOBNY PROCES SERWERA, A NIE WYWOLANIA FUNKCJI
  Sprawdzenie limitu 413 dotyczy kolejnosci middleware w Expressie. Ma sens wylacznie
  wtedy, gdy zadanie przechodzi przez prawdziwy stos HTTP - wywolanie funkcji routera
  ominelo by dokladnie to, co testujemy.

  DLACZEGO REGULY LADUJA SIE PRZEZ vm
  Filtrowanie i sortowanie to kod przegladarki (public/js/reguly-*.js). Ladujemy go
  w sandboksie dokladnie tak, jak robi to przegladarka kolejnymi <script>. Dzieki temu
  test sprawdza TEN SAM kod, ktory wykonuje aplikacja - a nie jego kopie, ktora
  przechodzilaby takze wtedy, gdy aplikacja jest zepsuta.
*/

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const KATALOG_PROJEKTU = path.join(__dirname, '..');
const PORT = 3999;
const BAZA = path.join(os.tmpdir(), `gamify-smoke-${process.pid}.db`);

// --- raportowanie ---------------------------------------------------------

let zaliczone = 0;
let oblane = 0;

function sprawdz(opis, warunek, szczegoly) {
  if (warunek) {
    zaliczone++;
    console.log(`  PASS  ${opis}`);
  } else {
    oblane++;
    console.log(`  FAIL  ${opis}`);
    if (szczegoly !== undefined) console.log(`        ${szczegoly}`);
  }
}

/** Porownanie tablic - najczestszy ksztalt asercji w tym pliku. */
function sprawdzListe(opis, otrzymane, oczekiwane) {
  const a = JSON.stringify(otrzymane);
  const b = JSON.stringify(oczekiwane);
  sprawdz(opis, a === b, `oczekiwano ${b}, otrzymano ${a}`);
}

function sekcja(tytul) {
  console.log(`\n${tytul}`);
}

// --- daty testowe ---------------------------------------------------------

const MS_W_DNIU = 86400000;
const dwie = (n) => String(n).padStart(2, '0');

const t = new Date();
const DZIS = `${t.getFullYear()}-${dwie(t.getMonth() + 1)}-${dwie(t.getDate())}`;

function numerDnia(iso) {
  const [r, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Date.UTC(r, m - 1, d) / MS_W_DNIU;
}

/*
  WSZYSTKIE daty w zestawie testowym musza byc liczone WZGLEDEM DZISIAJ.

  Data wpisana na sztywno sprawia, ze test przechodzi albo nie w zaleznosci od dnia,
  w ktorym go uruchomisz - a test, ktory czasem pada bez powodu, uczy ignorowania
  czerwonych wynikow. (Tak sie tu juz raz zdarzylo: zadanie G mialo zaszyte
  2026-08-10, wiec do 9 sierpnia "zaczynalo sie jutro", a od 10 sierpnia "dzisiaj",
  i asercja presetu "Dziś" zmienila wynik z dnia na dzien.)
*/

/** Data przesunieta o n dni wzgledem dzisiaj, jako znacznik 'YYYY-MM-DDT00:00'. */
function dzien(n) {
  return dzienOGodzinie(n, '00:00');
}

/** To samo, ale jako SAMA data 'YYYY-MM-DD' - w tej postaci dzialaja pola zakresu. */
function dzienISO(n) {
  return dzien(n).slice(0, 10);
}

/** To samo, ale z podana godzina - do przypadkow granicznych wokol polnocy. */
function dzienOGodzinie(n, godzina) {
  const data = new Date((numerDnia(DZIS) + n) * MS_W_DNIU).toISOString().slice(0, 10);
  return `${data}T${godzina}`;
}

// --- reguly z przegladarki ------------------------------------------------

const kodPrzegladarki = (plik) => fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'js', plik), 'utf8');

/*
  Atrapa przegladarki dla motyw.js, ktory juz przy starcie czyta localStorage i pisze
  w <html> (motyw ma obowiazywac przed pierwszym malowaniem). Tylko to, czego ten plik
  dotyka: pamiec, style i atrybuty <html>, tryb systemu, menu, naglowek i kolor paska.
*/
function atrapaPrzegladarki({ pamiec = {}, ciemny = false, bezPamieci = false, zakladka = null } = {}) {
  const zapis = new Map(Object.entries(pamiec));
  const styl = new Map();
  const zdarzenia = {};
  const sluchaj = (kto) => (nazwa, f) => {
    const klucz = `${kto}:${nazwa}`;
    zdarzenia[klucz] = [...(zdarzenia[klucz] || []), f];
  };
  const zPamiecia = (f) => (...argumenty) => {
    if (bezPamieci) throw new Error('pamiec zablokowana');
    return f(...argumenty);
  };

  const html = {
    dataset: {},
    style: { setProperty: (n, w) => styl.set(n, w), removeProperty: (n) => styl.delete(n) },
  };
  const h1 = { textContent: 'z HTML' };
  const paski = [{ content: '' }, { content: '' }];
  const menu = ['tasks', 'journal', 'stats', 'projects', 'character'].map((klucz) => {
    const podpis = { textContent: `z HTML ${klucz}`, firstChild: {} };
    return {
      dataset: { zakladka: klucz },
      podpis,
      querySelector: () => podpis,
      getAttribute: () => (klucz === zakladka ? 'page' : null),
    };
  });
  const tryb = { matches: ciemny, addEventListener: sluchaj('tryb') };

  const sandbox = {
    console,
    document: {
      documentElement: html,
      title: 'z HTML',
      hidden: false,
      addEventListener: sluchaj('document'),
      getElementById: () => null,
      querySelector: (selektor) => (selektor === '.pasek h1' ? h1 : null),
      querySelectorAll: (selektor) =>
        selektor.includes('theme-color') ? paski : selektor.includes('data-zakladka') ? menu : [],
    },
    window: { matchMedia: () => tryb, addEventListener: sluchaj('window') },
    getComputedStyle: () => ({ getPropertyValue: (n) => styl.get(n) || '' }),
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    localStorage: {
      getItem: zPamiecia((k) => (zapis.has(k) ? zapis.get(k) : null)),
      setItem: zPamiecia((k, w) => zapis.set(k, String(w))),
      removeItem: zPamiecia((k) => zapis.delete(k)),
    },
  };
  vm.createContext(sandbox);
  return {
    sandbox,
    zapis,
    styl,
    html,
    h1,
    paski,
    tryb,
    podpisy: () => menu.map((m) => m.podpis.textContent),
    zglos: (klucz, zdarzenie) => (zdarzenia[klucz] || []).forEach((f) => f(zdarzenie || {})),
  };
}

/** Laduje pliki public/js w jednym sandboksie, tak jak robi to przegladarka. */
function zaladujReguly() {
  const { sandbox } = atrapaPrzegladarki();

  for (const plik of [
    'silnik-motywow.js',
    'motyw.js',
    'filtr-dat.js',
    'reguly-zadan.js',
    'reguly-dziennika.js',
    'reguly-statystyk.js',
    'pola-dziennika.js',
    'pola-zadan.js',
    'pola-projektow.js',
  ]) {
    vm.runInContext(kodPrzegladarki(plik), sandbox, { filename: plik });
  }

  /*
    Moduly deklaruja sie przez `const`, ktore trafia do zakresu leksykalnego kontekstu,
    a NIE staje sie wlasciwoscia obiektu sandboksu (tak samo jak w przegladarce
    top-level `const` nie ladue na `window`). Dlatego wyciagamy je wyrazeniem
    wykonanym w tym samym kontekscie.
  */
  return vm.runInContext(
    '({ silnikMotywow, motyw, filtrDat, regulyZadan, regulyDziennika, regulyStatystyk, polaDziennika, polaZadan, polaProjektow })',
    sandbox
  );
}

// --- serwer ---------------------------------------------------------------

const B = `http://localhost:${PORT}`;

async function zapytaj(metoda, sciezka, cialo) {
  const opcje = { method: metoda, headers: {} };
  if (cialo !== undefined) {
    opcje.headers['Content-Type'] = 'application/json';
    opcje.body = JSON.stringify(cialo);
  }
  const odp = await fetch(B + sciezka, opcje);
  const tresc = odp.status === 204 ? null : await odp.json().catch(() => null);
  return { status: odp.status, tresc };
}

function uruchomSerwer() {
  const proces = spawn(process.execPath, ['server.js'], {
    cwd: KATALOG_PROJEKTU,
    env: { ...process.env, BAZA_DANYCH: BAZA, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let logi = '';
  proces.stdout.on('data', (d) => (logi += d));
  proces.stderr.on('data', (d) => (logi += d));
  proces.on('exit', (kod) => {
    if (kod !== 0 && kod !== null) console.error('Serwer zakonczyl sie kodem', kod, '\n', logi);
  });

  return proces;
}

/** Czeka, az serwer zacznie odpowiadac. Rzuca po ~10 s, zeby test nie wisial w nieskonczonosc. */
async function poczekajNaSerwer() {
  for (let i = 0; i < 100; i++) {
    try {
      const odp = await fetch(`${B}/api/czas`);
      if (odp.ok) return;
    } catch (e) {
      /* jeszcze nie nasluchuje */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Serwer testowy nie wystartowal w 10 sekund.');
}

/*
  Sprzatanie musi POCZEKAC, az proces serwera naprawde sie zakonczy.
  Dopoki zyje, Windows trzyma plik bazy otwarty i kasowanie konczy sie EPERM.
*/
async function posprzataj(proces) {
  if (proces && proces.exitCode === null) {
    await new Promise((resolve) => {
      proces.once('exit', resolve);
      proces.kill();
      // Gdyby proces nie zareagowal, nie blokujemy sprzatania w nieskonczonosc.
      setTimeout(resolve, 3000);
    });
  }

  // WAL zostawia obok bazy jeszcze dwa pliki - kasujemy komplet.
  // maxRetries radzi sobie z chwilowym trzymaniem uchwytu przez system.
  for (const plik of [BAZA, `${BAZA}-wal`, `${BAZA}-shm`]) {
    try {
      fs.rmSync(plik, { force: true, maxRetries: 10, retryDelay: 100 });
    } catch (e) {
      console.error(`Nie udalo sie usunac pliku testowego ${plik}: ${e.message}`);
    }
  }
}

// --- dane testowe ---------------------------------------------------------

/*
  Zadania. Uwaga na pulapke: POST /api/zadania nadaje start_zadania = dzisiaj,
  wiec KAZDE nowe zadanie lapaloby sie do zakresu przez warunek aktywnosci.
  Dlatego kazdy rekord ma wszystkie trzy pola dat ustawione JAWNIE (start_zadania: ''
  tam, gdzie ma go nie byc) - inaczej liczby dla presetow nic by nie znaczyly.
*/
const ZADANIA = [
  { nazwa: 'A termin dzis', stan: 'Plan', priorytet: 3, termin: dzien(0), start_zadania: '' },
  { nazwa: 'B termin jutro', stan: 'Czeka', priorytet: 1, termin: dzien(1), start_zadania: '' },
  { nazwa: 'C termin za 5 dni', stan: 'W trakcie', priorytet: 2, termin: dzien(5), start_zadania: '' },
  { nazwa: 'D termin za 20 dni', stan: 'Blok', priorytet: 4, termin: dzien(20), start_zadania: '' },
  // Zrobione, z kompletem danych do XP: trudnosc 2 x 2h = 4 XP, termin dzis = mnoznik 1.
  {
    nazwa: 'E zrobione dzis',
    stan: 'Zrobione',
    priorytet: 2,
    termin: dzien(0),
    start_zadania: '',
    trudnosc: 2,
    czas_trwania_godziny: 2,
  },
  /*
    Termin czyscimy JAWNIE. Nowy rekord dostaje od serwera termin na dzisiaj,
    wiec "bez zadnych dat" trzeba teraz wymusic - samo pominiecie pola zostawiloby
    wartosc domyslna i zadanie wchodziloby w presety zakresu dat.
  */
  { nazwa: 'F bez zadnych dat', stan: 'Plan', priorytet: 0, start_zadania: '', termin: '' },
  /*
    Para godzin przez polnoc: 23:59 -> 00:01 to niecale 25 godzin, ale DWA dni kalendarzowe.
    Start JUTRO (nie dzis), zeby zadanie bylo poza presetem "Dziś", a weszlo dopiero
    do "Dziś + jutro" - to sprawdza niezaleznosc warunku aktywnosci od warunku terminu.
    Daty licza sie wzgledem dzisiaj, wiec wynik nie zalezy od dnia uruchomienia testu.
  */
  {
    nazwa: 'G trwanie przez polnoc',
    stan: 'Plan',
    priorytet: 2,
    start_zadania: dzienOGodzinie(1, '23:59'),
    czas_zakonczenia: dzienOGodzinie(3, '00:01'),
    termin: '',
    // Czas wpisany recznie - nie ma juz zwiazku z roznica dat powyzej.
    czas_trwania_godziny: 4,
  },
];

const WPISY = [
  { data: '2024-03-05', nawyki: 'Drink Water, Drawing', wdziecznosc: 'Spokojny poranek' },
  { data: '2024-03-15', nawyki: 'Vitamins', bledy: 'Rozmowa z KAROLINĄ poszła źle' },
  { data: '2024-03-25', nawyki: 'Drawing, Vitamins', rozmowa: 'Długa rozmowa z karoliną' },
  { data: '2024-06-10', nawyki: 'Drink Water', sniadanie: 'kawa i kanapki' },
  { data: '2025-01-20', nawyki: '', do_przemyslenia: 'Co dalej?' },
];

// --- testy ----------------------------------------------------------------

async function testujZadania(reguly, slowniki) {
  sekcja('ZADANIA');

  const { tresc: lista } = await zapytaj('GET', '/api/zadania');
  const nazwy = (l) => l.map((z) => z.nazwa);
  const pustyFiltr = () => ({
    nazwa: '',
    stany: new Set(),
    priorytety: new Set(),
    obszary: new Set(),
    projekty: new Set(),
    od: '',
    do: '',
  });

  sprawdz(`zestaw testowy zaladowany (${lista.length} zadan)`, lista.length === ZADANIA.length);

  // --- kolumny wyliczane ---
  const znajdz = (n) => lista.find((z) => z.nazwa === n);
  sprawdz(
    'Dni do terminu: termin dzisiaj -> 0',
    reguly.regulyZadan.dniDoTerminu(znajdz('A termin dzis'), DZIS) === 0
  );
  sprawdz(
    'Dni do terminu: termin za 5 dni -> 5',
    reguly.regulyZadan.dniDoTerminu(znajdz('C termin za 5 dni'), DZIS) === 5
  );
  sprawdz(
    'Dni do terminu: brak terminu -> null',
    reguly.regulyZadan.dniDoTerminu(znajdz('F bez zadnych dat'), DZIS) === null
  );
  /*
    Kolumna "Czas trwania (dni)" liczona z roznicy dat zostala USUNIETA -
    zastapilo ja reczne pole `czas_trwania_godziny`. Zamiast niej sprawdzamy
    wskaznik kompletnosci danych do XP.
  */
  sprawdz(
    'maDaneDoXp: komplet trudnosci i czasu -> true',
    reguly.regulyZadan.maDaneDoXp({ trudnosc: 2, czas_trwania_godziny: 1.5 }) === true
  );
  sprawdz(
    'maDaneDoXp: brak czasu -> false',
    reguly.regulyZadan.maDaneDoXp({ trudnosc: 2 }) === false
  );
  sprawdz(
    'maDaneDoXp: trudnosc 0 nie jest "brakiem" tylko wartoscia spoza zakresu',
    reguly.regulyZadan.maDaneDoXp({ trudnosc: 0, czas_trwania_godziny: 1 }) === true
  );

  // --- presety zakresu dat ---
  const P = reguly.filtrDat.PRESETY;
  const przezPreset = (preset) => {
    const zakres = reguly.filtrDat.zakresPresetu(DZIS, preset.dni);
    const filtry = { ...pustyFiltr(), od: zakres.od, do: zakres.do };
    return nazwy(reguly.regulyZadan.filtrowane(lista, filtry)).sort();
  };

  /*
    UWAGA na zadanie G: ma start 2026-08-10 i koniec 2026-08-12, ale ZADNEGO terminu.
    Nie lapie sie wiec przez warunek a), tylko przez b) - okres jego aktywnosci
    nachodzi na kazdy zakres siegajacy 10 sierpnia lub dalej. W presecie "Dziś"
    go nie ma (start jest jutro), w szerszych juz tak. To celowy przypadek testowy
    na niezaleznosc obu warunkow.
  */
  sprawdzListe('preset "Dziś" (G jeszcze sie nie zaczelo)', przezPreset(P.DZIS), [
    'A termin dzis',
    'E zrobione dzis',
  ]);
  sprawdzListe('preset "Dziś + jutro" (G wchodzi przez okres aktywnosci)', przezPreset(P.DZIS_JUTRO), [
    'A termin dzis',
    'B termin jutro',
    'E zrobione dzis',
    'G trwanie przez polnoc',
  ]);
  sprawdzListe('preset "7 dni"', przezPreset(P.TYDZIEN), [
    'A termin dzis',
    'B termin jutro',
    'C termin za 5 dni',
    'E zrobione dzis',
    'G trwanie przez polnoc',
  ]);
  sprawdzListe('preset "30 dni"', przezPreset(P.MIESIAC), [
    'A termin dzis',
    'B termin jutro',
    'C termin za 5 dni',
    'D termin za 20 dni',
    'E zrobione dzis',
    'G trwanie przez polnoc',
  ]);

  /*
    KIERUNEK PRESETOW.

    Zadania opisuja przyszlosc (termin), wiec licza W PRZOD. Dziennik opisuje
    przeszlosc - wpisu z jutra po prostu nie ma - wiec ma warianty liczace WSTECZ.
    Wczesniej dziennik uzywal presetow zadaniowych i pokazywal najwyzej dzisiejszy
    wpis, czyli filtr byl bezuzyteczny.

    Obie postacie obejmuja DZISIAJ i licza tyle samo pelnych dni kalendarzowych.
  */
  const zakres = (preset) => reguly.filtrDat.zakresPresetu(DZIS, preset.dni, Boolean(preset.wstecz));

  sprawdzListe(
    'preset zadaniowy "7 dni" liczy W PRZOD: dzis .. dzis+6',
    [DZIS, dzienISO(6)],
    [zakres(P.TYDZIEN).od, zakres(P.TYDZIEN).do]
  );
  sprawdzListe(
    'preset dziennika "7 dni" liczy WSTECZ: dzis-6 .. dzis',
    [dzienISO(-6), DZIS],
    [zakres(P.OSTATNIE_7_DNI).od, zakres(P.OSTATNIE_7_DNI).do]
  );
  sprawdzListe(
    'preset dziennika "30 dni" liczy WSTECZ: dzis-29 .. dzis',
    [dzienISO(-29), DZIS],
    [zakres(P.OSTATNIE_30_DNI).od, zakres(P.OSTATNIE_30_DNI).do]
  );

  // "Dziś" jest kierunkowo neutralny - jeden dzien to ten sam zakres w obie strony.
  sprawdzListe(
    'preset "Dziś" daje ten sam zakres niezaleznie od kierunku',
    [DZIS, DZIS],
    [
      reguly.filtrDat.zakresPresetu(DZIS, 1, false).od,
      reguly.filtrDat.zakresPresetu(DZIS, 1, true).od,
    ]
  );

  /*
    Kontrola regresji: zadania NIE MOGA zaczac liczyc wstecz. Gdyby ktos przestawil
    kierunek globalnie zamiast dodac warianty, ta asercja peknie.
  */
  sprawdz(
    'presety zadaniowe nadal nie maja kierunku wstecznego',
    [P.DZIS, P.DZIS_JUTRO, P.TYDZIEN, P.MIESIAC].every((x) => !x.wstecz)
  );
  sprawdz(
    '"Wszystkie" czysci oba pola niezaleznie od kierunku',
    reguly.filtrDat.zakresPresetu(DZIS, null, true).od === '' &&
      reguly.filtrDat.zakresPresetu(DZIS, null, true).do === ''
  );
  sprawdz(
    'preset "Wszystkie" nie filtruje (takze zadanie bez dat)',
    przezPreset(P.WSZYSTKIE).length === ZADANIA.length
  );
  sprawdz(
    'zadanie bez zadnej z trzech dat nigdy nie wpada w zakres',
    !przezPreset(P.MIESIAC).includes('F bez zadnych dat')
  );

  // --- sortowanie ---
  const posortuj = (kolumna, kierunek) =>
    nazwy(reguly.regulyZadan.posortowane(lista, { kolumna, kierunek }, slowniki, DZIS));

  const KOLUMNY = [
    'id',
    'stan',
    'nazwa',
    'priorytet',
    'obszar',
    'start_zadania',
    'termin',
    'dni_do_terminu',
    'czas_zakonczenia',
    'trudnosc',
    'czas_trwania_godziny',
  ];

  let regulaGrupyTrzyma = true;
  for (const kolumna of KOLUMNY) {
    for (const kierunek of ['rosnaco', 'malejaco']) {
      const wynik = posortuj(kolumna, kierunek);
      if (wynik[wynik.length - 1] !== 'E zrobione dzis') {
        regulaGrupyTrzyma = false;
        console.log(`        ${kolumna}/${kierunek}: ${JSON.stringify(wynik)}`);
      }
    }
  }
  sprawdz(
    `"Zrobione" zawsze na dole - ${KOLUMNY.length} kolumn x 2 kierunki`,
    regulaGrupyTrzyma
  );

  sprawdzListe('sortowanie po nazwie rosnaco', posortuj('nazwa', 'rosnaco'), [
    'A termin dzis',
    'B termin jutro',
    'C termin za 5 dni',
    'D termin za 20 dni',
    'F bez zadnych dat',
    'G trwanie przez polnoc',
    'E zrobione dzis',
  ]);
  sprawdzListe('sortowanie po priorytecie malejaco', posortuj('priorytet', 'malejaco'), [
    'D termin za 20 dni',
    'A termin dzis',
    'C termin za 5 dni',
    'G trwanie przez polnoc',
    'B termin jutro',
    'F bez zadnych dat',
    'E zrobione dzis',
  ]);
  sprawdz(
    'stan sortuje sie wg slownika, nie alfabetycznie (Plan przed Czeka)',
    posortuj('stan', 'rosnaco')[0].startsWith('A') || posortuj('stan', 'rosnaco')[0].startsWith('F')
  );

  // puste na koncu grupy TAKZE przy malejaco
  const terminMalejaco = posortuj('termin', 'malejaco');
  sprawdz(
    'puste terminy na koncu takze przy sortowaniu malejaco',
    terminMalejaco.slice(-3, -1).every((n) => n.startsWith('F') || n.startsWith('G')),
    JSON.stringify(terminMalejaco)
  );

  // --- filtry pozostalych pol ---
  sprawdzListe(
    'filtr nazwy: fragment, wielkosc liter nieistotna',
    nazwy(reguly.regulyZadan.filtrowane(lista, { ...pustyFiltr(), nazwa: 'termin za' })).sort(),
    ['C termin za 5 dni', 'D termin za 20 dni']
  );
  sprawdz(
    'filtr stanu (LUB w obrebie pola)',
    reguly.regulyZadan.filtrowane(lista, {
      ...pustyFiltr(),
      stany: new Set(['Plan', 'Blok']),
    }).length === 4
  );
  sprawdz(
    'filtr priorytetu 0 dziala (zero nie jest traktowane jak brak)',
    reguly.regulyZadan.filtrowane(lista, { ...pustyFiltr(), priorytety: new Set([0]) }).length === 1
  );
}

async function testujDziennik(reguly) {
  sekcja('DZIENNIK');

  const { tresc: lista } = await zapytaj('GET', '/api/dziennik');
  const pustyFiltr = () => ({ szukaj: '', nawyki: new Set(), od: '', do: '' });
  const daty = (l) => l.map((w) => w.data).sort();

  sprawdz(`zestaw testowy zaladowany (${lista.length} wpisow)`, lista.length === WPISY.length);

  sprawdzListe(
    'filtr nawyku: Drawing',
    daty(reguly.regulyDziennika.filtrowane(lista, { ...pustyFiltr(), nawyki: new Set(['Drawing']) })),
    ['2024-03-05', '2024-03-25']
  );
  sprawdzListe(
    'filtr nawyku: Drawing LUB Vitamins',
    daty(
      reguly.regulyDziennika.filtrowane(lista, {
        ...pustyFiltr(),
        nawyki: new Set(['Drawing', 'Vitamins']),
      })
    ),
    ['2024-03-05', '2024-03-15', '2024-03-25']
  );
  sprawdz(
    'filtr nawyku porownuje CALE nazwy, nie fragmenty ("Water" nie lapie "Drink Water")',
    reguly.regulyDziennika.filtrowane(lista, { ...pustyFiltr(), nawyki: new Set(['Water']) })
      .length === 0
  );

  const szukaj = (tekst) =>
    daty(
      reguly.regulyDziennika.filtrowane(lista, {
        ...pustyFiltr(),
        szukaj: tekst.toLocaleLowerCase('pl'),
      })
    );
  /*
    Szukamy rdzenia "karolin", bo w danych wystepuje odmiana "Karoliną" (narzednik).
    Dopasowanie jest zwyklym fragmentem tekstu, bez sprowadzania do formy podstawowej -
    "karolina" NIE znalazloby "karoliną" i tak ma byc.
  */
  sprawdzListe('szukanie tekstowe: "karolin"', szukaj('karolin'), ['2024-03-15', '2024-03-25']);
  sprawdzListe('szukanie tekstowe: "KAROLIN" (wielkosc liter nieistotna)', szukaj('KAROLIN'), [
    '2024-03-15',
    '2024-03-25',
  ]);
  sprawdz(
    'szukanie to zwykly fragment, bez odmiany ("karolina" nie znajdzie "karoliną")',
    szukaj('karolina').length === 0
  );
  sprawdz(
    'szukanie NIE obejmuje posilkow (sniadanie/obiad/kolacja) - zgodnie ze specyfikacja',
    szukaj('kawa').length === 0
  );

  sprawdzListe(
    'wlasny zakres dat: marzec 2024',
    daty(
      reguly.regulyDziennika.filtrowane(lista, {
        ...pustyFiltr(),
        od: '2024-03-01',
        do: '2024-03-31',
      })
    ),
    ['2024-03-05', '2024-03-15', '2024-03-25']
  );
  sprawdz(
    'zakres otwarty z jednej strony (tylko OD)',
    reguly.regulyDziennika.filtrowane(lista, { ...pustyFiltr(), od: '2024-06-01' }).length === 2
  );

  sprawdzListe(
    'sortowanie po dacie malejaco (domyslne w dzienniku)',
    reguly.regulyDziennika
      .posortowane(lista, { kolumna: 'data', kierunek: 'malejaco' })
      .map((w) => w.data),
    ['2025-01-20', '2024-06-10', '2024-03-25', '2024-03-15', '2024-03-05']
  );
}

async function testujStatystyki(reguly) {
  sekcja('STATYSTYKI');

  const { tresc: zadania } = await zapytaj('GET', '/api/zadania');
  const { tresc: wpisy } = await zapytaj('GET', '/api/dziennik');
  const { tresc: slowniki } = await zapytaj('GET', '/api/slowniki');

  const sz = reguly.regulyStatystyk.statystykiZadan(zadania, slowniki);
  const sd = reguly.regulyStatystyk.statystykiDziennika(wpisy);

  // --- zadania ---
  sprawdz('liczba zadan lacznie', sz.lacznie === ZADANIA.length);
  sprawdz(
    'suma zadan wg stanu = liczba wszystkich',
    sz.wgStanu.reduce((a, s) => a + s.ile, 0) === ZADANIA.length,
    JSON.stringify(sz.wgStanu)
  );
  sprawdz(
    'suma zadan wg obszaru = liczba wszystkich (z pozycja "(brak)")',
    sz.wgObszaru.reduce((a, s) => a + s.ile, 0) === ZADANIA.length
  );

  /*
    Sredni czas trwania liczy sie teraz z RECZNEGO pola `czas_trwania_godziny`
    (w GODZINACH), a nie z roznicy dat. W zestawie maja je dwa zadania: 2h i 4h.
  */
  sprawdz(
    'sredni czas trwania w godzinach, tylko z zadan z wpisanym czasem',
    sz.czasTrwania.ile === 2 && sz.czasTrwania.srednia === 3,
    JSON.stringify(sz.czasTrwania)
  );

  /*
    Zadne zadanie w zestawie nie ma JEDNOCZESNIE terminu i daty zakonczenia
    (G ma daty, ale nie ma terminu), wiec mianownik jest zerowy,
    a procent MUSI byc null - nie NaN i nie 0.
  */
  sprawdz(
    'po terminie: pusty mianownik daje procent null, nie NaN',
    sz.poTerminie.zBadanych === 0 && sz.poTerminie.procent === null,
    JSON.stringify(sz.poTerminie)
  );

  // Sztuczny zestaw pod sam wskaznik "po terminie" - liczony na dniach kalendarzowych.
  const proba = [
    // zakonczone dzien po terminie -> PO TERMINIE
    { termin: '2026-03-10T09:00', czas_zakonczenia: '2026-03-11T09:00' },
    // zakonczone tego samego dnia, ale pozniejsza godzina -> NA CZAS (liczymy dni)
    { termin: '2026-03-10T09:00', czas_zakonczenia: '2026-03-10T23:00' },
    // zakonczone przed terminem -> NA CZAS
    { termin: '2026-03-10T09:00', czas_zakonczenia: '2026-03-01T09:00' },
    // brak jednej z dat -> POZA mianownikiem
    { termin: '2026-03-10T09:00', czas_zakonczenia: null },
    { termin: null, czas_zakonczenia: '2026-03-10T09:00' },
  ];
  const wynikProby = reguly.regulyStatystyk.poTerminie(proba);
  sprawdz(
    'po terminie: mianownik to tylko rekordy z OBIEMA datami (3 z 5)',
    wynikProby.zBadanych === 3,
    JSON.stringify(wynikProby)
  );
  sprawdz(
    'po terminie: 1 z 3 spoznione (33,3%)',
    wynikProby.ile === 1 && Math.round(wynikProby.procent) === 33,
    JSON.stringify(wynikProby)
  );
  sprawdz(
    'po terminie: zakonczenie o 23:00 w dniu terminu to NIE spoznienie (porownanie na dniach)',
    wynikProby.ile === 1
  );

  // --- dziennik ---
  sprawdz('liczba wpisow dziennika', sd.lacznie === WPISY.length);
  sprawdz('zakres dat od najstarszego do najnowszego', sd.odDaty === '2024-03-05' && sd.doDaty === '2025-01-20');

  /*
    Tabela miesieczna. W zestawie: 2024-03 ma 3 wpisy (wszystkie z refleksja),
    2024-06 ma 1 wpis bez refleksji (samo sniadanie - to NIE jest pole refleksyjne),
    2025-01 ma 1 wpis z refleksja.
  */
  sprawdzListe(
    'miesiace w kolejnosci chronologicznej',
    sd.miesiace.map((m) => m.miesiac),
    ['2024-03', '2024-06', '2025-01']
  );
  sprawdzListe(
    'liczba wpisow w miesiacach',
    sd.miesiace.map((m) => m.wpisow),
    [3, 1, 1]
  );
  sprawdzListe(
    'wpisy z refleksja w miesiacach (sniadanie NIE liczy sie jako refleksja)',
    sd.miesiace.map((m) => m.zRefleksja),
    [3, 0, 1]
  );
  sprawdzListe(
    'odsetek refleksji w miesiacach',
    sd.miesiace.map((m) => Math.round(m.procent)),
    [100, 0, 100]
  );
  sprawdz(
    'miesiace bez wpisow nie pojawiaja sie w tabeli',
    !sd.miesiace.some((m) => m.miesiac === '2024-04')
  );

  // Pole wypelnione pustym tekstem musi liczyc sie jako BRAK refleksji.
  sprawdz(
    'pusty tekst w polu refleksyjnym liczy sie jako brak',
    reguly.regulyStatystyk.maRefleksje({ wdziecznosc: '   ', bledy: null }) === false
  );
  sprawdz(
    'wypelnione choc jedno pole refleksyjne wystarczy',
    reguly.regulyStatystyk.maRefleksje({ wdziecznosc: null, do_przemyslenia: 'cos' }) === true
  );

  // Srednie pomijaja braki i raportuja, z ilu rekordow policzone.
  const ocenaStresu = sd.oceny.find((o) => o.pole === 'stres');
  sprawdz('oceny obejmuja wszystkie cztery skale', sd.oceny.length === 4);
  sprawdz(
    'srednia raportuje liczbe rekordow, na ktorych sie opiera',
    typeof ocenaStresu.ile === 'number'
  );
  const sr = reguly.regulyStatystyk.srednia(
    [{ x: 2 }, { x: 4 }, { x: null }, { x: undefined }],
    'x'
  );
  sprawdz(
    'srednia pomija braki: [2,4,null,undefined] -> 3 z 2 rekordow',
    sr.srednia === 3 && sr.ile === 2 && sr.min === 2 && sr.max === 4,
    JSON.stringify(sr)
  );
  sprawdz(
    'srednia z pustej listy -> null, nie NaN',
    reguly.regulyStatystyk.srednia([], 'x').srednia === null
  );
}

async function testujSilnikXp() {
  sekcja('SILNIK XP (lib/nagrody.js, w izolacji)');

  /*
    Silnik jest zwyklym modulem serwerowym, wiec testujemy go przez require(),
    bez sandboksu vm. Ta sztuczka jest potrzebna tylko dla plikow z public/js,
    ktore musza dzialac takze w przegladarce.

    Wszystkie funkcje sa czyste, wiec karmimy je syntetycznymi przypadkami
    brzegowymi - bez bazy, bez HTTP.
  */
  const nagrody = require('../lib/nagrody');
  const zrobione = (o) => nagrody.xpZadania({ stan: 'Zrobione', ...o }).xp;

  // --- XP zadania ---
  sprawdz(
    'trywialne zadanie daje 1 XP, nigdy 0',
    zrobione({ trudnosc: 1, czas_trwania_godziny: 0.1 }) === 1
  );
  /*
    XP zadania = godziny x przelicznik trudnosci (1 -> 0.5, 2 -> 1, 3 -> 2).
    Trudnosc nie mnozy sie wprost, tylko wazy godziny - stad 4h przy trudnosci 3
    to 8 XP, a nie 12.
  */
  sprawdz(
    'trudnosc 3 (x2) x 4h = 8 XP (bez dat, mnoznik terminowosci 1)',
    zrobione({ trudnosc: 3, czas_trwania_godziny: 4 }) === 8
  );
  sprawdzListe(
    'przeliczniki trudnosci: 1h przy kazdej z trzech trudnosci',
    [1, 2, 3].map((t) => zrobione({ trudnosc: t, czas_trwania_godziny: 2 })),
    [1, 2, 4]
  );
  sprawdz(
    'trudnosc spoza slownika: 0 XP i flaga brakujaceDane',
    nagrody.xpZadania({ stan: 'Zrobione', trudnosc: 7, czas_trwania_godziny: 4 })
      .brakujaceDane === true
  );
  sprawdz(
    'zadanie nie-Zrobione daje 0 XP',
    nagrody.xpZadania({ stan: 'Plan', trudnosc: 3, czas_trwania_godziny: 4 }).xp === 0
  );
  sprawdz(
    'brak trudnosci: 0 XP i flaga brakujaceDane',
    nagrody.xpZadania({ stan: 'Zrobione', czas_trwania_godziny: 4 }).brakujaceDane === true
  );
  sprawdz(
    'niedokonczone zadanie bez danych NIE jest oznaczone jako brakujace',
    nagrody.xpZadania({ stan: 'Plan' }).brakujaceDane === false
  );

  // --- trzy progi terminowosci ---
  const zDatami = (termin, koniec) =>
    zrobione({ trudnosc: 3, czas_trwania_godziny: 4, termin, czas_zakonczenia: koniec });

  // Premia nalezy sie od JEDNEGO dnia zapasu (dawniej od trzech). Baza: 8 XP.
  sprawdz('mnoznik x1.5: zapas 5 dni -> 12 XP', zDatami('2026-03-10', '2026-03-05') === 12);
  sprawdz(
    'mnoznik x1.5: granica DOKLADNIE 1 dzien zapasu -> 12 XP',
    zDatami('2026-03-10', '2026-03-09') === 12
  );
  sprawdz('mnoznik x1: ten sam dzien -> 8 XP', zDatami('2026-03-10', '2026-03-10') === 8);
  sprawdz(
    'mnoznik x1: godzina nie psuje - 23:00 w dniu terminu to nadal na czas',
    zDatami('2026-03-10T09:00', '2026-03-10T23:00') === 8
  );
  /*
    REGRESJA: "doba przed terminem" liczy sie w pelnych dniach kalendarzowych.
    Zakonczenie o 01:00 dzien przed terminem dzieli od niego mniej niz 24 godziny
    zegarowe, a mimo to ma dostac premie - inaczej wynik zalezalby od pory dnia.
  */
  sprawdz(
    'mnoznik x1.5 liczy DNI, nie godziny: 23:00 -> 01:00 nastepnego dnia to premia',
    zDatami('2026-03-10T01:00', '2026-03-09T23:00') === 12
  );
  sprawdz('mnoznik x0.5: dzien po terminie -> 4 XP', zDatami('2026-03-10', '2026-03-11') === 4);
  sprawdz(
    'mnoznik x1 gdy brakuje ktorejs z dat',
    zDatami('2026-03-10', null) === 8 && zDatami(null, '2026-03-11') === 8
  );
  sprawdz(
    'dolny limit dziala takze po zmniejszeniu przez x0.5',
    zrobione({
      trudnosc: 1,
      czas_trwania_godziny: 0.1,
      termin: '2026-03-10',
      czas_zakonczenia: '2026-03-11',
    }) === 1
  );

  // --- dziennik: 1 XP za wpis + 1 XP za kazde wypelnione pole tresci ---
  sprawdz('pusty wpis daje 1 XP za samo zalozenie', nagrody.xpWpisu({ data: '2026-01-01' }) === 1);
  sprawdz('wpis z jednym polem: 1 + 1 = 2 XP', nagrody.xpWpisu({ wdziecznosc: 'x' }) === 2);
  sprawdz(
    'wpis z kompletem szesciu pol refleksyjnych: 1 + 6 = 7 XP',
    nagrody.xpWpisu(Object.fromEntries(nagrody.POLA_REFLEKSYJNE.map((k) => [k, 'x']))) === 7
  );
  sprawdz(
    'kazde pole wazy tyle samo - samo sniadanie tez 2 XP',
    nagrody.xpWpisu({ sniadanie: 'kawa' }) === 2
  );
  /*
    REGRESJA: nawyki sa JEDNYM polem. Wczesniej liczyly sie po sztuce (3 XP kazdy)
    i same odpowiadaly za ponad cwierc XP w bazie - dziesiec odhaczonych nawykow
    wazylo wiecej niz caly komplet refleksji.
  */
  sprawdz(
    'nawyki to jedno pole: trzy odhaczone waza tyle co jeden',
    nagrody.xpWpisu({ nawyki: 'A, B, C' }) === 2 && nagrody.xpWpisu({ nawyki: 'A' }) === 2
  );
  /*
    Sufit dnia. Liczba bierze sie z dlugosci POLA_TRESCI_WPISU, wiec asercja pilnuje
    takze tego, ze dopisanie pola do dziennika swiadomie podnosi maksimum.
  */
  const kompletWpisu = Object.fromEntries(nagrody.POLA_TRESCI_WPISU.map((k) => [k, 'x']));
  sprawdz(
    'maksimum z jednego dnia to 18 XP (1 + 17 pol tresci)',
    nagrody.maksymalneXpWpisu() === 18 && nagrody.xpWpisu(kompletWpisu) === 18,
    `max=${nagrody.maksymalneXpWpisu()}, komplet=${nagrody.xpWpisu(kompletWpisu)}`
  );
  sprawdz(
    'licznik pol refleksyjnych 4/6',
    nagrody.liczbaWypelnionychPol({ wdziecznosc: 'a', bledy: 'b', rozmowa: 'c', jutro_wazne: 'd' }) === 4
  );
  sprawdz(
    'pusty tekst nie liczy sie jako wypelnione pole',
    nagrody.liczbaWypelnionychPol({ wdziecznosc: '   ' }) === 0
  );

  // --- poziomy i prestiz ---
  const p = nagrody.poziomZXp;
  sprawdz(
    '0 XP -> poziom 1, prestiz 0, do nastepnego 50',
    p(0).poziom === 1 && p(0).prestiz === 0 && p(0).xpDoNastepnego === 50
  );
  sprawdz('49 XP -> nadal poziom 1, brakuje 1 XP', p(49).poziom === 1 && p(49).xpDoNastepnego === 1);
  sprawdz('DOKLADNIE 50 XP -> poziom 2', p(50).poziom === 2 && p(50).prestiz === 0);
  sprawdz('4999 XP -> poziom 100, prestiz 0', p(4999).poziom === 100 && p(4999).prestiz === 0);
  sprawdz(
    'DOKLADNIE 5000 XP -> reset: prestiz 1, poziom 1',
    p(5000).prestiz === 1 && p(5000).poziom === 1
  );
  sprawdz('5050 XP -> prestiz 1, poziom 2', p(5050).prestiz === 1 && p(5050).poziom === 2);
  /*
    KALIBRACJA: rok codziennych wpisow wypelnionych w polowie (9 XP) plus zadanie
    2h o sredniej trudnosci (2 XP) ma dac mniej wiecej jeden prestiz. Asercja pilnuje,
    zeby zmiana stalych nie rozjechala sie po cichu z zalozeniem, pod ktore powstaly.
  */
  const rocznieXp = 365 * (9 + 2);
  const cyklPrestizu = nagrody.STALE.PROG_POZIOMU * nagrody.STALE.POZIOMOW_DO_RESETU;
  sprawdz(
    'rok umiarkowanego uzywania miesci sie w 0.7-1.2 prestizu',
    rocznieXp / cyklPrestizu >= 0.7 && rocznieXp / cyklPrestizu <= 1.2,
    `${rocznieXp} XP / ${cyklPrestizu} = ${(rocznieXp / cyklPrestizu).toFixed(2)} prestizu`
  );

  // --- waluta ---
  sprawdz('waluta to polowa XP zaokraglona w dol', nagrody.walutaZarobiona(101) === 50);

  const stan = nagrody.policzPostac(
    [{ stan: 'Zrobione', trudnosc: 3, czas_trwania_godziny: 4 }],
    [{ wdziecznosc: 'x', nawyki: 'A, B' }],
    3
  );
  sprawdz(
    'rozbicie ma dwa zrodla: zadania 8, dziennik 3 (wpis + wdziecznosc + nawyki)',
    stan.rozbicie.zadania === 8 &&
      stan.rozbicie.dziennik === 3 &&
      stan.rozbicie.nawyki === undefined,
    JSON.stringify(stan.rozbicie)
  );
  sprawdz(
    'suma 11 XP, waluta 5 - 3 wydane = 2',
    stan.calkowite_xp === 11 && stan.waluta_dostepna === 2,
    JSON.stringify({ xp: stan.calkowite_xp, waluta: stan.waluta_dostepna })
  );

  /*
    Lista pol refleksyjnych istnieje w DWOCH miejscach: lib/nagrody.js (serwer)
    i public/js/reguly-statystyk.js (przegladarka, licznik "4/6" i tabela miesieczna).
    Granica serwer-przegladarka wymusza kopie, wiec pilnujemy jej testem.
  */
  const reguly = zaladujReguly();
  sprawdzListe(
    'lista pol refleksyjnych identyczna po stronie serwera i przegladarki',
    nagrody.POLA_REFLEKSYJNE,
    reguly.regulyStatystyk.POLA_REFLEKSYJNE
  );
  /*
    numerDnia rowniez istnieje w DWOCH kopiach: lib/nagrody.js (serwer, XP)
    i public/js/filtr-dat.js (przegladarka, kolumny wyliczane i filtry).

    To funkcja, na ktorej stoi KAZDE porownanie dat w projekcie - zasada pelnych
    dni kalendarzowych, 'Dni do terminu', zakresy, pasujeTerminDo, mnoznik
    terminowosci. Rozjazd miedzy kopiami bylby calkowicie cichy: serwer liczylby
    XP inaczej, niz przegladarka pokazuje dni do terminu, i nic by tego nie zlapalo.

    Karmimy obie TYM SAMYM zestawem i porownujemy wyniki parami. Zestaw obejmuje
    takze wartosci puste i niepoprawne, bo wlasnie tam obie implementacje roznia
    sie kodem (wypelnione() kontra proste !znacznik) i najlatwiej o rozjazd.

    Wejscia NIE-TEKSTOWE sa poza zakresem: obie funkcje sa opisane jako
    przyjmujace znacznik tekstowy, a filtr-dat wola .slice() bez konwersji.
  */
  const WEJSCIA_DAT = [
    '2026-08-16',
    '2026-08-16T00:00',
    '2026-08-16T23:59',
    '2024-02-29',
    '2024-03-02T13:25',
    '1999-12-31',
    '',
    '   ',
    'kiedys w przyszlosci',
    '2026-08',
    null,
    undefined,
  ];
  sprawdzListe(
    'numerDnia daje te same wyniki po stronie serwera i przegladarki',
    WEJSCIA_DAT.map((w) => nagrody.numerDnia(w)),
    WEJSCIA_DAT.map((w) => reguly.filtrDat.numerDnia(w))
  );

  /*
    Trzecia kopia zyje w tym pliku (funkcja numerDnia u gory) i sluzy do budowania
    dat testowych. Jest CELOWO wezsza - nie ma zadnego zabezpieczenia przed pusta
    wartoscia, bo fixture'y zawsze podaja poprawna date. Porownujemy ja wiec tylko
    na poprawnych datach; gdyby rozjechala sie arytmetyka dni, zestaw testowy
    liczylby sie wzgledem innego 'dzisiaj' niz aplikacja.
  */
  const POPRAWNE_DATY = WEJSCIA_DAT.filter((w) => typeof w === 'string' && w.includes('-') && w.length >= 10);
  sprawdzListe(
    'numerDnia z tego pliku zgadza sie z produkcyjnym na poprawnych datach',
    POPRAWNE_DATY.map((w) => nagrody.numerDnia(w)),
    POPRAWNE_DATY.map((w) => numerDnia(w))
  );
}

async function testujPostac() {
  sekcja('POSTAĆ I ZAKUPY (przez HTTP)');

  const { status, tresc: postac } = await zapytaj('GET', '/api/postac');
  sprawdz('GET /api/postac odpowiada 200', status === 200);
  sprawdz(
    'odpowiedz zawiera komplet pol',
    ['calkowite_xp', 'poziom', 'prestiz', 'xp_do_nastepnego_poziomu', 'waluta_dostepna', 'rozbicie']
      .every((k) => postac[k] !== undefined),
    JSON.stringify(Object.keys(postac))
  );
  /*
    Suma po WSZYSTKICH pozycjach rozbicia, a nie po wypisanych z nazwy - inaczej
    dodanie zrodla XP bez dopisania go tutaj przechodziloby niezauwazone.
  */
  sprawdz(
    'rozbicie sumuje sie do calkowitego XP',
    Object.values(postac.rozbicie).reduce((a, b) => a + b, 0) === postac.calkowite_xp,
    JSON.stringify(postac.rozbicie) + ' vs ' + postac.calkowite_xp
  );

  // --- zakupy ---
  sprawdz('lista zakupow startuje pusta', (await zapytaj('GET', '/api/zakupy')).tresc.length === 0);

  const dostepna = postac.waluta_dostepna;
  sprawdz(
    'zakup ponad stan konta jest ODRZUCONY',
    (await zapytaj('POST', '/api/zakupy', { nazwa: 'za drogie', koszt: dostepna + 1 })).status === 400
  );
  sprawdz(
    'koszt zerowy i ujemny odrzucone',
    (await zapytaj('POST', '/api/zakupy', { nazwa: 'darmowe', koszt: 0 })).status === 400 &&
      (await zapytaj('POST', '/api/zakupy', { nazwa: 'ujemne', koszt: -5 })).status === 400
  );
  sprawdz(
    'pusta nazwa odrzucona',
    (await zapytaj('POST', '/api/zakupy', { nazwa: '  ', koszt: 1 })).status === 400
  );

  const { status: statusZakupu, tresc: zakup } = await zapytaj('POST', '/api/zakupy', {
    nazwa: 'nagroda testowa',
    koszt: 2,
  });
  sprawdz('zakup w ramach salda przechodzi', statusZakupu === 201 && zakup.koszt === 2);

  const { tresc: poZakupie } = await zapytaj('GET', '/api/postac');
  sprawdz(
    'waluta dostepna spadla o koszt zakupu',
    poZakupie.waluta_dostepna === dostepna - 2,
    `${poZakupie.waluta_dostepna} vs ${dostepna - 2}`
  );
  sprawdz(
    'XP NIE zmienia sie przy wydawaniu waluty',
    poZakupie.calkowite_xp === postac.calkowite_xp
  );

  sprawdz(
    'DELETE cofa zakup',
    (await zapytaj('DELETE', `/api/zakupy/${zakup.id}`)).status === 204
  );
  const { tresc: poCofnieciu } = await zapytaj('GET', '/api/postac');
  sprawdz(
    'waluta wraca po cofnieciu zakupu',
    poCofnieciu.waluta_dostepna === dostepna,
    `${poCofnieciu.waluta_dostepna} vs ${dostepna}`
  );

  /*
    Retroaktywnosc: XP liczy sie NA ZYWO, wiec zmiana starego zadania
    natychmiast zmienia wynik - bez zadnego przeliczania czy "aktywowania".
  */
  const { tresc: zadania } = await zapytaj('GET', '/api/zadania');
  const doZmiany = zadania.find((z) => z.nazwa === 'A termin dzis');
  await zapytaj('PATCH', `/api/zadania/${doZmiany.id}`, {
    stan: 'Zrobione',
    trudnosc: 3,
    czas_trwania_godziny: 10,
  });

  const { tresc: poEdycji } = await zapytaj('GET', '/api/postac');
  sprawdz(
    'edycja starego zadania od razu podnosi XP (liczenie na zywo)',
    poEdycji.calkowite_xp > postac.calkowite_xp,
    `${poEdycji.calkowite_xp} vs ${postac.calkowite_xp}`
  );

  // Przywracamy zestaw testowy do stanu wyjsciowego.
  await zapytaj('PATCH', `/api/zadania/${doZmiany.id}`, {
    stan: 'Plan',
    trudnosc: '',
    czas_trwania_godziny: '',
  });
}

async function testujNawyki() {
  sekcja('SŁOWNIK NAWYKÓW');

  const { status, tresc: slownik } = await zapytaj('GET', '/api/nawyki');
  sprawdz('GET /api/nawyki odpowiada 200', status === 200);
  sprawdz(
    'migracja zasiala 15 nazw',
    slownik.length === 15,
    `otrzymano ${slownik.length}`
  );
  sprawdz(
    '"Untitled" NIE zostal zasiany (artefakt eksportu)',
    !slownik.some((n) => n.nazwa === 'Untitled')
  );

  // --- duplikaty ---
  sprawdz(
    'POST odrzuca duplikat identyczny',
    (await zapytaj('POST', '/api/nawyki', { nazwa: 'Vitamins' })).status === 409
  );
  sprawdz(
    'POST odrzuca duplikat rozniacy sie wielkoscia liter',
    (await zapytaj('POST', '/api/nawyki', { nazwa: 'vitamins' })).status === 409
  );
  sprawdz(
    'POST odrzuca pusta nazwe',
    (await zapytaj('POST', '/api/nawyki', { nazwa: '   ' })).status === 400
  );
  sprawdz(
    'POST odrzuca nazwe z przecinkiem (rozdziela nazwy w dzienniku)',
    (await zapytaj('POST', '/api/nawyki', { nazwa: 'A, B' })).status === 400
  );

  /*
    KASKADOWA ZMIANA NAZWY - dopasowanie CALEGO tokenu, nie podciagu.

    Pulapki w zestawie ponizej:
      - "Water" jest fragmentem "Drink Water",
      - "Drink Water" jest prefiksem "Drink Water Extra",
      - nazwa z nawiasami i spacjami musi przezyc bez zmian.
    Podmiana przez REPLACE() na podciagach uszkodzilaby wszystkie trzy.
  */
  const { tresc: nowy } = await zapytaj('POST', '/api/nawyki', { nazwa: 'Water' });

  const wpisyTestowe = [
    'Drink Water, Vitamins',
    'Water',
    'Drink Water Extra, Drawing',
    'Duolingo (road to 3 years), Water',
  ];
  const idWpisow = [];
  for (const nawyki of wpisyTestowe) {
    const { tresc } = await zapytaj('POST', '/api/dziennik');
    await zapytaj('PATCH', `/api/dziennik/${tresc.id}`, { nawyki });
    idWpisow.push(tresc.id);
  }

  const { tresc: wynik } = await zapytaj('PATCH', `/api/nawyki/${nowy.id}`, { nazwa: 'H2O' });

  const { tresc: poZmianie } = await zapytaj('GET', '/api/dziennik');
  const nawykiWpisu = (id) => poZmianie.find((w) => w.id === id).nawyki;

  sprawdz(
    'kaskada zmienila tylko wpisy z DOKLADNYM tokenem (2 z 4)',
    wynik.zaktualizowanychWpisow === 2,
    `zaktualizowano ${wynik.zaktualizowanychWpisow}`
  );
  sprawdz(
    '"Drink Water" nietkniete przy zmianie "Water" (fragment innej nazwy)',
    nawykiWpisu(idWpisow[0]) === 'Drink Water, Vitamins',
    nawykiWpisu(idWpisow[0])
  );
  sprawdz(
    'samodzielne "Water" zmienione na "H2O"',
    nawykiWpisu(idWpisow[1]) === 'H2O',
    nawykiWpisu(idWpisow[1])
  );
  sprawdz(
    '"Drink Water Extra" nietkniete (prefiks)',
    nawykiWpisu(idWpisow[2]) === 'Drink Water Extra, Drawing',
    nawykiWpisu(idWpisow[2])
  );
  sprawdz(
    'nazwa z nawiasami zachowana, token obok podmieniony',
    nawykiWpisu(idWpisow[3]) === 'Duolingo (road to 3 years), H2O',
    nawykiWpisu(idWpisow[3])
  );

  sprawdz(
    'PATCH odrzuca zmiane na nazwe juz istniejaca',
    (await zapytaj('PATCH', `/api/nawyki/${nowy.id}`, { nazwa: 'Drawing' })).status === 409
  );

  /*
    DELETE usuwa TYLKO ze slownika. Wpisy dziennika zachowuja nazwe historyczna -
    historia ma pozostac wierna temu, co bylo wtedy prawda.
  */
  const przedUsunieciem = nawykiWpisu(idWpisow[1]);
  sprawdz(
    'DELETE /api/nawyki/:id odpowiada 204',
    (await zapytaj('DELETE', `/api/nawyki/${nowy.id}`)).status === 204
  );

  const { tresc: poUsunieciu } = await zapytaj('GET', '/api/nawyki');
  sprawdz('nazwa znika ze slownika', !poUsunieciu.some((n) => n.nazwa === 'H2O'));

  const { tresc: wpisyPoUsunieciu } = await zapytaj('GET', '/api/dziennik');
  sprawdz(
    'DELETE NIE rusza wpisow dziennika - nazwa historyczna zostaje',
    wpisyPoUsunieciu.find((w) => w.id === idWpisow[1]).nawyki === przedUsunieciem,
    wpisyPoUsunieciu.find((w) => w.id === idWpisow[1]).nawyki
  );

  // --- opisy ocen ---
  const { tresc: slowniki } = await zapytaj('GET', '/api/slowniki');
  sprawdz(
    '/api/slowniki wystawia opisy wszystkich czterech ocen',
    ['jakosc_snu', 'stres', 'nastroj', 'intencjonalnosc'].every(
      (p) => Array.isArray(slowniki.oceny[p]) && slowniki.oceny[p].length > 0
    )
  );
  sprawdz(
    'skala Spokoju ma 6 stopni i zaczyna sie od 5 (najlepsza ocena u gory)',
    slowniki.oceny.stres.length === 6 && slowniki.oceny.stres[0].wartosc === 5,
    JSON.stringify(slowniki.oceny.stres.map((o) => o.wartosc))
  );

  /*
    HIGIENA ETYKIET. Lista rozwijana pokazuje wylacznie emoji i opis - liczby przy
    wystawianiu oceny nie widac. Dwie wartosci z tym samym opisem albo tym samym
    emoji byly by wiec NIEROZROZNIALNE przy klikaniu, mimo ze w bazie znacza
    co innego. To ta sama zasada, ktora pilnuje plakietek zadan.
  */
  for (const [pole, skala] of Object.entries(slowniki.oceny)) {
    const opisy = skala.map((o) => o.opis);
    const emoji = skala.map((o) => o.emoji);
    sprawdz(
      `skala "${pole}": opisy sa rozne`,
      new Set(opisy).size === opisy.length,
      opisy.join(', ')
    );
    sprawdz(
      `skala "${pole}": emoji sa rozne`,
      new Set(emoji).size === emoji.length,
      emoji.join(' ')
    );
    sprawdz(
      `skala "${pole}": kazdy stopien ma emoji i opis`,
      skala.every((o) => o.emoji && o.opis && Number.isInteger(o.wartosc)),
      JSON.stringify(skala)
    );
  }

  /*
    Srodek skali. Po wysrodkowaniu etykiet trojka znaczy "przecietny dzien"
    w kazdej skali 1-5 - to jest cala poprawka, wiec asercja pilnuje, zeby nie
    wrocilo do niej slowo opisujace stan wyjatkowy albo brak (dawne "Neutralny").
    Spokoj jest wyjatkiem: ma zakres 0-5 i wlasne, dzialajace stopniowanie.
  */
  for (const pole of ['jakosc_snu', 'nastroj', 'intencjonalnosc']) {
    const srodek = slowniki.oceny[pole].find((o) => o.wartosc === 3);
    sprawdz(
      `skala "${pole}": stopien 3 to "Average"`,
      srodek && srodek.opis === 'Average',
      srodek && srodek.opis
    );
  }
  sprawdz(
    'lista nawykow NIE jest juz w /api/slowniki (mieszka w bazie)',
    slowniki.nawyki === undefined
  );
}

async function testujProjekty() {
  sekcja('PROJEKTY');

  const { status, tresc: puste } = await zapytaj('GET', '/api/projekty');
  sprawdz('GET /api/projekty odpowiada 200', status === 200);
  sprawdz('lista startuje pusta', puste.length === 0);

  const { tresc: projekt } = await zapytaj('POST', '/api/projekty');
  await zapytaj('PATCH', `/api/projekty/${projekt.id}`, {
    nazwa: 'Projekt testowy',
    status: 'W trakcie',
    opis: 'opis',
  });

  sprawdz(
    'PATCH odrzuca status spoza slownika',
    (await zapytaj('PATCH', `/api/projekty/${projekt.id}`, { status: 'Nieznany' })).status === 400
  );

  // Podpinamy dwa zadania, jedno konczymy - licznik ma pokazac 1/2.
  const { tresc: zadania } = await zapytaj('GET', '/api/zadania');
  const [a, b] = zadania;
  await zapytaj('PATCH', `/api/zadania/${a.id}`, { projekt_id: projekt.id, stan: 'Zrobione' });
  await zapytaj('PATCH', `/api/zadania/${b.id}`, { projekt_id: projekt.id, stan: 'Plan' });

  const { tresc: zLicznikiem } = await zapytaj('GET', '/api/projekty');
  const p = zLicznikiem.find((x) => x.id === projekt.id);
  sprawdz(
    'GET zwraca licznik zadan: 1 ukonczone z 2',
    p.zadan_lacznie === 2 && p.zadan_ukonczonych === 1,
    JSON.stringify({ lacznie: p.zadan_lacznie, ukonczonych: p.zadan_ukonczonych })
  );

  sprawdz(
    'PATCH zadania odrzuca nieistniejacy projekt',
    (await zapytaj('PATCH', `/api/zadania/${a.id}`, { projekt_id: 999999 })).status === 400
  );

  /*
    KLUCZOWE: usuniecie projektu ma ODPIAC zadania, a nie je skasowac.
    Realizuje to ON DELETE SET NULL z migracji 6.
  */
  const przedUsunieciem = (await zapytaj('GET', '/api/zadania')).tresc.length;
  sprawdz(
    'DELETE /api/projekty/:id odpowiada 204',
    (await zapytaj('DELETE', `/api/projekty/${projekt.id}`)).status === 204
  );

  const { tresc: poUsunieciu } = await zapytaj('GET', '/api/zadania');
  sprawdz(
    'usuniecie projektu NIE kasuje zadan',
    poUsunieciu.length === przedUsunieciem,
    `${poUsunieciu.length} vs ${przedUsunieciem}`
  );
  sprawdz(
    'usuniecie projektu ODPINA zadania (projekt_id = null)',
    poUsunieciu.filter((z) => z.projekt_id !== null).length === 0,
    JSON.stringify(poUsunieciu.map((z) => z.projekt_id))
  );

  // Przywracamy zestaw testowy.
  for (const z of [a, b]) {
    await zapytaj('PATCH', `/api/zadania/${z.id}`, { stan: z.stan });
  }
}

/*
  Parser dat z pliku. lib/daty.js jest czystym modulem serwerowym, wiec - podobnie
  jak lib/nagrody.js - wystarczy zwykly require(), bez vm i bez wstawania serwera.

  Formaty z ukosnikami i zakres ze strzalka trafily tu po weryfikacji profilu
  quest-log na PRAWDZIWYM eksporcie "Success Plan" - specyfikacja, z ktorej profil
  powstal, nie wspominala ani o jednym, ani o drugim.
*/
/*
  Domyslne ograniczenie widoku.

  Powod jest wydajnosciowy: przy 537 zadaniach tabela buduje ~37 000 elementow
  <option> (piec list rozwijanych na wiersz) i przerysowanie kosztuje ~290 ms,
  a leci ono przy KAZDYM nacisnieciu klawisza w filtrze nazwy. Sam odsiew
  i sortowanie zajmuja ponizej 1 ms - caly koszt to budowanie DOM.

  Testujemy DWIE rzeczy, bo obie latwo zepsuc niezaleznie:
  1. ze widok domyslny naprawde odsiewa zakonczone,
  2. ze eksport, backup i XP nadal widza PELNY zbior - to zasada obowiazujaca
     od poczatku projektu i ograniczenie widoku nie ma prawa jej naruszyc.
*/
/*
  Zadania calodzienne: kolumny czasowe trzymaja ALBO 'YYYY-MM-DD', ALBO
  'YYYY-MM-DDTHH:MM'. Migracji nie bylo - kolumny sa tekstowe - wiec jedynym
  straznikiem formatu jest normalizacja w API i to, ze wszystkie obliczenia
  porownuja pelne dni kalendarzowe.
*/
/*
  PLAKIETKI POL ZADAN (config/plakietki-zadan.js).

  Plakietki sa DRUGA lista obok slownika, wiec grozi im rozjazd - dokladnie ten,
  ktory w audycie dal martwe wpisy 'Sub-Type' i 'Research' na liscie kolumn
  ignorowanych. Roznica jest taka, ze tam rozjazd byl cichy, a tu pekna asercje.

  Sprawdzamy OBA kierunki: wartosc slownika bez plakietki i plakietka bez wartosci.
*/
/*
  MOTYW JASNY / CIEMNY.

  Testujemy czysta funkcje rozstrzygajaca - reszta modulu to DOM i localStorage.
  To ona decyduje, czy wybor uzytkownika bierze gore nad ustawieniem systemu.
*/
/*
  ZASADY NALICZANIA XP wystawiane na stronie Postaci (tylko do odczytu).

  Opisy zyja w public/js/postac.js, a wartosci w lib/nagrody.js - to DWIE listy
  obok siebie, wiec grozi im rozjazd. Ten sam wzorzec co przy plakietkach:
  sprawdzamy OBA kierunki, bo dopisanie stalej bez opisu jest rownie ciche
  jak opis wskazujacy na stala, ktorej juz nie ma.
*/
/*
  KOPIA ZAPASOWA - format musi byc ODCZYTYWALNY Z POWROTEM.

  Kopia zadan miala wczesniej naglowki nazwane jak kolumny bazy ('stan', 'nazwa'),
  przez co import odrzucal wlasny plik bledem 'brakuje kolumn: Nazwa zadania, Stan'.
  Kopia, ktorej nie da sie wczytac, nie jest kopia zapasowa - stad te asercje.
*/
async function testujFormatKopii() {
  sekcja('FORMAT KOPII ZAPASOWEJ');

  const backup = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'scripts', 'backup.js'), 'utf8');
  const mapowanie = require('../config/mapowanie-importu');

  /*
    Naglowki wyciagamy z KODU skryptu, a nie z pliku w backups/ - katalog jest
    gitignorowany i moze nie istniec na swiezym klonie.
  */
  const blok = backup.slice(backup.indexOf('const naglowki = ['));
  const naglowkiZadan = [...blok.slice(0, blok.indexOf(']')).matchAll(/'([^']+)'/g)].map((m) => m[1]);

  sprawdz(
    'kopia zadan ma komplet kolumn wymaganych przez import',
    mapowanie.KOLUMNY_WYMAGANE.every((k) => naglowkiZadan.includes(k)),
    'naglowki: ' + JSON.stringify(naglowkiZadan)
  );

  /*
    Kazdy naglowek kopii musi byc albo mapowany, albo swiadomie ignorowany.
    Inaczej odtwarzanie po cichu gubiloby kolumne, a podglad zasypywalby
    ostrzezeniem 'kolumny pominiete'.
  */
  const nieobsluzone = naglowkiZadan.filter(
    (h) => !(h in mapowanie.MAPOWANIE_KOLUMN) && !mapowanie.KOLUMNY_IGNOROWANE.includes(h)
  );
  sprawdzListe('kazdy naglowek kopii jest mapowany albo ignorowany', [], nieobsluzone);

  // Pola decydujace o XP musza przetrwac odtworzenie.
  for (const pole of ['priorytet', 'trudnosc', 'czas_trwania_godziny']) {
    sprawdz(
      'kopia niesie pole do XP: ' + pole,
      Object.values(mapowanie.MAPOWANIE_KOLUMN).includes(pole),
      JSON.stringify(Object.values(mapowanie.MAPOWANIE_KOLUMN))
    );
  }

  /*
    Skrypt musi obejmowac WSZYSTKIE tabele. Wczesniej zapisywal tylko zadania
    i dziennik, wiec projekty, zakupy i slownik nawykow nie istnialy w zadnej kopii.
  */
  for (const tabela of ['projekty', 'zakupy', 'nawyki_slownik']) {
    sprawdz('kopia obejmuje tabele ' + tabela, backup.includes(tabela), 'brak w scripts/backup.js');
  }
  sprawdz(
    'kopia zawiera migawke calej bazy (VACUUM INTO)',
    backup.includes('VACUUM INTO'),
    'brak migawki - odtworzenie relacji nie byloby mozliwe'
  );
}

async function testujZasadyXp() {
  sekcja('ZASADY NALICZANIA XP');

  const { tresc } = await zapytaj('GET', '/api/postac');
  const nagrody = require('../lib/nagrody');

  sprawdz(
    '/api/postac wystawia zasady naliczania',
    tresc.zasady && typeof tresc.zasady === 'object',
    JSON.stringify(tresc.zasady)
  );
  sprawdzListe(
    'wystawione zasady to dokladnie STALE z lib/nagrody.js',
    Object.keys(nagrody.STALE).sort(),
    Object.keys(tresc.zasady).sort()
  );

  // Opisy z interfejsu - wyciagamy je z pliku, bo postac.js dotyka DOM przy starcie.
  const kod = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'js', 'postac.js'), 'utf8');
  const blok = kod.slice(kod.indexOf('const OPISY_ZASAD = {'));
  // Bez wyrazenia regularnego - wystarczy odczytac nazwy kluczy z linii.
  const opisy = blok
    .slice(0, blok.indexOf('};'))
    .split(String.fromCharCode(10))
    .map((l) => l.trim())
    .filter((l) => l.includes(':') && !l.startsWith('const'))
    .map((l) => l.slice(0, l.indexOf(':')).trim());

  sprawdzListe(
    'kazda stala ma opis w interfejsie',
    [],
    Object.keys(nagrody.STALE).filter((k) => !opisy.includes(k))
  );
  sprawdzListe(
    'zaden opis nie wskazuje na nieistniejaca stala',
    [],
    opisy.filter((k) => !(k in nagrody.STALE))
  );

  /*
    REGRESJA: zasady sa TYLKO DO ODCZYTU. Gdyby ktos dorobil zapis, ten test
    przypomni, ze zmiana stalej przelicza cala historie wstecz.
  */
  const proba = await zapytaj('PATCH', '/api/postac', { zasady: { PROG_POZIOMU: 1 } });
  sprawdz(
    'nie ma endpointu do zmiany zasad (PATCH /api/postac)',
    proba.status === 404 || proba.status === 405,
    'status: ' + proba.status
  );
}

async function testujMotyw(reguly) {
  sekcja('MOTYW JASNY / CIEMNY');

  const { rozstrzygnij, WYBORY } = reguly.motyw;

  sprawdzListe('trzy stany wyboru, systemowy jako pierwszy', ['system', 'jasny', 'ciemny'], WYBORY);

  /*
    Wybor RECZNY ma pierwszenstwo nad systemem - w obie strony. To sedno
    przelacznika: uzytkownik z jasnym systemem musi moc obejrzec motyw ciemny.
  */
  sprawdzListe(
    'wybor reczny wygrywa z ustawieniem systemu',
    ['jasny', 'jasny', 'ciemny', 'ciemny'],
    [
      rozstrzygnij('jasny', false),
      rozstrzygnij('jasny', true),
      rozstrzygnij('ciemny', false),
      rozstrzygnij('ciemny', true),
    ]
  );

  sprawdzListe(
    'wybor systemowy idzie za systemem',
    ['jasny', 'ciemny'],
    [rozstrzygnij('system', false), rozstrzygnij('system', true)]
  );

  /*
    Nieznana wartosc (recznie zepsuty localStorage, starsza wersja aplikacji)
    ma dawac motyw systemowy, a nie pusty atrybut albo wyjatek.
  */
  sprawdzListe(
    'nieznany wybor zachowuje sie jak systemowy',
    ['jasny', 'ciemny'],
    [rozstrzygnij('cokolwiek', false), rozstrzygnij(undefined, true)]
  );
}

/** Powtarzalny generator liczb (mulberry32): losowe motywy, ale zawsze te same. */
function losZiarna(ziarno) {
  return () => {
    ziarno = (ziarno + 0x6d2b79f5) | 0;
    let x = Math.imul(ziarno ^ (ziarno >>> 15), 1 | ziarno);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/*
  MOTYWY DO WYBORU: silnik liczacy kolory, palety w style.css, zapis w przegladarce
  i strona Appearance.

  Obietnica z interfejsu brzmi "The app keeps all text readable" - dla KAZDEGO motywu,
  takze wklejonego. Dlatego silnik sprawdzamy na setkach losowych par kolorow i liczymy
  kontrast funkcja z tego pliku, a nie jego wlasna.

  Druga rzecz to zgodnosc list. Kolor zyje w trzech miejscach (paleta jasna, paleta
  ciemna, silnik), a ksztalt w dwoch (silnik, style.css). Zmienna dodana w jednym
  dzialalaby w czesci motywow, a w reszcie znikala bez zadnego bledu.
*/
async function testujMotywy(reguly) {
  sekcja('MOTYWY DO WYBORU');

  const s = reguly.silnikMotywow;
  const cssZKomentarzami = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'css', 'style.css'), 'utf8');
  const css = cssZKomentarzami.replace(/\/\*[\s\S]*?\*\//g, '');
  const rowne = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // --- 1. silnik: kazdy motyw jest czytelny ------------------------------------------
  const zaSlabe = (m) => {
    const { kolory } = s.zmienneCss(m);
    return s.PARY.filter(([a, b, prog]) => !(kontrast(kolory[a], kolory[b]) >= prog)).map(
      ([a, b]) => `${m.name} ${m.background}/${m.accent}: ${a} na ${b}`
    );
  };
  const los = losZiarna(20261226);
  const losowyHex = () => '#' + Math.floor(los() * 0x1000000).toString(16).padStart(6, '0');
  const losowe = Array.from({ length: 200 }, () => ({
    name: 'Los',
    background: losowyHex(),
    accent: losowyHex(),
    border: los() < 0.3 ? 'thick' : 'none',
    tokens: los() < 0.3 ? { text: losowyHex(), muted: losowyHex(), card: losowyHex(), danger: losowyHex() } : {},
  }));
  // Skrajne: srodek szarosci, czern, biel i kolory, w ktorych najtrudniej o zapas jasnosci.
  const skrajne = ['#000000', '#ffffff', '#808080', '#777777', '#ffff00', '#0000ff', '#00ff00', '#ff00ff'];
  const pary = skrajne.flatMap((a) => skrajne.map((b) => ({ name: 'Skrajny', background: a, accent: b })));
  const wczytane = [...losowe, ...pary].map((opis) => s.wczytaj(opis).motyw);
  const zPrzycisku = Array.from({ length: 100 }, () => s.losowy(los));

  sprawdz('silnik ma liste par do sprawdzenia', s.PARY.length >= 60, String(s.PARY.length));
  sprawdzListe('kazdy motyw wbudowany jest czytelny', s.WBUDOWANE.filter((m) => !m.klasyczny).flatMap(zaSlabe), []);
  sprawdzListe('200 losowych motywow i 64 skrajne sa czytelne', wczytane.flatMap(zaSlabe).slice(0, 5), []);
  sprawdzListe('100 motywow z "Surprise me" jest czytelnych', zPrzycisku.flatMap(zaSlabe).slice(0, 5), []);
  sprawdz(
    'szare tlo, na ktorym nic nie byloby czytelne, jest poprawione i opisane w uwagach',
    s.zmienneCss(s.wczytaj({ name: 'x', background: '#808080', accent: '#2f6fd0' }).motyw).uwagi.some(
      (u) => u.co === 'background'
    )
  );

  // --- 2. silnik: motyw to dane, nie CSS ---------------------------------------------
  const poprawny = { name: 'Dobry', background: '#f2f4f8', accent: '#2f6fd0' };
  const zle = {
    'nie JSON': 'body { color: red }',
    lista: '[1, 2]',
    'pusty obiekt': {},
    'bez nazwy': { ...poprawny, name: '   ' },
    'nazwa koloru': { ...poprawny, background: 'red' },
    'skrot #fff': { ...poprawny, background: '#fff' },
    'CSS w kolorze': { ...poprawny, accent: '#2f6fd0; } body { display: none' },
    'url w kolorze': { ...poprawny, accent: 'url(//zly)' },
    'czcionka spoza listy': { ...poprawny, font: 'Comic Sans' },
    'promien jako tekst': { ...poprawny, radius: '14px' },
    'promien NaN': { ...poprawny, radius: NaN },
    'kolor w tokens': { ...poprawny, tokens: { text: 'var(--x)' } },
    'za dluga nazwa zakladki': { ...poprawny, labels: { tasks: 'x'.repeat(s.MAKS_ETYKIETA + 1) } },
    'tokens nie obiekt': { ...poprawny, tokens: 'x' },
  };
  sprawdzListe(
    'bledny motyw jest odrzucony z wyjasnieniem',
    Object.entries(zle).filter(([, w]) => {
      const { motyw, bledy } = s.wczytaj(w);
      return motyw || !bledy || bledy.length === 0;
    }).map(([opis]) => opis),
    []
  );
  sprawdzListe(
    'nieznane pola nie sa bledem, ale sa wymienione',
    [...s.wczytaj({ ...poprawny, css: 'x', tokens: { shadow: '#000000' } }).pominiete].sort(),
    ['css', 'tokens.shadow']
  );
  sprawdz('promien poza zakresem jest przyciety', s.wczytaj({ ...poprawny, radius: 999 }).motyw.radius === s.MAKS_PROMIEN);

  const ZNAK = 'zzZNAKzz';
  const zeZnakiem = s.wczytaj({ ...poprawny, name: ZNAK, labels: { tasks: ZNAK, stats: ZNAK } }).motyw;
  sprawdzListe(
    'nazwa motywu i zakladki nie trafiaja do stylow',
    Object.entries(s.zmienneCss(zeZnakiem).zmienne).filter(([, w]) => String(w).includes('ZNAK')),
    []
  );
  sprawdzListe(
    'zapis i ponowne wczytanie daja ten sam motyw',
    [...s.WBUDOWANE.map(({ id, klasyczny, ...m }) => m), ...wczytane, ...zPrzycisku]
      .filter((m) => !rowne(s.wczytaj(s.zapisz(m)).motyw, m))
      .map((m) => m.name)
      .slice(0, 5),
    []
  );
  sprawdzListe('motyw skopiowany z czatu (blok ```) dziala', s.wczytaj('```json\n' + JSON.stringify(poprawny) + '\n```').bledy || [], []);

  const idWbudowanych = s.WBUDOWANE.map((m) => m.id);
  sprawdz('id motywow wbudowanych sa rozne', new Set(idWbudowanych).size === idWbudowanych.length, idWbudowanych.join());
  sprawdzListe(
    'wlaczone od poczatku sa motywy klasyczne: jasny i ciemny',
    s.WBUDOWANE.filter((m) => m.klasyczny).map((m) => `${m.id} ${s.jestJasny(m) ? 'dzien' : 'noc'}`),
    ['jasny dzien', 'ciemny noc']
  );

  // --- 3. te same nazwy zmiennych w obu paletach i w silniku -----------------------------
  const zmienne = s.zmienneCss(s.WBUDOWANE.find((m) => !m.klasyczny)).zmienne;
  const koloryZSilnika = Object.keys(zmienne).filter((n) => !s.NAZWY_KSZTALTU.includes(n)).map((n) => `--${n}`).sort();
  const kolory = (selektor) => Object.keys(paletaZCss(css, selektor) || {}).sort();
  sprawdzListe('paleta jasna ma te same zmienne co silnik', kolory(PALETA_JASNA), koloryZSilnika);
  sprawdzListe('paleta ciemna ma te same zmienne co silnik', kolory(PALETA_CIEMNA), koloryZSilnika);
  sprawdzListe('silnik podaje kazda zmienna ksztaltu', s.NAZWY_KSZTALTU.filter((n) => !zmienne[n]), []);

  /*
    var(--x) bez definicji nie zglasza bledu: przegladarka po cichu bierze wartosc
    poczatkowa. Definicja to paleta, zmienna lokalna w style.css albo ksztalt z silnika.
  */
  const zdefiniowane = new Set([
    ...[...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((x) => x[1]),
    ...s.NAZWY_KSZTALTU.map((n) => `--${n}`),
  ]);
  const uzyte = [...css.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((x) => x[1]);
  sprawdzListe('kazde var(--x) w style.css ma definicje', [...new Set(uzyte.filter((n) => !zdefiniowane.has(n)))], []);
  sprawdzListe('kazda zmienna ksztaltu jest uzyta w style.css', s.NAZWY_KSZTALTU.filter((n) => !uzyte.includes(`--${n}`)), []);

  /*
    KLASYCZNY WYGLAD NIE ZALEZY OD SILNIKA. Zmienna ksztaltu ma wartosc zapasowa w kazdej
    regule; bez niej "var(--promien-karty)" bez motywu dawaloby kanciasta karte. Wyjatek:
    reguly z [data-szata], bo dzialaja tylko przy motywie, ktory wszystkie zmienne ma.
  */
  const bezZapasu = [];
  for (const [, selektor, tresc] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selektor.includes('[data-szata]')) continue;
    for (const x of tresc.matchAll(/var\(\s*--([a-z0-9-]+)\s*(\)|,)/g)) {
      if (s.NAZWY_KSZTALTU.includes(x[1]) && x[2] === ')') bezZapasu.push(`${selektor.trim()}: --${x[1]}`);
    }
  }
  sprawdzListe('zmienna ksztaltu ma wartosc zapasowa w kazdej regule', bezZapasu, []);
  // Skrot `background: kolor warstwa, warstwa` jest niepoprawny i kasuje takze kolor tla.
  sprawdzListe(
    'wzor tla stoi w background-image, nie w skrocie background',
    [...css.matchAll(/([a-z-]+)\s*:[^;{}]*var\(--wzor-tla/g)].map((x) => x[1]).filter((w) => w !== 'background-image'),
    []
  );

  // --- 4. motyw.js: co pamieta i co wpisuje w strone ------------------------------------
  const KLUCZ = 'gamify-life:motyw';
  const KLUCZ_MOTYWOW = 'gamify-life:motywy';
  const uruchom = (opcje) => {
    const p = atrapaPrzegladarki(opcje);
    for (const plik of ['silnik-motywow.js', 'motyw.js']) {
      vm.runInContext(kodPrzegladarki(plik), p.sandbox, { filename: plik });
    }
    return { ...p, motyw: vm.runInContext('motyw', p.sandbox) };
  };
  const tlo = (p) => p.styl.get('--tlo') || null;
  const motywy = (dzien, noc, wlasne = []) => ({ [KLUCZ_MOTYWOW]: JSON.stringify({ dzien, noc, wlasne }) });
  const TLO = Object.fromEntries(s.WBUDOWANE.map((m) => [m.id, m.background]));

  const jasnySystem = uruchom({});
  const ciemnySystem = uruchom({ ciemny: true });
  sprawdz(
    'bez ustawien: klasyczny wyglad wedlug systemu, zadnych zmiennych, nic w pamieci',
    jasnySystem.html.dataset.motyw === 'jasny' &&
      ciemnySystem.html.dataset.motyw === 'ciemny' &&
      jasnySystem.styl.size === 0 &&
      ciemnySystem.styl.size === 0 &&
      !('szata' in jasnySystem.html.dataset) &&
      jasnySystem.zapis.size === 0
  );
  sprawdzListe(
    'wybor jasny/ciemny sprzed motywow dalej dziala',
    ['jasny', 'ciemny'].map((w) => {
      const p = uruchom({ pamiec: { [KLUCZ]: w }, ciemny: w === 'jasny' });
      return `${p.html.dataset.motyw} ${p.styl.size}`;
    }),
    ['jasny 0', 'ciemny 0']
  );

  const dwa = uruchom({ pamiec: motywy('sorbet', 'pine') });
  const wDzien = [dwa.html.dataset.motyw, dwa.html.dataset.szata, tlo(dwa), dwa.styl.size];
  dwa.tryb.matches = true;
  dwa.zglos('tryb:change');
  const wNocy = [dwa.html.dataset.motyw, dwa.html.dataset.szata, tlo(dwa), dwa.styl.size];
  const ile = Object.keys(zmienne).length;
  sprawdzListe('motyw dzienny i nocny zmieniaja sie z systemem', [wDzien, wNocy], [
    ['jasny', 'tak', TLO.sorbet, ile],
    ['ciemny', 'tak', TLO.pine, ile],
  ]);
  sprawdzListe('pasek przegladarki ma kolor tla motywu', dwa.paski.map((m) => m.content), [TLO.pine, TLO.pine]);
  dwa.tryb.matches = false;
  dwa.zglos('document:visibilitychange');
  sprawdz('zmiana systemu w tle jest zauwazona po powrocie do strony', tlo(dwa) === TLO.sorbet, tlo(dwa));

  dwa.motyw.ustaw({ dzien: 'jasny', noc: 'ciemny' });
  sprawdz(
    'powrot do klasycznego zdejmuje zmienne i czysci pamiec',
    dwa.styl.size === 0 && !('szata' in dwa.html.dataset) && !dwa.zapis.has(KLUCZ_MOTYWOW),
    `${dwa.styl.size} ${[...dwa.zapis.keys()].join()}`
  );

  const uszkodzone = {
    'zepsuty JSON': { [KLUCZ_MOTYWOW]: '{zle' },
    'nie obiekt': { [KLUCZ_MOTYWOW]: '7' },
    'nieznany motyw': motywy('nie-ma', 'tez-nie'),
    'ciemny motyw na dzien': motywy('pine', 'sorbet'),
    'wlasny bez koloru': motywy('w1', 'ciemny', [{ id: 'w1', opis: { name: 'x', background: 'red' } }, null, 5]),
  };
  sprawdzListe(
    'uszkodzony zapis daje klasyczny wyglad, nie wyjatek',
    Object.entries(uszkodzone).filter(([, pamiec]) => {
      const p = uruchom({ pamiec });
      return p.html.dataset.motyw !== 'jasny' || p.styl.size !== 0;
    }).map(([opis]) => opis),
    []
  );
  const zablokowana = uruchom({ bezPamieci: true });
  zablokowana.motyw.ustaw({ dzien: 'sorbet' });
  sprawdz('zablokowana pamiec przegladarki: motyw dziala do odswiezenia', tlo(zablokowana) === TLO.sorbet);

  // Wlasne motywy: zapis, przerobienie jasnego na ciemny, limit, usuniecie.
  const w = uruchom({});
  const wlasny = (id, background) => ({ id, klasyczny: false, ...s.wczytaj({ name: id, background, accent: '#2f6fd0' }).motyw });
  w.motyw.zapiszWlasny(wlasny('moj', '#e6f2e6'));
  w.motyw.ustaw({ dzien: 'moj' });
  const poPowrocie = uruchom({ pamiec: Object.fromEntries(w.zapis) });
  sprawdz('wlasny motyw wraca z pamieci', tlo(poPowrocie) === '#e6f2e6', JSON.stringify([...w.zapis]));
  w.motyw.zapiszWlasny(wlasny('moj', '#102010'));
  sprawdzListe(
    'jasny motyw przerobiony na ciemny zwalnia miejsce dzienne',
    [w.motyw.stan().dzien, w.motyw.stan().wlasne.length, w.styl.size],
    ['jasny', 1, 0]
  );
  w.motyw.ustaw({ noc: 'moj' });
  w.motyw.usunWlasny('moj');
  sprawdz('usuniety motyw znika z wyboru i z pamieci', w.motyw.stan().noc === 'ciemny' && !w.zapis.has(KLUCZ_MOTYWOW));
  const wyniki = Array.from({ length: w.motyw.MAKS_WLASNYCH + 1 }, (_, i) => w.motyw.zapiszWlasny(wlasny(`w${i}`, '#ffffff')));
  sprawdz('limit wlasnych motywow: ostatni nadmiarowy odrzucony', wyniki.pop() === false && wyniki.every(Boolean));

  const pod = uruchom({});
  pod.motyw.podejrzyj(wlasny('szkic', '#ffe0f0'));
  const widoczny = tlo(pod);
  const poPodgladzie = pod.zapis.size;
  pod.motyw.podejrzyj(null);
  sprawdz('podglad jest widoczny, ale niczego nie zapisuje', widoczny === '#ffe0f0' && poPodgladzie === 0 && pod.styl.size === 0);

  // Nazwy zakladek z motywu: menu, naglowek i tytul strony, a potem powrot do nazw z HTML-a.
  const n = uruchom({ pamiec: motywy('quest-log', 'ciemny'), zakladka: 'journal' });
  sprawdzListe(
    'nazwy zakladek z motywu sa w menu, w naglowku i w tytule',
    [n.podpisy().join(), n.h1.textContent, n.sandbox.document.title],
    ['Quests,Chronicle,Records,Campaigns,Hero', 'Chronicle', 'Chronicle']
  );
  n.motyw.ustaw({ dzien: 'jasny' });
  sprawdzListe(
    'bez motywu wracaja nazwy z HTML-a',
    [n.podpisy().join(), n.h1.textContent],
    ['z HTML tasks,z HTML journal,z HTML stats,z HTML projects,z HTML character', 'z HTML journal']
  );

  // --- 5. strony: skrypty w <head>, naglowek = nazwa zakladki, klucze zakladek ----------------
  const katalog = path.join(KATALOG_PROJEKTU, 'public');
  const bledyStron = [];
  for (const plik of fs.readdirSync(katalog).filter((f) => f.endsWith('.html')).sort()) {
    const html = fs.readFileSync(path.join(katalog, plik), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const glowa = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    // Arkusz pierwszy: motyw.js czyta z niego kolor tla. Bez defer/async: przed malowaniem.
    if (!/style\.css" \/>\s*<script src="\/js\/silnik-motywow\.js"><\/script>\s*<script src="\/js\/motyw\.js"><\/script>\s*$/.test(glowa)) {
      bledyStron.push(`${plik}: <head> nie konczy sie arkuszem, silnikiem i motyw.js`);
    }
    const nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
    const klucze = [...nav.matchAll(/data-zakladka="([^"]+)"/g)].map((x) => x[1]);
    if (!rowne(klucze, s.ZAKLADKI)) bledyStron.push(`${plik}: klucze zakladek ${klucze.join()}`);
    const biezaca = /aria-current="page"[^>]*>[\s\S]*?<span class="podpis-nawigacji">([^<]+)</.exec(nav);
    const nazwa = biezaca ? biezaca[1] : 'Appearance';
    const h1 = (/<h1>([^<]+)<\/h1>/.exec(html) || [])[1];
    const tytul = (/<title>([^<]+)<\/title>/.exec(html) || [])[1];
    // Motyw podmienia wszystkie trzy naraz - rozne w HTML-u zmienialyby sie w siebie nawzajem.
    if (h1 !== nazwa || tytul !== nazwa) bledyStron.push(`${plik}: zakladka ${nazwa}, h1 ${h1}, tytul ${tytul}`);
  }
  sprawdzListe('kazda strona: motyw przed malowaniem, nazwa zakladki = naglowek = tytul', bledyStron, []);
  // Rysunki ikon to druga lista tych samych zakladek. Bez rysunku maska niczego nie wycina
  // i zamiast ikony jest pelny kwadrat.
  sprawdzListe(
    'kazda zakladka ma rysunek ikony liniowej, w kolejnosci z menu',
    [...css.matchAll(/\[data-ikony='linia'\] \[data-zakladka='([a-z]+)'\]\s*\{\s*--ikona: url\(/g)].map((x) => x[1]),
    [...s.ZAKLADKI, 'appearance']
  );

  // --- 6. edytor pokazuje wszystkie mozliwosci formatu -------------------------------------
  const wyglad = kodPrzegladarki('wyglad.js');
  const opcjeEdytora = Object.fromEntries(
    [...wyglad.matchAll(/klucz: '(\w+)', tytul: '[^']+', podpisy: \{([^}]*)\}/g)].map((x) => [
      x[1],
      [...x[2].matchAll(/(\w+):/g)].map((y) => y[1]),
    ])
  );
  // "headings" ustawia sie tylko w tekscie motywu - w edytorze naglowki ida za czcionka.
  const { headings: _pominiete, ...oczekiwane } = s.WYBORY;
  sprawdzListe(
    'edytor ma te same pola i opcje, w tej samej kolejnosci, co silnik',
    Object.entries(opcjeEdytora).map(([k, v]) => `${k}: ${v.join()}`),
    Object.entries(oczekiwane).map(([k, v]) => `${k}: ${v.join()}`)
  );
}

async function testujPlakietkiZadan() {
  sekcja('PLAKIETKI POL ZADAN');

  const plakietki = require('../config/plakietki-zadan');
  const slowniki = require('../config/slowniki');

  // --- kierunek 1: kazda wartosc slownika ma plakietke ---
  sprawdzListe(
    'kazdy stan ze slownika ma plakietke',
    [],
    slowniki.STANY.filter((s) => !plakietki.STANY[s])
  );
  sprawdzListe(
    'kazdy obszar ze slownika ma plakietke',
    [],
    slowniki.OBSZARY.filter((o) => !plakietki.OBSZARY[o])
  );
  sprawdzListe(
    'kazdy priorytet ze slownika ma plakietke',
    [],
    slowniki.PRIORYTETY.filter((p) => !plakietki.PRIORYTETY[p.numer]).map((p) => p.numer)
  );

  // --- kierunek 2: zadna plakietka nie wisi w prozni ---
  sprawdzListe(
    'zadna plakietka stanu nie wskazuje na nieistniejacy stan',
    [],
    Object.keys(plakietki.STANY).filter((s) => !slowniki.STANY.includes(s))
  );
  sprawdzListe(
    'zadna plakietka obszaru nie wskazuje na nieistniejacy obszar',
    [],
    Object.keys(plakietki.OBSZARY).filter((o) => !slowniki.OBSZARY.includes(o))
  );
  sprawdzListe(
    'zadna plakietka priorytetu nie wskazuje na nieistniejacy numer',
    [],
    Object.keys(plakietki.PRIORYTETY).filter(
      (n) => !slowniki.PRIORYTETY.some((p) => String(p.numer) === n)
    )
  );

  /*
    PRIORYTET 0 ma wlasna asercje, bo zero jest w JS wartoscia falszywa i juz raz
    bylo w tym projekcie zrodlem bledu (znikalo z interfejsu przy uzyciu ||).
  */
  sprawdz(
    'priorytet 0 ma plakietke (zero nie jest traktowane jak brak)',
    plakietki.PRIORYTETY[0] === '⚪',
    JSON.stringify(plakietki.PRIORYTETY[0])
  );

  // --- trudnosc: komplet 1-3, bez luk i bez duplikatow ---
  sprawdzListe(
    'trudnosc ma wartosci 1-3 w kolejnosci',
    [1, 2, 3],
    plakietki.TRUDNOSCI.map((t) => t.wartosc)
  );
  sprawdz(
    'kazda trudnosc ma emoji i opis',
    plakietki.TRUDNOSCI.every((t) => t.emoji && t.opis),
    JSON.stringify(plakietki.TRUDNOSCI)
  );

  // --- higiena: brak duplikatow emoji w obrebie jednego pola ---
  for (const [nazwa, wartosci] of [
    ['stanow', Object.values(plakietki.STANY)],
    ['obszarow', Object.values(plakietki.OBSZARY)],
    ['priorytetow', Object.values(plakietki.PRIORYTETY)],
    ['trudnosci', plakietki.TRUDNOSCI.map((t) => t.emoji)],
  ]) {
    sprawdz(
      'plakietki ' + nazwa + ' sa rozne (emoji rozroznia wartosci)',
      new Set(wartosci).size === wartosci.length,
      JSON.stringify(wartosci)
    );
  }

  // --- wystawienie przez API ---
  const { tresc } = await zapytaj('GET', '/api/slowniki');
  sprawdz(
    '/api/slowniki wystawia plakietki wszystkich czterech pol',
    ['TRUDNOSCI', 'PRIORYTETY', 'STANY', 'OBSZARY'].every((k) => tresc.plakietkiZadan[k]),
    JSON.stringify(Object.keys(tresc.plakietkiZadan || {}))
  );

  /*
    REGRESJA: w bazie ma ladowac SUROWA wartosc, nie etykieta z emoji.
    To jedyna asercja, ktora chroni przed tym, ze ktos zacznie zapisywac etykiete.
  */
  const { tresc: nowe } = await zapytaj('POST', '/api/zadania');
  await zapytaj('PATCH', `/api/zadania/${nowe.id}`, {
    stan: 'W trakcie',
    obszar: 'Health',
    priorytet: 4,
    trudnosc: 2,
  });
  const { tresc: zapisane } = await zapytaj('GET', '/api/zadania');
  const rekord = zapisane.find((z) => z.id === nowe.id);
  sprawdzListe(
    'w bazie zapisana jest surowa wartosc, bez emoji',
    ['W trakcie', 'Health', 4, 2],
    [rekord.stan, rekord.obszar, rekord.priorytet, rekord.trudnosc]
  );
  await zapytaj('DELETE', `/api/zadania/${nowe.id}`);
}

/*
  Kolejnosc komorek wiersza kontra kolejnosc naglowkow w dzienniku.

  REGRESJA: licznik "Refleksje" byl doklejany na koniec wiersza, a w naglowkach stoi
  zaraz za "Do przemyslenia". Liczba komorek sie zgadzala (21 = 21), wiec zadna kontrola
  liczaca kolumny tego nie widziala - przesuniete bylo tylko UPORZADKOWANIE, przez co
  wartosc sniadania ladowala pod naglowkiem "Refleksje", a licznik pod "Kolacja".

  Dlatego ta asercja porownuje SEKWENCJE, a nie dlugosci. Zrodlem prawdy jest HTML
  (naglowki) i public/js/dziennik.js (kolejnosc budowania komorek) - czyli dokladnie
  te dwie listy, ktore moga sie rozjechac niezaleznie od siebie.
*/
/*
  Kolumna XP w tabeli zadan.

  Liczby przychodza z serwera, wiec test sprawdza DWIE rzeczy naraz: ze API je
  dokleja i ze zgadzaja sie z silnikiem policzonym w izolacji. Gdyby ktos kiedys
  przepisal wzor do przegladarki "dla wygody", ta asercja nadal przechodzilaby -
  dlatego osobno pilnujemy, ze naglowek da sie posortowac (nizej), bo to wlasnie
  ta druga implementacja bylaby pierwsza rzecza, ktora sie rozjedzie.
*/
/*
  Nowe grupy statystyk. Wszystkie reguly sa czyste, wiec karmimy je danymi
  syntetycznymi - bez bazy i bez HTTP.
*/
/*
  Higiena CSS: komorka tabeli musi zostac komorka tabeli.

  REGRESJA Z PRAWDZIWEGO ZDARZENIA. Regula `td.komorka-wyboru:has(.slowo)
  { display: flex }` mial dac odstepy miedzy plakietkami slow. Skutek byl inny:
  <td> z display:flex przestaje byc komorka tabeli, przegladarka przelicza uklad
  kolumn i CALA RESZTA WIERSZA przesuwa sie o jedno miejsce. Na ekranie wygladalo
  to jak uszkodzone dane - wdziecznosc stala pod naglowkiem "Nawyki", posilki
  pod "Refleksje" - choc i baza, i DOM byly poprawne.

  Blad byl widoczny wylacznie na wierszach, ktore mialy wypelnione OBA pola wyboru,
  czyli na jednym wierszu z ponad osmiuset. Zaden test na danych ani na strukturze
  DOM nie mial szans go zlapac - dlatego pilnujemy samego arkusza stylow.
*/
// Dwie palety w style.css. Reszte motywow liczy silnik-motywow.js.
const PALETA_JASNA = ":root,\n[data-motyw='jasny'] {";
const PALETA_CIEMNA = "[data-motyw='ciemny'] {";

/** Zmienne z jednego bloku CSS: { '--nazwa': 'wartosc' }. */
function paletaZCss(css, selektor) {
  const i = css.indexOf(selektor);
  if (i < 0) return null;
  const blok = css.slice(i, css.indexOf('}', i));
  const mapa = {};
  for (const x of blok.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) mapa[x[1]] = x[2].trim();
  return mapa;
}

/** '#abc' i '#aabbcc' -> '#aabbcc'. Inne zapisy (var(), rgba) zwracaja null. */
function hex(wartosc) {
  if (!wartosc) return null;
  const v = wartosc.trim();
  if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3];
  return /^#[0-9a-f]{6}$/i.test(v) ? v : null;
}

// Luminancja wzgledna wg definicji WCAG.
function luminancja(h) {
  const kanaly = [1, 3, 5]
    .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * kanaly[0] + 0.7152 * kanaly[1] + 0.0722 * kanaly[2];
}

function kontrast(a, b) {
  const x = luminancja(a);
  const y = luminancja(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/*
  Kontrasty palety liczone WPROST Z ARKUSZA STYLOW.

  Kolory to jedyna czesc interfejsu, ktorej nie da sie sprawdzic ani na danych,
  ani na strukturze DOM - a psuja sie po cichu: nikt nie zauwaza, ze tekst zszedl
  z 4,6 na 4,2, dopoki nie zacznie meczyc oczu. Przed ta asercja piec par bylo
  ponizej progu, w tym --ramka o kontrascie 1,61, czyli siatka tabeli praktycznie
  niewidoczna.

  PROGI Z WCAG 2.1:
    4,5:1 - tekst (1.4.3),
    3,0:1 - obramowania elementow interaktywnych (1.4.11).

  Sprawdzamy OBA MOTYWY. Ciemny nie jest wariantem jasnego - ma wlasny komplet
  wartosci, wiec poprawka w jednym nie mowi nic o drugim.
*/
async function testujKontrastyPalety() {
  sekcja('PALETA: KONTRASTY');

  const css = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'css', 'style.css'), 'utf8');

  const jasny = paletaZCss(css, PALETA_JASNA);
  const ciemny = paletaZCss(css, PALETA_CIEMNA);
  sprawdz('oba motywy deklaruja zmienne palety', Boolean(jasny && ciemny));

  /*
    Pary: co jest RYSOWANE NA CZYM. Lista jest recznie utrzymywana, bo z samego
    CSS nie da sie wyczytac, ktore tlo faktycznie stoi pod ktorym tekstem.
    Tekst slaby sprawdzamy takze na zebrze - to ciemniejsze tlo jest trudniejsze,
    a wiersze zebry to polowa tabeli.
  */
  const PARY = [
    ['--tekst', '--tlo', 4.5],
    ['--tekst', '--tlo-naglowka', 4.5],
    ['--tekst', '--tlo-kontrolki', 4.5],
    ['--tekst', '--tlo-hover', 4.5],
    ['--tekst', '--tlo-wybrane', 4.5],
    ['--tekst', '--edycja-tlo', 4.5],
    ['--tekst', '--info-tlo', 4.5],
    ['--tekst-slaby', '--tlo', 4.5],
    ['--tekst-slaby', '--tlo-zebry', 4.5],
    ['--akcent', '--tlo', 4.5],
    ['--alarm', '--tlo', 4.5],
    ['--alarm', '--blad-tlo', 4.5],
    ['--ok', '--tlo', 4.5],
    ['--ok', '--zapis-tlo', 4.5],
    ['--uwaga', '--uwaga-tlo', 4.5],
    // Karta, panel, tabela, okno. W motywach klasycznych to samo co --tlo, ale osobna zmienna.
    ...['--tekst', '--tekst-slaby', '--akcent', '--alarm', '--ok'].map((napis) => [napis, '--karta', 4.5]),
    ['--na-akcencie', '--akcent-wypelnienie', 4.5],
    // Plakietki slow: kazda kategoria ma wlasne tlo i napis.
    ...['dobre', 'produktywnosc', 'trudne', 'zmeczenie', 'neutralne'].map((k) => [
      `--slowo-${k}-tekst`,
      `--slowo-${k}-tlo`,
      4.5,
    ]),
    // Obramowanie elementu interaktywnego i ksztalt niosacy informacje - prog 3:1 (WCAG 1.4.11).
    ['--ramka-kontrolki', '--tlo', 3.0],
    ['--ramka-kontrolki', '--karta', 3.0],
    ['--akcent-ksztalt', '--karta', 3.0],
    ['--akcent-ksztalt', '--tlo-toru', 3.0],
  ];

  for (const [nazwaMotywu, paleta] of [
    ['jasny', jasny],
    // Ciemny nadpisuje tylko czesc zmiennych - reszta dziedziczy z :root.
    ['ciemny', { ...jasny, ...ciemny }],
  ]) {
    const zaSlabe = [];
    const nieczytelne = [];

    for (const [przod, tyl, prog] of PARY) {
      const a = hex(paleta[przod]);
      const b = hex(paleta[tyl]);
      if (!a || !b) {
        nieczytelne.push(`${przod}/${tyl}`);
        continue;
      }
      const wynik = kontrast(a, b);
      if (wynik < prog) {
        zaSlabe.push(`${przod} na ${tyl}: ${wynik.toFixed(2)} < ${prog}`);
      }
    }

    /*
      Kolor zapisany inaczej niz szesnastkowo (np. przez var()) wypadlby z kontroli
      po cichu - dlatego brak odczytu jest bledem, a nie pominieciem.
    */
    sprawdzListe(`motyw ${nazwaMotywu}: kazda para palety da sie odczytac`, [], nieczytelne);
    sprawdzListe(`motyw ${nazwaMotywu}: kontrasty spelniaja progi WCAG`, [], zaSlabe);
  }
}

/*
  UKLAD NA TELEFONIE: listy, ktore istnieja w kilku miejscach naraz.

  Kazda strona to osobny plik HTML bez wspolnego szablonu, wiec menu i blok <head>
  sa skopiowane w kazdym z nich. Na telefonie menu jest dolnym paskiem - gdyby jedna
  strona miala inna kolejnosc albo brakowalo w niej pozycji, pasek "skakalby"
  przy przechodzeniu miedzy stronami. Dlatego porownujemy KOLEJNOSC (cale listy),
  a nie sama liczbe pozycji: zamiana dwoch linkow miejscami zachowuje liczbe.
*/
async function testujUkladTelefonu() {
  sekcja('UKLAD NA TELEFONIE: MENU, NAGLOWEK HTML, IKONY');

  const katalog = path.join(KATALOG_PROJEKTU, 'public');
  const strony = fs.readdirSync(katalog).filter((p) => p.endsWith('.html')).sort();
  const czytaj = (plik) => fs.readFileSync(path.join(katalog, plik), 'utf8');
  const bezKomentarzy = (html) => html.replace(/<!--[\s\S]*?-->/g, '');

  /** Pozycje menu w kolejnosci: adres, ikona, podpis. aria-current osobno. */
  function menu(html) {
    const i = html.indexOf('<nav class="nawigacja"');
    if (i < 0) return null;
    const blok = html.slice(i, html.indexOf('</nav>', i));
    return [...blok.matchAll(/<a href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
      adres: m[1],
      biezaca: /aria-current="page"/.test(m[2]),
      ikona: (/<span class="ikona-nawigacji" aria-hidden="true">([^<]+)<\/span>/.exec(m[3]) || [])[1] || null,
      podpis: m[3].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
    }));
  }

  const wzor = menu(czytaj('index.html'));
  sprawdz('index.html ma menu', Array.isArray(wzor) && wzor.length > 0);
  const opisMenu = (m) => (m || []).map((p) => `${p.adres}|${p.ikona}|${p.podpis}`);

  /*
    WYJATEK: strona Appearance. Menu to piec sekcji i na telefonie dokladnie piec kolumn
    paska, wiec do wygladu prowadzi osobna ikona obok niego - na kazdej stronie taka sama.
  */
  const POZA_MENU = 'wyglad.html';
  sprawdzListe(
    'menu prowadzi do kazdej strony aplikacji poza Appearance i tylko do nich',
    [...wzor.map((p) => p.adres.replace(/^\//, ''))].sort(),
    strony.filter((plik) => plik !== POZA_MENU)
  );
  sprawdz('kazda pozycja menu ma ikone w osobnym elemencie', wzor.every((p) => p.ikona), JSON.stringify(wzor));

  for (const plik of strony) {
    const m = menu(czytaj(plik));
    sprawdzListe(`${plik}: menu w tej samej kolejnosci, z tymi samymi ikonami i podpisami`, opisMenu(m), opisMenu(wzor));
    sprawdzListe(
      `${plik}: dokladnie jedna pozycja oznaczona jako biezaca - ta strona`,
      (m || []).filter((p) => p.biezaca).map((p) => p.adres),
      plik === POZA_MENU ? [] : ['/' + plik]
    );

    const html = bezKomentarzy(czytaj(plik));
    const wyglad = [...html.matchAll(/<a id="przycisk-wygladu"[^>]*>[\s\S]*?<\/a>/g)].map((x) => x[0]);
    const nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
    sprawdz(
      `${plik}: jeden odnosnik do Appearance, z nazwa dla czytnika ekranu, poza menu`,
      wyglad.length === 1 &&
        !nav.includes('przycisk-wygladu') &&
        wyglad[0].includes(`href="/${POZA_MENU}"`) &&
        wyglad[0].includes('aria-label="Appearance"') &&
        wyglad[0].includes('aria-current="page"') === (plik === POZA_MENU),
      wyglad.join(' ')
    );
  }

  /*
    Blok <head> od charset do <title>: viewport (z viewport-fit=cover, od ktorego
    zalezy odstep dolnego paska), kolory paska przegladarki, manifest i ikony.
    Strona z innym blokiem dodana do ekranu glownego mialaby inna ikone
    albo pasek pod strefa gestow.
  */
  function glowa(html) {
    const czysty = bezKomentarzy(html);
    const i = czysty.indexOf('<meta charset');
    const j = czysty.indexOf('<title>');
    if (i < 0 || j < 0) return null;
    return czysty
      .slice(i, j)
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  }

  const wzorGlowy = glowa(czytaj('index.html'));
  sprawdz(
    'naglowek HTML ma viewport-fit=cover, manifest i ikone dla iPhone\'a',
    Boolean(wzorGlowy) &&
      wzorGlowy.some((l) => l.includes('viewport-fit=cover')) &&
      wzorGlowy.some((l) => l.includes('rel="manifest"')) &&
      wzorGlowy.some((l) => l.includes('rel="apple-touch-icon"')),
    JSON.stringify(wzorGlowy)
  );
  for (const plik of strony) {
    sprawdzListe(`${plik}: blok <head> identyczny jak w index.html`, glowa(czytaj(plik)), wzorGlowy);
  }

  // Kazdy plik, na ktory wskazuje naglowek albo manifest, musi istniec.
  const manifest = JSON.parse(czytaj('manifest.webmanifest'));
  const odwolania = [
    ...(wzorGlowy || []).flatMap((l) => [...l.matchAll(/href="(\/[^"]+)"/g)].map((m) => m[1])),
    ...manifest.icons.map((i) => i.src),
    manifest.start_url,
  ];
  sprawdzListe(
    'pliki z naglowka i manifestu istnieja',
    odwolania.filter((a) => !fs.existsSync(path.join(katalog, a))),
    []
  );

  /*
    Menu "wiecej" (⋯): na stronach, ktore je maja, Eksport i Import siedza w srodku,
    w tej samej kolejnosci. Przycisk wskazuje pojemnik przez aria-controls.
  */
  for (const plik of strony) {
    const html = bezKomentarzy(czytaj(plik));
    if (!html.includes('id="przycisk-wiecej"')) continue;
    const sterowany = /id="przycisk-wiecej"[\s\S]*?aria-controls="([^"]+)"/.exec(html);
    const i = html.indexOf(`<div id="${sterowany && sterowany[1]}"`);
    const blok = i < 0 ? '' : html.slice(i, html.indexOf('</div>', i));
    sprawdzListe(
      `${plik}: menu ⋯ zawiera Eksport, potem Import`,
      [...blok.matchAll(/id="(przycisk-eksport|przycisk-import)"/g)].map((m) => m[1]),
      ['przycisk-eksport', 'przycisk-import']
    );
  }

  /*
    Dolne granice z bloku TELEFON w style.css. To one usuwaja przyblizanie strony
    przez iOS (pola ponizej 16 px) i za male miejsca do dotkniecia (ponizej 44 px).
    Zmierzone w przegladarce przy wprowadzeniu; tu pilnujemy, zeby nie zniknely.
  */
  const css = fs.readFileSync(path.join(katalog, 'css', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const start = css.indexOf('@media (max-width: 760px)');
  let blokTelefonu = '';
  if (start >= 0) {
    let glebokosc = 0;
    for (let k = css.indexOf('{', start); k < css.length; k++) {
      if (css[k] === '{') glebokosc++;
      if (css[k] === '}' && --glebokosc === 0) {
        blokTelefonu = css.slice(start, k + 1);
        break;
      }
    }
  }
  // Wszystkie deklaracje dla selektora z bloku TELEFON, sklejone - selektor bywa w kilku regulach.
  const regula = (selektor) =>
    [...blokTelefonu.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => m[1].split(',').map((x) => x.trim()).includes(selektor))
      .map((m) => m[2].trim())
      .join(' ');
  sprawdz('blok TELEFON istnieje', blokTelefonu.length > 0);
  for (const selektor of ['select', 'textarea', "[contenteditable='true']"]) {
    sprawdz(`telefon: ${selektor} ma czcionke 16 px`, /font-size:\s*16px/.test(regula(selektor)), regula(selektor));
  }
  sprawdz('telefon: przycisk ma co najmniej 44 x 44 px',
    /min-height:\s*44px/.test(regula('button')) && /min-width:\s*44px/.test(regula('button')), regula('button'));
  sprawdz('telefon: menu jest przypiete do dolu ekranu',
    /position:\s*fixed/.test(regula('.nawigacja')) && /bottom:\s*0/.test(regula('.nawigacja')), regula('.nawigacja'));
}

async function testujHigieneCss() {
  sekcja('CSS: KOMORKI TABELI');

  const css = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'css', 'style.css'), 'utf8');

  // Komentarze potrafia zawierac slowo "display" w opisie - wycinamy je przed analiza.
  const bezKomentarzy = css.replace(/\/\*[\s\S]*?\*\//g, '');

  /*
    JEDYNY WYJATEK: karty zadan na telefonie. Tam <tr> dostaje display: flex,
    czyli przestaje byc wierszem tabeli - nie ma ukladu kolumn, ktory komorka
    moglaby rozjechac. Wyjatek obejmuje wylacznie blok TELEFON, wylacznie
    selektory zaczynajace sie od tabeli z ponizszej listy i tylko wtedy, gdy ten
    sam blok faktycznie zmienia jej wiersze na flex. Ta sama regula poza blokiem
    TELEFON (czyli na komputerze) dalej oblewa.
  */
  const TABELE_KART = ['#tabela-zadan'];
  const poczatekTelefonu = bezKomentarzy.indexOf('@media (max-width: 760px)');
  let koniecTelefonu = -1;
  if (poczatekTelefonu >= 0) {
    let glebokosc = 0;
    for (let k = bezKomentarzy.indexOf('{', poczatekTelefonu); k < bezKomentarzy.length; k++) {
      if (bezKomentarzy[k] === '{') glebokosc++;
      if (bezKomentarzy[k] === '}' && --glebokosc === 0) {
        koniecTelefonu = k;
        break;
      }
    }
  }
  const blokTelefonu = poczatekTelefonu < 0 ? '' : bezKomentarzy.slice(poczatekTelefonu, koniecTelefonu + 1);
  const wierszJestKarta = (tabela) =>
    [...blokTelefonu.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(
      (m) =>
        m[1].split(',').map((x) => x.trim()).includes(`${tabela} tbody tr`) &&
        /(?:^|;)\s*display\s*:\s*flex/.test(m[2])
    );

  const podejrzane = [];
  const wyjatki = [];
  for (const dopasowanie of bezKomentarzy.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selektor = dopasowanie[1].trim();
    const tresc = dopasowanie[2];

    // Interesuja nas wylacznie reguly celujace w <td> albo <th>.
    if (!/(^|[\s,>+~])(td|th)([.:#[\s,]|$)/.test(selektor)) continue;

    const display = /(?:^|;)\s*display\s*:\s*([^;]+)/.exec(tresc);
    if (!display) continue;

    const wartosc = display[1].trim();
    if (wartosc === 'table-cell' || wartosc === 'none') continue;

    const wTelefonie = dopasowanie.index > poczatekTelefonu && dopasowanie.index < koniecTelefonu;
    const tabela = TABELE_KART.find((t) =>
      selektor.split(',').every((x) => x.trim().startsWith(t + ' '))
    );
    if (poczatekTelefonu >= 0 && wTelefonie && tabela && wierszJestKarta(tabela)) {
      wyjatki.push(selektor);
      continue;
    }
    podejrzane.push(`${selektor} { display: ${wartosc} }`);
  }

  sprawdzListe('zadna regula nie zmienia trybu wyswietlania komorki tabeli', [], podejrzane);
  sprawdz(
    'wyjatek dla kart zadan dziala tylko dlatego, ze wiersz na telefonie jest flexem',
    wyjatki.length > 0 && wierszJestKarta('#tabela-zadan'),
    wyjatki.join(' | ')
  );
}

/*
  Porownania okien kroczacych.

  Regula, ktora najlatwiej zepsuc po cichu, to TLO: gdyby liczylo sie z calej
  historii RAZEM z badanym okresem, przy oknie rocznym porownywalibysmy okres
  z samym soba w 43% i kazda roznica bylaby sztucznie stlumiona. Stad osobna
  asercja na rozlacznosc.
*/
async function testujPorownaniaOkresow(reguly) {
  sekcja('STATYSTYKI: POROWNANIA OKRESOW');

  const R = reguly.regulyStatystyk;
  const OCENY = ['stres'];

  // --- okna ---
  const biezace = R.oknoDat('2026-01-10', 7, 0);
  const poprzednie = R.oknoDat('2026-01-10', 7, 1);
  sprawdz(
    'okno biezace konczy sie dzisiaj i obejmuje 7 dni',
    biezace.od === '2026-01-04' && biezace.do === '2026-01-10',
    JSON.stringify(biezace)
  );
  /*
    Okna musza do siebie PRZYLEGAC, a nie zachodzic - inaczej te same dni liczylyby
    sie po obu stronach porownania i roznica bylaby zanizona.
  */
  sprawdz(
    'okno poprzednie przylega do biezacego, bez zachodzenia',
    poprzednie.do === '2026-01-03' && poprzednie.od === '2025-12-28',
    JSON.stringify(poprzednie)
  );

  // --- podsumowanie okresu ---
  const dane = [
    { data: '2026-01-05', stres: 4 },
    { data: '2026-01-06', stres: 2 },
    { data: '2026-01-07', stres: null }, // wpis bez oceny
    { data: '2025-06-01', stres: 0 }, // poza oknem
  ];
  const okres = R.podsumujOkres(dane, '2026-01-04', '2026-01-10', OCENY);
  sprawdz(
    'okres liczy tylko wpisy z zakresu',
    okres.wpisow === 3 && okres.dniWOkresie === 7,
    JSON.stringify({ wpisow: okres.wpisow, dni: okres.dniWOkresie })
  );
  sprawdz(
    'pokrycie to wpisy przez dni okresu',
    Math.round(okres.pokrycie) === 43,
    String(okres.pokrycie)
  );
  /*
    Srednia i wypelnienie musza isc w parze. Tu trzy wpisy, ale tylko dwa z ocena -
    "spokoj 3,0" bez informacji "n=2 z 3" mowi wiecej, niz wynika z danych.
  */
  sprawdz(
    'srednia niesie ze soba n i wypelnienie',
    okres.oceny.stres.srednia === 3 &&
      okres.oceny.stres.ile === 2 &&
      Math.round(okres.oceny.stres.wypelnienie) === 67,
    JSON.stringify(okres.oceny.stres)
  );

  // --- tlo ---
  const tlo = R.tloPozaOkresem(dane, '2026-01-04', '2026-01-10', OCENY);
  sprawdz(
    'tlo WYKLUCZA badany okres',
    tlo.wpisow === 1 && tlo.oceny.stres.srednia === 0,
    JSON.stringify({ wpisow: tlo.wpisow, srednia: tlo.oceny.stres.srednia })
  );
  sprawdz(
    'brak danych poza okresem daje tlo null, a nie puste zera',
    R.tloPozaOkresem([{ data: '2026-01-05', stres: 4 }], '2026-01-04', '2026-01-10', OCENY) === null
  );

  // --- granica kalibracji ---
  const G = R.DATA_ZMIANY_KALIBRACJI;
  /*
    GRANICA TO OSTATNI DZIEN PO STAREMU, wiec sam ten dzien nalezy do "przed".
    Zakres konczacy sie na nim jest czysty; zakres zaczynajacy sie na nim i siegajacy
    dalej - juz nie, bo obejmuje i stara, i nowa kalibracje.
  */
  sprawdz('zakres konczacy sie na granicy jest czysty', R.przecinaKalibracje('2026-08-01', G) === false);
  sprawdz('zakres w calosci po granicy jest czysty', R.przecinaKalibracje('2026-09-07', '2026-09-30') === false);
  sprawdz('zakres od granicy w przod miesza', R.przecinaKalibracje(G, '2026-09-30') === true);
  sprawdz('zakres przechodzacy przez granice miesza', R.przecinaKalibracje('2026-08-01', '2026-09-30') === true);

  // --- porownanie ---
  const historia = [
    { data: '2026-01-05', stres: 4 },
    { data: '2026-01-06', stres: 4 },
    { data: '2025-12-30', stres: 1 },
    { data: '2025-12-31', stres: 1 },
    { data: '2024-05-05', stres: 3 },
  ];
  const [okno] = R.porownanieOkien(historia, '2026-01-10', [7], OCENY);
  sprawdz(
    'roznica wobec poprzedniego okresu liczy sie z obu stron',
    okno.roznice.stres.wobecPoprzedniego === 3,
    String(okno.roznice.stres.wobecPoprzedniego)
  );
  sprawdz(
    'roznica wobec tla pomija badany okres',
    okno.roznice.stres.wobecTla === 4 - (1 + 1 + 3) / 3,
    String(okno.roznice.stres.wobecTla)
  );
  /*
    BRAK DANYCH TO null, NIE ZERO. Zero czyta sie jako "bez zmian" - najgorsza
    mozliwa odpowiedz w sytuacji, w ktorej po prostu nie ma czego porownac.
  */
  const [puste] = R.porownanieOkien(
    [{ data: '2026-01-05', stres: 4 }],
    '2026-01-10',
    [7],
    OCENY
  );
  sprawdz(
    'brak drugiej strony daje null, nie zero',
    puste.roznice.stres.wobecPoprzedniego === null && puste.roznice.stres.wobecTla === null,
    JSON.stringify(puste.roznice.stres)
  );

  // --- flagi kalibracji ---
  const [przezGranice] = R.porownanieOkien(
    [
      { data: '2026-09-04', stres: 1 },
      { data: '2026-09-08', stres: 5 },
    ],
    '2026-09-09',
    [7],
    OCENY
  );
  sprawdz(
    'okres rozciagniety przez granice niesie wlasna flage',
    przezGranice.biezacy.mieszaKalibracje === true,
    JSON.stringify({ od: przezGranice.biezacy.od, do: przezGranice.biezacy.do })
  );
  sprawdz(
    'zestawienie dziedziczy flage po okresie skladowym',
    przezGranice.mieszaneZestawienie.zPoprzednim === true
  );
}

async function testujNoweStatystyki(reguly) {
  sekcja('STATYSTYKI: NOWE GRUPY');

  const R = reguly.regulyStatystyk;

  // --- serie dni ---
  const ciag = [
    '2026-01-01',
    '2026-01-02',
    '2026-01-03',
    // przerwa
    '2026-01-10',
    '2026-01-11',
  ].map((data) => ({ data }));

  const serie = R.serieDni(ciag);
  sprawdz(
    'najdluzsza seria liczy dni po kolei, nie rekordy',
    serie.najdluzsza === 3 && serie.odDnia === '2026-01-01' && serie.doDnia === '2026-01-03',
    JSON.stringify(serie)
  );
  /*
    "Obecna" seria liczy sie od OSTATNIEGO wpisu wstecz, a nie od dzisiaj -
    inaczej po kazdej przerwie kasowalaby informacje o tym, ile dni bylo przed nia.
  */
  sprawdz(
    'obecna seria liczy sie od ostatniego wpisu',
    serie.obecna === 2 && serie.ostatniDzien === '2026-01-11',
    JSON.stringify(serie)
  );
  sprawdz(
    'duplikaty tej samej daty nie wydluzaja serii',
    R.serieDni([{ data: '2026-01-01' }, { data: '2026-01-01' }]).najdluzsza === 1
  );
  sprawdz('pusty dziennik daje zerowe serie', R.serieDni([]).najdluzsza === 0);

  // --- pokrycie ---
  const pok = R.pokrycie(ciag);
  sprawdz(
    'pokrycie liczy sie wzgledem zakresu, nie calego kalendarza',
    pok.dniZWpisem === 5 && pok.dniWZakresie === 11,
    JSON.stringify(pok)
  );

  // --- dni tygodnia ---
  // 2026-01-05 to poniedzialek, 2026-01-10 sobota, 2026-01-11 niedziela.
  const tydzien = R.wedlugDniTygodnia([
    { data: '2026-01-05', godziny_snu: 6, stres: 1 },
    { data: '2026-01-10', godziny_snu: 8, stres: 5 },
    { data: '2026-01-11', godziny_snu: 9, stres: 4 },
  ]);
  sprawdzListe(
    'tydzien zaczyna sie od poniedzialku',
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    tydzien.map((d) => d.nazwa)
  );
  sprawdz(
    'weekend oznaczony na sobote i niedziele',
    tydzien.filter((d) => d.weekend).map((d) => d.nazwa).join(',') === 'Saturday,Sunday',
    tydzien.filter((d) => d.weekend).map((d) => d.nazwa).join(',')
  );
  /*
    REGRESJA: dzien tygodnia liczymy z numeru dnia UTC, a nie z new Date(...).getDay()
    na czasie lokalnym - przy datach calodziennych przegladarka na zachod od UTC
    przesuwalaby kazdy dzien o jeden wstecz.
  */
  const poniedzialek = tydzien.find((d) => d.nazwa === 'Monday');
  const sobota = tydzien.find((d) => d.nazwa === 'Saturday');
  sprawdz(
    'wpisy trafiaja we wlasciwe dni tygodnia',
    poniedzialek.wpisow === 1 && poniedzialek.sen === 6 && sobota.wpisow === 1 && sobota.sen === 8,
    JSON.stringify({ pn: poniedzialek.wpisow, sb: sobota.wpisow })
  );

  sprawdz('godzina pobudki usredniana i formatowana', R.naGodzine(R.minutyOdPolnocy('07:30')) === '07:30');
  sprawdz('niepoprawna godzina daje null', R.minutyOdPolnocy('25:00') === null);

  // --- wplyw wartosci ---
  const dni = [
    { trzy_slowa: 'A, B', stres: 5, nastroj: 5 },
    { trzy_slowa: 'A', stres: 5, nastroj: 5 },
    { trzy_slowa: 'C', stres: 1, nastroj: 1 },
    { trzy_slowa: 'C', stres: 1, nastroj: 1 },
  ];
  const wplyw = R.wplywWartosci(dni, 'trzy_slowa', ['stres'], 2);
  sprawdz(
    'baza to srednia ze WSZYSTKICH dni, nie tylko z tych z wartoscia',
    wplyw.bazowe.stres === 3,
    String(wplyw.bazowe.stres)
  );
  /*
    PROG WYSTAPIEN jest obowiazkowy: bez niego na czele listy ladowalyby wartosci
    uzyte raz, gdzie "srednia" to pojedynczy dzien, a wyglada tak samo jak wynik
    ze stu dni. "B" wystapilo raz i ma wypasc.
  */
  sprawdzListe(
    'wartosci ponizej progu sa pomijane',
    ['A', 'C'],
    wplyw.pozycje.map((p) => p.nazwa).sort()
  );
  const a = wplyw.pozycje.find((p) => p.nazwa === 'A');
  sprawdz(
    'odchylenie liczy sie wzgledem bazy',
    a.oceny.stres.srednia === 5 && a.oceny.stres.odchylenie === 2,
    JSON.stringify(a.oceny.stres)
  );

  // --- trend i XP ---
  const trend = R.trendMiesieczny(
    [
      { data: '2026-01-05', nastroj: 2 },
      { data: '2026-01-06', nastroj: 4 },
      { data: '2026-02-01', nastroj: 5 },
    ],
    ['nastroj']
  );
  sprawdzListe('trend grupuje po miesiacach i rosnaco', ['2026-01', '2026-02'], trend.map((m) => m.miesiac));
  sprawdz('trend usrednia w obrebie miesiaca', trend[0].nastroj === 3, String(trend[0].nastroj));

  /*
    XP kazdego rekordu liczy SERWER i przysyla gotowe - tutaj tylko sumujemy.
    Zadanie wpada do miesiaca ZAKONCZENIA, bo wtedy XP powstaje.
  */
  const xp = R.xpWedlugMiesiecy(
    [{ data: '2026-01-05', xp: 10 }],
    [
      { czas_zakonczenia: '2026-01-20', xp: 5 },
      { czas_zakonczenia: null, xp: 99 },
    ]
  );
  sprawdz(
    'XP miesieczne sumuje zrodla i pomija zadania bez zakonczenia',
    xp.length === 1 && xp[0].dziennik === 10 && xp[0].zadania === 5 && xp[0].razem === 15,
    JSON.stringify(xp)
  );

  // --- terminowosc wedlug pola ---
  const zad = [
    { obszar: 'X', termin: '2026-01-10', czas_zakonczenia: '2026-01-12' }, // po terminie
    { obszar: 'X', termin: '2026-01-10', czas_zakonczenia: '2026-01-10' }, // na czas
    { obszar: 'Y', termin: '2026-01-10', czas_zakonczenia: '2026-01-12' },
    { obszar: 'X', termin: null, czas_zakonczenia: '2026-01-12' }, // bez terminu - pomijane
  ];
  const term = R.terminowoscWedlug(zad, 'obszar', 2);
  sprawdzListe('grupy ponizej progu odpadaja', ['X'], term.map((g) => g.klucz));
  sprawdz(
    'zadania bez kompletu dat nie wchodza do mianownika',
    term[0].zBadanych === 2 && term[0].poTerminie === 1 && term[0].procent === 50,
    JSON.stringify(term[0])
  );

  /*
    HIGIENA: kazda sekcja ze spisu tresci ma budowniczego i odwrotnie.

    Spis tresci (SEKCJE) i tresc strony pochodza z JEDNEJ listy - start() mapuje
    SEKCJE na funkcje budujace. Ta asercja pilnuje drugiej strony tej umowy:
    ze zbior kluczy w obu miejscach jest identyczny. Klucz bez budowniczego dalby
    link prowadzacy donikad, budowniczy bez klucza - sekcje nieobecna w spisie.
  */
  const kod = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'js', 'statystyki.js'), 'utf8');

  const blokSekcji = kod.slice(
    kod.indexOf('const SEKCJE = ['),
    kod.indexOf('];', kod.indexOf('const SEKCJE = ['))
  );
  const zeSpisu = [...blokSekcji.matchAll(/id: '([^']+)'/g)].map((m) => m[1]);

  const blokBudowniczych = kod.slice(
    kod.indexOf('const budowniczowie = {'),
    kod.indexOf('};', kod.indexOf('const budowniczowie = {'))
  );
  const zBudowniczych = [...blokBudowniczych.matchAll(/^\s+([a-z]\w*):/gm)].map((m) => m[1]);

  sprawdz('spis tresci ma wiecej niz jedna sekcje', zeSpisu.length >= 5, zeSpisu.join(', '));
  sprawdzListe(
    'kazda sekcja ze spisu ma budowniczego (i w tej samej kolejnosci)',
    zeSpisu,
    zBudowniczych
  );
}

async function testujKolumneXp(reguly) {
  sekcja('ZADANIA: KOLUMNA XP');

  const nagrody = require('../lib/nagrody');

  const { tresc: nowe } = await zapytaj('POST', '/api/zadania');
  await zapytaj('PATCH', `/api/zadania/${nowe.id}`, {
    trudnosc: 3,
    czas_trwania_godziny: 4,
    termin: '2026-03-10',
  });

  const otwarte = (await zapytaj('GET', `/api/zadania`)).tresc.find((z) => z.id === nowe.id);
  sprawdz(
    'zadanie otwarte: xp = 0, ale xp_bazowe pokazuje ile jest warte',
    otwarte.xp === 0 && otwarte.xp_bazowe === 8,
    JSON.stringify({ xp: otwarte.xp, bazowe: otwarte.xp_bazowe })
  );
  sprawdz(
    'otwarte zadanie z kompletem danych nie jest oznaczone jako brakujace',
    otwarte.xp_brakuje_danych === false
  );

  // Zamkniete dzien przed terminem - premia x1.5, czyli 8 -> 12.
  const { tresc: zrobione } = await zapytaj('PATCH', `/api/zadania/${nowe.id}`, {
    stan: 'Zrobione',
    czas_zakonczenia: '2026-03-09',
  });
  sprawdz(
    'zadanie zrobione dzien przed terminem: xp = 12 (premia x1.5)',
    zrobione.xp === 12,
    JSON.stringify({ xp: zrobione.xp })
  );
  /*
    xp_bazowe NIE zmienia sie po ukonczeniu - to wartosc samego zadania, bez
    mnoznika za termin. Gdyby zawieralo mnoznik, kolumna dla zadan otwartych
    zmienialaby sie sama z uplywem dni.
  */
  sprawdz(
    'xp_bazowe zostaje bez mnoznika za termin takze po ukonczeniu',
    zrobione.xp_bazowe === 8,
    JSON.stringify({ bazowe: zrobione.xp_bazowe })
  );
  sprawdz(
    'xp z API zgadza sie z silnikiem policzonym w izolacji',
    zrobione.xp === nagrody.xpZadania(zrobione, 'Zrobione').xp,
    `${zrobione.xp} vs ${nagrody.xpZadania(zrobione, 'Zrobione').xp}`
  );

  // Bez trudnosci nie ma z czego liczyc.
  const { tresc: bezDanych } = await zapytaj('PATCH', `/api/zadania/${nowe.id}`, { trudnosc: '' });
  sprawdz(
    'brak trudnosci: xp 0, xp_bazowe null, flaga brakujaceDane',
    bezDanych.xp === 0 && bezDanych.xp_bazowe === null && bezDanych.xp_brakuje_danych === true,
    JSON.stringify({ xp: bezDanych.xp, bazowe: bezDanych.xp_bazowe, brak: bezDanych.xp_brakuje_danych })
  );

  await zapytaj('DELETE', `/api/zadania/${nowe.id}`);

  /*
    HIGIENA: kazdy klikalny naglowek musi miec definicje sortowania.

    Naglowek z data-kolumna wyglada na klikalny (kursor, hover, strzalka), a bez
    wpisu w kolumnySortowania klikniecie nie robi NIC - komparator zwraca wtedy 0
    i wiersze zostaja na miejscu. To cicha awaria: nie ma bledu w konsoli, nie ma
    zadnego sygnalu, po prostu sortowanie nie dziala. Wlasnie taka pulapka powstala
    przy dodawaniu kolumny XP.
  */
  const html = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'index.html'), 'utf8');
  const thead = html.slice(html.indexOf('<thead'), html.indexOf('</thead>'));
  const klikalne = [...thead.matchAll(/data-kolumna="([^"]+)"/g)].map((m) => m[1]);

  const { tresc: slowniki } = await zapytaj('GET', '/api/slowniki');
  const definicje = Object.keys(
    reguly.regulyZadan.kolumnySortowania(slowniki, '2026-01-01')
  );

  /*
    JEDNO ZRODLO PRAWDY, sprawdzone od strony wyniku: suma kolumny XP musi sie
    zgadzac z pozycja "Zadania" w rozbiciu na stronie Postaci. Obie liczby ida
    z tego samego silnika, ale INNA droga - kolumna przez /api/zadania, rozbicie
    przez /api/postac. Gdyby ktos kiedys policzyl ktorakolwiek z nich osobno,
    ta asercja to zlapie.
  */
  const wszystkieZadania = (await zapytaj('GET', '/api/zadania')).tresc;
  const sumaKolumny = wszystkieZadania.reduce((a, z) => a + z.xp, 0);
  const { tresc: postacTeraz } = await zapytaj('GET', '/api/postac');
  sprawdz(
    'suma kolumny XP zgadza sie z rozbiciem na stronie Postaci',
    sumaKolumny === postacTeraz.rozbicie.zadania,
    `kolumna ${sumaKolumny} vs rozbicie ${postacTeraz.rozbicie.zadania}`
  );

  sprawdz('naglowek XP jest na liscie klikalnych', klikalne.includes('xp'), klikalne.join(', '));
  sprawdzListe(
    'kazdy klikalny naglowek zadan ma definicje sortowania',
    [],
    klikalne.filter((k) => !definicje.includes(k))
  );
}

/*
  Slownik slow opisujacych dzien (`slowa_slownik`, migracja 9).

  Logike dzieli z nawykami - obie trasy powstaja z tej samej fabryki
  w lib/slownik-wartosci.js. Testy nawykow sprawdzaja WSPOLNA czesc, wiec tutaj
  pilnujemy tego, co przy fabryce moze sie rozjechac: czy trasa jest zamontowana,
  czy siega do WLASCIWEJ tabeli i czy kaskadowa zmiana nazwy rusza WLASCIWA
  kolumne dziennika. Zle sparametryzowana fabryka przechodzilaby testy nawykow
  i po cichu psula slowa.
*/
async function testujSlownikSlow() {
  sekcja('SLOWNIK SLOW OPISUJACYCH DZIEN');

  const { status, tresc: slowa } = await zapytaj('GET', '/api/slowa');
  sprawdz('GET /api/slowa odpowiada', status === 200 && Array.isArray(slowa), `status ${status}`);
  sprawdz(
    'migracja 9 zasiala slownik wartosciami z Notion',
    slowa.length >= 36,
    `pozycji: ${slowa.length}`
  );
  /*
    REGRESJA NA MIGRACJE 10: w nazwach NIE MA emoji. Byly tam wklejone i przez to
    lista sortowala sie po emoji zamiast po slowie - "Lazy" ladowalo miedzy "IDK"
    a "Love", bo klucz sortowania zaczynal sie od znaku sloth. Emoji wrocilo
    do config/slowa.js jako warstwa prezentacji.
  */
  const zEmoji = slowa.filter((x) => /\p{Extended_Pictographic}/u.test(x.nazwa));
  sprawdzListe('zadna nazwa w slowniku nie zawiera emoji', [], zEmoji.map((x) => x.nazwa));
  sprawdz(
    'nazwy oczyszczone przez migracje 10 sa na liscie',
    ['Lazy', 'Sad', 'Festive', 'IDK', 'Balanced'].every((s) => slowa.some((x) => x.nazwa === s)),
    slowa.map((x) => x.nazwa).join(' | ')
  );

  const nazwy = slowa.map((x) => x.nazwa);
  sprawdzListe(
    'slownik przychodzi posortowany alfabetycznie',
    [...nazwy].sort((a, b) => a.localeCompare(b, 'pl', { sensitivity: 'base' })),
    nazwy
  );

  // --- wyglad slow: emoji i kategorie z konfiguracji ---
  const { tresc: slownikiApi } = await zapytaj('GET', '/api/slowniki');
  const wyglad = slownikiApi.slowa;
  sprawdz(
    '/api/slowniki wystawia kategorie, domyslna i opisy slow',
    wyglad && Array.isArray(wyglad.kategorie) && wyglad.kategoriaDomyslna && wyglad.opisy,
    JSON.stringify(Object.keys(wyglad || {}))
  );

  const idKategorii = wyglad.kategorie.map((k) => k.id);
  sprawdz(
    'kategoria domyslna jest jedna z zadeklarowanych',
    idKategorii.includes(wyglad.kategoriaDomyslna),
    `${wyglad.kategoriaDomyslna} vs ${idKategorii.join(', ')}`
  );
  sprawdzListe(
    'kazde slowo wskazuje istniejaca kategorie',
    [],
    Object.entries(wyglad.opisy)
      .filter(([, v]) => !idKategorii.includes(v.kategoria))
      .map(([k, v]) => `${k}:${v.kategoria}`)
  );
  /*
    Emoji niosa rozpoznanie przy skanowaniu listy - dwa takie same zlepilyby
    dwa rozne slowa w jedno. Ta sama zasada co przy plakietkach zadan.
  */
  const emojiSlow = Object.values(wyglad.opisy).map((v) => v.emoji).filter(Boolean);
  sprawdz('emoji slow sa rozne', new Set(emojiSlow).size === emojiSlow.length, emojiSlow.join(' '));
  /*
    Konfiguracja moze opisywac tylko slowa, ktore istnieja - literowka w kluczu
    dawalaby wpis, ktory nigdy sie nie pokaze. Odwrotnie jest DOZWOLONE: slowo
    dopisane przez uzytkownika nie ma opisu i dostaje kategorie domyslna.
  */
  sprawdzListe(
    'konfiguracja nie opisuje slow spoza slownika',
    [],
    Object.keys(wyglad.opisy).filter((k) => !nazwy.includes(k))
  );

  /*
    Emoji nawykow - ta sama zasada co przy slowach, tylko bez kategorii.
    Nawyk moze nie miec ikony (brak wpisu to domyslna, nie blad), ale wpis
    wskazujacy nieistniejacy nawyk to literowka, ktora nigdy sie nie pokaze.
  */
  const nazwyNawykow = (await zapytaj('GET', '/api/nawyki')).tresc.map((x) => x.nazwa);
  const emojiNawykow = slownikiApi.nawykiEmoji || {};
  sprawdz(
    '/api/slowniki wystawia emoji nawykow',
    Object.keys(emojiNawykow).length > 0,
    JSON.stringify(Object.keys(emojiNawykow))
  );
  /*
    CELOWO NIE SPRAWDZAMY, czy kazdy klucz konfiguracji istnieje w slowniku.

    Ta asercja tu byla i BYLA BLEDNA - oblala przy pierwszym realnym uzyciu.
    Slownik nawykow jest zarzadzany przez uzytkownika z panelu wyboru, wiec
    konfiguracja emoji rozjezdza sie z nim w OBIE strony, i obie sa poprawne:

      - nawyk usuniety z listy zostaje w historii (po skasowaniu "Sprawdzić Slack
        i Discord" nazwa nadal siedzi w 145 wpisach), wiec jego emoji ma prawo
        tu zostac - inaczej stare wiersze straciłyby ikony,
      - nawyk dopisany z panelu ("Work") nie istnieje w bazie testowej, bo ta
        powstaje z migracji 4, a migracji nie edytujemy po wykonaniu.

    Zostaje to, co da sie sprawdzic sensownie: ksztalt i unikalnosc. Literowka
    w kluczu objawia sie brakiem ikony - kosmetycznie, nie groznie.

    UWAGA: blizniacza asercja dla SLOW ma te sama slabosc i dzis przechodzi tylko
    dlatego, ze slownik slow nie byl jeszcze recznie edytowany. Pierwsze usuniecie
    slowa z panelu ja oblei - wtedy trzeba ja poprawic tak samo.
  */
  sprawdz(
    'kazdy wpis emoji nawykow ma niepusta nazwe i znak',
    Object.entries(emojiNawykow).every(([k, v]) => k.trim() !== '' && typeof v === 'string' && v !== ''),
    JSON.stringify(emojiNawykow)
  );
  const emojiN = Object.values(emojiNawykow);
  sprawdz('emoji nawykow sa rozne', new Set(emojiN).size === emojiN.length, emojiN.join(' '));
  /*
    REGRESJA: emoji nawykow nie moga trafic do bazy. Nazwy w slowniku maja zostac
    czyste - tak samo jak przy slowach po migracji 10.
  */
  sprawdzListe(
    'zadna nazwa nawyku nie zawiera emoji',
    [],
    nazwyNawykow.filter((n) => /\p{Extended_Pictographic}/u.test(n))
  );

  // --- kaskadowa zmiana nazwy rusza WLASCIWA kolumne ---
  const { tresc: wpis } = await zapytaj('POST', '/api/dziennik', { data: '2026-04-01' });
  await zapytaj('PATCH', `/api/dziennik/${wpis.id}`, {
    trzy_slowa: 'ZZTestowe, Balanced',
    nawyki: 'ZZTestowe',
  });

  const { tresc: dodane } = await zapytaj('POST', '/api/slowa', { nazwa: 'ZZTestowe' });
  const zmiana = await zapytaj('PATCH', `/api/slowa/${dodane.id}`, { nazwa: 'ZZPoZmianie' });
  sprawdz(
    'zmiana nazwy slowa poprawia wpisy dziennika',
    zmiana.tresc.zaktualizowanychWpisow === 1,
    JSON.stringify(zmiana.tresc)
  );

  // Dziennik nie ma GET /:id - czytamy z listy.
  const wpisZListy = async () =>
    (await zapytaj('GET', '/api/dziennik')).tresc.find((x) => x.id === wpis.id);
  const poZmianie = await wpisZListy();
  sprawdz(
    'kolumna trzy_slowa zaktualizowana, kolejnosc zachowana',
    poZmianie.trzy_slowa === 'ZZPoZmianie, Balanced',
    poZmianie.trzy_slowa
  );
  /*
    REGRESJA NA PARAMETRYZACJE FABRYKI: ta sama nazwa siedzi tez w `nawyki`,
    ale slownik slow nie ma prawa jej tam ruszyc. Gdyby kolumnaWpisu wskazywala
    zla kolumne, ten test jako jedyny by to zlapal.
  */
  sprawdz(
    'kolumna nawyki NIE zostala ruszona przez slownik slow',
    poZmianie.nawyki === 'ZZTestowe',
    poZmianie.nawyki
  );

  // --- usuniecie ze slownika nie rusza historii ---
  await zapytaj('DELETE', `/api/slowa/${dodane.id}`);
  const poUsunieciu = await wpisZListy();
  sprawdz(
    'usuniecie ze slownika zostawia wpis nietkniety',
    poUsunieciu.trzy_slowa === 'ZZPoZmianie, Balanced',
    poUsunieciu.trzy_slowa
  );

  // --- walidacja wspolna, ale z wlasnym komunikatem ---
  const zPrzecinkiem = await zapytaj('POST', '/api/slowa', { nazwa: 'zle, bo z przecinkiem' });
  sprawdz(
    'nazwa z przecinkiem odrzucona (przecinek rozdziela wartosci)',
    zPrzecinkiem.status === 400,
    `status ${zPrzecinkiem.status}`
  );
  /*
    Duplikat sprawdzamy na nazwie WZIETEJ ZE SLOWNIKA, a nie wpisanej z pamieci:
    wartosci maja emoji w nazwie ("⚖ Balanced"), wiec samo "balanced" nie jest
    duplikatem niczego i test przechodzilby, nie sprawdzajac nic.
  */
  const istniejaca = slowa[0].nazwa;
  const duplikat = await zapytaj('POST', '/api/slowa', {
    nazwa: istniejaca.toLocaleUpperCase('pl'),
  });
  sprawdz(
    'duplikat rozniacy sie wielkoscia liter odrzucony (409)',
    duplikat.status === 409,
    `"${istniejaca}" -> status ${duplikat.status}`
  );

  /*
    HIGIENA: oba slowniki wyboru maja byc zamontowane i miec ten sam ksztalt
    odpowiedzi. Dopisanie trzeciego takiego pola bez trasy zlapie ta asercja.
  */
  for (const sciezka of ['/api/nawyki', '/api/slowa']) {
    const { status: st, tresc } = await zapytaj('GET', sciezka);
    sprawdz(
      `${sciezka} zwraca liste { id, nazwa }`,
      st === 200 && Array.isArray(tresc) && tresc.every((x) => x.id && typeof x.nazwa === 'string'),
      `status ${st}`
    );
  }

  await zapytaj('DELETE', `/api/dziennik/${wpis.id}`);
}

async function testujAtrybuty() {
  sekcja('ATRYBUTY POSTACI');

  const nagrody = require('../lib/nagrody');
  const { KLUCZE_ATRYBUTOW } = require('../config/atrybuty');

  // --- reguła puli, w izolacji ---
  sprawdz(
    'poziom 1 bez prestizu nie daje jeszcze punktow',
    nagrody.punktyDoRozdania(0, 1) === 0
  );
  sprawdz(
    'kazdy poziom daje PUNKTY_NA_POZIOM punktow',
    nagrody.punktyDoRozdania(0, 11) === 10 * nagrody.STALE.PUNKTY_NA_POZIOM
  );
  /*
    REGRESJA: prestiz zeruje LICZNIK poziomu, ale nie dorobek. Gdyby pula liczyla
    sie z samego `poziom`, przekroczenie progu prestizu odebraloby setke poziomow
    punktow naraz - i to w chwili, ktora ma byc nagroda.
  */
  sprawdz(
    'prestiz nie kasuje puli: prestiz 1 + poziom 1 > prestiz 0 + poziom 100',
    nagrody.punktyDoRozdania(1, 1) > nagrody.punktyDoRozdania(0, 100),
    `${nagrody.punktyDoRozdania(1, 1)} vs ${nagrody.punktyDoRozdania(0, 100)}`
  );

  // --- wystawienie definicji ---
  const { tresc: slowniki } = await zapytaj('GET', '/api/slowniki');
  sprawdzListe(
    '/api/slowniki wystawia atrybuty w kolejnosci z konfiguracji',
    KLUCZE_ATRYBUTOW,
    (slowniki.atrybuty || []).map((a) => a.klucz)
  );
  sprawdz(
    'kazdy atrybut ma etykiete, emoji i opis',
    (slowniki.atrybuty || []).every((a) => a.etykieta && a.emoji && a.opis),
    JSON.stringify(slowniki.atrybuty)
  );

  // --- stan poczatkowy ---
  const { tresc: start } = await zapytaj('GET', '/api/postac');
  sprawdzListe(
    'GET /api/postac zwraca komplet atrybutow',
    KLUCZE_ATRYBUTOW,
    Object.keys(start.atrybuty || {}).sort(
      (a, b) => KLUCZE_ATRYBUTOW.indexOf(a) - KLUCZE_ATRYBUTOW.indexOf(b)
    )
  );
  sprawdz(
    'pula zgadza sie z regula policzona w izolacji',
    start.punkty.lacznie === nagrody.punktyDoRozdania(start.prestiz, start.poziom),
    JSON.stringify(start.punkty)
  );
  sprawdz(
    'wolne = lacznie - rozdane',
    start.punkty.wolne === start.punkty.lacznie - start.punkty.rozdane,
    JSON.stringify(start.punkty)
  );

  /*
    Reszta testu potrzebuje puli, z ktorej da sie rozdac kilka punktow. Baza testowa
    startuje pusta, wiec dokladamy zadan, dopoki postac nie uzbiera dosc poziomow.
    Zadania sa tanszym zrodlem XP niz wpisy (jedno daje do 20 XP, wpis do 18),
    a przy okazji nie zaburzaja testow dziennika.
  */
  const POTRZEBNE_PUNKTY = 6;
  const idDoSprzatniecia = [];
  while ((await zapytaj('GET', '/api/postac')).tresc.punkty.lacznie < POTRZEBNE_PUNKTY) {
    const { tresc: zadanie } = await zapytaj('POST', '/api/zadania');
    await zapytaj('PATCH', `/api/zadania/${zadanie.id}`, {
      stan: 'Zrobione',
      trudnosc: 3,
      czas_trwania_godziny: 10,
    });
    idDoSprzatniecia.push(zadanie.id);
    if (idDoSprzatniecia.length > 50) break; // zabezpieczenie przed petla bez konca
  }

  const { tresc: zPula } = await zapytaj('GET', '/api/postac');
  sprawdz(
    'udalo sie uzbierac pule do rozdania',
    zPula.punkty.lacznie >= POTRZEBNE_PUNKTY,
    JSON.stringify(zPula.punkty)
  );

  // --- zapis ---
  const zapis = await zapytaj('PATCH', '/api/atrybuty', { sila: 3 });
  sprawdz('PATCH zapisuje punkty', zapis.status === 200 && zapis.tresc.atrybuty.sila === 3, `status ${zapis.status}`);
  sprawdz(
    'PATCH przelicza rozdane i wolne',
    zapis.tresc.punkty.rozdane === 3 && zapis.tresc.punkty.wolne === zapis.tresc.punkty.lacznie - 3,
    JSON.stringify(zapis.tresc.punkty)
  );

  /*
    PATCH, a nie PUT: klucze pominiete w ciele maja ZOSTAC bez zmian. Gdyby
    brakujace pole zerowalo atrybut, zapis jednego suwaka kasowalby dwa pozostale.
  */
  const czesciowy = await zapytaj('PATCH', '/api/atrybuty', { zrecznosc: 2 });
  sprawdz(
    'PATCH nie rusza atrybutow, ktorych nie ma w ciele',
    czesciowy.tresc.atrybuty.sila === 3 && czesciowy.tresc.atrybuty.zrecznosc === 2,
    JSON.stringify(czesciowy.tresc.atrybuty)
  );

  /*
    Operacja calosciowa jest IDEMPOTENTNA - to jest powod, dla ktorego API przyjmuje
    docelowa wartosc zamiast "+1". Powtorzone zadanie nie moze dolozyc punktu.
  */
  const powtorka = await zapytaj('PATCH', '/api/atrybuty', { sila: 3 });
  sprawdz(
    'powtorzony ten sam PATCH niczego nie dokłada',
    powtorka.tresc.atrybuty.sila === 3 && powtorka.tresc.punkty.rozdane === 5,
    JSON.stringify(powtorka.tresc.punkty)
  );

  // --- walidacja ---
  const ponadPule = await zapytaj('PATCH', '/api/atrybuty', {
    sila: zPula.punkty.lacznie + 1,
  });
  sprawdz(
    'rozdanie ponad pule odrzucone (400)',
    ponadPule.status === 400,
    `status ${ponadPule.status}: ${ponadPule.tresc && ponadPule.tresc.blad}`
  );

  const ujemny = await zapytaj('PATCH', '/api/atrybuty', { sila: -1 });
  sprawdz('ujemna wartosc odrzucona (400)', ujemny.status === 400, `status ${ujemny.status}`);

  const ulamek = await zapytaj('PATCH', '/api/atrybuty', { sila: 1.5 });
  sprawdz('ulamek odrzucony (400)', ulamek.status === 400, `status ${ulamek.status}`);

  const nieznany = await zapytaj('PATCH', '/api/atrybuty', { charyzma: 1 });
  sprawdz(
    'nieznany atrybut odrzucony (400), a nie po cichu pominiety',
    nieznany.status === 400,
    `status ${nieznany.status}`
  );

  const poBledach = await zapytaj('GET', '/api/postac');
  sprawdz(
    'zaden odrzucony zapis nie zmienil stanu',
    poBledach.tresc.atrybuty.sila === 3 && poBledach.tresc.atrybuty.zrecznosc === 2,
    JSON.stringify(poBledach.tresc.atrybuty)
  );

  // --- reset ---
  const reset = await zapytaj('POST', '/api/atrybuty/reset', {});
  sprawdz(
    'reset zeruje wszystkie atrybuty',
    KLUCZE_ATRYBUTOW.every((k) => reset.tresc.atrybuty[k] === 0) &&
      reset.tresc.punkty.rozdane === 0,
    JSON.stringify(reset.tresc.atrybuty)
  );
  sprawdz(
    'po resecie wolne wracaja do pelnej puli',
    reset.tresc.punkty.wolne === reset.tresc.punkty.lacznie,
    JSON.stringify(reset.tresc.punkty)
  );

  // Sprzatamy po sobie - kolejne testy licza zadania i nie moga zastac naszych.
  for (const id of idDoSprzatniecia) await zapytaj('DELETE', `/api/zadania/${id}`);
}

async function testujKolejnoscKolumnDziennika(reguly) {
  sekcja('DZIENNIK: KOLEJNOSC KOLUMN KONTRA NAGLOWKI');

  const { polaDziennika } = reguly;
  const html = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'dziennik.html'), 'utf8');
  const thead = html.slice(html.indexOf('<thead'), html.indexOf('</thead>'));
  // Filtr odsiewa sam znacznik <thead>, ktory tez zaczyna sie od "<th".
  const komorkiNaglowka = thead.split('<th').filter((k) => k.startsWith(' ') || k.startsWith('>'));
  const naglowki = komorkiNaglowka.map((k) => {
    const kolumna = /data-kolumna="([^"]+)"/.exec(k);
    if (kolumna) return kolumna[1];
    const tekst = />([^<]*)</.exec(k);
    const opis = tekst ? tekst[1].trim() : '';
    return opis ? '(' + opis + ')' : '(akcje)';
  });

  const pola = polaDziennika.KOLUMNY.map((k) => k.pole);
  const przedRefleksjami = polaDziennika.POLE_PRZED_REFLEKSJAMI;

  sprawdz(
    'POLE_PRZED_REFLEKSJAMI wskazuje pole z KOLUMNY',
    pola.includes(przedRefleksjami),
    String(przedRefleksjami)
  );

  // Kolejnosc budowania wiersza w dziennik.js: id, pola (z licznikiem za refleksjami), akcje.
  const komorki = ['id'];
  for (const pole of pola) {
    komorki.push(pole);
    if (pole === przedRefleksjami) komorki.push('(Reflections)');
  }
  komorki.push('(akcje)');

  sprawdzListe('kolejnosc komorek wiersza zgadza sie z naglowkami', komorki, naglowki);

  /*
    PODPISY: karta dnia bierze je z KOLUMNY, tabela z HTML-a. Porownujemy pary
    pole -> podpis w kolejnosci naglowkow, wiec rozjazd tekstu albo zamiana
    dwoch podpisow miejscami tez oblewa.
  */
  const podpisyNaglowkow = komorkiNaglowka
    .filter((k) => /data-kolumna="([^"]+)"/.test(k) && !/data-kolumna="id"/.test(k))
    .map((k) => `${/data-kolumna="([^"]+)"/.exec(k)[1]}=${k.slice(k.indexOf('>') + 1).replace(/<[\s\S]*$/, '').trim()}`);
  sprawdzListe(
    'podpisy pol w KOLUMNY zgadzaja sie z naglowkami tabeli (kolejnosc i tekst)',
    polaDziennika.KOLUMNY.map((k) => `${k.pole}=${k.etykieta}`),
    podpisyNaglowkow
  );

  /*
    JEDNA LISTA POL. dziennik.js nie moze miec wlasnej kopii KOLUMNY - wtedy
    tabela i karta znow mialyby dwa zrodla. A strona musi zaladowac modul pol
    PRZED skryptem dziennika, inaczej `polaDziennika` jest niezdefiniowane.
  */
  const js = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'js', 'dziennik.js'), 'utf8');
  sprawdz('dziennik.js nie ma wlasnej listy KOLUMNY', !/const KOLUMNY\s*=\s*\[/.test(js));
  sprawdz('dziennik.js bierze KOLUMNY z polaDziennika', /=\s*polaDziennika;/.test(js) && /KOLUMNY/.test(js));
  /*
    Karta: sprawdzamy CIALO funkcji, ktora ja buduje, a nie caly plik - nazwa
    ukladKarty() wystepuje tez gdzie indziej (licznik "More"), wiec karta
    zbudowana wprost z KOLUMNY przeszlaby kontrole szukajaca w calym pliku
    (tak bylo: wykryte celowym zepsuciem). Kolejnosc pol w gotowym DOM-ie
    sprawdza pomiar w przegladarce przy kazdym etapie.
  */
  const poczatekKarty = js.indexOf('function renderujKarte(');
  const cialoKarty = poczatekKarty < 0 ? '' : js.slice(poczatekKarty, js.indexOf('\n  function ', poczatekKarty + 1));
  sprawdz(
    'renderujKarte() przechodzi po sekcjach polaDziennika.ukladKarty()',
    /for \(const \{ sekcja, kolumny \} of polaDziennika\.ukladKarty\(\)\)/.test(cialoKarty)
  );
  sprawdz('renderujKarte() nie siega po KOLUMNY z pominieciem ukladu karty', cialoKarty !== '' && !/\bKOLUMNY\b/.test(cialoKarty));
  const skrypty = [...html.matchAll(/<script src="\/js\/([^"]+)"/g)].map((m) => m[1]);
  sprawdz(
    'dziennik.html laduje pola-dziennika.js przed dziennik.js',
    skrypty.includes('pola-dziennika.js') && skrypty.indexOf('pola-dziennika.js') < skrypty.indexOf('dziennik.js'),
    skrypty.join(', ')
  );
}

/*
  Karta dnia (telefon): uklad pol i reguly bez DOM.

  Karta i tabela to dwa widoki tych samych pol. Karta dzieli KOLUMNY na dwie
  sekcje ("od razu" i "More fields") - sprawdzamy, ze w kazdej kolejnosc jest
  ta z tabeli i ze kazde pole jest na karcie DOKLADNIE raz. Liczba pol by nie
  wystarczyla: zamiana dwoch pol miejscami albo pole dwa razy zamiast innego
  zachowuja liczbe.
*/
async function testujKarteDnia(reguly) {
  sekcja('DZIENNIK: KARTA DNIA');

  const { polaDziennika: p } = reguly;
  const pola = p.KOLUMNY.map((k) => k.pole);
  const uklad = p.ukladKarty();
  const [podstawowe, wiecej] = uklad;

  sprawdzListe('karta ma dwie sekcje: podstawowe i wiecej', uklad.map((s) => s.sekcja), ['podstawowe', 'wiecej']);
  sprawdzListe(
    'sekcja podstawowa: pola z PODSTAWOWE w kolejnosci tabeli',
    podstawowe.kolumny.map((k) => k.pole),
    pola.filter((x) => p.PODSTAWOWE.includes(x))
  );
  sprawdzListe(
    'sekcja More: pozostale pola w kolejnosci tabeli',
    wiecej.kolumny.map((k) => k.pole),
    pola.filter((x) => !p.PODSTAWOWE.includes(x))
  );
  sprawdzListe(
    'kazde pole tabeli jest na karcie dokladnie raz',
    uklad.flatMap((s) => s.kolumny.map((k) => k.pole)).sort(),
    [...pola].sort()
  );
  sprawdzListe('kazde pole z PODSTAWOWE istnieje w KOLUMNY', p.PODSTAWOWE.filter((x) => !pola.includes(x)), []);
  sprawdz(
    'karta dostaje TE SAME obiekty kolumn co tabela (typ, zakres, podpis)',
    uklad.every((s) => s.kolumny.every((k) => p.KOLUMNY.includes(k)))
  );

  // --- przelacz: zaznaczanie nawykow i slow ---
  sprawdzListe('zaznaczenie dopisuje na koncu', p.przelacz(['B', 'A'], 'C', true), ['B', 'A', 'C']);
  sprawdzListe('kolejnosc istniejacych nazw zostaje', p.przelacz(['C', 'A', 'B'], 'A', false), ['C', 'B']);
  sprawdzListe('ponowne zaznaczenie nie dubluje', p.przelacz(['A'], 'A', true), ['A']);
  sprawdzListe(
    'nazwa spoza slownika zostaje przy zmianie innej',
    p.przelacz(['Untitled', 'A'], 'B', true),
    ['Untitled', 'A', 'B']
  );
  const wejscie = ['A', 'B'];
  p.przelacz(wejscie, 'C', true);
  sprawdzListe('przelacz nie zmienia listy wejsciowej', wejscie, ['A', 'B']);
  sprawdzListe('tokeny: przecinki i spacje', p.tokeny(' A,  B ,,C '), ['A', 'B', 'C']);
  sprawdzListe('tokeny: puste i null', [p.tokeny(''), p.tokeny(null)], [[], []]);

  // --- wpisDnia: ktory wpis pokazuje karta ---
  const lista = [
    { id: 3, data: '2026-12-10' },
    { id: 9, data: '2026-12-11' },
    { id: 5, data: '2026-12-11' },
    { id: 7, data: '2026-12-11' },
  ];
  const dzien = p.wpisDnia(lista, '2026-12-11');
  sprawdz('kilka wpisow z jednego dnia: karta pokazuje najnowszy (najwyzsze id)', dzien.wpis && dzien.wpis.id === 9);
  sprawdzListe('pozostale wpisy tego dnia sa wymienione', dzien.inne, [7, 5]);
  const pusty = p.wpisDnia(lista, '2026-12-12');
  sprawdz('dzien bez wpisu: brak wpisu, brak innych', pusty.wpis === null && pusty.inne.length === 0);
}

/*
  Zadania: wiersz tabeli i karta na telefonie to TEN SAM <tr>, zbudowany z listy
  polaZadan.KOLUMNY. Pilnujemy trzech rzeczy:
  - kolejnosc i podpisy z listy zgadzaja sie z naglowkami w index.html
    (karta bierze podpisy z listy, tabela z HTML-a - porownujemy pary pole=podpis,
    wiec zamiana dwoch pol miejscami tez oblewa, nie tylko zmiana liczby),
  - zadania.js buduje wiersz petla po tej liscie, a nie wlasna kopia kolumn,
  - kazdy `typ` i kazde zrodlo `opcje` z listy ma w zadania.js swojego budowniczego.
*/
async function testujKolejnoscKolumnZadan(reguly) {
  sekcja('ZADANIA: KOLEJNOSC KOLUMN KONTRA NAGLOWKI I KARTA');

  const { polaZadan: p } = reguly;
  const html = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'index.html'), 'utf8');
  const thead = html.slice(html.indexOf('<thead'), html.indexOf('</thead>'));
  // Filtr odsiewa sam znacznik <thead>, ktory tez zaczyna sie od "<th".
  const komorkiNaglowka = thead
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('<th')
    .filter((k) => k.startsWith(' ') || k.startsWith('>') || k.startsWith('\n'));
  const pary = komorkiNaglowka.map((k) => {
    const kolumna = /data-kolumna="([^"]+)"/.exec(k);
    const tekst = k.slice(k.indexOf('>') + 1).replace(/<[\s\S]*$/, '').trim();
    return kolumna ? `${kolumna[1]}=${tekst}` : '(akcje)';
  });

  sprawdzListe(
    'kolumny wiersza (pole=podpis) zgadzaja sie z naglowkami tabeli: kolejnosc i tekst',
    [...p.KOLUMNY.map((k) => `${k.pole}=${k.etykieta}`), '(akcje)'],
    pary
  );

  const pola = p.KOLUMNY.map((k) => k.pole);
  sprawdzListe('kazde pole naglowka karty istnieje w KOLUMNY', p.NAGLOWEK_KARTY.filter((x) => !pola.includes(x)), []);

  const js = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'js', 'zadania.js'), 'utf8');
  const cialo = (nazwa) => {
    const i = js.indexOf(`function ${nazwa}(`);
    return i < 0 ? '' : js.slice(i, js.indexOf('\n  function ', i + 1));
  };
  const cialoWiersza = cialo('zbudujWiersz');
  sprawdz(
    'zbudujWiersz() buduje komorki petla po polaZadan.KOLUMNY',
    /for \(const k of polaZadan\.KOLUMNY\)/.test(cialoWiersza)
  );
  sprawdz(
    'zbudujWiersz() nie wola budowniczych z reki (zadnej wlasnej listy kolumn)',
    cialoWiersza !== '' && !/komorka(Id|Tekst|Select|Godzin|ZnacznikCzasu|Wyliczona)\(/.test(cialoWiersza)
  );
  sprawdz('zadania.js nie ma wlasnej listy KOLUMNY', !/const KOLUMNY\s*=\s*\[/.test(js));

  // Budowniczowie i zrodla opcji: kazdy klucz z listy musi byc w mapie w zadania.js.
  const klucze = (nazwa) => {
    const i = js.indexOf(`const ${nazwa} = {`);
    const blok = i < 0 ? '' : js.slice(i, js.indexOf('\n  };', i));
    return [...blok.matchAll(/^\s{4}([a-z]+):/gm)].map((m) => m[1]);
  };
  const typy = [...new Set(p.KOLUMNY.map((k) => k.typ))];
  const opcje = [...new Set(p.KOLUMNY.filter((k) => k.opcje).map((k) => k.opcje))];
  sprawdzListe('kazdy typ kolumny ma budowniczego w KOMORKI', typy.filter((t) => !klucze('KOMORKI').includes(t)), []);
  sprawdzListe('kazde zrodlo opcji ma wpis w OPCJE', opcje.filter((o) => !klucze('OPCJE').includes(o)), []);
  sprawdzListe(
    'kazde pole naglowka karty ma swoj opis w CZESCI_NAGLOWKA',
    p.NAGLOWEK_KARTY.filter((x) => !klucze('CZESCI_NAGLOWKA').includes(x)),
    []
  );
  sprawdz(
    'lista wyboru ma zawsze zrodlo opcji, a pole bez listy go nie ma',
    p.KOLUMNY.every((k) => (k.typ === 'wybor') === Boolean(k.opcje))
  );

  const skrypty = [...html.matchAll(/<script src="\/js\/([^"]+)"/g)].map((m) => m[1]);
  sprawdz(
    'index.html laduje pola-zadan.js przed zadania.js',
    skrypty.includes('pola-zadan.js') && skrypty.indexOf('pola-zadan.js') < skrypty.indexOf('zadania.js'),
    skrypty.join(', ')
  );

  /*
    Naglowek karty stoi w wierszu OSTATNI. Reguly td:first-child w style.css
    (zadanie zablokowane, wiersz spoza filtrow) maja trafiac w pierwsza kolumne
    tabeli, a nie w ukryta na komputerze komorke karty.
  */
  sprawdz(
    'naglowek karty dokladany po akcjach, na koncu wiersza',
    /tr\.append\(komorkaAkcji\(z\), komorkaKarty\(z\)\);/.test(cialoWiersza)
  );

  /*
    Blysk po zapisie: klasa dodawana przez zadania.js musi miec regule w CSS.
    Przy tlumaczeniu interfejsu (2.0.0) klasa w JS zmienila nazwe, a CSS nie -
    i zielone potwierdzenie zapisu po cichu zniknelo.
  */
  const css = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'css', 'style.css'), 'utf8');
  const blysk = /tr\.classList\.add\('([^']+)'\)/.exec(cialo('blysnijZapisem'));
  sprawdz(
    'klasa blysku po zapisie ma regule w style.css',
    Boolean(blysk) && new RegExp(`tr\\.${blysk[1]}\\s+td\\s*\\{[^}]*animation`).test(css),
    blysk ? blysk[1] : '(brak)'
  );

  // --- opis terminu w naglowku karty ---
  const opis = (...a) => {
    const o = p.opisTerminu(...a);
    return o ? `${o.tekst}${o.poTerminie ? ' !' : ''}` : null;
  };
  sprawdzListe(
    'opis terminu: przeterminowane, dzis, jutro, za kilka dni',
    [opis(-1, false, '2026-12-12'), opis(-3, false, '2026-12-10'), opis(0, false, '2026-12-13'), opis(1, false, '2026-12-14'), opis(5, false, '2026-12-18')],
    ['1 day overdue !', '3 days overdue !', 'due today', 'due tomorrow', 'due in 5 days']
  );
  sprawdzListe(
    'opis terminu: godzina przy dzis i jutro',
    [opis(0, false, '2026-12-13T14:30'), opis(1, false, '2026-12-14T09:00')],
    ['due today 14:30', 'due tomorrow 09:00']
  );
  sprawdzListe(
    'opis terminu: brak terminu i zadanie zrobione - nic',
    [opis(null, false, null), opis(-4, true, '2026-12-09'), opis(2, true, '2026-12-15')],
    [null, null, null]
  );
}

/*
  Projekty: ten sam wzorzec co zadania. Wiersz tabeli i karta na telefonie to ten sam
  <tr>, zbudowany z polaProjektow.KOLUMNY. Tabela projektow nie ma data-kolumna,
  wiec porownujemy pary klasa=podpis z naglowkami - zamiana dwoch kolumn miejscami
  albo zmiana podpisu oblewa, nie tylko zmiana liczby kolumn.
*/
async function testujKolejnoscKolumnProjektow(reguly) {
  sekcja('PROJEKTY: KOLEJNOSC KOLUMN KONTRA NAGLOWKI I KARTA');

  const { polaProjektow: p } = reguly;
  const html = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'projekty.html'), 'utf8');
  const thead = html.slice(html.indexOf('<thead'), html.indexOf('</thead>')).replace(/<!--[\s\S]*?-->/g, '');
  const pary = thead
    .split('<th')
    .filter((k) => k.startsWith(' ') || k.startsWith('>'))
    .map((k) => {
      const klasa = /class="([^"]+)"/.exec(k);
      const tekst = k.slice(k.indexOf('>') + 1).replace(/<[\s\S]*$/, '').trim();
      return klasa && klasa[1] !== 'kol-akcje' ? `${klasa[1]}=${tekst}` : '(akcje)';
    });
  sprawdzListe(
    'kolumny wiersza (klasa=podpis) zgadzaja sie z naglowkami tabeli: kolejnosc i tekst',
    [...p.KOLUMNY.map((k) => `${k.klasa}=${k.etykieta}`), '(akcje)'],
    pary
  );

  const js = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'js', 'projekty.js'), 'utf8');
  const i = js.indexOf('function zbudujWiersz(');
  const cialo = i < 0 ? '' : js.slice(i, js.indexOf('\n  }\n', i));
  sprawdz('zbudujWiersz() buduje komorki petla po polaProjektow.KOLUMNY', /for \(const k of polaProjektow\.KOLUMNY\)/.test(cialo));
  sprawdz(
    'zbudujWiersz() nie wola budowniczych z reki',
    cialo !== '' && !/komorka(Id|Tekst|Statusu|Postepu)\(/.test(cialo)
  );
  const j = js.indexOf('const KOMORKI = {');
  const blok = j < 0 ? '' : js.slice(j, js.indexOf('\n  };', j));
  const klucze = [...blok.matchAll(/^\s{4}([a-z]+):/gm)].map((m) => m[1]);
  sprawdzListe(
    'kazdy typ kolumny ma budowniczego w KOMORKI',
    [...new Set(p.KOLUMNY.map((k) => k.typ))].filter((t) => !klucze.includes(t)),
    []
  );
  const skrypty = [...html.matchAll(/<script src="\/js\/([^"]+)"/g)].map((m) => m[1]);
  sprawdz(
    'projekty.html laduje pola-projektow.js przed projekty.js',
    skrypty.includes('pola-projektow.js') && skrypty.indexOf('pola-projektow.js') < skrypty.indexOf('projekty.js'),
    skrypty.join(', ')
  );
  /*
    Zapis NIE przebudowuje tabeli: przebudowa wyrzucala z dokumentu komorke,
    w ktorej ktos juz pisal kolejne pole, i tekst wpisany przed odpowiedzia
    serwera przepadal.
  */
  const k = js.indexOf('async function zapisz(');
  const cialoZapisu = k < 0 ? '' : js.slice(k, js.indexOf('\n  }\n', k));
  sprawdz(
    'zapis projektu odswieza wiersz w miejscu, bez renderuj()',
    /zaktualizujWiersz\(tr\)/.test(cialoZapisu) && !/renderuj\(\)/.test(cialoZapisu)
  );

  /*
    Stan projektu na liscie: etykieta ze slownika ("Done"), nie surowa wartosc
    z bazy ("Zrobione"). Do 2.4.0 lista projektow pokazywala polskie wartosci,
    choc zadania od 2.0.0 maja angielskie.
  */
  sprawdz(
    'lista stanow projektu bierze etykiety ze slowniki.etykiety.stany',
    /slowniki\.etykiety && slowniki\.etykiety\.stany/.test(js) && !/new Option\(s, s\)/.test(js)
  );
}

/*
  TEKST PISANY PODCZAS ZAPISU INNEGO POLA (zadania i dziennik).

  Tabela rysuje pierwsze `limitWidoku` wierszy, a porownanie szlo z cala lista. Przy
  21 pasujacych wierszach kazdy zapis przebudowywal wiec tabele i wyrzucal z dokumentu
  komorke, w ktorej ktos juz pisal: "dzisiaj spokojny wieczor" trafialo do bazy jako
  "ocinoosjiid". Druga droga do tego samego: zmiana, ktora NAPRAWDE przesuwa wiersze
  (np. data), a odpowiedz serwera przychodzi w srodku nastepnego slowa.

  Funkcje siedza w modulach z DOM-em, wiec test wycina je z pliku i uruchamia na atrapach.
*/
async function testujPrzebudowePoZapisie() {
  sekcja('TEKST PISANY PODCZAS ZAPISU INNEGO POLA');

  const wytnij = (js, nazwa) => {
    const i = js.indexOf(`  function ${nazwa}(`);
    return i < 0 ? '' : js.slice(i, js.indexOf('\n  }\n', i) + 4);
  };

  for (const [plik, zapis] of [
    ['zadania.js', 'async function zapisz('],
    ['dziennik.js', 'async function wykonajZapis('],
  ]) {
    const js = fs.readFileSync(path.join(KATALOG_PROJEKTU, 'public', 'js', plik), 'utf8');
    const kod = ['kolejnoscSieZmienila', 'piszeWTabeli', 'przebudujPoZapisie'].map((n) => wytnij(js, n)).join('\n');

    // 45 pasujacych, na ekranie pierwsze 20 - tak wyglada widok z przyciskiem "Load 20 more".
    const wszystkie = Array.from({ length: 45 }, (_, i) => ({ id: i + 1 }));
    const komorka = { isContentEditable: true };
    const lista = { isContentEditable: false };
    const proba = (oczekiwane, naEkranie, aktywny = null) => {
      const srodowisko = {
        doWyswietlenia: () => oczekiwane,
        limitWidoku: 20,
        elWiersze: {
          children: naEkranie.map((z) => ({ dataset: { id: String(z.id) } })),
          contains: (el) => el === komorka || el === lista,
        },
        document: { activeElement: aktywny },
        renderuj: () => {
          srodowisko.przebudowy++;
          srodowisko.przebudowaCzeka = false;
        },
        przebudowaCzeka: false,
        przebudowy: 0,
      };
      vm.createContext(srodowisko);
      vm.runInContext(kod, srodowisko, { filename: plik });
      const wynik = vm.runInContext('przebudujPoZapisie()', srodowisko);
      return `${wynik} ${srodowisko.przebudowy} ${srodowisko.przebudowaCzeka}`;
    };

    const widoczne = wszystkie.slice(0, 20);
    const zamienione = [wszystkie[1], wszystkie[0], ...wszystkie.slice(2)];
    const bezTrzeciego = wszystkie.filter((z) => z.id !== 3);
    // Kolejno: co zwrocila, ile razy przebudowala, czy przebudowa czeka.
    sprawdzListe(
      `${plik}: przebudowa tylko wtedy, gdy zmienily sie WIDOCZNE wiersze, i nigdy pod piszacym`,
      [
        `45 pasuje, 20 widac, bez zmian: ${proba(wszystkie, widoczne)}`,
        `bez zmian, ktos pisze: ${proba(wszystkie, widoczne, komorka)}`,
        `inna kolejnosc: ${proba(zamienione, widoczne)}`,
        `wiersz wypadl z filtra: ${proba(bezTrzeciego, widoczne)}`,
        `inna kolejnosc, ktos pisze: ${proba(zamienione, widoczne, komorka)}`,
        `inna kolejnosc, fokus na liscie wyboru: ${proba(zamienione, widoczne, lista)}`,
      ],
      [
        '45 pasuje, 20 widac, bez zmian: false 0 false',
        'bez zmian, ktos pisze: false 0 false',
        'inna kolejnosc: true 1 false',
        'wiersz wypadl z filtra: true 1 false',
        'inna kolejnosc, ktos pisze: false 0 true',
        'inna kolejnosc, fokus na liscie wyboru: true 1 false',
      ]
    );

    const k = js.indexOf(zapis);
    // Bez komentarzy: te wspominaja renderuj() z nazwy.
    const cialoZapisu = (k < 0 ? '' : js.slice(k, js.indexOf('\n  }\n', k))).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    sprawdz(
      `${plik}: zapis pola nie wola renderuj() z pominieciem tej reguly`,
      /przebudujPoZapisie\(\)/.test(cialoZapisu) && !/renderuj\(\)/.test(cialoZapisu)
    );
    const r = wytnij(js, 'renderuj');
    const f = js.indexOf("elWiersze.addEventListener('focusout'");
    sprawdz(
      `${plik}: zalegla przebudowa rusza po wyjsciu z tabeli i kasuje ja kazde renderuj()`,
      /przebudowaCzeka = false/.test(r) && f > 0 && /przebudujPoZapisie\(\)/.test(js.slice(f, js.indexOf('\n  });\n', f)))
    );
  }
}

/*
  Komunikaty ("saved", bledy) znikaja same NA KAZDEJ stronie.

  Na telefonie komunikat to okienko przypiete nad dolnym paskiem. Na stronach
  Postac i Statystyki oraz w imporcie zostawal na zawsze - na komputerze stal
  niewinnie w naglowku, a na telefonie zaslanial na stale dol strony (przycisk
  cofniecia ostatniego zakupu dalo sie dotknac dopiero po przeladowaniu).
  Pilnujemy: kazdy modul, ktory pisze do #status, robi to przez pokazStatus(),
  a pokazStatus() ma setTimeout, ktory komunikat czysci.
*/
/*
  Okna, komunikaty i dymki (okna.js).

  Najgrozniejszy blad tego etapu jest cichy: `if (!okna.potwierdz(...)) return;`
  bez `await` dostaje Promise, ktory zawsze jest "prawdziwy" - usuwanie poszloby
  BEZ pytania. Stad osobna asercja, ze kazde wywolanie okna jest czekane.
*/
async function testujOknaIKomunikaty() {
  sekcja('OKNA, KOMUNIKATY I DYMKI (okna.js)');

  const katalogJs = path.join(KATALOG_PROJEKTU, 'public', 'js');
  const katalogStron = path.join(KATALOG_PROJEKTU, 'public');
  const pliki = fs.readdirSync(katalogJs).filter((f) => f.endsWith('.js')).sort();
  const zrodla = Object.fromEntries(pliki.map((f) => [f, fs.readFileSync(path.join(katalogJs, f), 'utf8')]));
  // Komentarze (blokowe i calolinijkowe) opisuja stare confirm() - nie licza sie jako kod.
  const bezKomentarzy = (js) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  // --- 1. systemowe okna zniknely ---------------------------------------------
  const systemowe = [];
  for (const [plik, js] of Object.entries(zrodla)) {
    for (const m of bezKomentarzy(js).matchAll(/(?<![\w$.])(?:window\.)?(confirm|prompt|alert)\s*\(/g)) {
      systemowe.push(`${plik}: ${m[1]}()`);
    }
  }
  sprawdzListe('zaden modul nie wola confirm(), prompt() ani alert()', systemowe, []);

  // --- 2. kazde okno jest czekane (await) --------------------------------------
  const bezAwait = [];
  let wywolanOkien = 0;
  for (const [plik, js] of Object.entries(zrodla)) {
    if (plik === 'okna.js') continue;
    for (const m of bezKomentarzy(js).matchAll(/(\bawait\s+)?okna\.(potwierdz|zapytaj)\(/g)) {
      wywolanOkien++;
      if (!m[1]) bezAwait.push(`${plik}: okna.${m[2]}`);
    }
  }
  sprawdz('moduly uzywaja okien (7 miejsc po confirm/prompt)', wywolanOkien >= 7, String(wywolanOkien));
  sprawdzListe('kazde okna.potwierdz()/zapytaj() jest poprzedzone await', bezAwait, []);

  // --- 3. tylko okna.js pisze do #status -----------------------------------------
  const pisza = pliki.filter((f) => /getElementById\('status'\)/.test(zrodla[f]));
  sprawdzListe('tylko okna.js siega po #status', pisza, ['okna.js']);
  const wlasnyStatus = [];
  let pokazStatusow = 0;
  for (const [plik, js] of Object.entries(zrodla)) {
    const i = js.indexOf('function pokazStatus(');
    if (i < 0) continue;
    pokazStatusow++;
    const cialo = js.slice(i, js.indexOf('\n  }\n', i));
    if (!/okna\.komunikat\(tekst, typ\)/.test(cialo) || /setTimeout|textContent/.test(cialo)) wlasnyStatus.push(plik);
  }
  sprawdz('szesc modulow ma pokazStatus()', pokazStatusow === 6, String(pokazStatusow));
  sprawdzListe('kazdy pokazStatus() tylko przekazuje do okna.komunikat()', wlasnyStatus, []);

  // --- 4. kolejnosc skryptow na stronach ------------------------------------------
  const zlaKolejnosc = [];
  const stronyZOknami = [];
  for (const strona of fs.readdirSync(katalogStron).filter((f) => f.endsWith('.html')).sort()) {
    const html = fs.readFileSync(path.join(katalogStron, strona), 'utf8');
    const skrypty = [...html.matchAll(/<script src="\/js\/([^"]+)"/g)].map((m) => m[1]);
    const iOkna = skrypty.indexOf('okna.js');
    if (/id="status"/.test(html) && iOkna < 0) zlaKolejnosc.push(`${strona}: ma #status, nie laduje okna.js`);
    if (iOkna >= 0) stronyZOknami.push(strona);
    skrypty.forEach((s, i) => {
      if (s === 'okna.js' || !zrodla[s] || !/\bokna\./.test(bezKomentarzy(zrodla[s]))) return;
      if (iOkna < 0 || iOkna > i) zlaKolejnosc.push(`${strona}: ${s} przed okna.js`);
    });
  }
  sprawdz('szesc stron laduje okna.js', stronyZOknami.length === 6, stronyZOknami.join(', '));
  sprawdzListe('okna.js stoi przed kazdym modulem, ktory go uzywa', zlaKolejnosc, []);

  // --- 5. skroty i panele milcza przy otwartym oknie ------------------------------
  const bezStrazy = [];
  const zad = zrodla['zadania.js'];
  const iSkrot = zad.indexOf('function piszeGdzieIndziej(');
  if (!/okna\.jestOtwarte\(\)/.test(zad.slice(iSkrot, zad.indexOf('\n  }\n', iSkrot)))) {
    bezStrazy.push('zadania.js: piszeGdzieIndziej (klawisz n pod oknem dodalby zadanie)');
  }
  const dz = zrodla['dziennik.js'];
  const iMysz = dz.indexOf("document.addEventListener('mousedown'");
  if (iMysz < 0 || !/okna\.jestOtwarte\(\)/.test(dz.slice(iMysz, dz.indexOf('\n  });\n', iMysz)))) {
    bezStrazy.push('dziennik.js: klikniecie w okno zamykaloby panel wyboru');
  }
  const linijkaEscape = dz.split('\n').find((l) => /Escape/.test(l) && /zamknijPanelWyboru\(\)/.test(l)) || '';
  if (!/okna\.jestOtwarte\(\)/.test(linijkaEscape)) bezStrazy.push('dziennik.js: Escape w oknie zamykalby panel wyboru');
  sprawdzListe('skroty i panele sprawdzaja okna.jestOtwarte()', bezStrazy, []);

  // --- 6. okna.js w piaskownicy: komunikat i decyzja o dymku -----------------------
  const elStatus = { textContent: '', className: 'status' };
  const zegary = [];
  const skasowane = [];
  const sandbox = {
    document: {
      addEventListener() {},
      getElementById: (id) => (id === 'status' ? elStatus : null),
    },
    // Bez matchMedia: dymki sie nie wlaczaja, testujemy czysta funkcje czyDymek().
    window: {},
    setTimeout: (fn, ms) => zegary.push({ fn, ms }) && zegary.length,
    clearTimeout: (id) => skasowane.push(id),
  };
  vm.createContext(sandbox);
  vm.runInContext(zrodla['okna.js'], sandbox, { filename: 'okna.js' });
  const okna = vm.runInContext('okna', sandbox);

  okna.komunikat('saved', 'ok');
  sprawdz('komunikat trafia do #status', elStatus.textContent === 'saved' && elStatus.className === 'status ok');
  sprawdz('komunikat ok znika po 1,5 s', zegary.length === 1 && zegary[0].ms === 1500, JSON.stringify(zegary.map((z) => z.ms)));
  okna.komunikat('boom', 'blad');
  sprawdz('blad wisi 8 s', zegary.length === 2 && zegary[1].ms === 8000);
  sprawdz('nowy komunikat kasuje zegar poprzedniego (jeden wspolny zegar)', skasowane.includes(1), JSON.stringify(skasowane));
  zegary[1].fn();
  sprawdz('po czasie #status jest pusty', elStatus.textContent === '' && elStatus.className === 'status');

  /*
    Atrapy elementow: closest() dziala na podzbiorze selektorow, z ktorego
    sklada sie okna.AKCJA (tag, [atrybut], [atrybut="wartosc"], tag[atrybut]).
  */
  function pasuje(el, czesc) {
    const m = /^(\w*)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(czesc.trim());
    if (!m) throw new Error(`atrapa nie zna selektora: ${czesc}`);
    if (m[1] && m[1] !== el.tag) return false;
    if (m[2] && !(m[2] in el.atr)) return false;
    if (m[3] !== undefined && el.atr[m[2]] !== m[3]) return false;
    return true;
  }
  function atrapa(tag, atr = {}, rodzic = null) {
    const el = { tag, atr, rodzic };
    el.getAttribute = (n) => (n in atr ? atr[n] : null);
    el.closest = (sel) => {
      for (let x = el; x; x = x.rodzic) if (sel.split(',').some((c) => pasuje(x, c))) return x;
      return null;
    };
    return el;
  }
  const PODPOWIEDZ = 'Fill in difficulty and time to count XP for this task.';
  const tdXp = atrapa('td', { title: PODPOWIEDZ });
  const lista = atrapa('select', {}, tdXp);
  const thOpis = atrapa('th', { title: 'Days with an entry' });
  const napisWTh = atrapa('span', {}, thOpis);
  const thSort = atrapa('th', { title: 'Sort', 'data-kolumna': 'data' });
  const przycisk = atrapa('button', { title: 'Delete' });
  const nazwa = atrapa('td', { title: 'x', contenteditable: 'true' });
  const pustyTytul = atrapa('td', { title: '' });

  const przypadki = [
    ['komorka z title, dotknieta wprost', tdXp, tdXp, true],
    ['napis w naglowku z wyjasnieniem', napisWTh, thOpis, true],
    ['lista wyboru w komorce z title (otwiera liste)', lista, tdXp, false],
    ['naglowek sortujacy (sortuje)', thSort, thSort, false],
    ['przycisk z title (wykonuje akcje)', przycisk, przycisk, false],
    ['pole edytowane w miejscu', nazwa, nazwa, false],
    ['pusty title', pustyTytul, pustyTytul, false],
    ['brak elementu z title', lista, null, false],
  ];
  const zle = przypadki
    .filter(([, cel, zTytulem, oczekiwane]) => okna.czyDymek(cel, zTytulem) !== oczekiwane)
    .map(([opis]) => opis);
  sprawdzListe('dymek tylko na elementach, ktore same niczego nie robia', zle, []);
}

async function testujDatyCalodzienne(reguly) {
  sekcja('DATY CALODZIENNE I DOMYSLNY TERMIN');

  const { znormalizujZnacznikCzasu } = require('../lib/daty');
  const { regulyZadan, filtrDat } = reguly;

  // --- normalizacja: obie postacie sa kanoniczne ---
  sprawdz(
    'sama data ZOSTAJE bez godziny (calodzienne)',
    znormalizujZnacznikCzasu('2026-08-16') === '2026-08-16'
  );
  sprawdz(
    'data z godzina zostaje z godzina',
    znormalizujZnacznikCzasu('2026-08-16T14:30') === '2026-08-16T14:30'
  );
  sprawdz(
    'sekundy z przegladarki sa obcinane do minut',
    znormalizujZnacznikCzasu('2026-08-16T14:30:59') === '2026-08-16T14:30'
  );
  sprawdz('spacja zamiast T tez dziala', znormalizujZnacznikCzasu('2026-08-16 14:30') === '2026-08-16T14:30');
  sprawdz('nieistniejacy dzien odrzucony', znormalizujZnacznikCzasu('2026-02-30') === null);
  sprawdz('godzina 24:00 odrzucona', znormalizujZnacznikCzasu('2026-08-16T24:00') === null);

  /*
    Porownania MUSZA dawac ten sam wynik dla obu postaci - to jest sedno decyzji,
    ze godzina nie wplywa na obliczenia. Gdyby ktos zaczal porownywac znaczniki
    jako pelne teksty, te asercje pekna.
  */
  /*
    KOTWICA: 20681 to liczba dni od 1970-01-01 do 2026-08-16.

    Bez niej asercja porownywalaby funkcje sama ze soba (numerDnia(a) === numerDnia(b))
    i przeszlaby rowniez dla implementacji zwracajacej stala - np. zawsze null.
    Trzecia wartosc (dzien pozniej) dokłada dowod, ze to naprawde licznik dni,
    a nie dowolna funkcja dajaca dwa razy ten sam wynik.
  */
  sprawdzListe(
    'numerDnia: obie postacie daja ten sam, konkretny numer dnia',
    [20681, 20681, 20682],
    [
      filtrDat.numerDnia('2026-08-16'),
      filtrDat.numerDnia('2026-08-16T23:59'),
      filtrDat.numerDnia('2026-08-17'),
    ]
  );
  sprawdz(
    'Dni do terminu: termin calodzienny liczy sie jak z godzina',
    regulyZadan.dniDoTerminu({ termin: '2026-08-20' }, '2026-08-16') === 4 &&
      regulyZadan.dniDoTerminu({ termin: '2026-08-20T23:59' }, '2026-08-16') === 4
  );

  // Mnoznik terminowosci (XP) - zakonczenie o 23:00 w dniu terminu to NADAL na czas.
  const { mnoznikTerminowosci } = require('../lib/nagrody');
  /*
    KOTWICA jak wyzej: wczesniej obie strony porownania wolaly te sama funkcje,
    wiec mnoznik zwracajacy zawsze 1 - czyli martwa mechanika premii i kary
    za termin - przeszedlby ten test. Trzeci przypadek (po terminie -> 0.5) jest
    tu po to, zeby stala 1 nie mogla sie przemknac.
  */
  sprawdzListe(
    'mnoznik terminowosci: obie postacie terminu daja 1, przekroczenie daje 0.5',
    [1, 1, 0.5],
    [
      mnoznikTerminowosci('2026-08-16', '2026-08-16T23:00'),
      mnoznikTerminowosci('2026-08-16T00:00', '2026-08-16T23:00'),
      mnoznikTerminowosci('2026-08-16', '2026-08-20'),
    ]
  );

  // --- domyslny termin przez HTTP ---
  const { tresc: nowe } = await zapytaj('POST', '/api/zadania');
  const dzisDlaSerwera = (await zapytaj('GET', '/api/czas')).tresc.dzisiaj;

  sprawdz(
    'nowy rekord ma termin = dzisiaj, BEZ godziny',
    nowe.termin === dzisDlaSerwera,
    `termin: ${JSON.stringify(nowe.termin)}, dzisiaj: ${dzisDlaSerwera}`
  );
  sprawdz(
    'nowy rekord ma PUSTY start_zadania',
    nowe.start_zadania === null,
    `start_zadania: ${JSON.stringify(nowe.start_zadania)}`
  );

  // Zapis obu postaci przez API, tam i z powrotem.
  const zGodzina = await zapytaj('PATCH', `/api/zadania/${nowe.id}`, { termin: '2026-08-16T09:15' });
  sprawdz('PATCH zapisuje postac z godzina', zGodzina.tresc.termin === '2026-08-16T09:15');

  const bezGodziny = await zapytaj('PATCH', `/api/zadania/${nowe.id}`, { termin: '2026-08-16' });
  sprawdz(
    'PATCH zapisuje postac calodzienna (godzina nie doklei sie sama)',
    bezGodziny.tresc.termin === '2026-08-16',
    `termin: ${JSON.stringify(bezGodziny.tresc.termin)}`
  );

  await zapytaj('DELETE', `/api/zadania/${nowe.id}`);
}

/*
  Duplikowanie zadania. Najwazniejsza asercja dotyczy tego, czego kopia NIE
  dziedziczy: stan "Zrobione" wraz z data zamkniecia doliczylby XP za prace,
  ktorej nikt nie wykonal.
*/
/*
  Zadanie z jednego zdania (skrot na telefonie). Reguly sprawdzamy wprost z podstawiona
  data, a przez HTTP tylko to, co nalezy do trasy: kody, wartosci domyslne, brak smieci.
*/
async function testujSzybkieZadania() {
  sekcja('SZYBKIE ZADANIE Z TEKSTU');

  const { rozpoznajTermin, potwierdzenie } = require('../lib/termin-z-tekstu');
  const SOBOTA = '2026-12-26';
  const przypadki = (opis, pary, dzisiaj = SOBOTA) =>
    sprawdzListe(
      opis,
      pary.map(([tekst]) => {
        const w = rozpoznajTermin(tekst, dzisiaj);
        return w && `${w.nazwa} | ${w.termin}`;
      }),
      pary.map(([, wynik]) => wynik)
    );

  // Osiem przykladow ze zlecenia, kazdy osobno - to one opisuja, co ma dzialac.
  for (const [tekst, wynik] of [
    ['jutro nadać paczkę', 'Nadać paczkę | 2026-12-27'],
    ['W środę o 17:30 dentysta.', 'Dentysta | 2026-12-30T17:30'],
    ['w sobotę umyć auto', 'Umyć auto | 2027-01-02'],
    ['za dwa tygodnie przegląd', 'Przegląd | 2027-01-09'],
    ['5 stycznia przegląd auta', 'Przegląd auta | 2027-01-05'],
    ['kupić bilety na piątek', 'Kupić bilety na piątek | 2026-12-26'],
    ['w środku regału posprzątać', 'W środku regału posprzątać | 2026-12-26'],
    ['jutro', 'Jutro | 2026-12-27'],
  ]) przypadki(`przyklad: ${tekst}`, [[tekst, wynik]]);

  przypadki('dni wzgledne, wielkosc liter, przecinek, spacje i kropka', [
    ['dziś pranie', 'Pranie | 2026-12-26'],
    ['DZISIAJ, pranie', 'Pranie | 2026-12-26'],
    ['  Pojutrze\n  zakupy  itd. ', 'Zakupy itd | 2026-12-28'],
    ['jutro. Pranie', 'Pranie | 2026-12-27'],
    ['kupić mleko...', 'Kupić mleko... | 2026-12-26'],
    ['jutro 5 jajek', '5 jajek | 2026-12-27'],
  ]);
  przypadki('kazdy dzien tygodnia, zawsze po dzisiejszym', [
    ['w niedzielę x', 'X | 2026-12-27'],
    ['w poniedziałek x', 'X | 2026-12-28'],
    ['we wtorek x', 'X | 2026-12-29'],
    ['w środę x', 'X | 2026-12-30'],
    ['w czwartek x', 'X | 2026-12-31'],
    ['w piątek x', 'X | 2027-01-01'],
    ['w sobotę x', 'X | 2027-01-02'],
  ]);
  przypadki('polskie litery rozlozone na dwa znaki (NFD)', [
    ['w środę ćwiczyć'.normalize('NFD'), 'Ćwiczyć | 2026-12-30'],
    ['w środku ćwiczyć'.normalize('NFD'), 'W środku ćwiczyć | 2026-12-26'],
  ]);
  przypadki('odstep w dniach i tygodniach, cyfra i slowo', [
    ['za 3 dni x', 'X | 2026-12-29'],
    ['za trzy dni x', 'X | 2026-12-29'],
    ['za dzień x', 'X | 2026-12-27'],
    ['za jeden dzień x', 'X | 2026-12-27'],
    ['za tydzień x', 'X | 2027-01-02'],
    ['za 2 tygodnie x', 'X | 2027-01-09'],
    ['za pięć tygodni x', 'X | 2027-01-30'],
    ['za dwadzieścia jeden dni x', 'X | 2027-01-16'],
    ['za 0 dni x', 'Za 0 dni x | 2026-12-26'],
    ['za 9999 dni x', 'Za 9999 dni x | 2026-12-26'],
    ['za dni kilka x', 'Za dni kilka x | 2026-12-26'],
    ['za dwie godziny x', 'Za dwie godziny x | 2026-12-26'],
    ['za oknem posprzątać', 'Za oknem posprzątać | 2026-12-26'],
  ]);
  przypadki('dzien miesiaca: dzisiejszy zostaje, miniony wypada za rok', [
    ['26 grudnia x', 'X | 2026-12-26'],
    ['25 grudnia x', 'X | 2027-12-25'],
    ['31 grudnia x', 'X | 2026-12-31'],
    ['piątego stycznia x', 'X | 2027-01-05'],
    ['piąty stycznia x', 'X | 2027-01-05'],
    ['trzydziestego pierwszego stycznia x', 'X | 2027-01-31'],
    ['dwudziesty drugi lipca x', 'X | 2027-07-22'],
    ['5. stycznia x', 'X | 2027-01-05'],
    ['1 października o 9 x', 'X | 2027-10-01T09:00'],
  ]);
  przypadki('dzien, ktorego nie ma: 29 lutego czeka na rok przestepny, 31 lutego nie jest data', [
    ['29 lutego x', 'X | 2028-02-29'],
    ['31 lutego x', '31 lutego x | 2026-12-26'],
    ['31 kwietnia x', '31 kwietnia x | 2026-12-26'],
    ['0 maja x', '0 maja x | 2026-12-26'],
    ['32 maja x', '32 maja x | 2026-12-26'],
  ]);
  przypadki('przelom roku i zmiana czasu nie przesuwaja dnia', [['jutro x', 'X | 2027-01-01'], ['1 stycznia x', 'X | 2027-01-01'], ['w piątek x', 'X | 2027-01-01']], '2026-12-31');
  przypadki('29 lutego w roku przestepnym', [['29 lutego x', 'X | 2028-02-29'], ['jutro x', 'X | 2028-02-29']], '2028-02-28');
  przypadki('dzien zmiany czasu', [['jutro x', 'X | 2027-03-29'], ['za tydzień x', 'X | 2027-04-04']], '2027-03-28');
  przypadki('godzina zaraz po terminie, cyfra i slowo', [
    ['jutro o 17 x', 'X | 2026-12-27T17:00'],
    ['jutro, o 7:05, x', 'X | 2026-12-27T07:05'],
    ['jutro o 17.30 x', 'X | 2026-12-27T17:30'],
    ['jutro o 0:00 x', 'X | 2026-12-27T00:00'],
    ['jutro o siedemnastej x', 'X | 2026-12-27T17:00'],
    ['w środę o siedemnastej trzydzieści dentysta', 'Dentysta | 2026-12-30T17:30'],
    ['jutro o dwudziestej pierwszej czterdzieści pięć x', 'X | 2026-12-27T21:45'],
    ['jutro o ósmej zero pięć x', 'X | 2026-12-27T08:05'],
    ['jutro o siódmej pięć pompek', 'Pięć pompek | 2026-12-27T07:00'],
    ['jutro o 17', 'Jutro o 17 | 2026-12-27T17:00'],
  ]);
  przypadki('co nie jest godzina albo stoi gdzie indziej, zostaje w nazwie', [
    ['jutro o 25 x', 'O 25 x | 2026-12-27'],
    ['jutro o 17:60 x', 'O 17:60 x | 2026-12-27'],
    ['jutro o dwudziestej piątej x', 'O dwudziestej piątej x | 2026-12-27'],
    ['jutro o pracy pomyśleć', 'O pracy pomyśleć | 2026-12-27'],
    ['jutro dentysta o 17', 'Dentysta o 17 | 2026-12-27'],
    ['o 17 dentysta', 'O 17 dentysta | 2026-12-26'],
    ['dentysta jutro', 'Dentysta jutro | 2026-12-26'],
    ['jutrzejszy obiad', 'Jutrzejszy obiad | 2026-12-26'],
    ['constructor', 'Constructor | 2026-12-26'],
  ]);
  sprawdzListe('nic do zapisania: pusty, same spacje, sama kropka', ['', ' \n\t ', ' . '].map((x) => rozpoznajTermin(x, SOBOTA)), [null, null, null]);

  sprawdzListe(
    'potwierdzenie: dzis, jutro, dzien z data, godzina, rok tylko gdy inny',
    ['pranie', 'jutro nadać paczkę', 'w środę o 17:30 dentysta', 'za tydzień x', '29 lutego o 8 x', 'dziś o 9 x'].map((x) => potwierdzenie(rozpoznajTermin(x, SOBOTA), SOBOTA)),
    ['Pranie, dziś', 'Nadać paczkę, jutro', 'Dentysta, środa 30.12, 17:30', 'X, sobota 2.01.2027', 'X, wtorek 29.02.2028, 08:00', 'X, dziś, 09:00']
  );

  // --- trasa ---
  const wzor = (await zapytaj('POST', '/api/zadania')).tresc;
  const szybkie = await zapytaj('POST', '/api/zadania/szybkie', { tekst: 'jutro o 17:30 nadać paczkę' });
  const z = szybkie.tresc;
  sprawdz('szybkie zadanie odpowiada 201', szybkie.status === 201, JSON.stringify(z));
  sprawdzListe('nazwa, termin, trudnosc i czas zapisane od razu',
    [z.nazwa, z.termin, z.trudnosc, z.czas_trwania_godziny, z.xp_brakuje_danych, z.potwierdzenie],
    ['Nadać paczkę', `${dzienISO(1)}T17:30`, 1, 0.5, false, 'Nadać paczkę, jutro, 17:30']);
  sprawdzListe('odpowiedz ma te same pola co POST /api/zadania i potwierdzenie', Object.keys(z), [...Object.keys(wzor), 'potwierdzenie']);
  sprawdzListe('reszta pol jak w zwyklym nowym zadaniu',
    ['stan', 'priorytet', 'obszar', 'projekt_id', 'start_zadania', 'czas_zakonczenia'].map((p) => z[p]),
    ['stan', 'priorytet', 'obszar', 'projekt_id', 'start_zadania', 'czas_zakonczenia'].map((p) => wzor[p]));
  const lista = (await zapytaj('GET', '/api/zadania')).tresc;
  const { potwierdzenie: _, ...bezPotwierdzenia } = z;
  sprawdz('w bazie jest dokladnie to, co w odpowiedzi', JSON.stringify(lista.find((x) => x.id === z.id)) === JSON.stringify(bezPotwierdzenia));

  const bezTerminu = (await zapytaj('POST', '/api/zadania/szybkie', { tekst: 'kupić mleko' })).tresc;
  sprawdz('bez terminu: ten sam dzien co termin domyslny', bezTerminu.termin === wzor.termin && bezTerminu.termin === DZIS, bezTerminu.termin);

  const przed = (await zapytaj('GET', '/api/zadania')).tresc.length;
  const zle = [];
  for (const cialo of [undefined, {}, { tekst: '' }, { tekst: '  ' }, { tekst: '.' }, { tekst: null }, { tekst: 5 }, { tekst: ['jutro'] }, []]) {
    zle.push((await zapytaj('POST', '/api/zadania/szybkie', cialo)).status);
  }
  sprawdzListe('pusty tekst, brak pola i zly typ -> 400', zle, zle.map(() => 400));
  sprawdz('odrzucone zadania nie zostawiaja wpisu', (await zapytaj('GET', '/api/zadania')).tresc.length === przed);

  sprawdzListe('stare POST bez zmian: nazwa, termin, brak trudnosci i czasu',
    [wzor.nazwa, wzor.termin, wzor.trudnosc, wzor.czas_trwania_godziny], ['Nowe zadanie', DZIS, null, null]);

  for (const id of [wzor.id, z.id, bezTerminu.id]) await zapytaj('DELETE', `/api/zadania/${id}`);
}

async function testujDuplikowanie() {
  sekcja('DUPLIKOWANIE ZADANIA');

  const { tresc: zrodlo } = await zapytaj('POST', '/api/zadania');
  await zapytaj('PATCH', `/api/zadania/${zrodlo.id}`, {
    nazwa: 'Zadanie do skopiowania',
    stan: 'Zrobione',
    obszar: 'Career',
    priorytet: 4,
    trudnosc: 3,
    czas_trwania_godziny: 2.5,
    termin: '2026-08-20',
    start_zadania: '2026-08-18T08:00',
    czas_zakonczenia: '2026-08-19T17:00',
  });

  const odpowiedz = await zapytaj('POST', `/api/zadania/${zrodlo.id}/duplikuj`);
  sprawdz('duplikowanie odpowiada 201', odpowiedz.status === 201, JSON.stringify(odpowiedz.tresc));
  const kopia = odpowiedz.tresc;

  sprawdz('kopia to NOWY rekord', kopia.id !== zrodlo.id);
  sprawdz('nazwa dostaje dopisek " (kopia)"', kopia.nazwa === 'Zadanie do skopiowania (kopia)');

  sprawdzListe(
    'skopiowane: obszar, priorytet, trudnosc, czas, termin, start',
    ['Career', 4, 3, 2.5, '2026-08-20', '2026-08-18T08:00'],
    [
      kopia.obszar,
      kopia.priorytet,
      kopia.trudnosc,
      kopia.czas_trwania_godziny,
      kopia.termin,
      kopia.start_zadania,
    ]
  );

  /*
    Te dwie asercje pilnuja regulу, dla ktorej duplikat robi serwer, a nie przegladarka.
  */
  sprawdz('kopia NIE dziedziczy stanu - dostaje "Plan"', kopia.stan === 'Plan', `stan: ${kopia.stan}`);
  sprawdz(
    'kopia NIE dziedziczy czasu zakonczenia',
    kopia.czas_zakonczenia === null,
    `czas_zakonczenia: ${JSON.stringify(kopia.czas_zakonczenia)}`
  );

  // Skoro kopia nie jest zakonczona, nie ma prawa dolozyc XP za zadania.
  const przed = (await zapytaj('GET', '/api/postac')).tresc.rozbicie.zadania;
  const { tresc: druga } = await zapytaj('POST', `/api/zadania/${zrodlo.id}/duplikuj`);
  const po = (await zapytaj('GET', '/api/postac')).tresc.rozbicie.zadania;
  sprawdz('kopia nie dolicza XP za niewykonana prace', po === przed, `przed: ${przed}, po: ${po}`);

  sprawdz(
    'duplikowanie nieistniejacego zadania -> 404',
    (await zapytaj('POST', '/api/zadania/999999/duplikuj')).status === 404
  );

  for (const id of [zrodlo.id, kopia.id, druga.id]) {
    await zapytaj('DELETE', `/api/zadania/${id}`);
  }
}

async function testujDomyslneOgraniczenie(reguly) {
  sekcja('DOMYSLNE OGRANICZENIE WIDOKU');

  const { regulyZadan } = reguly;
  const slownikiTestowe = {
    stany: ['Plan', 'Czeka', 'W trakcie', 'Zrobione', 'Blok'],
    stanZakonczony: 'Zrobione',
  };

  sprawdzListe(
    'widok domyslny to wszystkie stany poza zakonczonym',
    ['Plan', 'Czeka', 'W trakcie', 'Blok'],
    regulyZadan.domyslneStany(slownikiTestowe)
  );

  /*
    Lista jest WYLICZANA ze slownika, nie wpisana na sztywno - dopisanie stanu
    w config/slowniki.js ma od razu wchodzic do widoku domyslnego, bez ruszania
    kodu strony. Gdyby ktos zamienil to na stala liste, ta asercja pekniе.
  */
  sprawdzListe(
    'nowy stan ze slownika wchodzi do widoku domyslnego sam',
    ['Plan', 'Odlozone'],
    regulyZadan.domyslneStany({ stany: ['Plan', 'Odlozone', 'Zrobione'], stanZakonczony: 'Zrobione' })
  );

  // Odsiew liczony PRAWDZIWA funkcja filtrujaca, a nie powtorzona logika testu.
  const zadaniaTestowe = [
    { id: 1, nazwa: 'aktywne', stan: 'Plan' },
    { id: 2, nazwa: 'zrobione', stan: 'Zrobione' },
    { id: 3, nazwa: 'w toku', stan: 'W trakcie' },
  ];
  const filtryDomyslne = {
    nazwa: '',
    od: '',
    do: '',
    stany: new Set(regulyZadan.domyslneStany(slownikiTestowe)),
    priorytety: new Set(),
    obszary: new Set(),
    projekty: new Set(),
  };
  sprawdzListe(
    'widok domyslny chowa zakonczone, reszte zostawia',
    [1, 3],
    regulyZadan.filtrowane(zadaniaTestowe, filtryDomyslne, null).map((z) => z.id)
  );

  /*
    DRUGA POLOWA WIDOKU DOMYSLNEGO: termin nie dalej niz dzisiaj + 7 dni.

    Zakres jest OTWARTY Z LEWEJ - to najwazniejsza wlasnosc tej reguly.
    Ukrycie zaleglosci byloby gorsze niz problem, ktory widok domyslny rozwiazuje,
    wiec zadanie po terminie MUSI zostac widoczne.
  */
  const DZIS_T = '2026-08-16';
  sprawdz(
    'domyslna granica terminu to dzisiaj + 7 dni',
    regulyZadan.domyslnyTerminDo(DZIS_T) === '2026-08-23',
    regulyZadan.domyslnyTerminDo(DZIS_T)
  );

  const granica = { terminDo: regulyZadan.domyslnyTerminDo(DZIS_T) };
  sprawdzListe(
    'termin: dawno po terminie / wczoraj / dzis / za 7 dni / za 8 dni',
    [true, true, true, true, false],
    [
      { termin: '2024-01-01' },
      { termin: '2026-08-15' },
      { termin: DZIS_T },
      { termin: '2026-08-23' },
      { termin: '2026-08-24' },
    ].map((z) => regulyZadan.pasujeTerminDo(z, granica))
  );
  sprawdz(
    'zadanie BEZ terminu zostaje widoczne',
    regulyZadan.pasujeTerminDo({ termin: null }, granica) === true
  );
  sprawdz(
    'pusta granica = brak filtra',
    regulyZadan.pasujeTerminDo({ termin: '2099-01-01' }, { terminDo: '' }) === true
  );
  sprawdz(
    'godzina w terminie nie zmienia wyniku na granicy',
    regulyZadan.pasujeTerminDo({ termin: '2026-08-23T23:59' }, granica) === true
  );

  // Pelny widok domyslny: oba warunki naraz, na jednym zestawie danych.
  const zestaw = [
    { id: 10, stan: 'Plan', termin: '2024-01-01' }, // dawno po terminie
    { id: 11, stan: 'Plan', termin: DZIS_T },
    { id: 12, stan: 'Plan', termin: '2026-12-31' }, // odlegly termin
    { id: 13, stan: 'Plan', termin: null }, // bez terminu
    { id: 14, stan: 'Zrobione', termin: DZIS_T }, // zakonczone
  ];
  const filtryPelne = { ...filtryDomyslne, terminDo: regulyZadan.domyslnyTerminDo(DZIS_T) };
  sprawdzListe(
    'widok domyslny: przeterminowane i bez terminu zostaja, odlegle i zrobione znikaja',
    [10, 11, 13],
    regulyZadan.filtrowane(zestaw, filtryPelne).map((z) => z.id)
  );

  /*
    FILTRY WYKLUCZAJACE (Obszar i Projekt).

    Przy 41 projektach zaznaczenie 40, zeby ukryc jeden, jest bezuzyteczne -
    stad tryb "wyklucz". Tryb jest JEDEN dla calej listy, wiec wartosc nie moze
    byc jednoczesnie zaznaczona i wykluczona.
  */
  const zProjektami = [
    { id: 20, obszar: 'Career', projekt_id: 1 },
    { id: 21, obszar: 'Health', projekt_id: 2 },
    { id: 22, obszar: null, projekt_id: null },
  ];
  const bezFiltrow = {
    nazwa: '',
    od: '',
    do: '',
    terminDo: '',
    stany: new Set(),
    priorytety: new Set(),
    obszary: new Set(),
    projekty: new Set(),
  };

  sprawdzListe(
    'obszar w trybie "uwzglednij" zostawia tylko zaznaczone',
    [20],
    regulyZadan
      .filtrowane(zProjektami, { ...bezFiltrow, obszary: new Set(['Career']) })
      .map((z) => z.id)
  );
  sprawdzListe(
    'obszar w trybie "wyklucz" zostawia wszystko OPROCZ zaznaczonych',
    [21, 22],
    regulyZadan
      .filtrowane(zProjektami, {
        ...bezFiltrow,
        obszary: new Set(['Career']),
        obszaryTryb: 'wyklucz',
      })
      .map((z) => z.id)
  );
  sprawdzListe(
    'projekt w trybie "wyklucz" - ukrycie jednego z wielu',
    [21, 22],
    regulyZadan
      .filtrowane(zProjektami, { ...bezFiltrow, projekty: new Set([1]), projektyTryb: 'wyklucz' })
      .map((z) => z.id)
  );

  /*
    Pusty zbior znaczy "brak filtra" w OBU trybach. Bez tego przelaczenie na
    "wyklucz" przed zaznaczeniem czegokolwiek chowaloby cala tabele.
  */
  sprawdz(
    'tryb "wyklucz" z pustym zbiorem nie chowa niczego',
    regulyZadan.filtrowane(zProjektami, { ...bezFiltrow, obszaryTryb: 'wyklucz' }).length === 3
  );

  // Zadanie bez obszaru (null) przy wykluczaniu konkretnej wartosci zostaje.
  sprawdz(
    'zadanie bez obszaru przechodzi przez wykluczenie innej wartosci',
    regulyZadan.pasujeZbior(null, new Set(['Career']), 'wyklucz') === true
  );
  /*
    LICZNIK AKTYWNYCH FILTROW (znacznik ' - aktywne: N' przy zwinietym panelu).

    ileAktywnych trzeba recznie rozszerzac przy KAZDYM nowym polu filtra - i nic
    poza tym testem tego nie pilnuje. Pominiecie jest ciche i uderza dokladnie
    w mechanizm, ktory ma zapobiegac wrazeniu zgubionych danych: zwiniety panel
    twierdzilby, ze filtrow nie ma, mimo ze tabela jest odsiana.

    Ostatnia asercja wylicza pola obiektu filtrow na podstawie widoku domyslnego
    i porownuje z liczba pol, ktore licznik zna. Gdy dojdzie nowe pole filtrujace,
    a ileAktywnych o nim nie bedzie wiedzialo, ta asercja peknie.
  */
  const pustyFiltrPelny = () => ({
    nazwa: '',
    od: '',
    do: '',
    terminDo: '',
    stany: new Set(),
    priorytety: new Set(),
    obszary: new Set(),
    projekty: new Set(),
  });

  sprawdz('brak filtrow -> licznik 0', regulyZadan.ileAktywnych(pustyFiltrPelny()) === 0);

  /*
    ZAMROZONE "DNI DO TERMINU".

    Dla zadania ZAMKNIETEGO kolumna liczy termin - czas_zakonczenia (wartosc stala),
    a nie termin - dzisiaj. Wczesniej rosla w nieskonczonosc i nie niosla informacji.
    Po zmianie pokazuje TE SAMA wielkosc, na ktorej opiera sie mnoznikTerminowosci.
  */
  const DZIS_Z = '2026-08-16';
  sprawdzListe(
    'zadanie otwarte liczy wzgledem DZISIAJ, zamkniete wzgledem ZAKONCZENIA',
    [4, 2, -3, null],
    [
      regulyZadan.dniDoTerminu({ termin: '2026-08-20' }, DZIS_Z),
      regulyZadan.dniDoTerminu({ termin: '2026-08-20', czas_zakonczenia: '2026-08-18' }, DZIS_Z),
      regulyZadan.dniDoTerminu({ termin: '2026-08-20', czas_zakonczenia: '2026-08-23' }, DZIS_Z),
      regulyZadan.dniDoTerminu({ termin: null, czas_zakonczenia: '2026-08-23' }, DZIS_Z),
    ]
  );

  /*
    Sedno zmiany: wartosc zamrozona NIE ZALEZY od tego, kiedy patrzymy.
    Ta sama para dat, dwa rozne "dzisiaj" - wynik musi byc identyczny.
  */
  const zamkniete = { termin: '2026-08-20', czas_zakonczenia: '2026-08-18' };
  sprawdz(
    'wartosc zamrozona nie zmienia sie wraz z uplywem czasu',
    regulyZadan.dniDoTerminu(zamkniete, '2026-08-16') ===
      regulyZadan.dniDoTerminu(zamkniete, '2027-12-31'),
    `${regulyZadan.dniDoTerminu(zamkniete, '2026-08-16')} vs ${regulyZadan.dniDoTerminu(zamkniete, '2027-12-31')}`
  );

  // Kontrola przeciwna: wartosc BIEZACA ma sie zmieniac z uplywem czasu.
  const otwarte = { termin: '2026-08-20' };
  sprawdz(
    'wartosc biezaca ZALEZY od dzisiaj (inaczej test wyzej nic nie dowodzi)',
    regulyZadan.dniDoTerminu(otwarte, '2026-08-16') !==
      regulyZadan.dniDoTerminu(otwarte, '2026-08-19')
  );

  sprawdzListe(
    'znacznik zamrozenia: tylko gdy sa OBIE daty',
    [true, false, false, false],
    [
      regulyZadan.dniDoTerminuZamrozone({ termin: '2026-08-20', czas_zakonczenia: '2026-08-18' }),
      regulyZadan.dniDoTerminuZamrozone({ termin: '2026-08-20' }),
      regulyZadan.dniDoTerminuZamrozone({ czas_zakonczenia: '2026-08-18' }),
      regulyZadan.dniDoTerminuZamrozone({}),
    ]
  );

  /*
    ROZDZIELENIE DWOCH OGRANICZEN WIDOKU.

    Zdjecie granicy terminu NIE MOZE odslonic zadan zrobionych - to dwa niezalezne
    warunki i przycisk banera zdejmuje tylko pierwszy.
  */
  const zestawDwa = [
    { id: 30, stan: 'Plan', termin: DZIS_Z },
    { id: 31, stan: 'Plan', termin: '2026-12-31' },
    { id: 32, stan: 'Zrobione', termin: DZIS_Z },
    { id: 33, stan: 'Zrobione', termin: '2026-12-31' },
  ];
  const filtryObaWarunki = {
    ...pustyFiltrPelny(),
    stany: new Set(regulyZadan.domyslneStany(slownikiTestowe)),
    terminDo: regulyZadan.domyslnyTerminDo(DZIS_Z),
  };
  sprawdzListe(
    'oba ograniczenia razem: tylko aktywne w oknie terminu',
    [30],
    regulyZadan.filtrowane(zestawDwa, filtryObaWarunki).map((z) => z.id)
  );
  sprawdzListe(
    'po zdjeciu granicy terminu zrobione NADAL sa ukryte',
    [30, 31],
    regulyZadan.filtrowane(zestawDwa, { ...filtryObaWarunki, terminDo: '' }).map((z) => z.id)
  );
  /*
    WYJATEK OD FILTROW dla nowo utworzonych i zduplikowanych zadan.

    Bez niego kopia zadania zrobionego albo zadanie z odleglym terminem znikalo
    natychmiast po powstaniu - zostawal komunikat i nic wiecej.
  */
  const wymuszone = new Set([31, 33]);
  const przefiltrowane = regulyZadan.filtrowane(zestawDwa, filtryObaWarunki);
  sprawdzListe(
    'wymuszone zadania dochodza do wyniku mimo filtrow',
    [30, 31, 33],
    regulyZadan.zWymuszonymi(przefiltrowane, zestawDwa, wymuszone).map((z) => z.id)
  );
  sprawdz(
    'pusty zbior wymuszonych nie zmienia wyniku',
    regulyZadan.zWymuszonymi(przefiltrowane, zestawDwa, new Set()) === przefiltrowane
  );
  sprawdzListe(
    'zadanie pasujace do filtrow NIE jest dublowane',
    [30],
    regulyZadan.zWymuszonymi(przefiltrowane, zestawDwa, new Set([30])).map((z) => z.id)
  );
  /*
    Wyjatek NIE ZMIENIA filtrow - to samo wywolanie filtrowane() musi dawac
    dalej ten sam wynik, inaczej wymuszenie zaczeloby po cichu poszerzac widok.
  */
  sprawdzListe(
    'wymuszenie nie zmienia samego filtrowania',
    [30],
    regulyZadan.filtrowane(zestawDwa, filtryObaWarunki).map((z) => z.id)
  );

  sprawdzListe(
    'dopiero zdjecie filtra stanu odslania zrobione',
    [30, 31, 32, 33],
    regulyZadan
      .filtrowane(zestawDwa, { ...filtryObaWarunki, terminDo: '', stany: new Set() })
      .map((z) => z.id)
  );

  sprawdzListe(
    'kazde pole filtra z osobna podbija licznik o 1',
    [1, 1, 1, 1, 1, 1, 1],
    [
      { ...pustyFiltrPelny(), nazwa: 'raport' },
      { ...pustyFiltrPelny(), stany: new Set(['Plan']) },
      { ...pustyFiltrPelny(), priorytety: new Set([2]) },
      { ...pustyFiltrPelny(), obszary: new Set(['Career']) },
      { ...pustyFiltrPelny(), projekty: new Set([1]) },
      { ...pustyFiltrPelny(), terminDo: '2026-08-23' },
      { ...pustyFiltrPelny(), od: '2026-08-01' },
    ].map(regulyZadan.ileAktywnych)
  );

  // Zakres dat to JEDNO pole filtra, mimo dwoch pol formularza (od i do).
  sprawdz(
    'od i do licza sie razem jako jeden filtr',
    regulyZadan.ileAktywnych({ ...pustyFiltrPelny(), od: '2026-08-01', do: '2026-08-31' }) === 1
  );

  sprawdz(
    'widok domyslny to dokladnie 2 aktywne filtry (stan + termin)',
    regulyZadan.ileAktywnych({
      ...pustyFiltrPelny(),
      stany: new Set(regulyZadan.domyslneStany(slownikiTestowe)),
      terminDo: regulyZadan.domyslnyTerminDo(DZIS_T),
    }) === 2
  );

  /*
    Tryb wykluczania NIE jest osobnym filtrem - odsiew i tak wynika z niepustego
    zbioru, wiec liczenie go drugi raz zawyzaloby znacznik.
  */
  sprawdz(
    'sam tryb wykluczania, bez zaznaczen, nie jest aktywnym filtrem',
    regulyZadan.ileAktywnych({ ...pustyFiltrPelny(), obszaryTryb: 'wyklucz' }) === 0
  );

  /*
    PELNY ZBIOR MIMO OGRANICZONEGO WIDOKU.

    Eksport CSV i backup czytaja dane niezaleznie od filtrow (eksport wola
    posortowane() bez argumentu, backup idzie prosto do bazy zapytaniem
    "SELECT * FROM zadania ORDER BY id"), a XP liczy serwer w routes/postac.js.
    Wspolnym warunkiem jest to, ze GET /api/zadania nie ogranicza niczego
    po stronie serwera - gdyby ktos "pomogl" wydajnosci, dodajac tam LIMIT
    albo domyslny filtr, ucielby jednoczesnie eksport, backup i XP.
  */
  const wszystkie = (await zapytaj('GET', '/api/zadania')).tresc;
  const zakonczone = wszystkie.filter((z) => z.stan === 'Zrobione');
  sprawdz(
    'GET /api/zadania zwraca takze zadania zakonczone (zrodlo eksportu i backupu)',
    zakonczone.length > 0,
    `zakonczonych: ${zakonczone.length} z ${wszystkie.length}`
  );

  /*
    Ta sama zasada wobec NOWEGO warunku widoku domyslnego: zadanie z odleglym
    terminem znika z tabeli, ale ma zostac w zbiorze, z ktorego licza sie eksport,
    kopia zapasowa i XP. Sprawdzamy to na jednym zestawie danych naraz, zeby
    porownanie bylo jednoznaczne, a nie na dwoch niezaleznych pomiarach.
  */
  const { tresc: odlegle } = await zapytaj('POST', '/api/zadania');
  await zapytaj('PATCH', `/api/zadania/${odlegle.id}`, {
    nazwa: 'Termin za rok',
    termin: '2099-01-01',
  });

  const dzisiajSerwera = (await zapytaj('GET', '/api/czas')).tresc.dzisiaj;
  const pelnyZbior = (await zapytaj('GET', '/api/zadania')).tresc;
  const widokDomyslny = regulyZadan.filtrowane(pelnyZbior, {
    ...filtryDomyslne,
    terminDo: regulyZadan.domyslnyTerminDo(dzisiajSerwera),
  });

  sprawdz(
    'zadanie z odleglym terminem znika z widoku domyslnego',
    !widokDomyslny.some((z) => z.id === odlegle.id)
  );
  sprawdz(
    'to samo zadanie JEST w pelnym zbiorze (eksport, backup, XP)',
    pelnyZbior.some((z) => z.id === odlegle.id),
    `widok: ${widokDomyslny.length}, pelny zbior: ${pelnyZbior.length}`
  );

  await zapytaj('DELETE', `/api/zadania/${odlegle.id}`);

  // XP musi rosnac od zadania ZAKONCZONEGO, czyli takiego, ktorego widok domyslny nie pokazuje.
  const przed = (await zapytaj('GET', '/api/postac')).tresc;
  const nowe = await zapytaj('POST', '/api/zadania', { nazwa: 'XP z ukrytego zadania' });
  await zapytaj('PATCH', `/api/zadania/${nowe.tresc.id}`, {
    stan: 'Zrobione',
    trudnosc: 3,
    czas_trwania_godziny: 2,
    czas_zakonczenia: dzienOGodzinie(0, '12:00'),
  });
  const po = (await zapytaj('GET', '/api/postac')).tresc;

  sprawdz(
    'XP liczy zadania ukryte w widoku domyslnym',
    po.calkowite_xp > przed.calkowite_xp,
    `przed: ${przed.calkowite_xp}, po: ${po.calkowite_xp}`
  );

  await zapytaj('DELETE', `/api/zadania/${nowe.tresc.id}`);
}

async function testujParserDat() {
  sekcja('PARSER DAT (lib/daty.js, w izolacji)');

  const { parsujDateTolerancyjnie } = require('../lib/daty');

  // --- formaty znane wczesniej: nie moga sie zepsuc po dolozeniu ukosnikow ---
  sprawdzListe(
    'formaty bez godziny daja wartosc CALODZIENNA (bez czesci T)',
    ['2026-08-13', '2026-08-08', '2026-08-13'],
    ['2026-08-13', 'August 8, 2026', '13.08.2026'].map(parsujDateTolerancyjnie)
  );

  // --- nowy format 1: sama data z ukosnikami (377x w kolumnie Do Date) ---
  sprawdz(
    'DD/MM/YYYY -> dzien jest pierwszy, nie miesiac',
    parsujDateTolerancyjnie('29/02/2024') === '2024-02-29'
  );
  sprawdz(
    'DD/MM/YYYY: dzien powyzej 12 nie jest czytany jako miesiac',
    parsujDateTolerancyjnie('19/10/2024') === '2024-10-19'
  );

  /*
    Nowy format 2: data z godzina i strefa (477x w Closing Date, 175x w Do Date).
    Strefe pomijamy, godzine ZACHOWUJEMY bez przeliczania - inaczej czesc wpisow
    przesunelaby sie na sasiedni dzien.
  */
  sprawdz(
    'DD/MM/YYYY HH:MM (GMT+X) -> godzina zachowana, strefa pominieta',
    parsujDateTolerancyjnie('02/03/2024 13:25 (GMT+1)') === '2024-03-02T13:25'
  );
  sprawdz(
    'godzina jednocyfrowa "9:00" -> "09:00"',
    parsujDateTolerancyjnie('24/08/2024 9:00 (GMT+2)') === '2024-08-24T09:00'
  );
  sprawdz(
    'GMT+2 czytane tak samo jak GMT+1 (bez przesuwania godziny)',
    parsujDateTolerancyjnie('28/05/2024 13:00 (GMT+2)') === '2024-05-28T13:00'
  );

  /*
    Zakres dat z Notion (strzalka U+2192): bierzemy date POCZATKOWA.
    Ciecie jest po samym znaku strzalki, wiec dziala dla obu wariantow -
    z godzinami i bez - niezaleznie od tego, ile takich zakresow bedzie dalej.
  */
  sprawdz(
    'zakres "data → data" -> data poczatkowa',
    parsujDateTolerancyjnie('19/10/2024 → 20/10/2024') === '2024-10-19'
  );
  sprawdz(
    'zakres z godzinami i strefami -> poczatek wraz z godzina',
    parsujDateTolerancyjnie('04/08/2024 14:00 (GMT+2) → 07/08/2024 13:00 (GMT+2)') ===
      '2024-08-04T14:00'
  );

  /*
    SPOJNOSC CALODZIENNOSCI: postac wyniku idzie za zrodlem.

    Plik podajacy sam dzien opisuje zadanie CALODZIENNE, a nie zaplanowane
    na polnoc - i tak wlasnie ma sie zapisac. Gdyby ktos przywrocil doklejanie
    'T00:00', kolumna renderowalaby pole daty z godzina dla kazdego zaimportowanego
    rekordu, mimo ze w zrodle godziny nie bylo.
  */
  sprawdzListe(
    'zrodlo bez godziny -> calodzienne, zrodlo z godzina -> z godzina',
    [false, false, false, true, true],
    [
      '29/02/2024',
      'August 8, 2026',
      '19/10/2024 → 20/10/2024',
      '02/03/2024 13:25 (GMT+1)',
      '04/08/2024 14:00 (GMT+2) → 07/08/2024 13:00 (GMT+2)',
    ].map((w) => parsujDateTolerancyjnie(w).includes('T'))
  );

  /*
    Godzina 00:00 PODANA WPROST w zrodle zostaje godzina. To nie jest to samo,
    co brak godziny - plik mowiacy "o polnocy" opisuje konkretna pore.
  */
  sprawdz(
    'jawna godzina 00:00 w zrodle zostaje godzina, nie staje sie calodzienna',
    parsujDateTolerancyjnie('02/03/2024 00:00 (GMT+1)') === '2024-03-02T00:00'
  );

  /*
    Dziennik NIE korzysta z tego parsera - ma wlasna parsujDateWpisu dla formatu
    "@March 2, 2024", ktora od zawsze zwracala sama date. Ta asercja pilnuje, ze
    zmiana w parserze zadan nie przeciekla do dziennika przez wspolny modul.
  */
  const mapDziennika = require('../config/mapowanie-dziennika');
  sprawdz(
    'dziennik ma wlasny parser daty i zwraca sama date',
    mapDziennika.parsujDateWpisu('@March 2, 2024') === '2024-03-02',
    mapDziennika.parsujDateWpisu('@March 2, 2024')
  );
  sprawdz(
    'kolumna daty dziennika idzie przez TRANSFORMACJE, nie przez pola datowe',
    mapDziennika.TRANSFORMACJE.data === mapDziennika.parsujDateWpisu
  );
  /*
    Higiena listy kolumn ignorowanych dziennika - 52 pozycje utrzymywane recznie.
    Testu 'czy pokrywa caly plik' tu nie ma i byc nie moze: prawdziwy eksport lezy
    w gitignorowanym _test/. Sprawdzamy to, co da sie sprawdzic bez pliku.
  */
  const ignDziennika = mapDziennika.KOLUMNY_IGNOROWANE;
  sprawdz(
    'lista kolumn ignorowanych dziennika bez powtorzen',
    new Set(ignDziennika).size === ignDziennika.length,
    JSON.stringify(ignDziennika.filter((n, i) => ignDziennika.indexOf(n) !== i))
  );
  const kolizjeDziennika = ignDziennika.filter((n) => n in mapDziennika.MAPOWANIE_KOLUMN);
  sprawdz(
    'kolumna ignorowana dziennika nie jest jednoczesnie mapowana',
    kolizjeDziennika.length === 0,
    JSON.stringify(kolizjeDziennika)
  );

  // --- wartosci bledne nadal odrzucane: tolerancja nie moze znaczyc "cokolwiek" ---
  sprawdz('31/02/2024 to nieistniejacy dzien -> null', parsujDateTolerancyjnie('31/02/2024') === null);
  sprawdz(
    'godzina 25:00 -> null',
    parsujDateTolerancyjnie('02/03/2024 25:00 (GMT+1)') === null
  );
  sprawdz('tekst bez daty -> null', parsujDateTolerancyjnie('kiedys w przyszlosci') === null);
}

async function testujQuestLog() {
  sekcja('IMPORT quest-log (dwuprzebiegowy)');

  const questLog = require('../config/mapowanie-quest-log');

  // --- mapowania wartosci, w izolacji ---
  sprawdzListe(
    'statusy Notion -> nasze stany',
    ['Backlog', 'Ready to Start', 'In Progress', 'Complete', 'Blocked', ''].map(
      questLog.parsujStatus
    ),
    ['Plan', 'Czeka', 'W trakcie', 'Zrobione', 'Blok', 'Plan']
  );
  sprawdzListe(
    'Impact -> priorytet (piec poziomow + puste)',
    ['x10 High 🔺', 'x5 Semi-High', 'x2 Impact', 'x0.5 Semi-Low', 'x0.2 Low 🔻', ''].map(
      questLog.parsujImpact
    ),
    [4, 3, 2, 1, 0, 2]
  );
  sprawdzListe(
    'Difficulty Score -> trudnosc',
    ['1 - Easy', '2 - Moderate', '3 - Hard', ''].map(questLog.parsujTrudnosc),
    [1, 2, 3, null]
  );
  sprawdz('"4.0" -> 4 godziny', questLog.parsujGodziny('4.0') === 4);
  sprawdz('wartosc nieliczbowa -> brak godzin', questLog.parsujGodziny('brak') === null);

  sprawdz(
    'Upstream z URL-em -> sama nazwa',
    questLog.parsujUpstream('Nauka hiszpanskiego (https://notion.so/abc)') === 'Nauka hiszpanskiego'
  );
  sprawdz(
    'Upstream bez URL-a tez dziala',
    questLog.parsujUpstream('Nauka hiszpanskiego') === 'Nauka hiszpanskiego'
  );
  /*
    Przecinek w nazwie projektu. Wczesniej Upstream byl ciety po przecinku i te dwie
    nazwy rozpadaly sie na kawalki ("Stan" / " ale trudniejszy"), przez co zadania
    nie dopinaly sie do projektu. Oba przypadki pochodza z prawdziwego eksportu.
  */
  sprawdz(
    'przecinek w nazwie projektu nie rozrywa Upstream',
    questLog.parsujUpstream(
      'Stan, ale trudniejszy  (https://app.notion.com/p/Stan-ale-trudniejszy-4f5c?pvs=21)'
    ) === 'Stan, ale trudniejszy'
  );
  sprawdz(
    'dwukropek i przecinki w dlugiej nazwie kursu',
    questLog.parsujUpstream(
      'The Ultimate React Course 2024: React, Next.js, Redux & More (https://app.notion.com/p/x?pvs=21)'
    ) === 'The Ultimate React Course 2024: React, Next.js, Redux & More'
  );
  /*
    Nawias obcinamy tylko na koncu wartosci - nazwa projektu sama moze zawierac
    nawiasy i te musza przetrwac.
  */
  sprawdz(
    'nawias wewnatrz nazwy zostaje, koncowy link znika',
    questLog.parsujUpstream('Projekt (etap 2) (https://x/1)') === 'Projekt (etap 2)'
  );

  /*
    Higiena listy kolumn ignorowanych - 46 pozycji utrzymywanych recznie.
    Testu "czy pokrywa caly plik" tu NIE MA i byc nie moze: prawdziwy eksport lezy
    w _test/, ktore jest poza repozytorium. Sprawdzamy to, co da sie sprawdzic bez
    pliku - ze lista nie ma powtorzen i nie zachodzi na mapowanie.
  */
  const ignorowane = questLog.KOLUMNY_IGNOROWANE;
  sprawdz(
    'lista kolumn ignorowanych bez powtorzen',
    new Set(ignorowane).size === ignorowane.length,
    JSON.stringify(ignorowane.filter((n, i) => ignorowane.indexOf(n) !== i))
  );
  const kolizje = ignorowane.filter(
    (n) => n in questLog.ZADANIA.mapowanie || n in questLog.PROJEKTY.mapowanie
  );
  sprawdz('kolumna ignorowana nie jest jednoczesnie mapowana', kolizje.length === 0, JSON.stringify(kolizje));

  // --- dwuprzebiegowy import przez HTTP ---
  const csv = [
    'Name,Type,Status,Area,Difficulty Score,Impact,Time (Tasks Only),Do Date,Closing Date,Due Date (Optional),Upstream',
    'Remont kuchni,Project,In Progress,,,,,,,,',
    'Nauka hiszpanskiego,Project,Backlog,,,,,,,,',
    'Kupic plytki,Task,Complete,Home,2 - Moderate,x5 Semi-High,4.0,2026-03-10,2026-03-05,,Remont kuchni (https://notion.so/1)',
    'Lekcja 1,Task,In Progress,Knowledge,1 - Easy,x0.2 Low 🔻,1.5,2026-04-01,,,Nauka hiszpanskiego',
    'Zadanie sierotka,Task,Backlog,Career,3 - Hard,x10 High 🔺,2,2026-05-01,,,Projekt ktorego nie ma',
    'Zadanie luzne,Task,Backlog,,,,,,,,',
    'Z nadpisanym terminem,Task,Complete,Health,1 - Easy,x2 Impact,1,2026-06-01,2026-06-02,2026-06-15,',
    ',Task,Backlog,,,,,,,,',
  ].join('\r\n');

  const { status, tresc } = await zapytaj('POST', '/api/import/notion-quest-log/podglad', {
    tresc: csv,
  });
  sprawdz('podglad quest-log odpowiada 200', status === 200);
  sprawdz(
    'podglad rozdziela projekty i zadania',
    tresc.questLog.projektow === 2 && tresc.questLog.zadan === 5,
    JSON.stringify(tresc.questLog)
  );
  sprawdz(
    'wiersz bez "Name" odrzucony (1 sztuka)',
    tresc.odrzuconych === 1,
    JSON.stringify(tresc.odrzucone)
  );
  sprawdz(
    'podglad liczy zadania z podpietym projektem i bez dopasowania',
    tresc.questLog.zPodpietymProjektem === 2 && tresc.questLog.bezDopasowania === 1,
    JSON.stringify(tresc.questLog)
  );
  sprawdzListe(
    'brak dopasowania jest INFORMACJA - podaje nazwe nieznanego projektu',
    tresc.questLog.nieznaneProjekty,
    ['Projekt ktorego nie ma']
  );

  // --- zapis ---
  const przedProjektow = (await zapytaj('GET', '/api/projekty')).tresc.length;
  const przedZadan = (await zapytaj('GET', '/api/zadania')).tresc.length;

  const zapis = await zapytaj('POST', '/api/import/notion-quest-log/zatwierdz', { tresc: csv });
  sprawdz('zatwierdzenie odpowiada 201', zapis.status === 201);
  sprawdz('zaimportowano 2 projekty + 5 zadan', zapis.tresc.zaimportowano === 7);

  const { tresc: projekty } = await zapytaj('GET', '/api/projekty');
  const { tresc: zadania } = await zapytaj('GET', '/api/zadania');
  sprawdz('projekty dopisane', projekty.length === przedProjektow + 2);
  sprawdz('zadania dopisane', zadania.length === przedZadan + 5);

  const remont = projekty.find((p) => p.nazwa === 'Remont kuchni');
  sprawdz('status projektu zmapowany: In Progress -> W trakcie', remont.status === 'W trakcie');

  const plytki = zadania.find((z) => z.nazwa === 'Kupic plytki');
  sprawdz(
    'zadanie podpiete do projektu po nazwie z Upstream',
    plytki.projekt_id === remont.id,
    `${plytki.projekt_id} vs ${remont.id}`
  );
  sprawdz('Area -> obszar 1:1', plytki.obszar === 'Home');
  sprawdz('Impact x5 Semi-High -> priorytet 3', plytki.priorytet === 3);
  sprawdz('Difficulty 2 - Moderate -> trudnosc 2', plytki.trudnosc === 2);
  sprawdz('Time 4.0 -> 4 godziny', plytki.czas_trwania_godziny === 4);
  sprawdz(
    'Do Date -> termin (a NIE start_zadania)',
    plytki.termin === '2026-03-10' && plytki.start_zadania === null,
    JSON.stringify({ termin: plytki.termin, start: plytki.start_zadania })
  );
  sprawdz('Closing Date -> czas_zakonczenia', plytki.czas_zakonczenia === '2026-03-05');

  const nadpisany = zadania.find((z) => z.nazwa === 'Z nadpisanym terminem');
  sprawdz(
    'Due Date (Optional) NADPISUJE termin z Do Date',
    nadpisany.termin === '2026-06-15',
    nadpisany.termin
  );

  const sierotka = zadania.find((z) => z.nazwa === 'Zadanie sierotka');
  sprawdz(
    'brak dopasowania Upstream -> zadanie wchodzi BEZ projektu, nie jest odrzucane',
    sierotka !== undefined && sierotka.projekt_id === null
  );

  const luzne = zadania.find((z) => z.nazwa === 'Zadanie luzne');
  sprawdz('puste Area -> obszar zapasowy "Inne"', luzne.obszar === 'Inne');
  sprawdz('pusty Impact -> priorytet 2', luzne.priorytet === 2);
  sprawdz('pusty Status -> stan "Plan"', luzne.stan === 'Plan');

  // Sprzatanie: usuwamy zaimportowane projekty i zadania.
  for (const p of projekty) await zapytaj('DELETE', `/api/projekty/${p.id}`);
  for (const z of zadania.slice(przedZadan)) await zapytaj('DELETE', `/api/zadania/${z.id}`);
}

/*
  DEDUPLIKACJA IMPORTU DZIENNIKA po dacie.

  Import byl wylacznie dopisujacy, wiec powtorne wczytanie nakladajacego sie okresu
  duplikowalo wpisy - a XP liczy sie z kazdego wpisu osobno, wiec razem z duplikatami
  podwajalo sie tez punkty. To ostatnie jest najwazniejsze do przypilnowania, bo
  psuje dane wyliczane, nie tylko widok.
*/
async function testujDeduplikacjeDziennika() {
  sekcja('DEDUPLIKACJA IMPORTU DZIENNIKA');

  const naglowek =
    'Name,🙌 Reported Wake Up Time,💤 # of hours sleep,⭐ Sleep Quality,🙏 Grateful For,🍽 Breakfast';
  const plik = (wiersze) => [naglowek, ...wiersze].join('\r\n');

  const DATA = '@June 3, 2026';
  const pelny = plik([`"${DATA}",03/06/2026 6:15 (GMT+2),7,4 - A,Spokoj,Owsianka`]);

  const ileWpisow = async () => (await zapytaj('GET', '/api/dziennik')).tresc.length;
  const wpisZDaty = async (d) =>
    (await zapytaj('GET', '/api/dziennik')).tresc.find((w) => w.data === d);

  const przed = await ileWpisow();
  const xpPrzed = (await zapytaj('GET', '/api/postac')).tresc.rozbicie.dziennik;

  // --- pierwszy import: wpis jest nowy ---
  const podglad1 = await zapytaj('POST', '/api/import/dziennik/podglad', { tresc: pelny });
  sprawdzListe(
    'podglad pierwszego importu: 1 nowy, 0 do aktualizacji',
    [1, 0],
    [podglad1.tresc.dziennik.nowych, podglad1.tresc.dziennik.doAktualizacji]
  );

  const zapis1 = await zapytaj('POST', '/api/import/dziennik/zatwierdz', { tresc: pelny });
  sprawdzListe(
    'pierwszy zapis: 1 dodany, 0 zaktualizowanych',
    [1, 0],
    [zapis1.tresc.dziennik.nowych, zapis1.tresc.dziennik.zaktualizowanych]
  );
  sprawdz('liczba wpisow wzrosla o 1', (await ileWpisow()) === przed + 1);

  // Punkt odniesienia dla XP: stan PO pierwszym imporcie, czyli z jednym wpisem.
  const xpPoPierwszym = (await zapytaj('GET', '/api/postac')).tresc.rozbicie.dziennik;
  sprawdz(
    'nowy wpis w ogole dolozyl XP (inaczej test ponizej nic nie dowodzi)',
    xpPoPierwszym > xpPrzed,
    `przed: ${xpPrzed}, po pierwszym imporcie: ${xpPoPierwszym}`
  );

  /*
    --- POWTORNY import TEGO SAMEGO pliku ---
    Sedno zmiany: nie moze powstac drugi wpis o tej samej dacie.
  */
  const podglad2 = await zapytaj('POST', '/api/import/dziennik/podglad', { tresc: pelny });
  sprawdzListe(
    'podglad powtorki: 0 nowych, 1 do aktualizacji, 0 pol do zmiany',
    [0, 1, 0],
    [
      podglad2.tresc.dziennik.nowych,
      podglad2.tresc.dziennik.doAktualizacji,
      podglad2.tresc.dziennik.polZmieni,
    ]
  );

  await zapytaj('POST', '/api/import/dziennik/zatwierdz', { tresc: pelny });
  const poPowtorce = await ileWpisow();
  sprawdz(
    'powtorny import NIE zwieksza liczby wpisow',
    poPowtorce === przed + 1,
    `oczekiwano ${przed + 1}, jest ${poPowtorce}`
  );

  const xpPoPowtorce = (await zapytaj('GET', '/api/postac')).tresc.rozbicie.dziennik;
  sprawdz(
    'XP z dziennika NIE rosnie po powtornym imporcie',
    xpPoPowtorce === xpPoPierwszym,
    `po pierwszym: ${xpPoPierwszym}, po powtorce: ${xpPoPowtorce}`
  );

  // --- reczny dopisek po imporcie nie moze zostac skasowany pustym polem ---
  const wpis = await wpisZDaty('2026-06-03');
  await zapytaj('PATCH', `/api/dziennik/${wpis.id}`, {
    bledy: 'dopisane recznie po eksporcie',
    obiad: 'zupa',
  });

  // Ten sam dzien, ale plik ma TYLKO date - wszystkie inne kolumny puste.
  const pusty = plik([`"${DATA}",,,,,`]);
  const podglad3 = await zapytaj('POST', '/api/import/dziennik/podglad', { tresc: pusty });
  sprawdz(
    'plik z samymi pustymi polami nie zapowiada zadnej zmiany',
    podglad3.tresc.dziennik.polZmieni === 0,
    JSON.stringify(podglad3.tresc.dziennik)
  );

  await zapytaj('POST', '/api/import/dziennik/zatwierdz', { tresc: pusty });
  const poPustym = await wpisZDaty('2026-06-03');
  sprawdzListe(
    'puste pola w pliku NIE kasuja danych zapisanych w aplikacji',
    ['dopisane recznie po eksporcie', 'zupa', 'Spokoj', '06:15'],
    [poPustym.bledy, poPustym.obiad, poPustym.wdziecznosc, poPustym.pobudka]
  );

  // --- plik ze ZMIENIONA wartoscia faktycznie nadpisuje ---
  const zmieniony = plik([`"${DATA}",03/06/2026 5:00 (GMT+2),9,4 - A,Spokoj,Owsianka`]);
  const podglad4 = await zapytaj('POST', '/api/import/dziennik/podglad', { tresc: zmieniony });
  sprawdz(
    'podglad liczy TYLKO pola, ktore naprawde sie roznia',
    podglad4.tresc.dziennik.polZmieni === 2,
    JSON.stringify(podglad4.tresc.dziennik)
  );

  const zapis4 = await zapytaj('POST', '/api/import/dziennik/zatwierdz', { tresc: zmieniony });
  sprawdz(
    'zapis raportuje te sama liczbe zmienionych pol co podglad',
    zapis4.tresc.dziennik.zmienionychPol === 2,
    JSON.stringify(zapis4.tresc.dziennik)
  );

  const poZmianie = await wpisZDaty('2026-06-03');
  sprawdzListe(
    'nadpisane wartosci z pliku, reczny dopisek nietkniety',
    ['05:00', 9, 'dopisane recznie po eksporcie'],
    [poZmianie.pobudka, poZmianie.godziny_snu, poZmianie.bledy]
  );

  await zapytaj('DELETE', `/api/dziennik/${poZmianie.id}`);
}

async function testujImport() {
  sekcja('IMPORT (regresja odrzucen)');

  const csvZadan = [
    'Nazwa zadania,Stan,Klient / Kategoria,Start zadania,Termin,Czas zakończenia',
    'Poprawne zadanie,Plan,Alfaram,"August 3, 2026",2026-08-20,',
    ',Plan,Nuva,,,',
    'Zly stan,zrobione,Nuva,,,',
    'Zla data,Plan,Nuva,"Augus 8, 2026",,',
  ].join('\r\n');

  const { status, tresc } = await zapytaj('POST', '/api/import/zadania/podglad', { tresc: csvZadan });
  sprawdz('podglad importu zadan odpowiada 200', status === 200);
  sprawdz('zadania: 1 wiersz gotowy, 3 odrzucone', tresc.gotowych === 1 && tresc.odrzuconych === 3);
  sprawdzListe(
    'zadania: numery odrzuconych linii',
    tresc.odrzucone.map((o) => o.linia),
    [3, 4, 5]
  );
  sprawdz(
    'zadania: powod "pusta nazwa"',
    tresc.odrzucone[0].powod.includes('Pusta nazwa'),
    tresc.odrzucone[0].powod
  );
  sprawdz(
    'zadania: powod "nieznany stan" (wielkosc liter ma znaczenie)',
    tresc.odrzucone[1].powod.includes('Nieznany stan "zrobione"'),
    tresc.odrzucone[1].powod
  );
  sprawdz(
    'zadania: powod "nierozpoznany format daty"',
    tresc.odrzucone[2].powod.includes('nierozpoznany format daty'),
    tresc.odrzucone[2].powod
  );

  const csvDziennika = [
    'Name,🙌 Reported Wake Up Time,💤 # of hours sleep,⭐ Sleep Quality,⭐ Habits,🙏 Grateful For',
    '"@March 2, 2024",02/03/2024 7:30 (GMT+1),8,4 - A,"Drink Water (https://x.pl/a), Duolingo (road to 3 years) (https://x.pl/b)",Spokój',
    '"@August 22, 2025 @",,,,,',
    '"@",,,,,',
    '"@March 4, 2024",,,,,null',
  ].join('\r\n');

  const wynik = await zapytaj('POST', '/api/import/dziennik/podglad', { tresc: csvDziennika });
  sprawdz('podglad importu dziennika odpowiada 200', wynik.status === 200);
  sprawdz(
    'dziennik: 2 wiersze gotowe, 2 odrzucone (uszkodzone "Name")',
    wynik.tresc.gotowych === 2 && wynik.tresc.odrzuconych === 2,
    JSON.stringify({ g: wynik.tresc.gotowych, o: wynik.tresc.odrzuconych })
  );
  sprawdz(
    'dziennik: powod odrzucenia wskazuje kolumne "Name"',
    wynik.tresc.odrzucone.every((o) => o.powod.includes('Name')),
    JSON.stringify(wynik.tresc.odrzucone.map((o) => o.powod))
  );

  const pierwszy = wynik.tresc.gotowe[0].dane;
  sprawdz('dziennik: "@March 2, 2024" -> 2024-03-02', pierwszy.data === '2024-03-02', pierwszy.data);
  sprawdz(
    'dziennik: godzina jednocyfrowa "7:30" -> "07:30"',
    pierwszy.pobudka === '07:30',
    pierwszy.pobudka
  );
  sprawdz('dziennik: "4 - A" -> 4', pierwszy.jakosc_snu === 4, String(pierwszy.jakosc_snu));
  sprawdz(
    'dziennik: nawyki bez URL-i, z zachowaniem nawiasow w nazwie',
    pierwszy.nawyki === 'Drink Water, Duolingo (road to 3 years)',
    pierwszy.nawyki
  );
  sprawdz(
    'dziennik: literalne "null" traktowane jak brak wartosci',
    wynik.tresc.gotowe[1].dane.wdziecznosc === null,
    JSON.stringify(wynik.tresc.gotowe[1].dane.wdziecznosc)
  );
}

async function testujLimityCiala() {
  sekcja('ENDPOINTY (kolejnosc middleware)');

  // 300 kB - trzykrotnie ponad domyslny limit 100kb Expressa.
  const duzyTekst = 'x'.repeat(300 * 1024);

  const { tresc: zadania } = await zapytaj('GET', '/api/zadania');
  const { tresc: wpisy } = await zapytaj('GET', '/api/dziennik');

  const zadanie = await zapytaj('PATCH', `/api/zadania/${zadania[0].id}`, { nazwa: duzyTekst });
  sprawdz(
    'PATCH /api/zadania/:id z cialem 300 kB -> 413 (globalny parser, ciasny limit)',
    zadanie.status === 413,
    `otrzymano ${zadanie.status}`
  );

  const wpis = await zapytaj('PATCH', `/api/dziennik/${wpisy[0].id}`, { wdziecznosc: duzyTekst });
  sprawdz(
    'PATCH /api/dziennik/:id z tym samym cialem -> 200 (wlasny parser, przed globalnym)',
    wpis.status === 200,
    `otrzymano ${wpis.status}`
  );

  // Bez tego testu kontrolnego powyzsze nic by nie znaczylo: gdyby globalny limit
  // byl rozluznony, oba zadania przeszlyby i nie wykrylibysmy zlej kolejnosci.
  const duzyCsv =
    'Nazwa zadania,Stan\r\n' +
    Array.from({ length: 3000 }, (_, i) => `Zadanie ${i} z opisem wydluzajacym plik,Plan`).join(
      '\r\n'
    );
  const imp = await zapytaj('POST', '/api/import/zadania/podglad', { tresc: duzyCsv });
  sprawdz(
    'POST /api/import/... z plikiem ~130 kB -> 200 (limit 20 MB)',
    imp.status === 200,
    `otrzymano ${imp.status}`
  );
}

// --- przebieg -------------------------------------------------------------

async function main() {
  console.log('Smoke test - baza testowa:', BAZA);

  let serwer = null;
  try {
    serwer = uruchomSerwer();
    await poczekajNaSerwer();

    const { tresc: slowniki } = await zapytaj('GET', '/api/slowniki');
    const reguly = zaladujReguly();

    // Zasilanie znanym zestawem przez API - te same sciezki, ktorych uzywa aplikacja.
    for (const z of ZADANIA) {
      const { tresc } = await zapytaj('POST', '/api/zadania');
      await zapytaj('PATCH', `/api/zadania/${tresc.id}`, z);
    }
    for (const w of WPISY) {
      const { tresc } = await zapytaj('POST', '/api/dziennik');
      await zapytaj('PATCH', `/api/dziennik/${tresc.id}`, w);
    }

    await testujZadania(reguly, slowniki);
    await testujDziennik(reguly);
    await testujStatystyki(reguly);
    await testujSilnikXp();
    await testujPostac();
    await testujProjekty();
    await testujMotyw(reguly);
    await testujMotywy(reguly);
    await testujZasadyXp();
    await testujFormatKopii();
    await testujPlakietkiZadan();
    await testujKontrastyPalety();
    await testujHigieneCss();
    await testujUkladTelefonu();
    await testujPorownaniaOkresow(reguly);
    await testujNoweStatystyki(reguly);
    await testujKolumneXp(reguly);
    await testujAtrybuty();
    await testujKolejnoscKolumnDziennika(reguly);
    await testujKarteDnia(reguly);
    await testujKolejnoscKolumnZadan(reguly);
    await testujKolejnoscKolumnProjektow(reguly);
    await testujPrzebudowePoZapisie();
    await testujOknaIKomunikaty();
    await testujDatyCalodzienne(reguly);
    await testujDuplikowanie();
    await testujSzybkieZadania();
    await testujDomyslneOgraniczenie(reguly);
    await testujParserDat();
    await testujQuestLog();
    await testujNawyki();
    await testujSlownikSlow();
    await testujDeduplikacjeDziennika();
    await testujImport();
    await testujLimityCiala();
  } catch (e) {
    oblane++;
    console.error('\nBLAD KRYTYCZNY:', e.message);
    console.error(e.stack);
  } finally {
    await posprzataj(serwer);
  }

  console.log(`\n${'-'.repeat(60)}`);
  console.log(`Zaliczone: ${zaliczone}   Oblane: ${oblane}`);
  console.log(oblane === 0 ? 'WYNIK: PASS' : 'WYNIK: FAIL');
  process.exit(oblane === 0 ? 0 : 1);
}

main();
