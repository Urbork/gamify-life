# gamify-life — stan projektu

> **Zasada dotycząca sekcji „Pomysły i obserwacje":** to sekcja **wyłącznie do notowania**.
> Nic z niej nie jest wdrażane bez wyraźnego polecenia — nawet jeśli wygląda na oczywiste
> usprawnienie. Zapisanie pomysłu tutaj **nie** jest zgodą na jego realizację.

## Czym jest projekt

Lokalna, jednoosobowa aplikacja webowa do prowadzenia listy zadań i dziennika, z warstwą
grywalizacji (XP, poziomy, waluta). Stos jest celowo minimalny: **Node.js + Express 5 +
SQLite** (`better-sqlite3`), frontend to **czysty JavaScript w przeglądarce** — bez
frameworka, bez kroku budowania, bez zależności poza `express`, `better-sqlite3` i `nodemon`.

Uruchomienie: `npm start` (albo `start.bat`), potem `http://localhost:3000`. Baza żyje
w `data/baza.db` i przeżywa restart. Testy: `npm run test:smoke`.

Sześć stron: **Today** (start), **Zadania**, **Dziennik**, **Projekty**, **Statystyki**, **Postać**. Dane wchodzą
ręcznie albo importem CSV z Notion; wychodzą eksportem CSV i codzienną kopią zapasową.
Siódma strona, **Appearance**, służy tylko do wyboru motywu i nie jest w menu (ikona 🎨 w nagłówku).

## Zrobione

### Zadania
- [x] Tabela z edycją w miejscu — każda zmiana leci `PATCH`-em, błąd cofa komórkę
- [x] Sortowanie dwupoziomowe po każdej kolumnie, zakończone zawsze na dole
- [x] Filtry: nazwa, stan, priorytet, obszar, projekt, zakres dat, granica terminu
- [x] Tryb **wykluczania** dla obszaru i projektu (zamiast zaznaczania 40 z 41)
- [x] Widok domyślny: aktywne z terminem do dziś + 7 dni; przeterminowane i bez terminu zostają
- [x] Daty **całodzienne** albo z godziną, z przełącznikiem zegara w komórce
- [x] Duplikowanie zadania (bez stanu i daty zakończenia — nie generuje XP)
- [x] Kolumna „Dni do terminu" **zamrażana** w chwili ukończenia
- [x] Plakietki emoji dla stanu, priorytetu, trudności i obszaru
- [x] Skróty klawiszowe: `n` (nowe zadanie), `w` (przełącz widok)
- [x] Podświetlenie edytowanego wiersza i błysk po zapisie
- [x] Tekst pisany podczas zapisu innego pola już nie znika (zadania i dziennik). Przy ponad
      20 wierszach w widoku każdy zapis przebudowywał tabelę i „dzisiaj spokojny wieczor”
      trafiał do bazy jako „ocinoosjiid”. Zmierzone przy odpowiedzi serwera po 0, 60 i 400 ms

### Dziennik
- [x] Tabela wpisów z 18 kolumnami, edycja w miejscu
- [x] Oceny 1–5 z plakietkami, etykiety wyśrodkowane na „Przeciętny"; **Spokój w skali 0–5**
- [x] **Dwa pola wielokrotnego wyboru** — Nawyki i Słowa — na jednym mechanizmie
      (`lib/slownik-wartosci.js`): słownik w bazie, edytowalny, ze zmianą nazwy
      kaskadującą po wpisach. Bez limitu liczby wartości; do XP liczą się jako jedno pole
- [x] Filtry: tekst po 8 kolumnach, zakres dat, multi-select nawyków i słów
- [x] Miękkie ostrzeżenie o duplikacie daty (żółte, nieblokujące)
- [x] Widok domyślny: ostatnie 30 dni

### Import i eksport
- [x] Generyczny silnik importu CSV sterowany profilami (`lib/import.js`)
- [x] Trzy profile: `zadania`, `dziennik`, `notion-quest-log`
- [x] Dwuetapowy przepływ: podgląd (dry-run) → zatwierdzenie
- [x] Quest-log: dwuprzebiegowy, tworzy projekty i zadania z jednego pliku
- [x] **Deduplikacja dziennika po dacie** — powtórny import nie mnoży wpisów ani XP
- [x] Eksport CSV zadań i dziennika (zawsze pełny zbiór, niezależnie od filtrów)
- [x] Wybór profilu importu w interfejsie

### Nagrody
- [x] XP z zadań (godziny × przelicznik trudności × mnożnik terminowości)
- [x] XP z dziennika: 1 za wpis + 1 za każde wypełnione pole, sufit 18/dzień
- [x] Poziomy (50 XP), prestiż (co 100 poziomów), złoto zarobione/wydane/dostępne
- [x] Sklep z nagrodami
- [x] Atrybuty (Siła, Zręczność, Witalność) — 2 punkty za poziom, z resetem
- [x] Wszystko **wyliczane na bieżąco** poza dwoma wyjątkami: `zakupy`
      i `atrybuty`. Obie tabele trzymają **decyzje użytkownika**, których nie da
      się odtworzyć z danych źródłowych — to jedyne kryterium zapisywania stanu.

### Telefon (przebudowa interfejsu, etapy 1–4 z 5)
- [x] Osobne reguły dla ekranu do 760 px (blok **TELEFON** na końcu `style.css`) — na komputerze
      strony są identyczne co do piksela poza poprawionymi napisami (porównane zrzuty 1280 px)
- [x] Pola formularza 16 px (iOS przestaje przybliżać stronę po dotknięciu pola),
      miejsca do dotknięcia co najmniej 44 px
- [x] Menu jako pasek na dole ekranu, nagłówek w jednej linii; Eksport i Import w menu ⋯
- [x] Komunikaty („saved”, błędy) na dole ekranu nad paskiem, a nie w nagłówku
- [x] Szerokie tabele przewijane w bok we własnym okienku — strona nie jest szersza niż ekran
- [x] Ikony ✏️ 🗑️ w panelu nawyków i słów widoczne bez kursora; panel jako arkusz u dołu ekranu
- [x] Ikona aplikacji i manifest — dodanie do ekranu głównego iPhone'a
- [x] Pozostałe po tłumaczeniu polskie napisy w interfejsie zamienione na angielskie

Pomiar w widoku 390 × 844 (przed → po): szerokość strony zadań 1766 → 390 px, dziennika
2766 → 390, projektów 589 → 390, statystyk 420 → 390; nagłówek 130–210 → 44 px;
pola z czcionką poniżej 16 px 240 z 240 → 0; miejsca do dotknięcia poniżej 44 px 357 z 374 → 0.

- [x] **Karta dnia w dzienniku** (etap 2, tylko telefon) — jeden wpis od góry do dołu, strzałki
      dzień wstecz / w przód, „+ Start today's entry” i wpis dla dowolnego minionego dnia
- [x] Najczęściej wypełniane pola od razu, reszta pod „More fields · x of 10 filled”.
      Wybór z danych (kopia bazy, 90 dni, 52 wpisy): pobudka, sen, jakość snu, spokój 100%,
      intencjonalność 73%, nastrój 71%, nawyki 65%; posiłki 52–54%, refleksje 13–46%, słowa 10%
- [x] Oceny jako rząd przycisków (ponowne dotknięcie czyści), nawyki i słowa jako plakietki
      do dotykania; „Edit list…” otwiera ten sam panel słownika co tabela
- [x] **Jedna lista pól i jedna droga zapisu** dla tabeli i karty: `public/js/pola-dziennika.js`
      (`KOLUMNY` z podpisami, `ukladKarty()`), w `dziennik.js` `zapiszPole()` i `ustawWartoscPola()`.
      Zapis z karty od razu widać w tabeli i odwrotnie; błąd zapisu cofa pole w obu
- [x] Zapisy idą po kolei (kolejka) — szybkie dotknięcia plakietek nie gubią się

Pomiar etapu 2 (390 × 844): siedem codziennych pól w tabeli kończyło się 333–1303 px od lewej
krawędzi (6 z 7 poza ekranem, trzeba przewijać w bok); na karcie wszystkie w szerokości 390 px,
jedno pod drugim. Pola karty 16 px, 0 miejsc do dotknięcia poniżej 44 px.

- [x] **Zadania jako lista kart** (etap 3, tylko telefon) — zwinięta karta: nazwa (najwyżej
      dwie linie), stan, termin słowami („due tomorrow”, „3 days overdue”, z godziną, jeśli jest)
      i priorytet. Dotknięcie nagłówka rozwija wszystkie pola z podpisami, w kolejności kolumn
      tabeli; pod nimi Duplicate i Delete. Nowe zadanie i duplikat od razu rozwinięte
- [x] **Karta to ten sam wiersz `<tr>`** co w tabeli — blok TELEFON zmienia tylko układ. Jedna lista
      pól (`public/js/pola-zadan.js`: `KOLUMNY` z podpisami, `NAGLOWEK_KARTY`, `opisTerminu()`),
      jedna droga zapisu (`zapisz()`), to samo cofanie błędu i te same kolumny wyliczane
- [x] Rozwinięcie karty przeżywa przebudowę listy (np. po zmianie terminu)
- [x] Naprawiony zielony błysk po zapisie wiersza zadania — od 2.0.0 JS dodawał klasę `saved`,
      a CSS znał tylko `zapisano`, więc potwierdzenie na wierszu nie pojawiało się wcale

Pomiar etapu 3 (390 × 844): w tabeli pierwsze zadanie miało 12 z 14 komórek poza ekranem —
nazwa sięgała 392 px, termin 1015–1313 px, dni do terminu 1313–1395 px. Na karcie nazwa,
stan i termin w szerokości 390 px; po rozwinięciu 13 pól, 0 poza ekranem, podpisy w tej samej
kolejności co nagłówki tabeli. Pola 16 px, 0 miejsc do dotknięcia poniżej 44 px.

- [x] **Projekty jako karty** (etap 4) — ten sam wzorzec co zadania: karta to wiersz `<tr>`,
      lista pól w `public/js/pola-projektow.js`. Karta zawsze rozwinięta (pięć pól):
      nazwa i usuń, stan i licznik zadań z paskiem, opis na całą szerokość
- [x] Stany projektu po angielsku z emoji („✅ Done”), jak w zadaniach — wcześniej lista projektów
      pokazywała surowe wartości z bazy („Zrobione”). W bazie bez zmian
- [x] Naprawione gubienie tekstu w projektach: każdy zapis przebudowywał całą tabelę, więc tekst
      wpisany w kolejne pole przed odpowiedzią serwera przepadał. Teraz zapis odświeża wiersz w miejscu
- [x] **Statystyki**: tabele mieszczą się w szerokości ekranu (14 px, łamane nagłówki, krótszy
      słupek), wiersze tylko do czytania bez wysokości 44 px; wybrana zakładka (np. z adresu
      `#porownania`) przewija się do widoku w pasku zakładek
- [x] **Postać**: zasady XP z opisem pod nazwą ustawienia, formularz zakupu na całą szerokość
- [x] Drobne napisy (nagłówki tabel, podpisy kafelków, przypisy) co najmniej 13 px
- [x] Komunikaty na stronach Postać i Statystyki oraz w imporcie znikają same — na telefonie
      zostawały na stałe w okienku nad dolnym paskiem i zasłaniały dół strony

Pomiar etapu 4 (390 × 844, przed → po): tabele przewijane w bok w statystykach 8 → 0
(były szersze od ekranu o 18–117 px), tabela projektów 685 px w okienku 366 px → karty
w szerokości ekranu. Wysokość zakładek statystyk: Consistency 2275 → 1590 px, Wellbeing
3656 → 2345, Tasks 3229 → 2386, Progress 1829 → 1231; Postać 2186 → 1759. Pola 16 px,
0 miejsc do dotknięcia poniżej 44 px na wszystkich pięciu stronach.

- [x] **Własne okienka zamiast `confirm()`/`prompt()`** (etap 5) — wspólny moduł `public/js/okna.js`,
      ładowany przez każdą stronę przed jej modułami. Usuwanie zadania, wpisu, projektu, pozycji
      ze słownika, reset punktów i cofnięcie zakupu pytają w okienku z czerwonym przyciskiem dla
      operacji, której nie da się cofnąć; fokus stoi wtedy na Cancel, więc Enter niczego nie usuwa.
      Cancel, Escape i dotknięcie tła zamykają okno bez zmian. Zmiana nazwy w słowniku dziennika
      to okienko z polem tekstowym (16 px) zamiast systemowego `prompt()`
- [x] Skróty klawiszowe zadań i panel wyboru w dzienniku milczą, gdy okienko jest otwarte —
      inaczej „n” pod pytaniem „Delete task?” dodałoby zadanie, a Escape zamknąłby panel
- [x] **Jeden komunikat w `#status`** (`okna.komunikat()`) zamiast sześciu kopii: jeden wspólny
      zegar (wcześniej zegar zadań potrafił skasować świeży komunikat importu), dotknięcie
      komunikatu go chowa
- [x] **Dymki `title` na ekranie dotykowym** — dotknięcie elementu z wyjaśnieniem, który sam
      niczego nie robi (wiersz zasad XP, nagłówek z opisem), pokazuje treść w dymku; przyciski,
      pola, listy i nagłówki sortujące działają jak dotąd. W rozwiniętej karcie zadania wskazówka
      „Fill in difficulty and time to count XP” stoi na stałe pod polami trudności i czasu
      (to listy wyboru — dotknięcie otwiera listę, więc dymek nie miałby kiedy się pokazać)

Pomiar etapu 5 (390 × 844): bez otwartego okna strony bez zmian — szerokość 390 px na
wszystkich pięciu, pola 16 px, 0 miejsc do dotknięcia poniżej 44 px (przed i po identycznie).
Okienko: 358 px (16 px marginesu z każdej strony), przyciski 44 px wysokości po równo;
pole zmiany nazwy 16 px. Na komputerze (1280 px) 0 różnych pikseli na pięciu stronach;
okienko ma 420 px i stoi na środku.

### Ekran startowy Today
- [x] Strona `index.html`: poziom, siedem ostatnich dni, karta dnia, pytanie dnia, zadania z bliskim
      terminem, ten sam dzień rok temu. Zadania przeniesione na `zadania.html`
- [x] Zwykły dzień do wypełnienia dotknięciami, bez klawiatury: podpowiedzi godziny i snu z własnych
      wpisów, nawyki od najczęstszych
- [x] Czyste reguły w `reguly-dzis.js` pod smoke testem; te same pola, słowniki i ścieżki API co
      dziennik i zadania. Baza i API bez zmian
- [x] Nieudany zapis niczego nie gubi: wartości czekają na ekranie, „Try again” je wysyła, a zgubiona
      odpowiedź serwera nie tworzy drugiego wpisu
- [ ] Menu ma na razie sześć pozycji. Docelowo Projekty wchodzą do Zadań i znowu będzie pięć

### Wygląd i motywy
- [x] Osobny motyw na dzień i na noc, przełączane z ustawieniem urządzenia albo na stałe
- [x] Dziesięć motywów: dwa klasyczne (wygląd sprzed 2.7.0, włączone na początku) i osiem nowych
- [x] **Własny motyw z dwóch kolorów** i kilku wyborów z listy (krój pisma, rogi, obrys, cień, wzór
      tła, ikony i nazwy zakładek). Podgląd na żywo całej strony, losowanie, najwyżej 30 zapisanych
- [x] Resztę palety liczy silnik i przy każdym napisie sprawdza kontrast na wszystkich tłach,
      na których ten napis staje; za słaby kolor poprawia i mówi o tym w edytorze
- [x] Motyw jako kilka linii JSON: kopiowanie, wklejanie, gotowa prośba do asystenta AI
- [x] Zapis w przeglądarce, osobno na każdym urządzeniu. Baza i API o motywach nie wiedzą
- [x] Przy okazji, w każdym motywie: przycisk „−” przy atrybutach nie wchodzi na telefonie pod pole
      z liczbą (było 10 px), podpowiedzi w pustych polach są wyraźniejsze (w ciemnym 2,4 → 4,0:1)

Pomiar w jednorazowym kontenerze: osiem nowych motywów w trzech szerokościach ekranu, w silniku
Chrome i Safari, 0 nieczytelnych napisów, 0 uciętych nazw zakładek, 0 miejsc do dotknięcia poniżej
44 px na telefonie. Klasyczny wygląd porównany zrzutami sprzed zmiany (70 widoków): różnice tylko
w ikonie nagłówka, w dwóch poprawkach z ostatniego punktu i w rogach przycisku na karcie dnia.

### Infrastruktura
- [x] Migracje wersjonowane przez `PRAGMA user_version` (10 migracji)
- [x] Smoke test — ponad 500 asercji, izolowana baza tymczasowa
- [x] Czyste reguły w osobnych plikach, testowane bez przeglądarki
- [x] Codzienna kopia zapasowa CSV z rotacją
- [x] Statystyki w **siedmiu zakładkach** (wybór zapamiętany w hashu URL-a): konsekwencja (serie,
      pokrycie), rytm tygodnia, samopoczucie z trendem, współwystępowanie słów
      i nawyków, zadania (terminowość wg obszaru i priorytetu), postęp XP,
      porównania okien kroczących 7/30/365 dni

## Wersje

Numer w `package.json`. Zmiana WIĘKSZA (2.0.0) znaczy, że stara wersja aplikacji
nie odczyta tej bazy albo że liczby znaczą co innego niż wcześniej — nie że zmian
było dużo.

| Wersja | Co ją wyznacza |
| --- | --- |
| **2.8.0** | Ekran startowy Today pod adresem `/index.html`; lista zadań przeniesiona na `/zadania.html`, szósta pozycja w menu. Baza i API bez zmian, zadania i dziennik działają jak wcześniej — stąd MNIEJSZA |
| **2.7.0** | Motywy do wyboru i własne: strona Appearance, osobny motyw na dzień i na noc, silnik liczący paletę z dwóch kolorów. Baza i API bez zmian. Domyślny wygląd zostaje klasyczny; przełącznik jasny/ciemny z nagłówka zastąpiła ikona 🎨, a wybór zrobiony wcześniej działa dalej — stąd MNIEJSZA |
| **2.6.0** | Interfejs na telefonie, etap 5: własne okienka zamiast `confirm()`/`prompt()`, jeden wspólny komunikat w `#status`, dymki `title` na ekranie dotykowym. Baza i API bez zmian, na komputerze bez zmian poza samym okienkiem — stąd MNIEJSZA |
| **2.5.0** | Interfejs na telefonie, etap 4: projekty jako karty, statystyki i postać w szerokości ekranu, komunikaty znikają same. Na komputerze zmienione tylko stany projektów (angielskie etykiety, szersza kolumna) i znikający komunikat w nagłówku Postaci i Statystyk. Baza i API bez zmian — stąd MNIEJSZA |
| **2.4.0** | Interfejs na telefonie, etap 3: zadania jako lista kart, wspólna lista pól zadania dla tabeli i karty, naprawiony błysk po zapisie. Baza i API bez zmian, na komputerze bez zmian — stąd MNIEJSZA |
| **2.3.0** | Interfejs na telefonie, etap 2: karta dnia w dzienniku, wspólna lista pól i wspólna droga zapisu dla tabeli i karty. Baza i API bez zmian, na komputerze bez zmian — stąd MNIEJSZA |
| **2.2.0** | Interfejs na telefonie, etap 1: pasek nawigacji na dole, pola 16 px, miejsca do dotknięcia 44 px, tabele przewijane we własnym okienku, ikona na ekran główny. Baza i API bez zmian, na komputerze bez zmian — stąd MNIEJSZA |
| **2.1.0** | Porównania okien kroczących (7/30/365 dni) i statystyki w zakładkach; przycięty słownik nawyków z pozycją „Work". Baza bez zmian — nadal 10 migracji, XP liczy się tak samo, więc stare i nowe liczby są porównywalne. Stąd MNIEJSZA, nie większa |
| **2.0.0** | Nowy silnik XP przeliczył **całą historię wstecz** (36 891 XP / prestiż 0 / poziom 74 → 10 952 / prestiż 2 / poziom 20), więc żadna wcześniejsza notatka czy zrzut ekranu nie jest już porównywalny. Do tego interfejs po angielsku i schemat bazy z 7 na 10 migracji — kod 1.0.0 tej bazy nie otworzy |
| 1.0.0 | Zadania, dziennik, import CSV, smoke test, kopia zapasowa |

## Do zrobienia

- [ ] Otworzyć PR dla gałęzi `feat/zadania-i-dziennik` (brakuje `gh` na maszynie)
- [ ] Uzupełnić `KOLUMNY_IGNOROWANE` przy następnym eksporcie, jeśli dojdą kolumny
- [ ] Rozważyć asercję pokrycia `wykryjSeparator` (import TSV nietestowany)
- [x] **Interfejs na telefonie, etapy 1–5** (etap 1 w wersji 2.2.0, etap 2 w 2.3.0, etap 3 w 2.4.0, etap 4 w 2.5.0, etap 5 w 2.6.0). Każdy etap na osobnej gałęzi
      z PR-em; scalenie przez właściciela to zgoda na następny.
  - [x] 2: karta „Dziś” w dzienniku — wspólny kod tworzący pola dla tabeli i karty,
        test zgodności kolejności pól karty z kolumnami tabeli
  - [x] 3: zadania jako lista kart, na tym samym wspólnym kodzie (karta = ten sam wiersz tabeli)
  - [ ] Telefon: sortowanie listy zadań — nagłówki tabeli są na telefonie ukryte, więc karty
        idą w domyślnej kolejności (najbliższy termin u góry); zmiana sortowania tylko na komputerze
  - [x] 4: statystyki, projekty, postać (projekty jako karty; tabele statystyk mieszczą się w ekranie)
  - [ ] Komputer: tabela zadań ucina etykiety z emoji w kolumnach o stałej szerokości
        („📋 Planne”, „➡️ Medi”, „📚 Knowledg”) — od tłumaczenia w 2.0.0. Do poprawy osobno,
        bo zmienia wygląd tabeli na komputerze
  - [x] 5: własne okienka zamiast `confirm()`/`prompt()`, wyjaśnienia z dymków `title` widoczne na dotyku
- [ ] **Widok podstawowy + okno szczegółów** (na telefonie: dziennik zrobiony w etapie 2 jako karta
      z „More fields”, zadania w etapie 3 jako rozwijane karty; na komputerze nadal otwarte) — lista pokazuje tylko pola używane
      codziennie (pobudka, sen, jakość snu, spokój); kliknięcie w wiersz otwiera okno
      z kompletem pól rzadszych (refleksje, posiłki, nawyki). To samo dla zadań.
      Powód: pola wypełniane wieczorem wyszły z użycia, ale dane zostają — chodzi
      o odciążenie widoku, nie o usuwanie kolumn.
- [ ] **Kopia zapasowa poza dyskiem** — `backups/` leży na tym samym dysku co baza.
      Ustalenia: OneDrive obecny, ale nieaktywny i pusty; D: 59 GB, E: 173 GB wolnego.
      Propozycja: kopiowanie dziennej migawki `.db` na E: jako krok w istniejącym
      zadaniu harmonogramu, ścieżka ze zmiennej środowiskowej. Odłożone jako duża zmiana.

## Pomysły i obserwacje

> Przypomnienie: **nic z tej sekcji nie jest wdrażane bez wyraźnego polecenia.**

- **Czas szacowany kontra rzeczywisty** — mamy `czas_trwania_godziny` wpisywane ręcznie
  oraz `start_zadania` i `czas_zakonczenia` z godzinami. Dałoby się pokazać różnicę
  między szacunkiem a realnym czasem i uczyć się szacować.
- **Leniwe selecty** — komórki renderują tekst, pełna lista rozwijana powstaje dopiero
  przy kliknięciu. Zmierzone: ~87% kosztu wiersza to elementy `<option>` (31 200 na stronie).
  Pełny widok zszedłby z ~294 ms do ~40 ms.
- **Zadania powtarzalne** — reguła powtarzania plus generowanie kolejnego wystąpienia
  po ukończeniu. Szczegółowy plan był już raz ustalony, nigdy nie wdrożony.
- **Dostęp zdalny przez Tailscale** — aplikacja jest lokalna; Tailscale dałby dostęp
  z telefonu bez wystawiania czegokolwiek publicznie.
- **Jeden motyw na wszystkich urządzeniach** — dziś każda przeglądarka pamięta własny, a przenosi
  się go jako tekst. Wspólny wymagałby miejsca na serwerze (nowa ścieżka API i zapis w bazie).
- **Zauważone przy sprawdzaniu motywów, obecne też w klasycznym wyglądzie:** na telefonie otwarty
  filtr projektów poszerza stronę zadań z 390 do 515 px; pola na karcie zadania nie mają nazwy dla
  czytnika ekranu; kilka szarych podpisów klasycznego wyglądu ma kontrast 4,2–4,5:1, tuż pod progiem.
- **Przepisanie interfejsu na React** — dziś czysty JS bez kroku budowania. Zmiana
  oznaczałaby porzucenie zasady „zero zależności frontendowych". **Rozważone 2026-12-12
  i odrzucone** na rzecz odświeżenia bez frameworka — patrz „Decyzje”.
- **Testy warstwy DOM (Playwright)** — **świadomie odrzucone**. Zapisane, żeby nie wracać
  do tematu bez powodu: smoke test pokrywa reguły i API, a warstwa DOM jest weryfikowana
  ręcznie w przeglądarce. Playwright dołożyłby ciężką zależność do projektu, którego
  całą wartością jest brak zależności.

## Decyzje, których nie cofać

Zebrane z kodu i README — wybrane te, które najłatwiej cofnąć przez przypadek.

| Decyzja | Gdzie | Dlaczego |
| --- | --- | --- |
| Okna tylko przez `await okna.potwierdz()` / `okna.zapytaj()`, bez `confirm()`/`prompt()` | `public/js/okna.js`, moduły stron | Bez `await` warunek dostaje Promise, który zawsze jest „prawdziwy” — usuwanie poszłoby BEZ pytania. Systemowe okno na iPhonie pokazuje adres strony i nie odróżnia przycisku niszczącego. Pilnuje smoke test |
| Tylko `okna.js` pisze do `#status` | `public/js/okna.js` | Kilka modułów na jednej stronie (zadania i import) pisało do tego samego `#status` z własnymi zegarami i kasowało sobie komunikaty. Pilnuje smoke test |
| Router importu montowany **przed** globalnym `express.json()` | `server.js` | Inaczej jego własny limit 20 MB jest martwy i duże pliki dostają 413 |
| Klasa `.slupek`, nie `.pasek`, dla słupków postępu | `public/css/style.css` | `.pasek` jest zajęta przez nagłówek strony — ponowne użycie rozwalało nagłówek na wszystkich stronach |
| **Brak `UNIQUE`** na `dziennik.data` | `db/migracje.js` | Import idzie w jednej transakcji; jedna kolizja wywracałaby cały zapis zamiast go poprawić |
| `pasujeTerminDo` osobno od `pasujeZakresDat` | `public/js/reguly-zadan.js` | Inna semantyka: brak dolnej granicy i przepuszczanie zadań bez terminu. Nie są duplikatami |
| Wartości zapasowe w `poWierszu`, nie w `wartosciDomyslne` | `config/mapowanie-quest-log.js` | Pusta komórka zapisuje `null` **po** wartości domyślnej i kasowała ją |
| `Do Date` → `termin`, nie `start_zadania` | `config/mapowanie-quest-log.js` | `Due Date` było wypełnione w 4 rekordach na 582; inaczej mnożnik terminowości byłby martwy dla 468 zadań |
| Eksport woła `posortowane()` **bez** `filtrowane()` | `public/js/zadania.js` | Eksport, kopia zapasowa i XP zawsze obejmują pełny zbiór, niezależnie od widoku |
| Skala **Spokoju zostaje 0–5**, gdy reszta ma 1–5 | `config/mapowanie-ocen.js` | Sklejenie 0 z 1 zatarłoby bezpowrotnie 12 dni skrajnego stresu — najrzadszy sygnał w dzienniku. Niespójność zakresu tańsza niż utrata danych |
| `numerDnia` bierze pierwsze 10 znaków | `lib/nagrody.js`, `public/js/filtr-dat.js` | Wszystkie porównania dat idą na pełnych dniach — dzięki temu daty całodzienne nie wymagały zmian w regułach. Dwie kopie pilnuje asercja |
| XP nigdy nie zapisywane w bazie | `lib/nagrody.js` | Zmiana wzoru przelicza całą historię bez migracji. Zapisywane są **wyłącznie decyzje użytkownika**, których nie da się odtworzyć z danych: `zakupy` i `atrybuty` |
| Duplikat zadania powstaje w SQL (`INSERT ... SELECT`) | `routes/zadania.js` | Reguła „bez stanu i bez daty zakończenia" musi być wymuszona po stronie bazy — inaczej kopia naliczyłaby XP za niewykonaną pracę |
| **Wyśrodkowanie etykiet ocen — ostatni dzień po staremu: 2026-09-06** | `config/mapowanie-ocen.js` | Skrajności były martwe (5 w 1,2–3,1% wpisów), a środek stał nie tam, gdzie trzeba (nastrój: mode 4 przez słowo „Neutralny"). Etykiety zmieniono, **liczby nie** — ale zmienia to zachowanie, więc szereg czasowy ma tu próg. **Data ustalona ze znaczników czasu, nie z pamięci:** commit `2f2d73e` ma `2026-09-06 20:56`, a wpis z tego dnia powstał o `20:14` — pierwszy dzień na nowych etykietach to 2026-09-07. Stała `DATA_ZMIANY_KALIBRACJI` w `reguly-statystyk.js` oznacza porównania przechodzące przez tę granicę |
| **Interfejs po angielsku, wartości w bazie po polsku** | `config/slowniki.js` | `zadania.stan` trzyma `Plan/Czeka/W trakcie/Zrobione` w 527 rekordach i jest treścią eksportu CSV. Migracja wartości unieważniłaby 41 kopii zapasowych, więc mapujemy etykiety — ta sama zasada co kolumna `stres` przy polu „Calm". Nagłówki CSV zostają polskie |
| Kontrasty palety **liczone w teście**, nie dobierane na oko | `public/css/style.css` | Kolory to jedyna warstwa, której nie sprawdzi ani test danych, ani test DOM-u, a psują się po cichu. Progi: 4,5:1 tekst, 3:1 obramowania kontrolek — w obu motywach klasycznych i w każdym motywie z silnika |
| **Dwa rodzaje obramowań** — `--ramka` (siatka) i `--ramka-kontrolki` | `public/css/style.css` | Mają różne zadania i różne progi. Siatka o kontraście 3:1 dominuje nad treścią przy 21 kolumnach; obramowanie kontrolki musi mówić „to się klika" |
| Motyw to **dane, nie CSS** | `public/js/silnik-motywow.js` | Dwa kolory, liczba i wybory z list. Własny CSS w motywie dałby się wkleić z sieci i mógłby zepsuć stronę albo coś z niej wysłać; tekst z motywu nie trafia do stylów. Pilnuje smoke test |
| Kontrast poprawia **silnik**, nie człowiek | `silnik-motywow.js` (`dobierz`, `PARY`) | Jeden kolor napisu staje na kilkunastu tłach (zebra, kursor, błąd zapisu), więc ręczny dobór prędzej czy później któreś przeoczy. Test liczy pary dla motywów wbudowanych, skrajnych i losowych |
| Klasyczny wygląd stoi **w `style.css`**, silnik go nie liczy | `style.css`, `motyw.js` | Domyślny wygląd ma nie zależeć od skryptu. Kształt ma klasyczną wartość jako zapasową w regule: `var(--promien-karty, 14px)`. Pilnuje smoke test |
| Kolor w stylach ma wartość w **trzech** miejscach: paleta jasna, ciemna, `zbudujPalete()` | `style.css`, `silnik-motywow.js` | Brak w jednym z nich mieszałby kolory dwóch motywów po cichu. Test porównuje komplety nazw |
| Wzór tła przez `background-image`, nigdy w skrócie `background` | `style.css` | Wzór bywa z dwóch warstw, a skrót przyjmuje kolor tylko w ostatniej. Z kolorem na początku cała reguła przestaje działać i strona robi się biała (zdarzyło się w motywie Arcade) |
| Klucz `gamify-life:motyw` z wartościami `jasny`/`ciemny` **zostaje bez zmian** | `public/js/motyw.js` | Sprzed motywów. Dzięki temu wcześniejszy wybór działa po aktualizacji i po jej cofnięciu. Nowe ustawienia mają osobny klucz |
| Appearance **poza menu**, w nagłówku | `public/*.html` | Menu to sekcje aplikacji i tyle samo kolumn dolnego paska na telefonie (od 2.8.0 sześć). Kolejna zwęziłaby każdą z nich dla strony otwieranej raz na jakiś czas |
| Zmiana trybu systemu sprawdzana też przy **powrocie do strony** | `public/js/motyw.js` | Silnik Safari potrafi pominąć zdarzenie, gdy strona niczego nie rysuje, a telefon przechodzi w tryb ciemny zwykle z aplikacją w tle |
| Migracja 7 była rozstrzygalna **jednorazowo** | `db/migracje.js` | `T00:00` dało się zinterpretować tylko dlatego, że przed przełącznikiem zegara północy nie dało się ustawić celowo. Dziś to samo rozumowanie już nie działa |
| **Interfejs na telefonie bez frameworka (2026-12-12)** | `public/` | Problemy na telefonie brały się z układu (szerokie tabele, czcionka 13–14 px, przyciski 22–25 px), nie z braku frameworka. React wymagałby przepisania ~4,7 tys. linii z opisanymi pułapkami, budowania w Dockerfile i przepisania 6 grup testów. Wybrane: etapy na obecnym kodzie |
| Reguły telefonu **wyłącznie** w bloku `@media (max-width: 760px)` | `public/css/style.css` | Komputer ma zostać bez zmian — sprawdzane porównaniem zrzutów 1280 px. Reguła dla telefonu poza blokiem zmienia też widok na komputerze |
| Szerokie tabele w opakowaniu `.przewijanie-poziome`, a nie przewijanie całej strony | `zadania.html`, `dziennik.html`, `projekty.html` | Gdy strona jest szersza niż ekran, przeglądarka telefonu poszerza cały obszar strony i przypięty dolny pasek wypada poza widok (zmierzone). Cena: nagłówek tabeli na telefonie nie przykleja się do góry ekranu |
| `!important` **tylko** przy czcionce pól w bloku telefonu | `public/css/style.css` | Starsze reguły ustawiają `font: inherit` w kontenerach 13 px i wygrywałyby specyficznością — iOS znów przybliżałby stronę |
| Menu i blok `<head>` identyczne na wszystkich stronach, **pilnowane testem kolejności** | `public/*.html`, `test/smoke.js` | Siedem stron to siedem kopii bez szablonu. Test porównuje całe listy (adres, ikona, podpis), a nie liczbę pozycji — zamiana dwóch linków miejscami zachowuje liczbę |
| Today mieszka pod **`/index.html`**, a zadania pod `/zadania.html` | `public/`, `manifest.webmanifest` | Ikona dodana do ekranu telefonu otwiera na stałe `/index.html` (adres zapisany przy dodaniu). Inny adres Today wymagałby usunięcia i ponownego dodania ikony |
| Today tworzy wpis **przy pierwszej wartości** i usuwa tylko wpis, który sam utworzył | `public/js/dzis.js` | Wpis przy otwarciu strony dawałby puste dni i XP za samo zajrzenie. Usuwanie dowolnego pustego wpisu mogłoby skasować coś założonego w dzienniku |
| Pola dziennika **tylko** w `public/js/pola-dziennika.js` | `pola-dziennika.js`, `dziennik.js`, `test/smoke.js` | Tabela, karta dnia i eksport CSV biorą listę stąd. Druga kopia w `dziennik.js` oznaczałaby dwa widoki, które mogą się rozjechać — test oblewa, gdy się pojawi, i porównuje podpisy z nagłówkami tabeli |
| Karta i tabela zapisują przez **`zapiszPole()`**, odświeżają przez **`ustawWartoscPola()`** | `public/js/dziennik.js` | Osobna droga zapisu dla karty dawałaby rozjazd przy błędzie (cofnięte w jednym widoku, nie w drugim). Zapisy w kolejce: odpowiedzi PATCH wracające w innej kolejności nadpisywałyby nowszy stan starszym |
| Karta dnia pokazuje **najnowszy** wpis dnia i wymienia pozostałe | `pola-dziennika.js` (`wpisDnia`) | `data` nie ma `UNIQUE` (patrz wyżej) — dzień może mieć kilka wpisów i żaden nie może zniknąć po cichu |
| Karta zadania to **ten sam `<tr>`**, a nie osobny widok | `zadania.js`, `pola-zadan.js`, `style.css` | Osobna lista kart wymagałaby drugiej synchronizacji (fokus, cofanie błędu, przebudowa przy zmianie kolejności). Wiersz buduje pętla po `polaZadan.KOLUMNY`; test porównuje pary pole=podpis z nagłówkami tabeli |
| Nagłówek karty to **ostatnia** komórka wiersza | `public/js/zadania.js` | Reguły `td:first-child` (zadanie zablokowane, wiersz spoza filtrów) mają trafiać w pierwszą kolumnę tabeli. Komórka ukryta na komputerze na początku wiersza przejęłaby je. Na telefonie CSS przestawia ją na górę (`order: -1`) |
| `display: flex` na `<td>` **tylko** pod `#tabela-zadan` w bloku TELEFON | `style.css`, `test/smoke.js` | Zakaz z testu higieny CSS zostaje (komórka flex w wierszu tabeli rozjeżdża kolumny). Wyjątek działa, bo `<tr>` karty sam jest flexem — test sprawdza oba warunki naraz |
| Pola projektu **tylko** w `public/js/pola-projektow.js` | `pola-projektow.js`, `projekty.js`, `test/smoke.js` | Ta sama zasada co zadania i dziennik. Tabela projektów nie ma `data-kolumna`, więc test porównuje pary klasa=podpis z nagłówkami |
| Karta projektu: `<tr>` jako **siatka**, bez `display` na `<td>` | `style.css` | Elementy siatki same przestają być komórkami tabeli, więc test higieny CSS nie potrzebuje kolejnego wyjątku |
| Zapis projektu **odświeża wiersz w miejscu**, nie przebudowuje tabeli | `public/js/projekty.js` | Przebudowa wyrzucała z dokumentu pole, w którym ktoś już pisał — tekst wpisany przed odpowiedzią serwera przepadał |
| Przebudowa tabeli po zapisie **tylko** przez `przebudujPoZapisie()` | `zadania.js`, `dziennik.js`, `test/smoke.js` | Porównuje wyłącznie widoczne wiersze (`limitWidoku`) i czeka, gdy ktoś pisze w komórce tekstowej. `renderuj()` wyrzuca z dokumentu całą tabelę razem z literami, których nie ma jeszcze w bazie. Zaległa przebudowa rusza przy następnym zapisie albo po wyjściu z tabeli |
| Każdy komunikat w `#status` **znika sam** (1,5 s, błąd 8 s), pilnowane testem | `public/js/*.js`, `test/smoke.js` | Na telefonie komunikat to okienko nad dolnym paskiem; komunikat bez timera zasłaniał dół strony na stałe |
| Pomiary 390 px przeglądarką w **jednorazowym kontenerze**, poza repo | — | Testy DOM w projekcie dalej odrzucone (patrz „Pomysły”): Playwright nie jest zależnością projektu, służy tylko do pomiaru przed i po zmianie |
