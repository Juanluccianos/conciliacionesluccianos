/* Lee el archivo de tesorería por detrás (Web Worker), para que la pantalla no se trabe. */
importScripts('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', 'motor.js' + self.location.search);
self.onmessage = (e) => {
  try { self.postMessage({ ok: true, ctas: self.Motor.fotoLibro(e.data) }); }
  catch (err) { self.postMessage({ ok: false, error: String(err && err.message || err) }); }
};
