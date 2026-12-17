/* SENTINELA — aplica tema e estado do menu antes da primeira pintura. */
(function () {
  var root = document.documentElement;
  var theme = 'light';
  var sidebar = 'expanded';
  try {
    var storedTheme = localStorage.getItem('sentinela-theme');
    if (storedTheme === 'dark' || storedTheme === 'light') theme = storedTheme;
    var storedSidebar = localStorage.getItem('sentinela-sidebar');
    if (storedSidebar === 'collapsed' || storedSidebar === 'expanded') sidebar = storedSidebar;
  } catch (error) {
    /* armazenamento indisponível: usa os padrões */
  }
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-sidebar', sidebar);
})();
