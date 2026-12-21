// Runs before first paint (external file keeps the CSP strict): applies the saved theme without a flash.
(function () {
  var t = localStorage.getItem('sh.theme') || 'system';
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
