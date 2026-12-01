export function createCaptureTools(renderer) {
  const namespace = 'http://www.w3.org/2000/svg';
  const maxBytes = 16 * 1024 * 1024, maxDocumentBytes = 32 * 1024 * 1024, maxPixels = 8 * 1024 * 1024;
  let dialog, workspace, prefix, image, imageUrl, layers = [], selectedLayer, stream, cameraRequest = 0;
  let activeStroke, activePath, drawingPointer, busy = false, disposed = false, revision = 0, operationId = 0;
  const redo = new Map(), urls = new Set();
  const id = () => crypto.randomUUID();
  const q = selector => dialog.querySelector(selector);
  const selected = () => layers.find(layer => layer.id === selectedLayer);
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
  const filename = value => String(value || 'Progressive_Insurance_capture').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  const bytesHex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const sha256 = async blob => bytesHex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  function notice(text, error = false) {
    if (!dialog) return;
    q('[data-status]').textContent = text;
    q('[data-status]').classList.toggle('capture-error', error);
  }
  function controls() {
    if (!dialog) return;
    for (const button of dialog.querySelectorAll('[data-needs-image]')) button.disabled = !image || busy;
    q('[data-capture="workspace"]').disabled = busy;
    q('[data-capture="camera"]').disabled = busy;
    q('[data-capture="open"]').disabled = busy;
    q('[data-capture="photo"]').disabled = busy || !stream || q('video').readyState < 2;
    q('[data-capture="undo"]').disabled = busy || !selected()?.strokes.length;
    q('[data-capture="redo"]').disabled = busy || !(redo.get(selectedLayer)?.length);
    q('[data-overlay]').dataset.drawingDisabled = String(!image || !selected()?.visible || busy);
  }
  function stopCamera(message) {
    cameraRequest++;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    if (dialog) {
      q('video').pause();
      q('video').srcObject = null;
      q('[data-camera]').hidden = true;
      controls();
      if (message) notice(message);
    }
  }
  function revoke(url) { if (url) { URL.revokeObjectURL(url); urls.delete(url); } }
  function reset() {
    revision++;
    operationId++;
    busy = false;
    stopCamera();
    activeStroke = activePath = drawingPointer = undefined;
    revoke(imageUrl);
    image = imageUrl = undefined;
    layers = [];
    redo.clear();
    if (dialog) {
      q('[data-stage]').hidden = true;
      q('[data-empty]').hidden = false;
      q('[data-original]').removeAttribute('src');
      q('[data-caption]').textContent = '';
      renderLayers();
    }
  }
  function close() { reset(); dialog?.close(); }
  async function operation(fn) {
    if (busy) return;
    const current = revision;
    const request = ++operationId;
    busy = true;
    controls();
    try { await fn(current); }
    catch (error) { if (dialog?.open && current === revision) notice(error instanceof Error ? error.message : String(error), true); }
    finally { if (request === operationId) { busy = false; controls(); } }
  }
  function png(canvas) {
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG encoding failed.')), 'image/png'));
  }
  function objectUrl(blob) { const url = URL.createObjectURL(blob); urls.add(url); return url; }
  async function loadImage(blob) {
    if (blob.size > maxBytes || blob.type !== 'image/png') throw new Error('Choose a PNG no larger than 16 MB.');
    const header = await blob.slice(0, 24).arrayBuffer(), signature = new Uint8Array(header), view = new DataView(header);
    if (signature.length !== 24 || signature.slice(0, 8).join(',') !== '137,80,78,71,13,10,26,10' ||
      view.getUint32(8) !== 13 || signature.slice(12, 16).join(',') !== '73,72,68,82') throw new Error('The image does not contain valid PNG header bytes.');
    const width = view.getUint32(16), height = view.getUint32(20);
    if (!width || !height || width * height > maxPixels) throw new Error('The image exceeds the 8-megapixel capture limit.');
    const url = objectUrl(blob), decoded = new Image();
    try {
      decoded.src = url;
      await decoded.decode();
      if (decoded.naturalWidth !== width || decoded.naturalHeight !== height) throw new Error('Decoded image dimensions do not match its PNG header.');
      return {url, width: decoded.naturalWidth, height: decoded.naturalHeight};
    } catch (error) { revoke(url); throw error; }
  }
  async function useImage(blob, name, current, importedLayers) {
    const decoded = await loadImage(blob);
    let hash;
    try { hash = await sha256(blob); }
    catch (error) { revoke(decoded.url); throw error; }
    if (current !== revision || !dialog?.open) { revoke(decoded.url); return; }
    stopCamera();
    revoke(imageUrl);
    imageUrl = decoded.url;
    image = {blob, name: filename(name), sha256: hash, width: decoded.width, height: decoded.height};
    layers = importedLayers || [{id: id(), name: 'Annotations 1', visible: true, strokes: []}];
    selectedLayer = layers[0].id;
    redo.clear();
    q('[data-original]').src = imageUrl;
    q('[data-overlay]').setAttribute('viewBox', `0 0 ${image.width} ${image.height}`);
    q('[data-stage]').hidden = false;
    q('[data-empty]').hidden = true;
    q('[data-caption]').textContent = `${image.name} · ${image.width} × ${image.height} · original SHA-256 ${image.sha256}`;
    renderLayers();
    notice('Draw on the overlay. Save a snapshot to keep the original image and editable metadata layers together. No annotation changes the PNG.');
  }
  async function captureWorkspace(current) {
    stopCamera();
    notice('Capturing the visible workspace locally...');
    const width = innerWidth, height = innerHeight;
    const canvas = await renderer(workspace, {
      x: scrollX, y: scrollY, width, height,
      windowWidth: width, windowHeight: height,
      scale: Math.min(devicePixelRatio || 1, 2, Math.sqrt(maxPixels / (width * height)) * .999),
      backgroundColor: '#f3f8fc', logging: false, useCORS: false, allowTaint: false,
      ignoreElements: element => element.classList?.contains('flobot-capture'),
      onclone: document => {
        document.querySelectorAll('.flobot-capture').forEach(element => element.remove());
        document.querySelectorAll('input[type="password"]').forEach(input => { input.value = ''; input.placeholder = 'Hidden in snapshot'; });
        document.querySelectorAll('.widget .flipper').forEach(flipper => {
          const back = flipper.closest('.widget').classList.contains('flipped');
          flipper.style.transform = 'none';
          for (const face of flipper.querySelectorAll(':scope > .face')) {
            face.style.display = face.classList.contains('back') === back ? '' : 'none';
            face.style.transform = 'none';
          }
        });
      }
    });
    await useImage(await png(canvas), `${prefix}_workspace_${stamp()}.png`, current);
    if (dialog?.open && current === revision && workspace.querySelector('iframe, video')) notice('Snapshot captured. Browser security can omit embedded video or cross-origin frames; inspect the image before saving.');
  }
  async function startCamera(current) {
    stopCamera();
    const request = cameraRequest;
    if (!navigator.mediaDevices?.getUserMedia || !isSecureContext) throw new Error('Camera access needs a secure browser context. Open this file directly or use the local Flobot service in Edge.');
    notice('Waiting for camera permission. Audio is never requested.');
    let acquired;
    try { acquired = await navigator.mediaDevices.getUserMedia({video: {width: {ideal: 1280}, height: {ideal: 720}, facingMode: 'user'}, audio: false}); }
    catch (error) {
      const messages = {NotAllowedError: 'Camera permission was denied. Allow camera access in your browser or Windows privacy settings, then try again.',
        NotFoundError: 'No camera was found. Connect a camera and try again.',
        NotReadableError: 'The camera is busy or unavailable. Close the other camera application and try again.',
        OverconstrainedError: 'This camera cannot provide the requested video. Check its device settings.'};
      throw new Error(messages[error.name] || `Camera could not start: ${error.message || error.name}`);
    }
    if (request !== cameraRequest || current !== revision || !dialog?.open || document.hidden) { acquired.getTracks().forEach(track => track.stop()); return; }
    stream = acquired;
    q('[data-camera]').hidden = false;
    q('video').srcObject = stream;
    try { await q('video').play(); }
    catch (error) {
      if (current !== revision || request !== cameraRequest) return;
      stopCamera(); throw error;
    }
    if (current !== revision || request !== cameraRequest || !dialog?.open || document.hidden) { acquired.getTracks().forEach(track => track.stop()); return; }
    stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => stopCamera('The camera stopped. Start it again to take a photo.'), {once: true}));
    notice('Camera is on. Take photo captures one frame and stops the camera; Stop camera or Close also releases it. Nothing is uploaded.');
    controls();
  }
  async function takePhoto(current) {
    const video = q('video');
    if (!stream || video.readyState < 2 || !video.videoWidth) throw new Error('Wait for a live camera preview before taking a photo.');
    const canvas = document.createElement('canvas'), scale = Math.min(1, Math.sqrt(maxPixels / (video.videoWidth * video.videoHeight)));
    canvas.width = Math.floor(video.videoWidth * scale);
    canvas.height = Math.floor(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    stopCamera();
    await useImage(await png(canvas), `${prefix}_photo_${stamp()}.png`, current);
  }
  function renderLayers() {
    if (!dialog) return;
    const choices = q('[data-layer]');
    choices.replaceChildren(...layers.map(layer => { const option = document.createElement('option'); option.value = layer.id; option.textContent = layer.name; return option; }));
    choices.value = selectedLayer || '';
    q('[data-layer-visible]').checked = !!selected()?.visible;
    q('[data-layer-name]').value = selected()?.name || '';
    const overlay = q('[data-overlay]');
    overlay.replaceChildren();
    for (const layer of layers.filter(layer => layer.visible)) {
      const group = document.createElementNS(namespace, 'g');
      group.dataset.layerId = layer.id;
      for (const stroke of layer.strokes) group.append(strokePath(stroke));
      overlay.append(group);
    }
    controls();
  }
  function strokePath(stroke) {
    const path = document.createElementNS(namespace, 'polyline');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', stroke.color);
    path.setAttribute('stroke-width', String(stroke.width));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    setPoints(path, stroke.points);
    return path;
  }
  function setPoints(path, points) {
    const values = points.length === 1 ? [...points, {x: points[0].x + .01, y: points[0].y}] : points;
    path.setAttribute('points', values.map(point => `${point.x},${point.y}`).join(' '));
  }
  function point(event) {
    const rect = q('[data-overlay]').getBoundingClientRect();
    return {x: Math.round(Math.max(0, Math.min(image.width, (event.clientX - rect.left) * image.width / rect.width)) * 100) / 100,
      y: Math.round(Math.max(0, Math.min(image.height, (event.clientY - rect.top) * image.height / rect.height)) * 100) / 100};
  }
  function endStroke(commit) {
    if (!activeStroke) return;
    if (commit) { selected().strokes.push(activeStroke); redo.delete(selectedLayer); }
    activeStroke = activePath = drawingPointer = undefined;
    renderLayers();
  }
  function imageMetadata() { return {fileName: image.name, mediaType: 'image/png', sha256: image.sha256, width: image.width, height: image.height}; }
  function metadata() { return {schemaVersion: '1.0.0', type: 'FlobotSnapshot', createdAt: new Date().toISOString(), coordinateSpace: 'image-pixels', image: imageMetadata(), layers}; }
  async function dataUrl(blob) {
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read the original image.')); reader.readAsDataURL(blob); });
  }
  function download(name, blob) {
    const url = objectUrl(blob), link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => revoke(url), 60000);
  }
  async function save(kind) {
    if (!image) throw new Error('Capture or open an image first.');
    endStroke(true);
    if (kind === 'original') download(image.name, image.blob);
    else {
      const value = metadata();
      if (kind === 'snapshot') value.image.dataUrl = await dataUrl(image.blob);
      const blob = new Blob([JSON.stringify(value, null, 2) + '\n'], {type: 'application/json'});
      if (blob.size > maxDocumentBytes) throw new Error('This snapshot exceeds 32 MB. Save the original PNG and layer JSON separately.');
      download(image.name.replace(/\.png$/i, '') + (kind === 'snapshot' ? '.flobot-snapshot.json' : '.layers.json'), blob);
    }
    notice(kind === 'original' ? 'Saved the unchanged original PNG. Annotations are not baked into it; save the snapshot or layer JSON to keep your drawing.' :
      'Saved editable annotation metadata. The original image bytes are unchanged. Snapshots include the image; layer-only JSON must be paired with the matching original.');
  }
  function validLayers(value, width, height) {
    if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error('A snapshot must contain 1-32 annotation layers.');
    const identifiers = new Set();
    let points = 0, strokes = 0;
    return value.map(layer => {
      if (!layer || typeof layer.id !== 'string' || layer.id.length > 100 || identifiers.has(layer.id) || typeof layer.name !== 'string' || layer.name.length > 100 ||
        typeof layer.visible !== 'boolean' || !Array.isArray(layer.strokes)) throw new Error('Invalid annotation layer.');
      identifiers.add(layer.id);
      return {id: layer.id, name: layer.name, visible: layer.visible, strokes: layer.strokes.map(stroke => {
        strokes++;
        if (strokes > 2000 || !stroke || typeof stroke.id !== 'string' || !stroke.id || stroke.id.length > 100 || stroke.tool !== 'pen' || !/^#[a-fA-F0-9]{6}$/.test(stroke.color) ||
          !Number.isFinite(stroke.width) || stroke.width < 1 || stroke.width > 128 || !Array.isArray(stroke.points) || !stroke.points.length) throw new Error('Invalid annotation stroke.');
        return {id: stroke.id, tool: 'pen', color: stroke.color, width: stroke.width, points: stroke.points.map(point => {
          if (++points > 100000 || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.x > width || point.y < 0 || point.y > height) throw new Error('Invalid or oversized stroke coordinates.');
          return {x: point.x, y: point.y};
        })};
      })};
    });
  }
  async function openFile(file, current) {
    if (!file || file.size > maxDocumentBytes) throw new Error('Choose a PNG up to 16 MB or a snapshot JSON up to 32 MB.');
    if (/\.png$/i.test(file.name)) {
      if (file.size > maxBytes) throw new Error('Choose a PNG no larger than 16 MB.');
      return useImage(new Blob([await file.arrayBuffer()], {type: 'image/png'}), file.name, current);
    }
    const value = JSON.parse(await file.text()), source = value.image;
    if (value.type !== 'FlobotSnapshot' || value.schemaVersion !== '1.0.0' || value.coordinateSpace !== 'image-pixels' || source?.mediaType !== 'image/png' ||
      !/^[a-f0-9]{64}$/.test(source.sha256) || !Number.isInteger(source.width) || !Number.isInteger(source.height) ||
      source.width <= 0 || source.height <= 0 || source.width * source.height > maxPixels) throw new Error('Invalid Flobot snapshot metadata.');
    const imported = validLayers(value.layers, source.width, source.height);
    if (source.dataUrl !== undefined) {
      if (typeof source.dataUrl !== 'string' || !/^data:image\/png;base64,[a-zA-Z0-9+/]*={0,2}$/.test(source.dataUrl)) throw new Error('Snapshot image must be an embedded PNG.');
      const binary = atob(source.dataUrl.split(',')[1]), bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      const blob = new Blob([bytes], {type: 'image/png'});
      if (blob.size > maxBytes) throw new Error('Snapshot original PNG exceeds 16 MB.');
      if (await sha256(blob) !== source.sha256) throw new Error('Snapshot original image SHA-256 does not match.');
      const decoded = await loadImage(blob);
      revoke(decoded.url);
      if (decoded.width !== source.width || decoded.height !== source.height) throw new Error('Snapshot image dimensions do not match its metadata.');
      return useImage(blob, source.fileName, current, imported);
    }
    if (current !== revision || !dialog?.open) return;
    if (!image || image.sha256 !== source.sha256 || image.width !== source.width || image.height !== source.height) throw new Error('Open the matching original PNG before importing its layer-only metadata.');
    layers = imported; selectedLayer = layers[0].id; redo.clear(); renderLayers();
    notice('Restored editable metadata layers over the matching, unchanged original image.');
  }
  function ensureDialog() {
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.className = 'flobot-capture';
    dialog.dataset.captureExclude = 'true';
    dialog.setAttribute('aria-labelledby', 'flobot-capture-title');
    dialog.innerHTML = `<header><h2 id="flobot-capture-title">Camera &amp; snapshot</h2><button type="button" data-capture="close" aria-label="Close camera and snapshot editor">Close</button></header>
      <p class="capture-notice">Local capture only. Webcam access starts only when you choose Start camera; audio is never requested. Drawing is stored as editable metadata layers, never painted into the original image. Nothing is uploaded or attached to an agent conversation.</p>
      <div class="capture-toolbar"><button type="button" class="capture-primary" data-capture="workspace">Capture workspace</button><button type="button" data-capture="camera">Start camera</button><button type="button" data-capture="open">Open PNG / snapshot</button></div>
      <p class="capture-notice" data-status role="status">Choose a capture source, or reopen a PNG and its annotation metadata.</p>
      <section class="capture-camera" data-camera hidden><video muted playsinline aria-label="Live camera preview"></video><div class="capture-toolbar"><button type="button" class="capture-primary" data-capture="photo" disabled>Take photo</button><button type="button" data-capture="stop">Stop camera</button></div></section>
      <div class="capture-toolbar"><label>Layer <select data-layer aria-label="Annotation layer"></select></label><button type="button" data-capture="layer" data-needs-image>Add layer</button><label>Name <input data-layer-name aria-label="Layer name" maxlength="100" size="15"></label><label><input type="checkbox" data-layer-visible>Visible</label><label>Pen <input type="color" data-color value="#e02938" aria-label="Pen color"></label><label>Width <input type="range" min="2" max="32" value="8" data-width aria-label="Pen width in image pixels"></label><button type="button" data-capture="undo" disabled>Undo stroke</button><button type="button" data-capture="redo" disabled>Redo stroke</button></div>
      <p class="capture-empty" data-empty>No image captured. Your camera is off.</p><div class="capture-stage" data-stage hidden><img class="capture-image" data-original alt="Unmodified captured image" draggable="false"><svg class="capture-overlay" data-overlay aria-label="Draw annotations over the original image" role="img"></svg></div>
      <p class="capture-caption" data-caption></p><div class="capture-toolbar"><button type="button" class="capture-primary" data-capture="snapshot" data-needs-image disabled>Save snapshot + layers</button><button type="button" data-capture="original" data-needs-image disabled>Save original PNG</button><button type="button" data-capture="layers" data-needs-image disabled>Save layers JSON</button></div>
      <p class="capture-caption">Save snapshot includes the original PNG and vector-layer metadata in one portable JSON file. Reopen it to keep drawing. PNG export deliberately excludes annotations.</p><input class="capture-file" type="file" accept=".png,.json,image/png,application/json" data-file>`;
    document.body.append(dialog);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
    dialog.addEventListener('click', event => {
      const action = event.target.closest('[data-capture]')?.dataset.capture;
      if (!action) return;
      if (action === 'close') return close();
      if (action === 'stop') return stopCamera('Camera stopped. No further frames are captured.');
      if (action === 'workspace') return void operation(captureWorkspace);
      if (action === 'camera') return void operation(startCamera);
      if (action === 'photo') return void operation(takePhoto);
      if (action === 'open') { q('[data-file]').click(); return; }
      if (action === 'layer' && image && layers.length < 32) { endStroke(true); const layer = {id: id(), name: `Annotations ${layers.length + 1}`, visible: true, strokes: []}; layers.push(layer); selectedLayer = layer.id; renderLayers(); }
      if (action === 'undo' && selected()?.strokes.length) { const removed = selected().strokes.pop(); redo.set(selectedLayer, [...(redo.get(selectedLayer) || []), removed]); renderLayers(); }
      if (action === 'redo' && redo.get(selectedLayer)?.length) {
        const stroke = redo.get(selectedLayer).at(-1);
        const count = layers.reduce((sum, layer) => sum + layer.strokes.length, 0);
        const points = layers.reduce((sum, layer) => sum + layer.strokes.reduce((total, item) => total + item.points.length, 0), 0);
        if (count >= 2000 || points + stroke.points.length > 100000) { notice('Annotation size limit reached. Save this snapshot before restoring another stroke.', true); return; }
        selected().strokes.push(redo.get(selectedLayer).pop()); renderLayers();
      }
      if (['snapshot', 'original', 'layers'].includes(action)) void operation(() => save(action));
    });
    q('[data-file]').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; if (file) void operation(current => openFile(file, current)); });
    q('[data-layer]').addEventListener('change', event => { const value = event.target.value; endStroke(true); selectedLayer = value; renderLayers(); });
    q('[data-layer-visible]').addEventListener('change', event => { if (selected()) { const checked = event.target.checked; endStroke(true); selected().visible = checked; renderLayers(); } });
    q('[data-layer-name]').addEventListener('change', event => { if (selected()) { selected().name = event.target.value.trim() || 'Annotations'; renderLayers(); } });
    const overlay = q('[data-overlay]');
    overlay.addEventListener('pointerdown', event => {
      if (!image || !selected()?.visible || busy || activeStroke || event.button !== 0) return;
      if (layers.reduce((total, layer) => total + layer.strokes.length, 0) >= 2000 ||
        layers.reduce((total, layer) => total + layer.strokes.reduce((count, stroke) => count + stroke.points.length, 0), 0) >= 90000) {
        notice('Annotation size limit reached. Save this snapshot before starting another.', true); return;
      }
      event.preventDefault();
      drawingPointer = event.pointerId;
      overlay.setPointerCapture(event.pointerId);
      activeStroke = {id: id(), tool: 'pen', color: q('[data-color]').value, width: Number(q('[data-width]').value), points: [point(event)]};
      activePath = strokePath(activeStroke);
      overlay.append(activePath);
    });
    overlay.addEventListener('pointermove', event => {
      if (!activeStroke || event.pointerId !== drawingPointer) return;
      const samples = event.getCoalescedEvents?.();
      for (const sample of samples?.length ? samples : [event]) if (activeStroke.points.length < 10000) activeStroke.points.push(point(sample));
      setPoints(activePath, activeStroke.points);
    });
    overlay.addEventListener('pointerup', event => { if (event.pointerId === drawingPointer) endStroke(true); });
    overlay.addEventListener('pointercancel', () => endStroke(false));
    overlay.addEventListener('lostpointercapture', () => endStroke(true));
    q('video').addEventListener('loadeddata', controls);
    controls();
  }
  const hidden = () => { if (document.hidden) stopCamera(stream ? 'Camera stopped because the workspace is no longer visible. Start it again when ready.' : undefined); };
  const leaving = () => stopCamera();
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', leaving);
  return {
    open(element, name = 'Progressive_Insurance') {
      if (disposed) return;
      if (!(element instanceof HTMLElement)) throw new Error('The workspace is not available for capture.');
      ensureDialog();
      workspace = element;
      prefix = filename(name);
      if (!dialog.open) { notice('Choose a capture source. Camera is off until you start it.'); dialog.showModal(); }
    },
    dispose() {
      disposed = true;
      reset();
      dialog?.remove(); dialog = undefined;
      for (const url of urls) revoke(url);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', leaving);
    }
  };
}
