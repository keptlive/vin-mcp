/* VIN reader loader: keeps the Scan buttons ([data-vin-scan]) only where a camera or a photo can be used, and loads
   the reader (public/vin-reader/) on the first tap. Nothing else of the reader loads with the page. */
(() => {
  const buttons = document.querySelectorAll('[data-vin-scan]');
  const can = window.isSecureContext && 'Worker' in window && 'createImageBitmap' in window && !!document.createElement('canvas').getContext;
  if (!can) { buttons.forEach(button => { button.hidden = true; }); return; }
  let loading = null;
  const add = (tag, attrs) => new Promise((resolve, reject) => {
    const node = Object.assign(document.createElement(tag), attrs);
    node.onload = resolve;
    node.onerror = () => reject(new Error('load'));
    document.head.append(node);
  });
  const load = () => loading || (loading = Promise.all([
    add('link', {rel: 'stylesheet', href: '/vin-reader/reader.css?v=44ff9742679a'}),
    // the maker-code list comes with the reader: a barcode read runs the lookup only with a known maker code
    add('script', {src: '/vin-reader/vin-text.js?v=d7612275db12'}).then(() => Promise.all([
      add('script', {src: '/vin-reader/maker-codes.js?v=6a38a5467bee'}),
      add('script', {src: '/vin-reader/reader.js?v=0162f72fedf1'}),
    ])),
  ]).catch(err => { loading = null; throw err; }));
  for (const button of buttons) {
    button.addEventListener('click', async () => {
      const status = document.getElementById(button.dataset.vinScanStatus || '');
      button.setAttribute('aria-busy', 'true');
      try {
        await load();
        window.VinReader.open({input: document.getElementById(button.dataset.vinScan), opener: button, action: button.dataset.vinScanAction, status});
      } catch (err) {
        if (status) status.textContent = 'The VIN scanner could not load. Check the connection and try again.';
      } finally {
        button.removeAttribute('aria-busy');
      }
    });
  }
})();
