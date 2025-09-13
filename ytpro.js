(() => {
  // Bootstrap loader: inject Material UI revamp
  try {
    const s = document.createElement('script');
    s.type = 'module';
    s.src = 'https://cdn.jsdelivr.net/gh/casv-sampletester/srmytpro@v4/app.mjs';
    document.head.appendChild(s);
  } catch (e) {
    console.error('[ytpro] module load failed', e);
  }
})();
