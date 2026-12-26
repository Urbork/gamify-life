/*
  Silnik motywow: z kilku decyzji czlowieka liczy komplet kolorow i ksztaltow.

  CZYSTY modul - bez DOM-u, sieci i localStorage, wiec smoke test laduje go tak
  samo jak przegladarka. Wybor i zapis motywu sa w motyw.js, ekran z edytorem
  w wyglad.js.

  POMYSL
  Motyw to dwa kolory (tlo i akcent) i kilka wyborow z listy, a nie 40 kolorow
  dobieranych recznie. Reszte palety liczymy i przy KAZDYM kolorze napisu
  sprawdzamy kontrast ze wszystkimi tlami, na ktorych ten napis staje. Dzieki temu
  nie da sie zrobic motywu, w ktorym czegos nie widac - takze wklejajac cudzy.

  BEZPIECZENSTWO
  Motyw to dane, nie CSS. Kolor przechodzi przez jeden wzorzec (#rrggbb), liczba ma
  granice, reszta to wybor z listy. Zaden tekst z motywu nie trafia do stylow.

  NOWA ZMIENNA W style.css
  Kolor uzyty w style.css musi miec wartosc w palecie jasnej, ciemnej I tutaj
  (zbudujPalete) - inaczej motyw mieszalby kolory z dwoch zrodel. Pilnuje smoke test.
*/
const silnikMotywow = (() => {
  'use strict';

  // ==========================================================================
  // Kolor: sRGB <-> OKLCH
  // ==========================================================================

  /*
    OKLCH, bo tam "jasnosc" zgadza sie z okiem: ta sama roznica L wyglada tak samo
    przy niebieskim i przy zoltym. W HSL zolty i niebieski o tym samym L roznia sie
    jasnoscia kilkukrotnie i kazda regula ponizej wymagalaby wyjatkow.
  */
  const WZOR_HEX = /^#[0-9a-f]{6}$/i;

  const hexNaRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  const rgbNaHex = (rgb) =>
    '#' +
    rgb
      .map((k) => Math.round(Math.min(1, Math.max(0, k)) * 255).toString(16).padStart(2, '0'))
      .join('');

  const liniowo = (k) => (k <= 0.04045 ? k / 12.92 : ((k + 0.055) / 1.055) ** 2.4);
  const gamma = (k) => (k <= 0.0031308 ? 12.92 * k : 1.055 * Math.max(0, k) ** (1 / 2.4) - 0.055);

  function hexNaOklch(hex) {
    const [r, g, b] = hexNaRgb(hex).map(liniowo);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const c = Math.hypot(A, B);
    // Szarosc nie ma odcienia; bez tego szum zaokraglen dawalby przypadkowy kat.
    if (c < 0.002) return { l: L, c: 0, h: 0 };
    return { l: L, c, h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
  }

  function oklchNaRgb({ l, c, h }) {
    const a = c * Math.cos((h * Math.PI) / 180);
    const b = c * Math.sin((h * Math.PI) / 180);
    const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
      -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
      -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
    ].map(gamma);
  }

  const wGamie = (rgb) => rgb.every((k) => k >= -0.0005 && k <= 1.0005);

  /** Kolor spoza sRGB traci nasycenie, nie odcien ani jasnosc. */
  function oklchNaHex(kolor) {
    const l = Math.min(1, Math.max(0, kolor.l));
    let rgb = oklchNaRgb({ ...kolor, l });
    if (!wGamie(rgb)) {
      let malo = 0;
      let duzo = kolor.c;
      for (let i = 0; i < 18; i++) {
        const srodek = (malo + duzo) / 2;
        if (wGamie(oklchNaRgb({ ...kolor, l, c: srodek }))) malo = srodek;
        else duzo = srodek;
      }
      rgb = oklchNaRgb({ ...kolor, l, c: malo });
    }
    return rgbNaHex(rgb);
  }

  // ==========================================================================
  // Kontrast (WCAG 2)
  // ==========================================================================

  function luminancja(hex) {
    const [r, g, b] = hexNaRgb(hex).map(liniowo);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  const stosunek = (x, y) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  const kontrast = (a, b) => stosunek(luminancja(a), luminancja(b));
  const najgorszy = (hex, tla) => Math.min(...tla.map((t) => kontrast(hex, t)));

  /**
   * Najblizszy kolor o tym samym odcieniu, ktory na KAZDYM z tel ma kontrast >= prog.
   * Szukamy tylko w strone od tla (ciemniej na jasnym, jasniej na ciemnym) i sprawdzamy
   * gotowy #rrggbb: 4,502 przed zaokragleniem potrafi po nim spasc do 4,497.
   */
  function dobierz(kolor, tla, prog, jasny) {
    const jasnosciTel = tla.map(luminancja);
    const krok = jasny ? -0.004 : 0.004;
    for (let l = kolor.l; l >= 0 && l <= 1; l += krok) {
      const hex = oklchNaHex({ ...kolor, l });
      const y = luminancja(hex);
      if (jasnosciTel.every((t) => stosunek(y, t) >= prog)) return hex;
    }
    return jasny ? '#000000' : '#ffffff';
  }

  /** Bialy albo czarny napis na wypelnieniu. Lepszy z nich ma zawsze >= 4,58:1. */
  const napisNa = (hex) =>
    kontrast('#ffffff', hex) >= kontrast('#000000', hex) ? '#ffffff' : '#000000';

  // ==========================================================================
  // Opis motywu: co wolno i w jakich granicach
  // ==========================================================================

  /*
    Tylko kroje, ktore juz sa w systemie - zadnych pobieranych plikow. "rounded"
    ma iPhone i Mac; na Windowsie zostaje zwykly kroj systemowy.
  */
  const CZCIONKI = {
    system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    rounded: 'ui-rounded, "SF Pro Rounded", Nunito, "Varela Round", system-ui, "Segoe UI", sans-serif',
    serif: 'ui-serif, "New York", "Iowan Old Style", Georgia, "Times New Roman", serif',
    mono: 'ui-monospace, "SF Mono", "Cascadia Code", Consolas, "DejaVu Sans Mono", monospace',
  };

  const WYBORY = {
    font: Object.keys(CZCIONKI),
    headings: Object.keys(CZCIONKI),
    border: ['none', 'thin', 'thick'],
    shadow: ['none', 'soft', 'hard'],
    pattern: ['none', 'dots', 'grid', 'lines'],
    icons: ['line', 'emoji'],
  };

  /*
    Zapis motywu pomija pola rowne wartosciom domyslnym, wiec zmiana tej listy
    zmienilaby wyglad motywow, ktore ktos juz zapisal albo komus wyslal.
  */
  const DOMYSLNE = {
    font: 'system',
    headings: 'system',
    border: 'none',
    shadow: 'soft',
    pattern: 'none',
    icons: 'line',
    radius: 14,
  };

  /** Zakladki, ktorym motyw moze zmienic nazwe - te same klucze co data-zakladka w menu. */
  const ZAKLADKI = ['today', 'tasks', 'journal', 'stats', 'projects', 'character'];
  const MAKS_ETYKIETA = 11; // dluzsze niz kolumna dolnego paska konczy wielokropek (style.css)
  const MAKS_NAZWA = 24;
  const MAKS_PROMIEN = 24;

  /** Kolory, ktore mozna podac recznie: nazwa w motywie -> zmienna CSS. */
  const NADPISYWALNE = {
    card: 'karta',
    text: 'tekst',
    muted: 'tekst-slaby',
    border: 'ramka',
    good: 'ok',
    warning: 'uwaga',
    danger: 'alarm',
  };

  // ==========================================================================
  // Paleta
  // ==========================================================================

  /*
    Granice jasnosci tla. Srodek skali odpada: na szarym 50% ani bialy, ani czarny
    tekst nie ma zapasu na slabszy odcien, zebre i podswietlenie wiersza naraz.
  */
  const TLO_JASNE_OD = 0.86;
  const TLO_CIEMNE_DO = 0.36;

  /** Jasny motyw ma ciemne napisy i nadaje sie na dzien. Prog to srodek skali dla oka. */
  const jestJasny = (motyw) => hexNaOklch(motyw.background).l >= 0.62;

  /** Odcienie stale, zeby "zle" nie bylo w jednym motywie czerwone, a w innym zielone. */
  const ODCIEN = { ok: 150, alarm: 20, uwaga: 75, info: 100 };

  /** Kategorie slow w dzienniku: odcien i nasycenie. "neutralne" bierze odcien tla. */
  const SLOWA = {
    dobre: [150, 0.045],
    produktywnosc: [262, 0.045],
    trudne: [20, 0.045],
    zmeczenie: [75, 0.045],
    neutralne: [null, 0.012],
  };

  /*
    CO NA CZYM STOI. Napis w wierszu tabeli bywa na zebrze, pod kursorem, w trakcie
    edycji i na czerwonym tle nieudanego zapisu - kolor musi byc czytelny wszedzie.
  */
  const TLA_STRONY = ['tlo', 'wzor', 'karta'];
  const TLA_WIERSZA = ['tlo-zebry', 'tlo-hover', 'edycja-tlo', 'blad-tlo', 'zapis-tlo', 'uwaga-tlo'];
  const TLA_NAGLOWKA = ['tlo-naglowka', 'tlo-naglowka-hover', 'tlo-wybrane'];
  const TLA_NAPISU = [...TLA_STRONY, ...TLA_WIERSZA, ...TLA_NAGLOWKA, 'tlo-kontrolki'];
  const TLA_STANU = [...TLA_STRONY, 'tlo-zebry', 'tlo-hover', 'edycja-tlo'];

  /** Karta moze miec dowolny odcien, ale musi lezec po tej samej stronie skali co tlo. */
  function kartaZPliku(hex, jasny, uwagi) {
    const k = hexNaOklch(hex);
    const l = jasny ? Math.max(k.l, TLO_JASNE_OD) : Math.min(k.l, 0.4);
    const c = Math.min(k.c, 0.09);
    if (Math.abs(l - k.l) <= 0.002 && c === k.c) return hex;
    uwagi.push({ co: 'tokens.card', opis: jasny ? 'lightened' : 'darkened' });
    return oklchNaHex({ l, c, h: k.h });
  }

  /**
   * @returns {{jasny: boolean, kolory: Object, uwagi: Array}} kolory pod nazwami zmiennych
   *   CSS (bez --) plus 'wzor' (kolor wzoru tla, uzywany tylko tutaj); uwagi mowia,
   *   co silnik poprawil, zeby edytor mogl to powiedziec czlowiekowi
   */
  function zbudujPalete(motyw) {
    const uwagi = [];
    const wybrane = hexNaOklch(motyw.background);
    const jasny = jestJasny(motyw);
    const tloL = jasny ? Math.max(wybrane.l, TLO_JASNE_OD) : Math.min(wybrane.l, TLO_CIEMNE_DO);
    if (Math.abs(tloL - wybrane.l) > 0.002) {
      uwagi.push({ co: 'background', opis: jasny ? 'lightened' : 'darkened' });
    }

    const odcien = wybrane.h;
    const nasycenie = Math.min(wybrane.c, 0.09);
    const akc = hexNaOklch(motyw.accent);
    const odcienAkcentu = akc.c ? akc.h : odcien;
    const z = jasny ? 1 : -1; // "w strone srodka skali" to ciemniej na jasnym i jasniej na ciemnym
    const p = {};

    // --- powierzchnie ---
    p.tlo = oklchNaHex({ l: tloL, c: nasycenie, h: odcien });
    p.wzor = oklchNaHex({ l: tloL - 0.035 * z, c: nasycenie, h: odcien });
    p.karta = motyw.tokens.card
      ? kartaZPliku(motyw.tokens.card, jasny, uwagi)
      : oklchNaHex({ l: jasny ? Math.min(1, tloL + 0.03) : tloL + 0.045, c: nasycenie, h: odcien });

    const kartaL = hexNaOklch(p.karta).l;
    const odKarty = (d, c = nasycenie, h = odcien) => oklchNaHex({ l: kartaL - d * z, c, h });
    const zAkcentem = (d, udzial, maks) =>
      odKarty(d, Math.min(maks, Math.max(akc.c * udzial, nasycenie)), odcienAkcentu);

    p['tlo-zebry'] = odKarty(0.018);
    p['tlo-kontrolki'] = odKarty(0.03);
    p['tlo-naglowka'] = odKarty(0.045);
    p['tlo-naglowka-hover'] = odKarty(0.075);
    p['tlo-toru'] = odKarty(0.075);
    p['tlo-wybrane'] = odKarty(0.1);
    p['tlo-hover'] = zAkcentem(0.05, 0.25, 0.035);
    p['edycja-tlo'] = zAkcentem(0.035, 0.2, 0.03);
    p['zapis-tlo'] = odKarty(0.055, 0.04, ODCIEN.ok);
    p['blad-tlo'] = odKarty(0.055, 0.04, ODCIEN.alarm);
    p['uwaga-tlo'] = odKarty(0.055, 0.04, 85);
    p['info-tlo'] = odKarty(0.055, 0.04, ODCIEN.info);
    p['info-ramka'] = odKarty(0.2, 0.08, ODCIEN.info);

    // --- napisy ---
    const tla = (nazwy) => nazwy.map((n) => p[n]);
    /*
      Kolor podany recznie zostaje bez zmian, jesli go widac. Jesli nie - bierzemy
      najblizszy czytelny odcien i mowimy o tym w uwagach. "tokens" nie jest furtka.
    */
    const zPliku = (nazwa, naTlach) => {
      const podany = motyw.tokens[nazwa];
      if (!podany) return null;
      if (najgorszy(podany, naTlach) >= 4.5) return podany;
      uwagi.push({ co: `tokens.${nazwa}`, opis: jasny ? 'darkened' : 'lightened' });
      return dobierz(hexNaOklch(podany), naTlach, 4.55, jasny);
    };

    const podNapis = tla(TLA_NAPISU);
    p.tekst =
      zPliku('text', podNapis) ||
      dobierz({ l: jasny ? 0.26 : 0.93, c: Math.min(0.03, nasycenie * 0.6), h: odcien }, podNapis, 7, jasny);
    p['tekst-slaby'] =
      zPliku('muted', podNapis) ||
      dobierz({ l: jasny ? 0.52 : 0.72, c: Math.min(0.035, nasycenie), h: odcien }, podNapis, 4.55, jasny);

    /** Kolor stanu (zrobione, uwaga, blad) na wlasnym tle i w kazdym wierszu tabeli. */
    const stan = (token, nazwa, c, wlasneTlo) => {
      const naTlach = tla([...TLA_STANU, wlasneTlo]);
      return (
        zPliku(token, naTlach) ||
        dobierz({ l: jasny ? 0.52 : 0.78, c, h: ODCIEN[nazwa] }, naTlach, 4.55, jasny)
      );
    };
    p.ok = stan('good', 'ok', 0.13, 'zapis-tlo');
    p.alarm = stan('danger', 'alarm', 0.18, 'blad-tlo');
    p.uwaga = stan('warning', 'uwaga', 0.12, 'uwaga-tlo');

    // --- obramowania: siatka jest tlem, kontrolka musi mowic "to sie klika" (3:1) ---
    p.ramka = motyw.tokens.border || odKarty(0.13);
    // Grube obrysy kart przy bladych polach wygladalyby na niedokonczone, a w "High
    // contrast" przeczylyby nazwie - tam pole dostaje kolor slabego napisu (>= 4,5:1).
    p['ramka-kontrolki'] =
      motyw.border === 'thick'
        ? p['tekst-slaby']
        : dobierz(
            { l: kartaL - 0.3 * z, c: nasycenie, h: odcien },
            tla(['tlo', 'wzor', 'karta', 'tlo-kontrolki']),
            3.05,
            jasny
          );
    p.cien = jasny ? 'rgba(20, 24, 40, 0.16)' : 'rgba(0, 0, 0, 0.55)';

    // --- akcent w trzech rolach: wypelnienie (dokladnie wybrany kolor), napis, ksztalt ---
    p['akcent-wypelnienie'] = motyw.accent;
    p['na-akcencie'] = napisNa(motyw.accent);
    p.akcent = dobierz(akc, tla([...TLA_STRONY, 'tlo-naglowka', 'tlo-kontrolki']), 4.55, jasny);
    p['akcent-ksztalt'] = dobierz(akc, tla(['tlo', 'karta', 'tlo-toru', 'tlo-wybrane']), 3.05, jasny);
    if (p.akcent !== p['akcent-wypelnienie']) {
      uwagi.push({ co: 'accent', opis: jasny ? 'darkened' : 'lightened' });
    }

    // --- plakietki slow: kazda kategoria ma wlasne tlo i napis ---
    for (const [nazwa, [h, c]] of Object.entries(SLOWA)) {
      const barwa = h === null ? { c: Math.min(c, nasycenie), h: odcien } : { c, h };
      const tlo = odKarty(0.06, barwa.c, barwa.h);
      p[`slowo-${nazwa}-tlo`] = tlo;
      p[`slowo-${nazwa}-tekst`] = dobierz(
        { l: jasny ? 0.45 : 0.82, c: barwa.c * 2.4, h: barwa.h },
        [tlo],
        4.55,
        jasny
      );
    }

    return { jasny, kolory: p, uwagi };
  }

  /*
    Pary, ktore MUSZA byc czytelne: [co, na czym, prog]. Jedna lista dla edytora
    i dla smoke testu. 4,5:1 to napis (WCAG 1.4.3), 3:1 to ksztalt (1.4.11).
  */
  const PARY = [
    ...TLA_NAPISU.map((t) => ['tekst', t, 4.5]),
    ['tekst', 'info-tlo', 4.5],
    ...TLA_NAPISU.map((t) => ['tekst-slaby', t, 4.5]),
    ...[...TLA_STRONY, 'tlo-naglowka', 'tlo-kontrolki'].map((t) => ['akcent', t, 4.5]),
    ['na-akcencie', 'akcent-wypelnienie', 4.5],
    ...[['ok', 'zapis-tlo'], ['alarm', 'blad-tlo'], ['uwaga', 'uwaga-tlo']].flatMap(([stan, tlo]) =>
      [...TLA_STANU, tlo].map((t) => [stan, t, 4.5])
    ),
    ...Object.keys(SLOWA).map((k) => [`slowo-${k}-tekst`, `slowo-${k}-tlo`, 4.5]),
    ...['tlo', 'karta', 'tlo-kontrolki'].map((t) => ['ramka-kontrolki', t, 3]),
    ...['tlo', 'karta', 'tlo-toru', 'tlo-wybrane'].map((t) => ['akcent-ksztalt', t, 3]),
  ];

  /** Zwraca pary ponizej progu. Pusta lista = wszystko czytelne. */
  function zaSlabe(kolory) {
    return PARY.map(([a, b, prog]) => ({ a, b, prog, wynik: kontrast(kolory[a], kolory[b]) })).filter(
      (w) => w.wynik < w.prog
    );
  }

  // ==========================================================================
  // Motyw -> zmienne CSS
  // ==========================================================================

  /*
    KSZTALT. W style.css te zmienne maja wartosc zapasowa wpisana w regule, np.
    var(--promien-karty, 14px): bez motywu obowiazuje liczba z reguly, wiec klasyczny
    wyglad nie zalezy od niczego, co jest tutaj.
  */
  const NAZWY_KSZTALTU = [
    'czcionka',
    'czcionka-naglowkow',
    'promien-karty',
    'promien-pola',
    'promien-drobny',
    'promien-pigulki',
    'obrys-karty',
    'obrys-warstwy',
    'cien-karty',
    'cien-warstwy',
    'wzor-tla',
    'wzor-rozmiar',
  ];

  // Cien "zaden" musi byc poprawnym cieniem, bo stoi w liscie obok znacznikow wierszy.
  const BEZ_CIENIA = '0 0 transparent';

  // Motyw to obiekt, ktorego nikt nie zmienia (edytor tworzy nowy przy kazdej zmianie),
  // wiec raz policzony wynik sluzy stronie, kafelkowi i opisowi w edytorze.
  const policzone = new WeakMap();

  function zmienneCss(motyw) {
    if (!policzone.has(motyw)) policzone.set(motyw, policzZmienne(motyw));
    return policzone.get(motyw);
  }

  /** Wszystko, co trafia do stylow, powstaje TUTAJ, z list i liczb. */
  function policzZmienne(motyw) {
    const { jasny, kolory, uwagi } = zbudujPalete(motyw);
    const { wzor, ...paleta } = kolory;
    const r = motyw.radius;

    // Karta w kolorze tla, bez obrysu i bez cienia, bylaby niewidoczna.
    const zlewaSie = kontrast(paleta.karta, paleta.tlo) < 1.03;
    const obrys = motyw.border === 'none' && motyw.shadow === 'none' && zlewaSie ? 'thin' : motyw.border;
    const cienka = `1px solid ${paleta.ramka}`;
    const gruba = `2px solid ${paleta.tekst}`;

    const cienie = {
      none: [BEZ_CIENIA, BEZ_CIENIA],
      soft: jasny
        ? ['0 1px 2px rgba(20, 24, 40, 0.06), 0 4px 14px rgba(20, 24, 40, 0.05)', `0 8px 28px ${paleta.cien}`]
        : ['0 1px 2px rgba(0, 0, 0, 0.35)', `0 8px 28px ${paleta.cien}`],
      hard: [`4px 4px 0 ${paleta.tekst}`, `4px 4px 0 ${paleta.tekst}`],
    }[motyw.shadow];

    const [wzorTla, wzorRozmiar] = {
      none: ['none', 'auto'],
      dots: [`radial-gradient(${wzor} 1.2px, transparent 1.3px)`, '16px 16px'],
      grid: [
        `linear-gradient(${wzor} 1px, transparent 1px), linear-gradient(90deg, ${wzor} 1px, transparent 1px)`,
        '24px 24px',
      ],
      lines: [`linear-gradient(${wzor} 1px, transparent 1px)`, '100% 4px'],
    }[motyw.pattern];

    return {
      jasny,
      uwagi,
      kolory,
      zmienne: {
        ...paleta,
        czcionka: CZCIONKI[motyw.font],
        'czcionka-naglowkow': CZCIONKI[motyw.headings],
        'promien-karty': `${r}px`,
        'promien-pola': `${Math.round(r * 0.6)}px`,
        'promien-drobny': `${Math.round(r * 0.45)}px`,
        // Od 10 px w gore plakietka jest pigulka; przy ostrych rogach zostaje ostra.
        'promien-pigulki': r >= 10 ? '999px' : `${Math.round(r * 0.6)}px`,
        'obrys-karty': { none: '1px solid transparent', thin: cienka, thick: gruba }[obrys],
        // Okno i menu leza NA tresci - bez obrysu zlewalyby sie z karta pod spodem.
        'obrys-warstwy': obrys === 'thick' ? gruba : cienka,
        'cien-karty': cienie[0],
        'cien-warstwy': cienie[1],
        'wzor-tla': wzorTla,
        'wzor-rozmiar': wzorRozmiar,
      },
    };
  }

  // ==========================================================================
  // Wczytanie i zapis
  // ==========================================================================

  const ma = (obiekt, klucz) => Object.prototype.hasOwnProperty.call(obiekt, klucz);
  const jestObiektem = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
  const jestKolorem = (x) => typeof x === 'string' && WZOR_HEX.test(x);

  /**
   * Sprawdza motyw z tekstu albo z obiektu i uzupelnia brakujace pola. Ta sama droga
   * dla wklejonego tekstu i dla zapisu z przegladarki.
   * @returns {{motyw?: Object, bledy?: string[], pominiete: string[]}} motyw ALBO bledy;
   *   nieznane pola nie sa bledem, ale sa wymienione z nazwy
   */
  function wczytaj(dane) {
    let surowe = dane;
    if (typeof dane === 'string') {
      // Tekst skopiowany z czatu bywa w bloku ``` - zdejmujemy go zamiast zglaszac blad.
      const czysty = dane.trim().replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '');
      try {
        surowe = JSON.parse(czysty);
      } catch {
        return { bledy: ['This is not valid JSON. Copy the whole text, from { to }.'], pominiete: [] };
      }
    }
    if (!jestObiektem(surowe)) return { bledy: ['A theme is one { … } object.'], pominiete: [] };

    const bledy = [];
    const pominiete = [];
    const motyw = { ...DOMYSLNE, tokens: {}, labels: {} };

    motyw.name =
      typeof surowe.name === 'string' ? surowe.name.replace(/\s+/g, ' ').trim().slice(0, MAKS_NAZWA).trim() : '';
    if (!motyw.name) bledy.push('“name” is missing.');

    for (const pole of ['background', 'accent']) {
      if (jestKolorem(surowe[pole])) motyw[pole] = surowe[pole].toLowerCase();
      else bledy.push(`“${pole}” must be a colour like #2f6fd0.`);
    }

    for (const [pole, lista] of Object.entries(WYBORY)) {
      if (!ma(surowe, pole)) continue;
      if (lista.includes(surowe[pole])) motyw[pole] = surowe[pole];
      else bledy.push(`“${pole}” can be: ${lista.join(', ')}.`);
    }
    if (!ma(surowe, 'headings')) motyw.headings = motyw.font;

    if (ma(surowe, 'radius')) {
      if (Number.isFinite(surowe.radius)) {
        motyw.radius = Math.round(Math.min(MAKS_PROMIEN, Math.max(0, surowe.radius)));
      } else {
        bledy.push(`“radius” must be a number from 0 to ${MAKS_PROMIEN}.`);
      }
    }

    const grupy = {
      tokens: {
        klucze: Object.keys(NADPISYWALNE),
        dobra: jestKolorem,
        popraw: (w) => w.toLowerCase(),
        opis: 'a colour like #2f6fd0',
      },
      labels: {
        klucze: ZAKLADKI,
        dobra: (w) => typeof w === 'string' && w.trim().length > 0 && w.trim().length <= MAKS_ETYKIETA,
        popraw: (w) => w.trim(),
        opis: `1 to ${MAKS_ETYKIETA} characters`,
      },
    };
    for (const [grupa, { klucze, dobra, popraw, opis }] of Object.entries(grupy)) {
      if (!ma(surowe, grupa)) continue;
      if (!jestObiektem(surowe[grupa])) {
        bledy.push(`“${grupa}” must be an object.`);
        continue;
      }
      for (const [klucz, wartosc] of Object.entries(surowe[grupa])) {
        if (!klucze.includes(klucz)) pominiete.push(`${grupa}.${klucz}`);
        else if (!dobra(wartosc)) bledy.push(`“${grupa}.${klucz}” must be ${opis}.`);
        else motyw[grupa][klucz] = popraw(wartosc);
      }
    }

    const znane = ['name', 'background', 'accent', 'radius', 'tokens', 'labels', ...Object.keys(WYBORY)];
    pominiete.push(...Object.keys(surowe).filter((k) => !znane.includes(k)));

    return bledy.length ? { bledy, pominiete } : { motyw, pominiete };
  }

  /** Najkrotszy opis: tylko to, co rozni sie od wartosci domyslnych. */
  function opisz(motyw) {
    const wynik = { name: motyw.name, background: motyw.background, accent: motyw.accent };
    for (const k of ['font', 'headings', 'radius', 'border', 'shadow', 'pattern', 'icons']) {
      const domyslna = k === 'headings' ? motyw.font : DOMYSLNE[k];
      if (motyw[k] !== domyslna) wynik[k] = motyw[k];
    }
    for (const k of ['labels', 'tokens']) {
      if (Object.keys(motyw[k]).length > 0) wynik[k] = { ...motyw[k] };
    }
    return wynik;
  }

  const zapisz = (motyw) => JSON.stringify(opisz(motyw), null, 2);

  // ==========================================================================
  // Motywy wbudowane
  // ==========================================================================

  /*
    Dwa klasyczne to wyglad sprzed motywow. Ich kolory i ksztalty stoja w style.css
    (paleta jasna i ciemna), silnik nic dla nich nie liczy - opis ponizej sluzy tylko
    jako punkt wyjscia do wlasnej kopii. Id to zarazem wartosc atrybutu data-motyw.
  */
  const KLASYCZNE = [
    { id: 'jasny', name: 'Classic light', background: '#ffffff', accent: '#2f6fd0' },
    { id: 'ciemny', name: 'Classic dark', background: '#1c1c1e', accent: '#6ea8fe' },
  ].map(({ id, ...opis }) => ({
    id,
    klasyczny: true,
    ...wczytaj({ ...opis, radius: 12, border: 'thin', shadow: 'none', icons: 'emoji' }).motyw,
  }));

  // Kazdy z pozostalych to ten sam zapis, ktory mozna wkleic na stronie Appearance.
  const GOTOWE = [
    { id: 'daylight', name: 'Daylight', background: '#f2f4f8', accent: '#2f6fd0' },
    { id: 'midnight', name: 'Midnight', background: '#13161d', accent: '#7fb0ff' },
    {
      id: 'quest-log',
      name: 'Quest log',
      background: '#efe6d2',
      accent: '#7c2d35',
      font: 'serif',
      radius: 3,
      border: 'thin',
      shadow: 'none',
      labels: { tasks: 'Quests', journal: 'Chronicle', stats: 'Records', projects: 'Campaigns', character: 'Hero' },
    },
    {
      id: 'terminal',
      name: 'Terminal',
      background: '#17130d',
      accent: '#ffb347',
      font: 'mono',
      radius: 0,
      border: 'thin',
      shadow: 'none',
      pattern: 'lines',
    },
    { id: 'pine', name: 'Pine', background: '#12211c', accent: '#e8c46a', font: 'rounded', radius: 18 },
    {
      id: 'arcade',
      name: 'Arcade',
      background: '#e9e4ff',
      accent: '#e0357a',
      font: 'mono',
      radius: 0,
      border: 'thick',
      shadow: 'hard',
      pattern: 'grid',
      icons: 'emoji',
      labels: { today: 'Start', tasks: 'Missions', projects: 'Worlds', stats: 'Scores', character: 'Player 1' },
    },
    { id: 'sorbet', name: 'Sorbet', background: '#fdf0ef', accent: '#0f8b8d', font: 'rounded', radius: 22 },
    {
      id: 'high-contrast',
      name: 'High contrast',
      background: '#ffffff',
      accent: '#0033cc',
      radius: 6,
      border: 'thick',
      shadow: 'none',
      tokens: { text: '#000000', muted: '#3a3a3a' },
    },
  ].map(({ id, ...opis }) => ({ id, klasyczny: false, ...wczytaj(opis).motyw }));

  const WBUDOWANE = [...KLASYCZNE, ...GOTOWE];

  /**
   * Losowy motyw. Akcent stoi w znanym ukladzie wobec tla (obok, trojkat, naprzeciw),
   * a czytelnosc i tak liczy zbudujPalete() - dlatego kazdego losu da sie uzywac.
   */
  function losowy(los = Math.random) {
    const od = (a, b) => a + los() * (b - a);
    const wez = (lista) => lista[Math.floor(los() * lista.length)];
    const jasny = los() < 0.55;
    const h = od(0, 360);
    return wczytaj({
      name: 'Surprise',
      background: oklchNaHex({ l: jasny ? od(0.91, 0.98) : od(0.17, 0.26), c: od(0.004, 0.036), h }),
      accent: oklchNaHex({
        l: jasny ? od(0.45, 0.62) : od(0.72, 0.86),
        c: od(0.11, 0.2),
        h: (h + wez([0, 30, 120, 150, 180, 210, 240, 330])) % 360,
      }),
      font: wez(WYBORY.font),
      radius: wez([0, 3, 8, 14, 20, 24]),
      border: wez(WYBORY.border),
      shadow: wez(WYBORY.shadow),
      pattern: wez(['none', 'none', 'none', 'dots', 'grid', 'lines']),
      icons: wez(['line', 'line', 'emoji']),
    }).motyw;
  }

  /** Gotowa prosba do asystenta AI: opis formatu, zeby odpowiedz dalo sie wkleic. */
  const PROSBA = `Write a theme for my app as JSON. Reply with the JSON only.
Required: "name" (up to ${MAKS_NAZWA} characters), "background" and "accent" (colours like #2f6fd0).
The background must be clearly light or clearly dark. The app works out all other colours and fixes the contrast.
Optional:
"font" and "headings": ${WYBORY.font.join(' | ')}
"radius": 0 to ${MAKS_PROMIEN}
"border": ${WYBORY.border.join(' | ')}
"shadow": ${WYBORY.shadow.join(' | ')}
"pattern": ${WYBORY.pattern.join(' | ')}
"icons": ${WYBORY.icons.join(' | ')}
"labels": { ${ZAKLADKI.map((e) => `"${e}"`).join(', ')} } to rename the tabs, up to ${MAKS_ETYKIETA} characters each
"tokens": { ${Object.keys(NADPISYWALNE).map((e) => `"${e}"`).join(', ')} } to set single colours by hand
The theme I want: `;

  return {
    jestJasny,
    zbudujPalete,
    zmienneCss,
    zaSlabe,
    wczytaj,
    opisz,
    zapisz,
    losowy,
    kontrast,
    hexNaOklch,
    PARY,
    WYBORY,
    ZAKLADKI,
    NADPISYWALNE,
    NAZWY_KSZTALTU,
    WBUDOWANE,
    MAKS_NAZWA,
    MAKS_ETYKIETA,
    MAKS_PROMIEN,
    PROSBA,
  };
})();
