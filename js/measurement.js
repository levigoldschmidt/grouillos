const ns = 'http://www.w3.org/2000/svg';

export function dimensionSummary(width, height) {
  if (!(width > 0 && height > 0)) return '';
  const format = value => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value);
  return [20, 50, 100, 200, 500].map(scale =>
    `1:${scale} : ${format(width * 10 / scale)} × ${format(height * 10 / scale)} mm`
  ).join(' · ');
}

export function createMeasurement(container, source, onChange) {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const box = (doc.documentElement.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) throw new Error('ViewBox invalide pour la mesure.');
  doc.documentElement.setAttribute('width', String(box[2]));
  doc.documentElement.setAttribute('height', String(box[3]));
  doc.documentElement.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc.documentElement)], { type: 'image/svg+xml' }));
  const preview = document.createElement('div');
  preview.className = 'measure-preview checkerboard';
  const image = document.createElement('img');
  image.alt = 'Aperçu du grouillo à mesurer';
  image.src = url;
  const overlay = document.createElementNS(ns, 'svg');
  overlay.setAttribute('viewBox', box.join(' '));
  overlay.setAttribute('aria-label', 'Mesure entre deux points');
  const line = document.createElementNS(ns, 'line');
  line.setAttribute('class', 'measure-line');
  const handles = ['a', 'b'].map(key => {
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('class', 'measure-handle');
    circle.setAttribute('r', String(Math.max(box[2], box[3]) / 100));
    circle.dataset.point = key;
    return circle;
  });
  line.hidden = true;
  handles.forEach(handle => { handle.style.display = 'none'; });
  overlay.append(line, ...handles);
  preview.append(image, overlay);
  const controls = document.createElement('div');
  controls.className = 'measure-controls';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'button';
  toggle.textContent = 'Mesurer 2 points';
  toggle.setAttribute('aria-pressed', 'false');
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'button';
  reset.textContent = 'Réinitialiser la ligne';
  const label = document.createElement('label');
  label.className = 'field';
  const labelText = document.createElement('span');
  labelText.textContent = 'DISTANCE RÉELLE (cm)';
  const distance = document.createElement('input');
  distance.type = 'number';
  distance.min = '0.001';
  distance.step = 'any';
  distance.disabled = true;
  label.append(labelText, distance);
  controls.append(toggle, reset, label);
  const summary = document.createElement('p');
  summary.className = 'export-dimensions';
  const coordinates = document.createElement('p');
  coordinates.className = 'helper';
  coordinates.textContent = 'Maj : axe horizontal ou vertical. Accrochage aux bords du dessin.';
  container.replaceChildren(preview, controls, coordinates, summary);

  let a = null, b = null, hovering = null, dragging = null;
  function draw() {
    const end = b || hovering;
    line.style.display = a && end ? '' : 'none';
    if (a && end) {
      line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
      line.setAttribute('x2', end.x); line.setAttribute('y2', end.y);
    }
    [a, b].forEach((point, index) => {
      handles[index].style.display = point ? '' : 'none';
      if (point) { handles[index].setAttribute('cx', point.x); handles[index].setAttribute('cy', point.y); }
    });
    distance.disabled = !(a && b);
  }
  function pointFor(event, anchor) {
    const matrix = overlay.getScreenCTM();
    if (!matrix) throw new Error('Aperçu de mesure indisponible.');
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    point.x = Math.max(box[0], Math.min(box[0] + box[2], point.x));
    point.y = Math.max(box[1], Math.min(box[1] + box[3], point.y));
    const tolerance = 6 / Math.max(0.001, Math.hypot(matrix.a, matrix.b));
    if (point.x - box[0] < tolerance) point.x = box[0];
    if (box[0] + box[2] - point.x < tolerance) point.x = box[0] + box[2];
    if (point.y - box[1] < tolerance) point.y = box[1];
    if (box[1] + box[3] - point.y < tolerance) point.y = box[1] + box[3];
    if (event.shiftKey && anchor) {
      if (Math.abs(point.x - anchor.x) >= Math.abs(point.y - anchor.y)) point.y = anchor.y;
      else point.x = anchor.x;
    }
    coordinates.textContent = `X ${point.x.toFixed(2)} · Y ${point.y.toFixed(2)} — Maj : verrouillage d’axe, accrochage aux bords.`;
    return point;
  }
  function apply() {
    if (!a || !b || !distance.validity.valid) return;
    const real = Number(distance.value), length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(real > 0 && length > 0)) { summary.textContent = 'La distance doit être supérieure à zéro.'; return; }
    const width = Math.round(box[2] * real / length * 10) / 10;
    const height = Math.round(box[3] * real / length * 10) / 10;
    if (!(width > 0 && height > 0)) { summary.textContent = 'Dimensions trop petites pour être arrondies au millimètre.'; return; }
    summary.textContent = dimensionSummary(width, height);
    onChange({ width, height });
  }
  toggle.addEventListener('click', () => {
    const enabled = toggle.getAttribute('aria-pressed') !== 'true';
    toggle.setAttribute('aria-pressed', String(enabled));
    preview.classList.toggle('measuring', enabled);
  });
  reset.addEventListener('click', () => { a = null; b = null; hovering = null; distance.value = ''; summary.textContent = ''; draw(); });
  overlay.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (event.target.dataset.point && a && b) {
      dragging = event.target.dataset.point;
      overlay.setPointerCapture(event.pointerId);
    } else if (!a) a = pointFor(event);
    else if (!b) { b = pointFor(event, a); hovering = null; apply(); }
    draw();
  });
  overlay.addEventListener('pointermove', event => {
    if (dragging === 'a') a = pointFor(event, b);
    else if (dragging === 'b') b = pointFor(event, a);
    else if (a && !b) hovering = pointFor(event, a);
    else { pointFor(event); return; }
    draw();
    if (dragging) apply();
  });
  overlay.addEventListener('pointerup', () => { dragging = null; });
  overlay.addEventListener('pointercancel', () => { dragging = null; });
  distance.addEventListener('input', apply);
  draw();
  return { destroy() { URL.revokeObjectURL(url); container.replaceChildren(); }, setSummary(width, height) { summary.textContent = dimensionSummary(width, height); } };
}
