/*
  Widok tabeli projektow: edycja inline, dodawanie, usuwanie.

  Ten sam wzorzec co zadania i dziennik:
  - `projekty` to lokalna kopia bazy (Map: id -> rekord),
  - kazda zmiana leci od razu PATCH-em, odpowiedz serwera nadpisuje kopie,
  - nieudany zapis cofa komorke, zeby tabela nie pokazywala czegos,
    czego nie ma w bazie.

  Projekt jest KONTENEREM - nie daje XP. Licznik "X/Y" liczy serwer
  (GET /api/projekty), zeby nie sciagac wszystkich zadan tylko po to,
  zeby je tu zliczyc.
*/

(() => {
  'use strict';

  const projekty = new Map();
  let stany = [];
  /*
    Etykiety i emoji stanow - te same co w zadaniach. W bazie stan zostaje
    surowy ("Zrobione"), na liscie widac "✅ Done" (patrz slowniki.etykiety).
  */
  let etykietyStanow = {};
  let plakietkiStanow = {};

  const elWiersze = document.getElementById('wiersze');
  const elStatus = document.getElementById('status');
  const elPodsumowanie = document.getElementById('podsumowanie');
  const elDodaj = document.getElementById('przycisk-dodaj');

  let timerStatusu = null;

  function pokazStatus(tekst, typ) {
    elStatus.textContent = tekst;
    elStatus.className = 'status ' + (typ || '');
    clearTimeout(timerStatusu);
    timerStatusu = setTimeout(
      () => {
        elStatus.textContent = '';
        elStatus.className = 'status';
      },
      typ === 'blad' ? 8000 : 1500
    );
  }

  // ==========================================================================
  // Komorki
  // ==========================================================================

  /*
    Kazdy budowniczy dostaje rekord `p` i opis kolumny `k` z polaProjektow.KOLUMNY.
    Wiersz sklada z nich zbudujWiersz - patrz KOMORKI nizej.
  */
  function komorkaId(p, k) {
    const td = document.createElement('td');
    td.className = k.klasa;
    td.textContent = p.id;
    return td;
  }

  /** Komorka tekstowa (contenteditable). Zapis przy opuszczeniu pola. */
  function komorkaTekst(p, k) {
    const { pole, klasa } = k;
    const td = document.createElement('td');
    td.className = klasa;
    td.dataset.pole = pole;
    td.contentEditable = 'true';
    // textContent, nie innerHTML - tresc od uzytkownika nigdy nie jest HTML-em.
    td.textContent = p[pole] ?? '';

    td.addEventListener('blur', () => {
      const nowa = td.textContent.trim();
      const rekord = projekty.get(p.id);
      if (!rekord) return;
      if (nowa === (rekord[pole] ?? '')) return;
      zapisz(td.closest('tr'), pole, nowa);
    });

    td.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        td.blur();
      }
      if (e.key === 'Escape') {
        const rekord = projekty.get(p.id);
        td.textContent = rekord ? rekord[pole] ?? '' : '';
        td.blur();
      }
    });

    return td;
  }

  /** Status projektu - ta sama zamknieta lista co stan zadania. */
  function komorkaStatusu(p, k) {
    const td = document.createElement('td');
    td.className = k.klasa;
    td.dataset.pole = k.pole;

    const select = document.createElement('select');
    for (const s of stany) {
      const etykieta = etykietyStanow[s] || s;
      select.appendChild(new Option(plakietkiStanow[s] ? `${plakietkiStanow[s]} ${etykieta}` : etykieta, s));
    }

    // Wartosc spoza slownika dopisujemy, zeby edycja innej kolumny
    // nie podmienila jej po cichu na pierwsza z listy.
    if (p.status && !stany.includes(p.status)) {
      select.appendChild(new Option(p.status + ' (spoza listy)', p.status));
    }

    select.value = p.status ?? '';
    select.addEventListener('change', () => zapisz(td.closest('tr'), 'status', select.value));

    td.appendChild(select);
    return td;
  }

  /** Licznik ukonczonych zadan wraz z paskiem postepu. */
  function komorkaPostepu(p, k) {
    const td = document.createElement('td');
    td.className = k.klasa;
    td.dataset.wyliczane = k.pole;

    const lacznie = p.zadan_lacznie ?? 0;
    const ukonczone = p.zadan_ukonczonych ?? 0;

    td.appendChild(document.createTextNode(`${ukonczone}/${lacznie}`));

    // Pasek tylko wtedy, gdy jest co pokazywac - przy zerze bylby mylacy.
    if (lacznie > 0) {
      const tlo = document.createElement('span');
      tlo.className = 'slupek slupek-tlo';
      const wyp = document.createElement('span');
      wyp.className = 'slupek';
      wyp.style.width = `${(100 * ukonczone) / lacznie}%`;
      tlo.appendChild(wyp);
      td.appendChild(tlo);
    }

    td.title = `Completed tasks: ${ukonczone} of ${lacznie}`;
    return td;
  }

  function komorkaUsun(p) {
    const td = document.createElement('td');
    td.className = 'kol-akcje';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'usun';
    btn.textContent = '×';
    btn.title = 'Delete project (tasks stay, they are only unlinked)';
    btn.addEventListener('click', () => usunProjekt(p.id));

    td.appendChild(btn);
    return td;
  }

  // Budowniczy komorki dla kazdego `typ` z polaProjektow.KOLUMNY.
  const KOMORKI = {
    id: komorkaId,
    tekst: komorkaTekst,
    wybor: komorkaStatusu,
    postep: komorkaPostepu,
  };

  function zbudujWiersz(p) {
    const tr = document.createElement('tr');
    tr.dataset.id = p.id;
    tr.dataset.stan = p.status; // CSS wyszarza wiersze "Zrobione"

    /*
      KOLEJNOSC KOLUMN pochodzi z polaProjektow.KOLUMNY i musi sie zgadzac
      z naglowkami w public/projekty.html (pilnuje smoke test). Podpis pola idzie
      do data-etykieta: na komputerze nic nie zmienia, na telefonie podpisuje pole karty.
    */
    for (const k of polaProjektow.KOLUMNY) {
      const td = KOMORKI[k.typ](p, k);
      td.dataset.etykieta = k.etykieta;
      tr.appendChild(td);
    }
    tr.appendChild(komorkaUsun(p));
    return tr;
  }

  // ==========================================================================
  // Renderowanie
  // ==========================================================================

  function renderuj() {
    // Kolejnosc po id - projektow jest niewiele, wiec sortowanie po kolumnach
    // bylo by tu nadmiarowe.
    const lista = [...projekty.values()].sort((a, b) => a.id - b.id);
    elWiersze.replaceChildren(...lista.map(zbudujWiersz));
    odswiezPodsumowanie();
  }

  function odswiezPodsumowanie() {
    const lista = [...projekty.values()];
    const ukonczonych = lista.filter((p) => p.status === 'Zrobione').length;
    elPodsumowanie.textContent =
      lista.length === 0
        ? 'No projects.'
        : `Projects: ${lista.length} (completed: ${ukonczonych})`;
  }

  /*
    Synchronizuje wiersz z lokalna kopia danych BEZ przebudowy tabeli.

    Wczesniej kazdy zapis wolal renderuj(), czyli budowal wszystkie wiersze od nowa.
    Kto po zmianie nazwy od razu przeszedl do opisu i zaczal pisac, tracil wszystko,
    co wpisal, zanim wrocila odpowiedz serwera - komorka z kursorem byla wyrzucana
    z dokumentu (zlapane testem w przegladarce: "Opis z karty" zapisalo sie jako "Opis z").
    Kolejnosc wierszy idzie po id, wiec zapis nigdy jej nie zmienia.
  */
  function zaktualizujWiersz(tr) {
    const p = projekty.get(Number(tr.dataset.id));
    if (!p) return;
    tr.dataset.stan = p.status;

    for (const td of tr.querySelectorAll('[data-pole]')) {
      // Pola, w ktorym ktos wlasnie pisze, nie ruszamy.
      if (td.contains(document.activeElement)) continue;
      const kontrolka = td.querySelector('select, input');
      const wartosc = p[td.dataset.pole] ?? '';
      if (kontrolka) kontrolka.value = wartosc;
      else td.textContent = wartosc;
    }
  }

  function przywrocKomorke(tr, pole) {
    const p = projekty.get(Number(tr.dataset.id));
    const td = tr.querySelector(`[data-pole="${pole}"]`);
    if (!p || !td) return;

    const kontrolka = td.querySelector('select, input');
    if (kontrolka) kontrolka.value = p[pole] ?? '';
    else td.textContent = p[pole] ?? '';
  }

  // ==========================================================================
  // Operacje na danych
  // ==========================================================================

  async function zapisz(tr, pole, wartosc) {
    const id = Number(tr.dataset.id);
    try {
      const zaktualizowany = await api.patch(`/api/projekty/${id}`, { [pole]: wartosc });

      /*
        Odpowiedz PATCH-a nie zawiera licznikow zadan (liczy je tylko GET),
        wiec zachowujemy je z poprzedniej wersji rekordu - inaczej "X/Y"
        znikaloby po kazdej edycji nazwy.
      */
      const poprzedni = projekty.get(id) ?? {};
      projekty.set(id, {
        ...zaktualizowany,
        zadan_lacznie: poprzedni.zadan_lacznie ?? 0,
        zadan_ukonczonych: poprzedni.zadan_ukonczonych ?? 0,
      });

      tr.classList.remove('blad-zapisu');
      zaktualizujWiersz(tr);
      odswiezPodsumowanie();
      pokazStatus('saved', 'ok');
    } catch (e) {
      tr.classList.add('blad-zapisu');
      przywrocKomorke(tr, pole);
      pokazStatus(e.message, 'blad');
    }
  }

  async function dodajProjekt() {
    try {
      const nowy = await api.post('/api/projekty');
      projekty.set(nowy.id, { ...nowy, zadan_lacznie: 0, zadan_ukonczonych: 0 });
      renderuj();

      const tr = elWiersze.querySelector(`tr[data-id="${nowy.id}"]`);
      if (tr) {
        // Zaznaczamy nazwe zastepcza, zeby pierwsze wpisane znaki ja nadpisaly.
        const td = tr.querySelector('[data-pole="nazwa"]');
        td.focus();
        const zakres = document.createRange();
        zakres.selectNodeContents(td);
        const zaznaczenie = window.getSelection();
        zaznaczenie.removeAllRanges();
        zaznaczenie.addRange(zakres);
      }
    } catch (e) {
      pokazStatus(e.message, 'blad');
    }
  }

  async function usunProjekt(id) {
    const p = projekty.get(id);
    const ile = p ? p.zadan_lacznie ?? 0 : 0;

    /*
      Ostrzezenie MUSI mowic, co dzieje sie z zadaniami - inaczej latwo
      pomyslec, ze usuwa sie je razem z projektem. Klucz obcy ma ON DELETE
      SET NULL, wiec zadania zostaja i tylko traca przypisanie.
    */
    const opis =
      ile > 0
        ? `Delete project „${p.nazwa}"?\n\n${ile} ${ile === 1 ? 'task will be' : 'tasks will be'} UNLINKED, but NOT deleted — they stay as loose tasks.`
        : `Delete project „${p ? p.nazwa : id}"?`;
    if (!confirm(opis)) return;

    try {
      await api.usun(`/api/projekty/${id}`);
      projekty.delete(id);
      renderuj();
      pokazStatus(ile > 0 ? `deleted, tasks unlinked: ${ile}` : 'deleted', 'ok');
    } catch (e) {
      pokazStatus(e.message, 'blad');
    }
  }

  // ==========================================================================
  // Start
  // ==========================================================================

  async function start() {
    try {
      const [slowniki, lista] = await Promise.all([
        api.get('/api/slowniki'),
        api.get('/api/projekty'),
      ]);
      stany = slowniki.stany;
      etykietyStanow = (slowniki.etykiety && slowniki.etykiety.stany) || {};
      plakietkiStanow = (slowniki.plakietkiZadan && slowniki.plakietkiZadan.STANY) || {};

      projekty.clear();
      for (const p of lista) projekty.set(p.id, p);
      renderuj();
    } catch (e) {
      pokazStatus('Could not load data: ' + e.message, 'blad');
    }
  }

  elDodaj.addEventListener('click', dodajProjekt);

  start();
})();
