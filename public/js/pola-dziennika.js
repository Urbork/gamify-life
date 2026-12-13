/*
  Pola dziennika - JEDNO zrodlo prawdy dla tabeli, karty "dzien" i eksportu CSV.

  Czysty modul bez DOM: laduje go przegladarka (przed dziennik.js) i smoke test
  (przez vm), wiec test sprawdza ten sam kod, ktory wykonuje strona.

  Dlaczego osobny plik: na telefonie dziennik ma dwa widoki tych samych danych -
  tabele i karte jednego dnia. Gdyby karta miala wlasna liste pol, wystarczyloby
  dopisac pole do tabeli i zapomniec o karcie, zeby widoki sie rozjechaly.
  Tu jest jedna lista, a karta tylko dzieli ja na dwie sekcje.
*/
const polaDziennika = (() => {
  'use strict';

  /*
    Wszystkie pola wpisu, w kolejnosci kolumn tabeli. Z tej listy powstaja:
    wiersze tabeli, karta dnia i kolumny eksportu CSV - dodanie pola do dziennika
    to jeden wpis tutaj plus migracja i whitelist w routes.

    `etykieta` MUSI sie zgadzac z naglowkami w public/dziennik.html - kolejnosc
    i tekst pilnuje smoke test. Karta bierze podpisy stad, a nie z HTML-a.
  */
  const KOLUMNY = [
    { pole: 'data', etykieta: 'Date', typ: 'data', klasa: 'kol-dzien' },
    { pole: 'pobudka', etykieta: 'Wake-up', typ: 'godzina', klasa: 'kol-godzina' },
    { pole: 'godziny_snu', etykieta: 'Sleep (h)', typ: 'liczba', klasa: 'kol-ocena', min: 0, max: 24, krok: 0.5 },
    { pole: 'jakosc_snu', etykieta: 'Sleep quality', typ: 'ocena', klasa: 'kol-ocena', min: 1, max: 5 },
    // Spokoj ma skale od 0 (0 = skrajny stres, 5 = pelny spokoj) - reszta ocen ma 1-5.
    { pole: 'stres', etykieta: 'Calm', typ: 'ocena', klasa: 'kol-ocena', min: 0, max: 5 },
    { pole: 'nastroj', etykieta: 'Mood', typ: 'ocena', klasa: 'kol-ocena', min: 1, max: 5 },
    { pole: 'intencjonalnosc', etykieta: 'Intentionality', typ: 'ocena', klasa: 'kol-ocena', min: 1, max: 5 },
    { pole: 'trzy_slowa', etykieta: 'Three words', typ: 'wybor', klasa: 'kol-tekst' },
    { pole: 'nawyki', etykieta: 'Habits', typ: 'wybor', klasa: 'kol-tekst-szeroki' },
    { pole: 'wdziecznosc', etykieta: 'Gratitude', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'bledy', etykieta: 'Mistakes', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'rozmowa', etykieta: 'Conversation', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'co_poszlo_dobrze', etykieta: 'What went well', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'jutro_wazne', etykieta: 'Important tomorrow', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'do_przemyslenia', etykieta: 'To think about', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'sniadanie', etykieta: 'Breakfast', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'obiad', etykieta: 'Lunch', typ: 'tekst', klasa: 'kol-tekst' },
    { pole: 'kolacja', etykieta: 'Dinner', typ: 'tekst', klasa: 'kol-tekst' },
  ];

  /*
    Za tym polem tabela wstawia kolumne wyliczana "Reflections" (licznik x/6).
    Nie jest czescia KOLUMNY, bo KOLUMNY sluzy TAKZE eksportowi CSV, a licznika
    nie eksportujemy - da sie go odtworzyc z samych pol refleksyjnych.
  */
  const POLE_PRZED_REFLEKSJAMI = 'do_przemyslenia';

  /*
    Pola widoczne na karcie od razu; reszta jest pod "More fields".

    Wybrane z danych, nie z pamieci (kopia bazy z 2026-12-12, ostatnie 90 dni,
    52 wpisy): pobudka, sen, jakosc snu i spokoj 100%, intencjonalnosc 73%,
    nastroj 71%, nawyki 65%. Dalej juz posilki 52-54%, refleksje 13-46%,
    trzy slowa 10%. Data jest w naglowku karty (strzalki dnia), wiec jej pole
    edycji trafia pod "More" - zmienia sie ja rzadko.
  */
  const PODSTAWOWE = ['pobudka', 'godziny_snu', 'jakosc_snu', 'stres', 'nastroj', 'intencjonalnosc', 'nawyki'];

  /**
   * Uklad karty: dwie sekcje, w kazdej pola W KOLEJNOSCI KOLUMNY.
   * Kazde pole z KOLUMNY trafia dokladnie do jednej sekcji - pilnuje tego smoke test.
   */
  function ukladKarty() {
    const podstawowe = new Set(PODSTAWOWE);
    return [
      { sekcja: 'podstawowe', kolumny: KOLUMNY.filter((k) => podstawowe.has(k.pole)) },
      { sekcja: 'wiecej', kolumny: KOLUMNY.filter((k) => !podstawowe.has(k.pole)) },
    ];
  }

  /** Wartosc pola wyboru ("A, B, C") -> lista nazw. Ta sama zasada co na serwerze. */
  function tokeny(tekst) {
    return String(tekst ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /**
   * Zaznaczenie albo odznaczenie jednej nazwy w polu wyboru.
   *
   * Zachowuje ISTNIEJACA kolejnosc nazw, a nowo zaznaczona dopisuje na koncu -
   * przebudowa w kolejnosci slownika przestawialaby dane, o ktorych zmiane nikt
   * nie prosil. Nazwy spoza slownika zostaja, dopoki ktos ich jawnie nie odznaczy.
   */
  function przelacz(obecne, nazwa, zaznacz) {
    if (zaznacz) return obecne.includes(nazwa) ? [...obecne] : [...obecne, nazwa];
    return obecne.filter((n) => n !== nazwa);
  }

  /**
   * Wpis pokazywany na karcie dla danego dnia.
   *
   * Kolumna `data` celowo nie ma UNIQUE, wiec dzien moze miec kilka wpisow.
   * Karta pokazuje NAJNOWSZY (najwyzsze id) i zwraca id pozostalych, zeby
   * je wymienic - nic nie znika po cichu.
   */
  function wpisDnia(lista, data) {
    const tegoDnia = lista.filter((w) => w.data === data).sort((a, b) => b.id - a.id);
    if (tegoDnia.length === 0) return { wpis: null, inne: [] };
    return { wpis: tegoDnia[0], inne: tegoDnia.slice(1).map((w) => w.id) };
  }

  return { KOLUMNY, POLE_PRZED_REFLEKSJAMI, PODSTAWOWE, ukladKarty, tokeny, przelacz, wpisDnia };
})();
