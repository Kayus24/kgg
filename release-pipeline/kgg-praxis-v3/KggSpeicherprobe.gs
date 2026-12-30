// Separate Speicherprobe für den Apps-Script-Editor. Kein Web-Endpunkt.
// Nur der erweiterte Dienst Drive v3 mit drive.file ist erforderlich.
// Bei unklarem Bestand zuerst den privaten Ordner und die Nutzereigenschaften
// KGG_SPEICHERPROBE_V3 und KGG_SPEICHERPROBE_V3_DATEIEN abgleichen.
// Keinen Zustand automatisch löschen. Kein Netzaufruf außerhalb von Google Drive.
function kggLaborMuster_() {
  // Vorhandene synthetische Testbilder, 40 × 30 Pixel.
  return {
    id: 'labor-001',
    name: 'KGG Laborübung',
    stufen: ['Stufe 1', 'Stufe 2'],
    bilder: [
      'iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADRv8uKAAAALElEQVR4nO3NMQ0AAAgDsClBBP6lIAYZcDTp31TPiYjFYrFYLBaLxWKx+G+8815+jLE4i4AAAAAASUVORK5CYII=',
      'iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADRv8uKAAAAK0lEQVR4nO3NMQ0AAAgDsCmZf1GIQQYcTfo3056IWCwWi8VisVgsFov/xgsV3yDM1jw9QgAAAABJRU5ErkJggg=='
    ]
  };
}

function kggSpeicherprobeSchreiben() {
  if (arguments.length) throw Error('Keine externen Daten erlaubt.');
  return kggLaborPruefen_(true);
}

function kggSpeicherprobeLesen() {
  if (arguments.length) throw Error('Keine externen Daten erlaubt.');
  return kggLaborPruefen_(false);
}

function kggLaborSha_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function kggLaborDateien_() {
  const probe = kggLaborMuster_();
  const bilder = probe.bilder.map(function (data, i) {
    return Utilities.newBlob(Utilities.base64Decode(data), 'image/png', 'bild-' + (i + 1) + '.png');
  });
  const datei = {
    id: probe.id, name: probe.name, stufen: probe.stufen,
    bilder: bilder.map(function (bild) {
      return {datei: bild.getName(), sha256: kggLaborSha_(bild.getBytes())};
    })
  };
  return bilder.concat(Utilities.newBlob(JSON.stringify(datei), 'application/json', 'uebung.json'));
}

function kggLaborFelder_() {
  return 'id,name,mimeType,shared,ownedByMe,trashed,parents,appProperties,size,sha256Checksum';
}

function kggLaborListe_(q,felder) {
  const seite = Drive.Files.list({spaces:'drive', q:q, pageSize:10,
    fields:'nextPageToken,incompleteSearch,files(' + felder + ')'});
  if (seite.incompleteSearch || seite.nextPageToken || !Array.isArray(seite.files)) {
    throw Error('Bestand unklar. Testordner manuell prüfen.');
  }
  return seite.files;
}

function kggLaborOrdnerSuche_() {
  return kggLaborListe_("trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='kggProbe' and value='kgg-labor-03' }", 'id');
}

function kggLaborZustand_() {
  const props = PropertiesService.getUserProperties();
  const ziel = JSON.parse(props.getProperty('KGG_SPEICHERPROBE_V3') || 'null');
  const dateien = props.getProperty('KGG_SPEICHERPROBE_V3_DATEIEN');
  if (Boolean(ziel) !== Boolean(dateien)) throw Error('Testordner manuell prüfen.');
  const geplant = JSON.parse(dateien || '[]');
  if (!Array.isArray(geplant)) throw Error('Testordner manuell prüfen.');
  return {ziel:ziel, geplant:geplant};
}

function kggSpeicherprobeVorbereiten() {
  if (arguments.length) throw Error('Keine externen Daten erlaubt.');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const gefunden = kggLaborOrdnerSuche_();
    const ziel = kggLaborZustand_().ziel;
    if (ziel ? gefunden.length !== 1 || ziel.id !== gefunden[0].id : gefunden.length !== 0) {
      throw Error('Testordner manuell prüfen.');
    }
    const ergebnis = {status:ziel ? 'VORHANDEN' : 'BEREIT', neu:0};
    console.log(JSON.stringify(ergebnis));
    return ergebnis;
  } finally {
    lock.releaseLock();
  }
}

function kggLaborPrivat_(obj) {
  if (obj.ownedByMe !== true || obj.shared !== false || obj.trashed !== false ||
      !obj.appProperties || obj.appProperties.kggProbe !== 'kgg-labor-03') {
    throw Error('Testobjekt muss privat und aktiv sein.');
  }
}

function kggLaborOrdner_(schreiben, ziel) {
  const props = PropertiesService.getUserProperties();
  const key = 'KGG_SPEICHERPROBE_V3';
  if (!ziel) {
    if (!schreiben) throw Error('Noch keine Speicherprobe vorhanden.');
    if (kggLaborOrdnerSuche_().length) throw Error('Testordner manuell prüfen.');
    const name = 'KGG_SYNC_TEST_' + Utilities.getUuid();
    props.setProperty(key, JSON.stringify({name:name}));
    props.setProperty(key + '_DATEIEN', '[]');
    const ordner = Drive.Files.create({name:name, mimeType:'application/vnd.google-apps.folder',
      appProperties:{kggProbe:'kgg-labor-03'}});
    ziel = {id:ordner.id, name:name};
    props.setProperty(key, JSON.stringify(ziel));
  }
  if (!ziel.id || !/^[a-zA-Z0-9_-]+$/.test(ziel.id) || !/^KGG_SYNC_TEST_[a-f0-9-]{36}$/i.test(ziel.name)) {
    throw Error('Unterbrochene Anlage. Testordner manuell prüfen.');
  }
  const ordner = Drive.Files.get(ziel.id, {fields:kggLaborFelder_()});
  if (ordner.name !== ziel.name || ordner.mimeType !== 'application/vnd.google-apps.folder') {
    throw Error('Abweichender Testordner.');
  }
  kggLaborPrivat_(ordner);
  return ordner;
}

function kggLaborDatei_(datei, muster, ordner) {
  kggLaborPrivat_(datei);
  if (!datei.parents || datei.parents.length !== 1 || datei.parents[0] !== ordner.id ||
      datei.name !== muster.getName() || datei.mimeType !== muster.getContentType() ||
      Number(datei.size) !== muster.getBytes().length ||
      datei.sha256Checksum !== kggLaborSha_(muster.getBytes())) {
    throw Error('Datei stimmt nicht mit der Speicherprobe überein.');
  }
}

function kggLaborBestand_(ordner, soll) {
  const liste = kggLaborListe_("'" + ordner.id + "' in parents and trashed=false", kggLaborFelder_());
  const vorhanden = [];
  for (const datei of liste) {
    if (datei.mimeType === 'application/vnd.google-apps.folder') throw Error('Unerwarteter Unterordner.');
    const name = datei.name;
    const muster = soll.find(function (b) { return b.getName() === name; });
    if (!muster || vorhanden.indexOf(name) !== -1) throw Error('Fremde oder doppelte Datei.');
    kggLaborDatei_(datei, muster, ordner);
    vorhanden.push(name);
  }
  if (vorhanden.indexOf('uebung.json') !== -1 && vorhanden.length !== soll.length) {
    throw Error('Abgeschlossene Probe ist unvollständig.');
  }
  return liste;
}

function kggLaborBeschreibung_(liste, soll) {
  const id = liste.find(function (f) { return f.name === 'uebung.json'; }).id;
  let daten = Drive.Files.get(id, {alt:'media'});
  if (daten && typeof daten.getDataAsString === 'function') daten = daten.getDataAsString('UTF-8');
  if (typeof daten === 'string') daten = JSON.parse(daten);
  const probe = kggLaborMuster_();
  if (!daten || daten.id !== probe.id || daten.name !== probe.name ||
      JSON.stringify(daten.stufen) !== JSON.stringify(probe.stufen) ||
      !Array.isArray(daten.bilder) || daten.bilder.length !== 2 ||
      daten.bilder.some(function (bild, i) {
        return bild.datei !== soll[i].getName() || bild.sha256 !== kggLaborSha_(soll[i].getBytes());
      })) throw Error('Beschreibung konnte nicht zurückgelesen werden.');
}

function kggLaborPruefen_(schreiben) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const soll = kggLaborDateien_();
    const props = PropertiesService.getUserProperties();
    const journal = 'KGG_SPEICHERPROBE_V3_DATEIEN';
    const zustand = kggLaborZustand_();
    const geplant = zustand.geplant;
    const ordner = kggLaborOrdner_(schreiben, zustand.ziel);
    let liste = kggLaborBestand_(ordner, soll);
    let bestand = liste.map(function (f) { return f.name; });
    let neu = 0;
    if (schreiben) {
      if (geplant.some(function (name) { return bestand.indexOf(name) === -1; })) {
        throw Error('Früherer Schreibversuch unbestätigt. Bestand erneut lesen oder manuell prüfen.');
      }
      // Die Beschreibung ist die letzte Datei und kennzeichnet den Abschluss.
      for (const blob of soll) {
        if (bestand.indexOf(blob.getName()) !== -1) continue;
        // Vor dem Aufruf vormerken. Nach verlorenem Ergebnis nur weiterarbeiten,
        // wenn Drive alle vorherigen Dateien eindeutig und vollständig auflistet.
        const erwartet = bestand.concat(blob.getName());
        props.setProperty(journal, JSON.stringify(erwartet));
        kggLaborPrivat_(Drive.Files.get(ordner.id, {fields:kggLaborFelder_()}));
        const neuAngelegt = Drive.Files.create({name:blob.getName(), mimeType:blob.getContentType(),
          parents:[ordner.id], appProperties:{kggProbe:'kgg-labor-03'}}, blob, {fields:'id'});
        kggLaborDatei_(Drive.Files.get(neuAngelegt.id, {fields:kggLaborFelder_()}), blob, ordner);
        neu++;
        liste = kggLaborBestand_(ordner, soll);
        bestand = liste.map(function (f) { return f.name; });
        if (erwartet.some(function (name) { return bestand.indexOf(name) === -1; })) {
          throw Error('Schreiben nicht bestätigt. Bestand erneut lesen.');
        }
      }
    }
    if (bestand.length !== soll.length) throw Error('Speicherprobe ist unvollständig.');
    kggLaborBeschreibung_(liste, soll);
    const ergebnis = {status: 'PASS', geprueft: bestand.length, neu: neu,
      sha256: soll.map(function (b) { return kggLaborSha_(b.getBytes()); })};
    console.log(JSON.stringify(ergebnis));
    return ergebnis;
  } finally {
    lock.releaseLock();
  }
}

// Der lokale Node-Test benutzt exakt diese beiden Testbilder.
if (typeof module !== 'undefined') module.exports = kggLaborMuster_;
