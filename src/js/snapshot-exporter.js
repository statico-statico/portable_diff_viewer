  /* ========================================================================
   * 5. SNAPSHOT EXPORTER (Self-Contained Report HTML Builder)
   * ======================================================================== */
  var SnapshotExporter = (function () {
    function escapeJsonForScriptTag(obj) {
      return JSON.stringify(obj)
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
    }

    function buildSnapshotHtml(shellHtml, snapshotData) {
      var safeJson = escapeJsonForScriptTag(snapshotData);
      var replaced = false;
      var out = String(shellHtml).replace(
        /<script id="embedded-diff-data" type="application\/json">[\s\S]*?<\/script>/i,
        function () {
          replaced = true;
          return '<script id="embedded-diff-data" type="application/json">' + safeJson + '<' + '/script>';
        }
      );
      if (!replaced) {
        throw new Error('No se encontró la etiqueta #embedded-diff-data en la plantilla HTML.');
      }
      return out;
    }

    function parseEmbeddedSnapshotFromHtml(htmlString) {
      var m = String(htmlString).match(/<script id="embedded-diff-data" type="application\/json">([\s\S]*?)<\/script>/i);
      if (!m) return null;
      var raw = m[1].trim();
      if (!raw || raw === 'null') return null;
      return JSON.parse(raw);
    }

    return {
      escapeJsonForScriptTag: escapeJsonForScriptTag,
      buildSnapshotHtml: buildSnapshotHtml,
      parseEmbeddedSnapshotFromHtml: parseEmbeddedSnapshotFromHtml
    };
  })();

