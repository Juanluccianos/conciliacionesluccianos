/* Lee el archivo de tesorería por detrás (Web Worker), para que la pantalla no se trabe. */
importScripts('lib/xlsx-0.20.3.min.js', 'motor.js' + self.location.search);
self.onmessage = (e) => {
  try { self.postMessage({ ok: true, ctas: self.Motor.fotoLibro(e.data) }); }
  catch (err) { self.postMessage({ ok: false, error: String(err && err.message || err) }); }
};
