/*
  Strona Appearance: wybor motywu na dzien i na noc oraz edytor wlasnych motywow.

  Podzial pracy:
    silnik-motywow.js  liczy kolory i sprawdza wklejony tekst (czysty, bez DOM-u),
    motyw.js           pamieta wybor i wpisuje motyw w strone,
    ten plik           tylko ekran: kafelki, pola, przyciski.

  PODGLAD TO CALA STRONA. Kazda zmiana w edytorze idzie do motyw.podejrzyj(),
  czyli ta sama droga, ktora motyw przychodzi na pozostale strony. Osobny "ekran
  podgladu" z wlasnymi kolorami moglby pokazac cos innego niz potem aplikacja.
*/
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  function el(tag, klasa, tekst) {
    const e = document.createElement(tag);
    if (klasa) e.className = klasa;
    // textContent, nie innerHTML - nazwy motywow i zakladek wpisuje uzytkownik.
    if (tekst !== undefined) e.textContent = tekst;
    return e;
  }

  /*
    SZKIC to motyw w trakcie edycji: widac go na calej stronie, ale zapisuje sie
    dopiero po "Save theme". null = widok wyboru.
  */
  let szkic = null;

  // Tekst wpisany albo wklejony, ale jeszcze nieuzyty - odswiezenie nie moze go zamazac.
  let tekstRuszony = false;

  const noweId = () => `wlasny-${Date.now().toString(36)}`;
  const jestWlasny = (m) => motyw.stan().wlasne.some((w) => w.id === m.id);

  // ==========================================================================
  // Wybor motywu
  // ==========================================================================

  /**
   * Wpisuje zmienne motywu w JEDEN element. Motyw klasyczny bierze kolory z palety
   * w style.css przez data-motyw, a ksztalty dostaje 'initial', czyli "tej zmiennej
   * nie ma": dzialaja wtedy wartosci zapasowe z regul, nawet gdy strona ma inny motyw.
   */
  function ubierz(element, m) {
    if (m.klasyczny) {
      element.dataset.motyw = m.id;
      for (const nazwa of silnikMotywow.NAZWY_KSZTALTU) element.style.setProperty(`--${nazwa}`, 'initial');
      return;
    }
    for (const [nazwa, wartosc] of Object.entries(silnikMotywow.zmienneCss(m).zmienne)) {
      element.style.setProperty(`--${nazwa}`, wartosc);
    }
  }

  function zbudujKafelek(m) {
    const kafelek = el('button', 'motyw');
    kafelek.type = 'button';
    kafelek.dataset.id = m.id;

    const okno = el('span', 'motyw-okno');
    okno.setAttribute('aria-hidden', 'true');
    ubierz(okno, m);
    const karta = el('span', 'motyw-karta');
    karta.append(el('span', 'motyw-probka', 'Aa'), el('span', 'motyw-linia'), el('span', 'motyw-pasek'));
    okno.append(karta, el('span', 'motyw-guzik'));

    kafelek.append(okno, el('span', 'motyw-nazwa', m.name));
    kafelek.addEventListener('click', () => wybierz(m));
    return kafelek;
  }

  /*
    Kafelki przebudowujemy tylko, gdy zmieni sie LISTA motywow. Przy samym wyborze
    zmienia sie atrybut - inaczej wcisniety kafelek znikalby spod palca i spod fokusu.
  */
  let zbudowaneDla = null;
  function odswiezKafelki() {
    const { wlasne } = motyw.stan();
    if (zbudowaneDla !== wlasne) {
      zbudowaneDla = wlasne;
      const wszystkie = motyw.wszystkie();
      for (const pora of ['dzien', 'noc']) {
        $(`motywy-${pora}`).replaceChildren(
          ...wszystkie.filter((m) => motyw.poraMotywu(m) === pora).map(zbudujKafelek)
        );
      }
    }
    for (const pora of ['dzien', 'noc']) {
      for (const kafelek of $(`motywy-${pora}`).children) {
        kafelek.setAttribute('aria-pressed', String(kafelek.dataset.id === motyw.stan()[pora]));
      }
    }
  }

  /**
   * Dotkniecie motywu ma od razu byc widoczne - takze motywu nocnego w srodku dnia.
   * Przy "Automatic" pokazujemy go wtedy jako podglad, bo wlaczy sie dopiero
   * z trybem ciemnym urzadzenia. Przy stalej porze w uzyciu jest jeden motyw, wiec
   * wskazanie motywu z drugiej listy znaczy "chce ten" i przestawia pore.
   */
  function wybierz(m) {
    const pora = motyw.poraMotywu(m);
    const zmiana = { [pora]: m.id };
    if (motyw.stan().wybor !== 'system') zmiana.wybor = pora === 'dzien' ? 'jasny' : 'ciemny';
    tekstRuszony = false;
    motyw.ustaw(zmiana);
    if (motyw.pora() !== pora) motyw.podejrzyj(m);
  }

  const OPIS_PORY = {
    system: {
      dzien: 'Your device is in light mode, so the day theme is on.',
      noc: 'Your device is in dark mode, so the night theme is on.',
    },
    jasny: { dzien: 'The day theme stays on, also when your device goes dark.' },
    ciemny: { noc: 'The night theme stays on, also when your device goes light.' },
  };
  const OPIS_PODGLADU = {
    dzien: 'This is a preview of your day theme. It turns on when your device goes light.',
    noc: 'This is a preview of your night theme. It turns on when your device goes dark.',
  };

  function odswiezPore() {
    const { wybor } = motyw.stan();
    const pora = motyw.pora();
    const podglad = motyw.podgladany();
    for (const b of $('wybor-pory').children) b.setAttribute('aria-pressed', String(b.dataset.wybor === wybor));
    const opis = podglad ? OPIS_PODGLADU[motyw.poraMotywu(motyw.biezacy())] : OPIS_PORY[wybor][pora];
    if ($('opis-pory').textContent !== opis) $('opis-pory').textContent = opis;
    $('zakoncz-podglad').hidden = !podglad;
    $('teraz-dzien').hidden = podglad || pora !== 'dzien';
    $('teraz-noc').hidden = podglad || pora !== 'noc';
  }

  /** Przyciski i tekst dotycza motywu, ktory wlasnie widac. */
  function odswiezBiezacy() {
    const m = motyw.biezacy();
    $('zmien-motyw').textContent = `${jestWlasny(m) ? 'Edit' : 'Customise'} ${m.name}`;
    $('usun-motyw').hidden = !jestWlasny(m);
    if (!tekstRuszony) {
      $('tekst-motywu').value = silnikMotywow.zapisz(m);
      $('bledy-motywu').replaceChildren();
    }
  }

  function odswiezWybor() {
    if (szkic) return;
    odswiezKafelki();
    odswiezPore();
    odswiezBiezacy();
  }

  $('wybor-pory').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    tekstRuszony = false;
    motyw.ustaw({ wybor: b.dataset.wybor });
  });
  $('zakoncz-podglad').addEventListener('click', () => {
    tekstRuszony = false;
    motyw.podejrzyj(null);
    // Przycisk wlasnie zniknal - fokus wraca do przelacznika, zamiast na poczatek strony.
    $('wybor-pory').querySelector('[aria-pressed="true"]').focus();
  });
  $('usun-motyw').addEventListener('click', async () => {
    const m = motyw.biezacy();
    const zgoda = await okna.potwierdz({
      tytul: `Delete theme “${m.name}”?`,
      tresc: 'This cannot be undone. To keep a copy, cancel and use Copy under “Theme as text”.',
      tak: 'Delete',
      niebezpieczne: true,
    });
    if (!zgoda) return;
    tekstRuszony = false;
    motyw.usunWlasny(m.id);
    $('zmien-motyw').focus();
    okna.komunikat('deleted', 'ok');
  });

  // ==========================================================================
  // Motyw jako tekst
  // ==========================================================================

  async function kopiuj(tekst, komunikat) {
    try {
      await navigator.clipboard.writeText(tekst);
      okna.komunikat(komunikat, 'ok');
    } catch {
      // Bez dostepu do schowka: tekst zaznaczony w polu, skopiowac mozna recznie.
      $('tekst-motywu').value = tekst;
      tekstRuszony = true;
      $('tekst-motywu').select();
      okna.komunikat('Copying is blocked here. The text is selected, copy it by hand.', 'blad');
    }
  }

  function uzyjTekstu() {
    const { motyw: wczytany, bledy, pominiete } = silnikMotywow.wczytaj($('tekst-motywu').value);
    $('bledy-motywu').replaceChildren(...(bledy || []).map((b) => el('li', '', b)));
    if (!wczytany) return;

    // Ta sama nazwa = poprawiona wersja tego samego motywu, a nie drugi obok.
    const poprzedni = motyw.stan().wlasne.find((m) => m.name === wczytany.name);
    if (!dodaj({ id: poprzedni ? poprzedni.id : noweId(), klasyczny: false, ...wczytany })) return;
    const reszta = pominiete.length === 0 ? '' : `. Ignored: ${pominiete.slice(0, 4).join(', ')}`;
    okna.komunikat(`“${wczytany.name}” is ready${reszta}`, 'ok');
  }

  $('tekst-motywu').addEventListener('input', () => {
    tekstRuszony = true;
  });
  $('kopiuj-motyw').addEventListener('click', () => kopiuj($('tekst-motywu').value, 'copied'));
  $('kopiuj-prosbe').addEventListener('click', () => kopiuj(silnikMotywow.PROSBA, 'copied'));
  $('uzyj-tekstu').addEventListener('click', uzyjTekstu);
  $('wklej-motyw').addEventListener('click', async () => {
    try {
      const tekst = await navigator.clipboard.readText();
      $('tekst-motywu').value = tekst;
      tekstRuszony = true;
    } catch {
      $('tekst-motywu').select();
      okna.komunikat('Pasting is blocked here. Paste into the text field, then tap “Use this text”.', 'blad');
      return;
    }
    uzyjTekstu();
  });

  // ==========================================================================
  // Edytor
  // ==========================================================================

  /* Podpisy opcji. Same opcje i ich kolejnosc sa w silnikMotywow.WYBORY. */
  const POLA_WYBORU = [
    { klucz: 'font', tytul: 'Font', podpisy: { system: 'System', rounded: 'Rounded', serif: 'Serif', mono: 'Mono' } },
    { klucz: 'border', tytul: 'Card border', podpisy: { none: 'None', thin: 'Thin', thick: 'Thick' } },
    { klucz: 'shadow', tytul: 'Shadow', podpisy: { none: 'None', soft: 'Soft', hard: 'Hard' } },
    { klucz: 'pattern', tytul: 'Background pattern', podpisy: { none: 'None', dots: 'Dots', grid: 'Grid', lines: 'Lines' } },
    { klucz: 'icons', tytul: 'Tab icons', podpisy: { line: 'Line', emoji: 'Emoji' } },
  ];
  const POLA_KOLORU = [
    { klucz: 'background', tytul: 'Background' },
    { klucz: 'accent', tytul: 'Accent' },
  ];

  /** Wspolna oprawa pola: podpis nad kontrolka. */
  function pole(tytul, kontrolka, dodatek) {
    const p = el('div', 'pole-motywu');
    const nazwa = el('span', 'pole-motywu-nazwa', tytul);
    if (dodatek) nazwa.append(dodatek);
    p.append(nazwa, kontrolka);
    return p;
  }

  // Funkcje, ktore przepisuja szkic do pol - jedna na pole, wolane przy otwarciu edytora.
  const wypelnijPola = [];

  function zbudujPoleKoloru({ klucz, tytul }) {
    const probka = document.createElement('input');
    probka.type = 'color';
    probka.setAttribute('aria-label', tytul);
    const kod = document.createElement('input');
    kod.type = 'text';
    kod.maxLength = 7;
    kod.spellcheck = false;
    kod.autocomplete = 'off';
    kod.autocapitalize = 'off';
    kod.setAttribute('aria-label', `${tytul} code`);

    probka.addEventListener('input', () => {
      kod.value = probka.value;
      kod.removeAttribute('aria-invalid');
      zmienSzkic({ [klucz]: probka.value });
    });
    kod.addEventListener('input', () => {
      const wartosc = `#${kod.value.trim().toLowerCase().replace(/^#/, '')}`; // kod bez # tez dziala
      const dobry = /^#[0-9a-f]{6}$/.test(wartosc);
      if (dobry) {
        kod.removeAttribute('aria-invalid');
        probka.value = wartosc;
        zmienSzkic({ [klucz]: wartosc });
      } else {
        kod.setAttribute('aria-invalid', 'true');
      }
    });
    // Niedokonczony kod po wyjsciu z pola wraca do koloru, ktory naprawde obowiazuje.
    const wypelnij = () => {
      probka.value = szkic[klucz];
      kod.value = szkic[klucz];
      kod.removeAttribute('aria-invalid');
    };
    kod.addEventListener('blur', () => szkic && wypelnij());
    wypelnijPola.push(wypelnij);

    const para = el('div', 'pole-koloru');
    para.append(probka, kod);
    return pole(tytul, para);
  }

  function zbudujPoleWyboru({ klucz, tytul, podpisy }) {
    const grupa = el('div', 'segmenty');
    grupa.setAttribute('role', 'group');
    grupa.setAttribute('aria-label', tytul);
    for (const opcja of silnikMotywow.WYBORY[klucz]) {
      const b = el('button', '', podpisy[opcja]);
      b.type = 'button';
      b.dataset.opcja = opcja;
      grupa.append(b);
    }
    const wypelnij = () => {
      for (const b of grupa.children) b.setAttribute('aria-pressed', String(b.dataset.opcja === szkic[klucz]));
    };
    grupa.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      // Naglowki ida za czcionka; osobno da sie je ustawic w motywie jako tekst ("headings").
      zmienSzkic({ [klucz]: b.dataset.opcja, ...(klucz === 'font' ? { headings: b.dataset.opcja } : {}) });
      wypelnij();
    });
    wypelnijPola.push(wypelnij);
    return pole(tytul, grupa);
  }

  function zbudujPolePromienia() {
    const suwak = document.createElement('input');
    suwak.type = 'range';
    suwak.min = 0;
    suwak.max = silnikMotywow.MAKS_PROMIEN;
    suwak.setAttribute('aria-label', 'Corners');
    const ile = el('span');
    const opisz = () => {
      ile.textContent = szkic.radius === 0 ? 'square' : `${szkic.radius} px`;
    };
    suwak.addEventListener('input', () => {
      zmienSzkic({ radius: Number(suwak.value) });
      opisz();
    });
    wypelnijPola.push(() => {
      suwak.value = szkic.radius;
      opisz();
    });
    return pole('Corners', suwak, ile);
  }

  /** Nazwy zakladek. Podpowiedzi w polach to nazwy z menu tej strony, a nie druga lista. */
  function zbudujPoleNazwy(klucz) {
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = silnikMotywow.MAKS_ETYKIETA;
    input.autocomplete = 'off';
    const zwykla = motyw.nazwaZakladki(klucz);
    input.placeholder = zwykla;
    input.setAttribute('aria-label', `Name for ${zwykla}`);
    input.addEventListener('input', () => {
      const { [klucz]: _stara, ...labels } = szkic.labels;
      const nazwa = input.value.trim();
      if (nazwa) labels[klucz] = nazwa;
      zmienSzkic({ labels });
    });
    wypelnijPola.push(() => {
      input.value = szkic.labels[klucz] || '';
    });
    return pole(zwykla, input);
  }

  $('kolory-motywu').append(...POLA_KOLORU.map(zbudujPoleKoloru));
  $('wybory-motywu').append(
    zbudujPoleWyboru(POLA_WYBORU[0]),
    zbudujPolePromienia(),
    ...POLA_WYBORU.slice(1).map(zbudujPoleWyboru)
  );
  $('nazwy-zakladek').append(...silnikMotywow.ZAKLADKI.map(zbudujPoleNazwy));
  $('nazwa-motywu').maxLength = silnikMotywow.MAKS_NAZWA;
  $('nazwa-motywu').addEventListener('input', () => zmienSzkic({ name: $('nazwa-motywu').value }));
  wypelnijPola.push(() => {
    $('nazwa-motywu').value = szkic.name;
  });

  /** Jedyna droga zmiany szkicu: nowy obiekt, podglad na calej stronie i uwagi silnika. */
  function zmienSzkic(zmiana) {
    szkic = { ...szkic, ...zmiana };
    motyw.podejrzyj(szkic);
    opiszUwagi();
  }

  /** Co silnik poprawil. Bez tego "wybralem zolty, a linki sa brazowe" wyglada na blad. */
  function opiszUwagi() {
    const { uwagi, jasny } = silnikMotywow.zmienneCss(szkic);
    const poprawione = new Set(uwagi.map((u) => u.co));
    const zdania = [];
    if (poprawione.has('background')) {
      zdania.push(`This background is too grey for text, so the app uses a ${jasny ? 'lighter' : 'darker'} one.`);
    }
    if (poprawione.has('accent')) {
      zdania.push(`Links use a ${jasny ? 'darker' : 'lighter'} shade of the accent. Buttons keep your colour.`);
    }
    if ([...poprawione].some((co) => co.startsWith('tokens.'))) {
      zdania.push('Some colours from the theme text were hard to read, so the app adjusted them.');
    }
    const opis = zdania.join(' ') || 'All text is readable with these colours.';
    if ($('uwagi-motywu').textContent !== opis) $('uwagi-motywu').textContent = opis;
  }

  function pokazWidok(edycja) {
    $('widok-edycji').hidden = !edycja;
    $('widok-wyboru').hidden = edycja;
  }

  function otworzEdytor(m) {
    szkic = m;
    motyw.podejrzyj(szkic);
    for (const wypelnij of wypelnijPola) wypelnij();
    opiszUwagi();
    pokazWidok(true);
  }

  /** Konczy edycje i wraca do wyboru. Motyw na ekranie ustawia wolajacy. */
  function zamknijEdytor() {
    szkic = null;
    pokazWidok(false);
  }

  /** Fokus na naglowek, nie na pierwsze pole: na telefonie pole otworzyloby klawiature. */
  function pokazPoczatekEdytora() {
    $('tytul-edytora').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  $('zmien-motyw').addEventListener('click', () => {
    const m = motyw.biezacy();
    const wlasny = jestWlasny(m);
    otworzEdytor({
      ...m,
      klasyczny: false,
      id: wlasny ? m.id : noweId(),
      name: wlasny ? m.name : `My ${m.name}`.slice(0, silnikMotywow.MAKS_NAZWA).trim(),
    });
    pokazPoczatekEdytora();
  });

  /** Kolejne losowania podmieniaja ten sam szkic; zapisany motyw nigdy nie jest nadpisywany losem. */
  function wylosuj() {
    const nowy = !szkic || motyw.znajdz(szkic.id);
    otworzEdytor({ id: nowy ? noweId() : szkic.id, klasyczny: false, ...silnikMotywow.losowy() });
  }
  $('wylosuj-motyw').addEventListener('click', () => {
    wylosuj();
    pokazPoczatekEdytora();
  });
  $('losuj-dalej').addEventListener('click', wylosuj);

  $('odrzuc-motyw').addEventListener('click', () => {
    zamknijEdytor();
    motyw.podejrzyj(null);
    $('zmien-motyw').focus();
  });

  $('zapisz-motyw').addEventListener('click', () => {
    // Ta sama kontrola co przy wklejaniu: pusta nazwa i spacje na koncach nie wejda do zapisu.
    const { motyw: sprawdzony } = silnikMotywow.wczytaj({ ...szkic, name: szkic.name.trim() || 'My theme' });
    const gotowy = { id: szkic.id, klasyczny: false, ...sprawdzony };
    const poprzedni = szkic;
    zamknijEdytor();
    if (!dodaj(gotowy)) {
      otworzEdytor(poprzedni);
      return;
    }
    $('zmien-motyw').focus({ preventScroll: true });
    window.scrollTo(0, 0);
    okna.komunikat(`“${gotowy.name}” saved`, 'ok');
  });

  /** Zapisuje wlasny motyw i od razu go wybiera. false = lista pelna, nic sie nie zmienilo. */
  function dodaj(m) {
    if (!motyw.zapiszWlasny(m)) {
      okna.komunikat(`You already have ${motyw.MAKS_WLASNYCH} themes. Delete one first.`, 'blad');
      return false;
    }
    wybierz(m);
    return true;
  }

  // ==========================================================================
  // Szkic przy wyjsciu ze strony i start
  // ==========================================================================

  /*
    Dolny pasek jest pod palcem, wiec przypadkowe wyjscie w trakcie edycji jest latwe.
    Szkic czeka wtedy w sessionStorage i edytor otwiera sie z nim po powrocie.
  */
  const KLUCZ_SZKICU = 'gamify-life:szkic-motywu';

  window.addEventListener('pagehide', () => {
    try {
      if (szkic) sessionStorage.setItem(KLUCZ_SZKICU, JSON.stringify({ id: szkic.id, opis: silnikMotywow.opisz(szkic) }));
      else sessionStorage.removeItem(KLUCZ_SZKICU);
    } catch {
      /* bez pamieci przegladarki szkic po prostu przepada */
    }
  });

  /** Szkic odlozony przy wyjsciu ze strony. Pusta nazwa nie moze go skreslic. */
  function odlozonySzkic() {
    try {
      const zapis = JSON.parse(sessionStorage.getItem(KLUCZ_SZKICU));
      const { motyw: m } = silnikMotywow.wczytaj({ ...zapis.opis, name: zapis.opis.name || 'My theme' });
      return m && typeof zapis.id === 'string' ? { id: zapis.id, klasyczny: false, ...m } : null;
    } catch {
      return null;
    }
  }

  motyw.naZmiane(odswiezWybor);
  const odlozony = odlozonySzkic();
  odswiezWybor();
  if (odlozony) otworzEdytor(odlozony);
})();
