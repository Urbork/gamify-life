/*
  Pola zadania - JEDNO zrodlo prawdy dla wiersza tabeli i karty zadania na telefonie.

  Czysty modul bez DOM: laduje go przegladarka (przed zadania.js) i smoke test
  (przez vm), wiec test sprawdza ten sam kod, ktory wykonuje strona.

  Na telefonie lista zadan to karty, ale NIE osobny widok: karta to ten sam
  wiersz <tr>, ktoremu blok TELEFON w style.css zmienia uklad. Wiersz buduje
  zadania.js z ponizszej listy, a podpis kazdego pola na karcie (data-etykieta)
  tez pochodzi stad. Jedna lista, jedna sciezka zapisu, zero kopii do zsynchronizowania.
*/
const polaZadan = (() => {
  'use strict';

  /*
    Komorki wiersza w kolejnosci kolumn tabeli (bez kolumny akcji na koncu).

    `etykieta` MUSI sie zgadzac z naglowkami w public/zadania.html - kolejnosc
    i tekst pilnuje smoke test. Karta bierze podpisy stad, a nie z HTML-a.

    `typ` wybiera budowniczego komorki w zadania.js:
      id        - numer, tylko do odczytu
      wybor     - lista rozwijana; `opcje` wskazuje zrodlo opcji, `puste` - czy wolno nic nie wybrac
      tekst     - pole edytowalne w miejscu (contenteditable)
      godziny   - liczba godzin
      data      - data albo data z godzina, z przelacznikiem zegara
      wyliczane - liczy przegladarka albo serwer, nie zapisuje sie
  */
  const KOLUMNY = [
    { pole: 'id', etykieta: '#', typ: 'id', klasa: 'kol-id' },
    { pole: 'stan', etykieta: 'Status', typ: 'wybor', klasa: 'kol-stan', opcje: 'stany', puste: false },
    { pole: 'nazwa', etykieta: 'Name', typ: 'tekst', klasa: 'kol-nazwa' },
    { pole: 'priorytet', etykieta: 'Priority', typ: 'wybor', klasa: 'kol-priorytet', opcje: 'priorytety', puste: false },
    // Trudnosc jest opcjonalna - wolno ja zostawic pusta.
    { pole: 'trudnosc', etykieta: 'Difficulty', typ: 'wybor', klasa: 'kol-trudnosc', opcje: 'trudnosci', puste: true },
    { pole: 'czas_trwania_godziny', etykieta: 'Time (h)', typ: 'godziny', klasa: 'kol-godziny' },
    { pole: 'obszar', etykieta: 'Area', typ: 'wybor', klasa: 'kol-obszar', opcje: 'obszary', puste: true },
    { pole: 'projekt_id', etykieta: 'Project', typ: 'wybor', klasa: 'kol-projekt', opcje: 'projekty', puste: true },
    { pole: 'start_zadania', etykieta: 'Start', typ: 'data', klasa: 'kol-data' },
    { pole: 'termin', etykieta: 'Due', typ: 'data', klasa: 'kol-data' },
    { pole: 'dni_do_terminu', etykieta: 'Days to due', typ: 'wyliczane', klasa: 'kol-liczba' },
    { pole: 'czas_zakonczenia', etykieta: 'Completed', typ: 'data', klasa: 'kol-data' },
    { pole: 'xp', etykieta: 'XP', typ: 'wyliczane', klasa: 'kol-liczba' },
  ];

  /*
    Zwinieta karta pokazuje nazwe i pod nia krotki opis z tych pol, w tej kolejnosci.
    Stan i termin to to, po co zaglada sie do listy; priorytet odroznia zadania
    o tym samym terminie. Reszta jest po dotknieciu karty.
  */
  const NAGLOWEK_KARTY = ['stan', 'termin', 'priorytet'];

  const dni = (n) => (n === 1 ? '1 day' : `${n} days`);

  /**
   * Termin slowami do naglowka karty ("due today", "2 days overdue").
   *
   * @param {number|null} doTerminu wynik regulyZadan.dniDoTerminu (pelne dni kalendarzowe)
   * @param {boolean} zamkniete zadanie zrobione - wtedy termin nie jest juz sprawa pilna,
   *   a liczba dni jest zamrozona; opis nic by nie wnosil
   * @param {string} termin surowa wartosc pola; gdy niesie godzine, dopisujemy ja
   * @returns {{tekst: string, poTerminie: boolean}|null} null = nic do pokazania
   */
  function opisTerminu(doTerminu, zamkniete, termin) {
    if (doTerminu === null || doTerminu === undefined || zamkniete) return null;
    const godzina = typeof termin === 'string' && termin.includes('T') ? ' ' + termin.slice(11, 16) : '';
    if (doTerminu < 0) return { tekst: `${dni(-doTerminu)} overdue`, poTerminie: true };
    if (doTerminu === 0) return { tekst: `due today${godzina}`, poTerminie: false };
    if (doTerminu === 1) return { tekst: `due tomorrow${godzina}`, poTerminie: false };
    return { tekst: `due in ${dni(doTerminu)}`, poTerminie: false };
  }

  return { KOLUMNY, NAGLOWEK_KARTY, opisTerminu };
})();
