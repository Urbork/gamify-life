/*
  Pola projektu - JEDNO zrodlo prawdy dla wiersza tabeli i karty projektu na telefonie.

  Czysty modul bez DOM: laduje go przegladarka (przed projekty.js) i smoke test
  (przez vm). Ten sam wzorzec co public/js/pola-zadan.js: karta na telefonie to ten
  sam wiersz <tr>, ktoremu blok TELEFON w style.css zmienia uklad, a podpis pola
  na karcie (data-etykieta) pochodzi z tej listy.
*/
const polaProjektow = (() => {
  'use strict';

  /*
    Komorki wiersza w kolejnosci kolumn tabeli (bez kolumny akcji na koncu).

    `etykieta` MUSI sie zgadzac z naglowkami w public/projekty.html (kolejnosc
    i tekst pilnuje smoke test). Tabela projektow nie ma data-kolumna, wiec test
    porownuje pary klasa=podpis.

    `typ` wybiera budowniczego komorki w projekty.js:
      id     - numer, tylko do odczytu
      tekst  - pole edytowalne w miejscu (contenteditable)
      wybor  - lista rozwijana stanow (ta sama co stan zadania)
      postep - licznik ukonczonych zadan z paskiem, liczy serwer
  */
  const KOLUMNY = [
    { pole: 'id', etykieta: '#', typ: 'id', klasa: 'kol-id' },
    { pole: 'nazwa', etykieta: 'Name', typ: 'tekst', klasa: 'kol-nazwa' },
    { pole: 'status', etykieta: 'Status', typ: 'wybor', klasa: 'kol-stan' },
    { pole: 'opis', etykieta: 'Description', typ: 'tekst', klasa: 'kol-opis' },
    { pole: 'postep', etykieta: 'Tasks', typ: 'postep', klasa: 'kol-postep' },
  ];

  return { KOLUMNY };
})();
