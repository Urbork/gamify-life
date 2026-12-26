/*
  Termin z poczatku podyktowanego zdania: "w srode o 17:30 dentysta" -> Dentysta, termin.

  Uzywa go POST /api/zadania/szybkie (skrot na telefonie). Czyste funkcje, bez bazy
  i bez zegara: dzisiejsza date podaje wywolujacy, wiec smoke test sprawdza je na
  podstawionym dniu.

  Dwie zasady, na ktorych stoi ten plik:

  1. LICZY SIE TYLKO POCZATEK TEKSTU. "Kupic bilety na piatek" to zadanie na dzis
     o biletach, a nie zadanie na piatek.

  2. PORZADEK SLOW, NIE WYRAZENIA REGULARNE NA CALYM ZDANIU. Tekst jest dzielony na
     slowa i porownywany cale slowo z calym slowem. \b w JavaScripcie nie zna polskich
     liter: dla niego "srodku" i "srode" pekaja w srodku wyrazu.

  Czego nie rozpozna, zostawia w nazwie - lepiej zbedne slowo niz zgubione.
*/

const { istniejacyDzien } = require('./daty');

const dwie = (n) => String(n).padStart(2, '0');
const MS_W_DNIU = 86400000;

// --- slowa ------------------------------------------------------------------

const DNI_WZGLEDNE = { dziś: 0, dzisiaj: 0, jutro: 1, pojutrze: 2 };

// Indeks = getUTCDay(). Biernik, bo tak sie mowi po "w": "w srode", "w sobote".
const DNI_TYGODNIA_BIERNIK = ['niedzielę', 'poniedziałek', 'wtorek', 'środę', 'czwartek', 'piątek', 'sobotę'];
const DNI_TYGODNIA = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];

const MIESIACE = [
  'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
  'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia',
];

/*
  Liczebniki do 99 jako "slowo -> liczba". Zlozone ("dwadziescia jeden", "dwudziestej
  pierwszej") sklada liczbaSlowem() z dziesiatek i jednosci.
*/
const naMape = (slowa, od = 1) => new Map(slowa.split(' ').map((s, i) => [s, i + od]));
const naDziesiatki = (slowa) => new Map(slowa.split(' ').map((s, i) => [s, (i + 2) * 10]));

// "za trzy dni", "o siedemnastej trzydziesci"
const GLOWNE = {
  male: naMape(
    'jeden dwa trzy cztery pięć sześć siedem osiem dziewięć dziesięć jedenaście dwanaście trzynaście ' +
      'czternaście piętnaście szesnaście siedemnaście osiemnaście dziewiętnaście'
  ),
  dziesiatki: naDziesiatki(
    'dwadzieścia trzydzieści czterdzieści pięćdziesiąt sześćdziesiąt siedemdziesiąt osiemdziesiąt dziewięćdziesiąt'
  ),
};

// "piatego stycznia" i "piaty stycznia"
const DNIA = {
  male: naMape(
    'pierwszego drugiego trzeciego czwartego piątego szóstego siódmego ósmego dziewiątego dziesiątego ' +
      'jedenastego dwunastego trzynastego czternastego piętnastego szesnastego siedemnastego osiemnastego dziewiętnastego'
  ),
  dziesiatki: naDziesiatki('dwudziestego trzydziestego'),
};
const DZIEN = {
  male: naMape(
    'pierwszy drugi trzeci czwarty piąty szósty siódmy ósmy dziewiąty dziesiąty ' +
      'jedenasty dwunasty trzynasty czternasty piętnasty szesnasty siedemnasty osiemnasty dziewiętnasty'
  ),
  dziesiatki: naDziesiatki('dwudziesty trzydziesty'),
};

// "o siedemnastej"
const GODZINY = {
  male: naMape(
    'zerowej pierwszej drugiej trzeciej czwartej piątej szóstej siódmej ósmej dziewiątej dziesiątej ' +
      'jedenastej dwunastej trzynastej czternastej piętnastej szesnastej siedemnastej osiemnastej dziewiętnastej',
    0
  ),
  dziesiatki: naDziesiatki('dwudziestej'),
};

/** Liczba slownie od slowa nr `i`. Zwraca { liczba, ile } (ile slow zajela) albo null. */
function liczbaSlowem(slowa, i, { male, dziesiatki }) {
  if (male.has(slowa[i])) return { liczba: male.get(slowa[i]), ile: 1 };
  if (!dziesiatki.has(slowa[i])) return null;
  const jednosci = male.get(slowa[i + 1]);
  const zlozona = jednosci >= 1 && jednosci <= 9;
  return { liczba: dziesiatki.get(slowa[i]) + (zlozona ? jednosci : 0), ile: zlozona ? 2 : 1 };
}

/** Liczba cyframi (najwyzej trzy) albo slownie. */
function liczba(slowa, i, slownik) {
  if (/^\d{1,3}$/.test(slowa[i] || '')) return { liczba: Number(slowa[i]), ile: 1 };
  return liczbaSlowem(slowa, i, slownik);
}

// --- daty -------------------------------------------------------------------

const naMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const plusDni = (iso, n) => new Date(naMs(iso) + n * MS_W_DNIU).toISOString().slice(0, 10);

/**
 * Najblizszy dzien miesiaca od dzisiaj wlacznie: miniony w tym roku wypada w nastepnym.
 * Osiem lat starcza na kazdy 29 lutego (2096 -> 2104). 31 lutego nie istnieje nigdy -> null.
 */
function najblizszyDzienMiesiaca(dzien, miesiac, dzisiaj) {
  const rok = Number(dzisiaj.slice(0, 4));
  for (let r = rok; r <= rok + 8; r++) {
    const d = `${r}-${dwie(miesiac)}-${dwie(dzien)}`;
    if (istniejacyDzien(r, miesiac, dzien) && d >= dzisiaj) return d;
  }
  return null;
}

/** Data na poczatku listy slow: { data, ile } albo null. */
function data(slowa, dzisiaj) {
  const [a, b] = slowa;

  if (Object.hasOwn(DNI_WZGLEDNE, a)) return { data: plusDni(dzisiaj, DNI_WZGLEDNE[a]), ile: 1 };

  if ((a === 'w' || a === 'we') && DNI_TYGODNIA_BIERNIK.includes(b)) {
    // Najblizszy PO dzisiejszym: w sobote "w sobote" to za tydzien.
    const roznica = DNI_TYGODNIA_BIERNIK.indexOf(b) - new Date(naMs(dzisiaj)).getUTCDay();
    return { data: plusDni(dzisiaj, roznica > 0 ? roznica : roznica + 7), ile: 2 };
  }

  if (a === 'za') {
    // "za tydzien" to "za jeden tydzien"
    const n = liczba(slowa, 1, GLOWNE) || { liczba: 1, ile: 0 };
    const jednostka = slowa[1 + n.ile];
    const dni = { dzień: 1, dni: 1, tydzień: 7, tygodnie: 7, tygodni: 7 };
    if (n.liczba < 1 || !Object.hasOwn(dni, jednostka)) return null;
    // Bez liczby tylko pojedyncza: "za dni" to nie jest termin.
    if (n.ile === 0 && !jednostka.startsWith('dzie') && jednostka !== 'tydzień') return null;
    return { data: plusDni(dzisiaj, n.liczba * dni[jednostka]), ile: 2 + n.ile };
  }

  const n = liczba(slowa, 0, DNIA) || liczbaSlowem(slowa, 0, DZIEN);
  const miesiac = n ? MIESIACE.indexOf(slowa[n.ile]) + 1 : 0;
  if (miesiac === 0) return null;
  const d = najblizszyDzienMiesiaca(n.liczba, miesiac, dzisiaj);
  return d && { data: d, ile: n.ile + 1 };
}

/** Godzina od slowa nr `i`: "o 17", "o 17:30", "o siedemnastej trzydziesci". { godzina, ile } albo null. */
function godzina(slowa, i) {
  if (slowa[i] !== 'o') return null;

  const cyframi = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(slowa[i + 1] || '');
  let g;
  let m = 0;
  let ile = 2;

  if (cyframi) {
    g = Number(cyframi[1]);
    m = Number(cyframi[2] || 0);
  } else {
    const slownie = liczbaSlowem(slowa, i + 1, GODZINY);
    if (!slownie) return null;
    g = slownie.liczba;
    ile = 1 + slownie.ile;
    // Minuty slownie to 10-59 albo "zero piec". Samo "piec" to juz tresc: "o siodmej piec pompek".
    const zero = slowa[i + ile] === 'zero';
    const minuty = liczbaSlowem(slowa, i + ile + (zero ? 1 : 0), GLOWNE);
    if (minuty && (zero ? minuty.liczba <= 9 : minuty.liczba >= 10 && minuty.liczba <= 59)) {
      m = minuty.liczba;
      ile += minuty.ile + (zero ? 1 : 0);
    }
  }

  return g <= 23 && m <= 59 ? { godzina: `${dwie(g)}:${dwie(m)}`, ile } : null;
}

// --- calosc -----------------------------------------------------------------

const wielkaLitera = (tekst) => {
  const [pierwszy = '', ...reszta] = tekst;
  return pierwszy.toLocaleUpperCase('pl') + reszta.join('');
};

/**
 * @param {string} tekst     podyktowane zdanie
 * @param {string} dzisiaj   'YYYY-MM-DD'
 * @returns {{nazwa: string, termin: string} | null}  null, gdy w tekscie nic nie ma
 */
function rozpoznajTermin(tekst, dzisiaj) {
  // NFC: iPhone potrafi przyslac "ś" jako "s" i osobny znak kreski.
  const calosc = tekst.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/(^|[^.])\.$/, '$1').trim();
  if (calosc === '') return null;

  const oryginalne = calosc.split(' ');
  // Znak po slowie nalezy do dyktowania, nie do slowa: "jutro, ...", "jutro o 17. ...".
  const slowa = oryginalne.map((s) => s.toLocaleLowerCase('pl').replace(/[,.;:]$/, ''));

  const d = data(slowa, dzisiaj);
  if (!d) return { nazwa: wielkaLitera(calosc), termin: dzisiaj };

  const g = godzina(slowa, d.ile);
  const reszta = oryginalne.slice(d.ile + (g ? g.ile : 0)).join(' ').replace(/^[,.;:–—-]+(?= |$)/, '').trim();

  return {
    nazwa: wielkaLitera(reszta || calosc),
    termin: g ? `${d.data}T${g.godzina}` : d.data,
  };
}

/** Zdanie do odczytania na telefonie: "Dentysta, środa 30.12, 17:30". */
function potwierdzenie({ nazwa, termin }, dzisiaj) {
  const dzien = termin.slice(0, 10);
  const pora = termin.slice(11);
  let kiedy;
  if (dzien === dzisiaj) kiedy = 'dziś';
  else if (dzien === plusDni(dzisiaj, 1)) kiedy = 'jutro';
  else {
    const [r, m, d] = dzien.split('-');
    // Rok tylko wtedy, gdy nie jest biezacy - "5.12" w grudniu brzmi jak data sprzed tygodni.
    kiedy = `${DNI_TYGODNIA[new Date(naMs(dzien)).getUTCDay()]} ${Number(d)}.${m}${r === dzisiaj.slice(0, 4) ? '' : `.${r}`}`;
  }
  return [nazwa, kiedy, pora].filter(Boolean).join(', ');
}

module.exports = { rozpoznajTermin, potwierdzenie };
