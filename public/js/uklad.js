/*
  Menu "wiecej" w naglowku (przycisk ⋯).

  Na telefonie Eksport i Import chowaja sie za przyciskiem, zeby naglowek
  miescil sie w jednej linii. Na szerszym ekranie przycisk jest ukryty w CSS,
  a akcje stoja w pasku jak wczesniej - ten skrypt niczego tam nie zmienia,
  bo atrybut data-menu-otwarte dziala tylko w regulach dla waskiego ekranu.

  Stan menu niesie atrybut na <header> i aria-expanded na przycisku. CSS
  reaguje na atrybut, czytnik ekranu na aria-expanded - oba zmienia jedna funkcja,
  wiec nie moga sie rozjechac.
*/
(function () {
  'use strict';

  const przycisk = document.getElementById('przycisk-wiecej');
  const akcje = document.getElementById('akcje-dodatkowe');
  if (!przycisk || !akcje) return;
  const naglowek = przycisk.closest('header');

  function ustaw(otwarte) {
    przycisk.setAttribute('aria-expanded', String(otwarte));
    if (otwarte) naglowek.dataset.menuOtwarte = 'tak';
    else delete naglowek.dataset.menuOtwarte;
  }

  przycisk.addEventListener('click', () => {
    ustaw(przycisk.getAttribute('aria-expanded') !== 'true');
  });

  // Klikniecie przycisku w menu (Eksport, Import) wykonuje akcje i zamyka menu.
  // Lista wyboru zrodla importu go NIE zamyka - to ustawienie przed Importem.
  akcje.addEventListener('click', (e) => {
    if (e.target.closest('button')) ustaw(false);
  });

  // Dotkniecie poza menu albo Escape zamyka je, jak kazde menu w systemie.
  document.addEventListener('click', (e) => {
    if (!przycisk.contains(e.target) && !akcje.contains(e.target)) ustaw(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ustaw(false);
  });
})();
