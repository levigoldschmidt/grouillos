import { vectorize } from './vectorizer.js';
import { analyzeSheet, groupComponents, mergeMarked, extractGroup } from './division.js';
import { createMeasurement, dimensionSummary } from './measurement.js';

const $ = selector => document.querySelector(selector);
const ns = 'http://www.w3.org/2000/svg';

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(ns, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function zoomable(element) {
  let scale = 1, x = 0, y = 0, start = null;
  const update = () => { const image = element.querySelector('img'); if (image) image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; };
  element.addEventListener('wheel', event => { event.preventDefault(); scale = Math.max(1, Math.min(8, scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15))); if (scale === 1) x = y = 0; update(); }, { passive: false });
  element.addEventListener('pointerdown', event => { if (event.button !== 0) return; start = { x: event.clientX - x, y: event.clientY - y }; element.setPointerCapture(event.pointerId); });
  element.addEventListener('pointermove', event => { if (!start) return; x = event.clientX - start.x; y = event.clientY - start.y; update(); });
  element.addEventListener('pointerup', () => { start = null; });
  element.addEventListener('pointercancel', () => { start = null; });
  return () => { scale = 1; x = y = 0; update(); };
}

function styledSvg(item) {
  const doc = new DOMParser().parseFromString(item.source, 'image/svg+xml');
  const paths = [...doc.querySelectorAll('g#grouillo > path')];
  const palette = {
    classic: ['#000000', '#FFFFFF'],
    black: ['#000000', '#000000'],
    inverse: ['#FFFFFF', '#000000'],
    custom: [item.stroke, item.transparent ? 'none' : item.fill]
  };
  const [stroke, fill] = palette[item.style];
  for (const path of paths) {
    const outline = path.hasAttribute('data-outline');
    path.setAttribute('fill', outline ? fill : stroke);
    path.setAttribute('stroke', !outline && item.style === 'custom' && item.strokeWidth > 0 ? stroke : 'none');
    if (!outline && item.style === 'custom' && item.strokeWidth > 0) path.setAttribute('stroke-width', String(item.strokeWidth));
    else path.removeAttribute('stroke-width');
  }
  if (item.style === 'custom' && item.strokeWidth > 0) {
    const box = doc.documentElement.getAttribute('viewBox').split(/\s+/).map(Number);
    const pad = item.strokeWidth / 2;
    doc.documentElement.setAttribute('viewBox', `${box[0] - pad} ${box[1] - pad} ${box[2] + pad * 2} ${box[3] + pad * 2}`);
  }
  return new XMLSerializer().serializeToString(doc.documentElement);
}

function cropGroup(svg) {
  const group = svg.querySelector('g#grouillo');
  if (!group || !group.querySelector('path:not([data-outline])')) throw new Error('Conservez au moins un tracé noir.');
  const bounds = group.getBBox();
  if (!(bounds.width > 0 && bounds.height > 0)) throw new Error('Le tracé restant est vide.');
  svg.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`);
}

export function createWorkshop({ requireAdmin, getClient, categories, author, refresh, notify }) {
  const dialog = $('#vectorizer');
  const status = $('#vector-status');
  let file = null, fileUrl = null, sheetUrl = null, traced = null, sheet = null;
  let groups = [], items = [], step = 1, timer, request = 0, manual = false, busy = false;
  const measurements = [];
  const resetSourceZoom = zoomable($('#source-preview'));
  const resetVectorZoom = zoomable($('#vector-preview'));
  const report = error => { console.error(error); status.textContent = error.message || 'Opération impossible.'; };
  function setBusy(value) {
    busy = value;
    dialog.querySelector('[data-close="vectorizer"]').disabled = value;
    dialog.querySelector('.workshop-steps').inert = value;
    for (let i = 1; i <= 3; i++) $(`#workshop-step-${i}`).inert = value;
  }
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  function setStep(next) {
    if (busy || next === 2 && !sheet || next === 3 && !items.length) return;
    step = next;
    for (let i = 1; i <= 3; i++) $(`#workshop-step-${i}`).hidden = i !== next;
    document.querySelectorAll('.workshop-steps [data-workshop-step]').forEach(button => {
      button.disabled = Number(button.dataset.workshopStep) === 2 && !sheet || Number(button.dataset.workshopStep) === 3 && !items.length;
      if (Number(button.dataset.workshopStep) === next) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
  }
  function options() {
    return { threshold: Number($('#vector-threshold').value), smoothing: Number($('#vector-smoothing').value),
      thickness: Number($('#vector-thickness').value), specks: Number($('#vector-specks').value) };
  }
  function releaseItems() {
    measurements.splice(0).forEach(measure => measure.destroy());
    $('#workshop-items').replaceChildren();
  }
  function clearSheet() {
    sheet = null; groups = []; items = [];
    if (sheetUrl) URL.revokeObjectURL(sheetUrl);
    sheetUrl = null;
    $('#division-preview').replaceChildren();
    releaseItems();
  }
  function schedule() {
    clearTimeout(timer);
    const id = ++request;
    traced = null;
    clearSheet();
    $('#vector-next').disabled = true;
    setStep(1);
    if (!file) return;
    status.textContent = 'Vectorisation en cours…';
    timer = setTimeout(async () => {
      try {
        const source = await vectorize(file, options());
        if (id !== request || !requireAdmin()) return;
        traced = source;
        const img = document.createElement('img');
        img.alt = 'Aperçu du SVG vectorisé';
        const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
        img.onload = () => URL.revokeObjectURL(url);
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
        $('#vector-preview').replaceChildren(img);
        resetVectorZoom();
        $('#vector-next').disabled = false;
        status.textContent = 'Vérifiez les contours et le masque blanc sur le damier.';
      } catch (error) {
        if (id !== request) return;
        $('#vector-preview').replaceChildren();
        report(error);
      }
    }, 150);
  }
  function loadFile(next) {
    if (!next || !requireAdmin()) return;
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    file = next;
    fileUrl = URL.createObjectURL(file);
    const image = document.createElement('img');
    image.alt = 'Image source';
    image.src = fileUrl;
    $('#source-preview').replaceChildren(image);
    resetSourceZoom();
    schedule();
  }
  const drop = $('#drop-zone');
  drop.addEventListener('click', () => $('#image-file').click());
  drop.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('#image-file').click(); } });
  for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add('over'); });
  for (const type of ['dragleave', 'drop']) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove('over'); });
  drop.addEventListener('drop', event => loadFile(event.dataTransfer.files[0]));
  $('#image-file').addEventListener('change', event => { const selected = event.target.files[0]; event.target.value = ''; loadFile(selected); });
  for (const name of ['threshold', 'smoothing', 'thickness', 'specks']) {
    $(`#vector-${name}`).addEventListener('input', event => { $(`#${name}-value`).textContent = event.target.value; schedule(); });
  }
  document.querySelectorAll('[data-workshop-step]').forEach(button => button.addEventListener('click', () => setStep(Number(button.dataset.workshopStep))));

  function renderDivision() {
    const target = $('#division-preview');
    target.replaceChildren();
    if (sheetUrl) URL.revokeObjectURL(sheetUrl);
    sheetUrl = URL.createObjectURL(new Blob([sheet.source], { type: 'image/svg+xml' }));
    const svg = svgElement('svg', { viewBox: `0 0 ${sheet.width} ${sheet.height}`, preserveAspectRatio: 'xMidYMid meet' });
    const image = svgElement('image', { x: 0, y: 0, width: sheet.width, height: sheet.height, href: sheetUrl });
    svg.append(image);
    const updateCount = () => {
      const count = groups.filter(group => group.enabled).length;
      $('#configure-items').textContent = `CONFIGURER CHAQUE GROUILLO (${count} SÉLECTIONNÉ${count === 1 ? '' : 'S'}) →`;
      $('#configure-items').disabled = !count;
    };
    groups.forEach((group, index) => {
      const rect = svgElement('rect', { x: group.minX, y: group.minY, width: group.maxX - group.minX + 1, height: group.maxY - group.minY + 1,
        class: `box${group.enabled ? '' : ' excluded'}${group.marked ? ' marked' : ''}` });
      rect.addEventListener('click', event => {
        if (manual) return;
        event.stopPropagation();
        if (event.shiftKey) group.marked = !group.marked;
        else { group.enabled = !group.enabled; items = []; }
        renderDivision();
      });
      const text = svgElement('text', { x: group.minX + 2, y: group.minY + Math.max(12, sheet.height / 45) });
      text.textContent = String(index + 1);
      svg.append(rect, text);
    });
    let start = null, selection = null;
    const coordinates = event => {
      const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
      return { x: Math.max(0, Math.min(sheet.width - 1, p.x)), y: Math.max(0, Math.min(sheet.height - 1, p.y)) };
    };
    svg.addEventListener('pointerdown', event => {
      if (!manual || event.button !== 0) return;
      start = coordinates(event);
      selection = svgElement('rect', { class: 'box marked', x: start.x, y: start.y, width: 0, height: 0 });
      svg.append(selection);
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (!start) return;
      const end = coordinates(event);
      selection.setAttribute('x', Math.min(start.x, end.x)); selection.setAttribute('y', Math.min(start.y, end.y));
      selection.setAttribute('width', Math.abs(start.x - end.x)); selection.setAttribute('height', Math.abs(start.y - end.y));
    });
    svg.addEventListener('pointerup', event => {
      if (!start) return;
      const end = coordinates(event);
      if (Math.abs(start.x - end.x) >= 2 && Math.abs(start.y - end.y) >= 2) {
        groups.push({ minX: Math.min(start.x, end.x), minY: Math.min(start.y, end.y), maxX: Math.max(start.x, end.x), maxY: Math.max(start.y, end.y), region: true, enabled: true, marked: false });
        items = [];
      } else status.textContent = 'Tracez un rectangle plus grand.';
      start = null; manual = false; $('#draw-region').setAttribute('aria-pressed', 'false');
      renderDivision();
    });
    svg.addEventListener('pointercancel', () => { start = null; if (selection) selection.remove(); });
    target.append(svg);
    updateCount();
    setStep(2);
  }
  $('#vector-next').addEventListener('click', async () => {
    if (!traced || busy) return;
    setBusy(true);
    $('#vector-next').disabled = true;
    status.textContent = 'Détection des îlots…';
    try {
      sheet = await analyzeSheet(traced);
      groups = groupComponents(sheet.components, Math.min(sheet.components.length, 20));
      $('#component-count').max = sheet.components.length;
      $('#component-count').value = groups.length;
      status.textContent = `${sheet.components.length} îlot(s) détecté(s). Choisissez le nombre ou regroupez les cadres.`;
      setBusy(false);
      renderDivision();
    } catch (error) { report(error); }
    finally { setBusy(false); $('#vector-next').disabled = false; }
  });
  $('#component-count').addEventListener('change', event => {
    const count = Number(event.target.value);
    if (!sheet || !Number.isInteger(count) || count < 1 || count > sheet.components.length) {
      status.textContent = `Choisissez un nombre entre 1 et ${sheet?.components.length || 0}.`; return;
    }
    groups = groupComponents(sheet.components, count);
    items = [];
    status.textContent = 'Cadres recalculés ; la sélection précédente a été réinitialisée.';
    renderDivision();
  });
  $('#group-components').addEventListener('click', () => {
    try { groups = mergeMarked(groups); items = []; renderDivision(); }
    catch (error) { report(error); }
  });
  $('#draw-region').addEventListener('click', event => {
    manual = !manual;
    event.currentTarget.setAttribute('aria-pressed', String(manual));
    status.textContent = manual ? 'Tracez votre rectangle sur l’aperçu.' : '';
  });

  function createItemCard(item, index) {
    const card = document.createElement('article');
    card.className = 'workshop-item';
    const left = document.createElement('div');
    const right = document.createElement('div');
    right.className = 'workshop-item-fields';
    const title = document.createElement('h3');
    title.textContent = `GROUILLO ${String(index + 1).padStart(2, '0')}`;
    const preview = document.createElement('div');
    const erasePreview = document.createElement('div');
    erasePreview.className = 'eraser-preview checkerboard';
    erasePreview.hidden = true;
    const erase = document.createElement('button');
    erase.type = 'button'; erase.className = 'button'; erase.textContent = 'Gomme / supprimer un tracé'; erase.setAttribute('aria-pressed', 'false');
    const hint = document.createElement('p');
    hint.className = 'helper';
    hint.textContent = 'En mode gomme, cliquez sur un tracé ; les zones blanches peuvent aussi être supprimées.';
    left.append(title, preview, erasePreview, erase, hint);

    const field = (label, element) => {
      const wrap = document.createElement('label'); wrap.className = 'field';
      const text = document.createElement('span'); text.textContent = label;
      wrap.append(text, element); return wrap;
    };
    const input = (type, value) => { const element = document.createElement('input'); element.type = type; element.value = value; return element; };
    const name = input('text', item.name); name.required = true; name.maxLength = 100;
    const category = document.createElement('select'); category.required = true;
    for (const entry of categories()) { const option = document.createElement('option'); option.value = entry.slug; option.textContent = entry.name; category.append(option); }
    category.value = item.category || category.options[0]?.value || '';
    const height = input('number', item.height || ''); height.min = '0.001'; height.step = 'any'; height.required = true;
    const width = input('number', item.width || ''); width.readOnly = true; width.step = 'any';
    const tags = input('text', item.tags);
    const style = document.createElement('select');
    for (const [value, label] of [['classic','Cerné classique'], ['black','Full Noir'], ['inverse','Inversé'], ['custom','Personnalisé']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = label; style.append(option);
    }
    style.value = item.style;
    const stroke = input('color', item.stroke), fill = input('color', item.fill), transparent = input('checkbox', '');
    transparent.checked = item.transparent;
    const strokeWidth = input('number', item.strokeWidth); strokeWidth.min = '0'; strokeWidth.step = '0.1';
    const transparentLabel = document.createElement('label'); transparentLabel.append(transparent, ' Intérieur transparent');
    const custom = document.createElement('div'); custom.className = 'inline-fields';
    custom.append(field('CONTOUR', stroke), field('INTÉRIEUR', fill), transparentLabel, field('ÉPAISSEUR (unités SVG)', strokeWidth));
    custom.hidden = item.style !== 'custom';
    const dimensions = document.createElement('p'); dimensions.className = 'export-dimensions';
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'button'; remove.textContent = 'Retirer de la file';
    right.append(field('NOM', name), field('CATÉGORIE', category), field('STYLE', style), custom,
      field('HAUTEUR 1:1 (cm)', height), field('LARGEUR 1:1 (cm)', width), dimensions, field('TAGS (séparés par des virgules)', tags), remove);
    card.append(left, right);
    let measurement;
    function showDimensions() { dimensions.textContent = dimensionSummary(Number(width.value), Number(height.value)); }
    function rerender() {
      if (measurement) { measurement.destroy(); const position = measurements.indexOf(measurement); if (position >= 0) measurements.splice(position, 1); }
      const source = styledSvg(item);
      measurement = createMeasurement(preview, source, values => {
        item.width = values.width; item.height = values.height;
        width.value = values.width; height.value = values.height; showDimensions();
      });
      measurement.setSummary(Number(width.value), Number(height.value));
      measurements.push(measurement);
      const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
      const svg = document.importNode(doc.documentElement, true);
      erasePreview.replaceChildren(svg);
      svg.querySelectorAll('g#grouillo > path').forEach((path, pathIndex) => path.addEventListener('click', () => {
        if (erase.getAttribute('aria-pressed') !== 'true') return;
        const base = new DOMParser().parseFromString(item.source, 'image/svg+xml');
        const original = base.querySelectorAll('g#grouillo > path')[pathIndex];
        if (!original) return;
        const backup = original.cloneNode(true), parent = original.parentNode, next = original.nextSibling;
        original.remove();
        const temp = document.importNode(base.documentElement, true);
        erasePreview.replaceChildren(temp);
        try {
          cropGroup(temp);
          item.source = new XMLSerializer().serializeToString(temp);
          if (Number(height.value) > 0) {
            const box = new DOMParser().parseFromString(styledSvg(item), 'image/svg+xml').documentElement.getAttribute('viewBox').split(/\s+/).map(Number);
            item.width = Number(height.value) * box[2] / box[3]; width.value = item.width;
          }
          showDimensions();
          rerender();
        } catch (error) {
          parent.insertBefore(backup, next);
          report(error); rerender();
        }
      }));
    }
    erase.addEventListener('click', () => {
      const enabled = erase.getAttribute('aria-pressed') !== 'true';
      erase.setAttribute('aria-pressed', String(enabled)); erasePreview.hidden = !enabled; preview.hidden = enabled;
      erasePreview.classList.toggle('erasing', enabled);
    });
    name.addEventListener('input', () => { item.name = name.value; });
    category.addEventListener('change', () => { item.category = category.value; });
    tags.addEventListener('input', () => { item.tags = tags.value; });
    height.addEventListener('input', () => {
      item.height = Number(height.value);
      const box = new DOMParser().parseFromString(styledSvg(item), 'image/svg+xml').documentElement.getAttribute('viewBox').split(/\s+/).map(Number);
      item.width = item.height > 0 ? item.height * box[2] / box[3] : 0;
      width.value = item.width || ''; showDimensions();
    });
    const changeStyle = () => {
      if (!strokeWidth.validity.valid || !Number.isFinite(Number(strokeWidth.value))) {
        status.textContent = 'L’épaisseur du trait doit être positive ou nulle.';
        return;
      }
      item.style = style.value; item.stroke = stroke.value; item.fill = fill.value;
      item.transparent = transparent.checked; item.strokeWidth = Number(strokeWidth.value);
      custom.hidden = item.style !== 'custom';
      const box = new DOMParser().parseFromString(styledSvg(item), 'image/svg+xml').documentElement.getAttribute('viewBox').split(/\s+/).map(Number);
      if (item.height > 0) { item.width = item.height * box[2] / box[3]; width.value = item.width; showDimensions(); }
      rerender();
    };
    [style, stroke, fill, transparent, strokeWidth].forEach(element => element.addEventListener('change', changeStyle));
    remove.addEventListener('click', () => {
      items = items.filter(entry => entry !== item);
      measurement.destroy();
      const position = measurements.indexOf(measurement);
      if (position >= 0) measurements.splice(position, 1);
      card.remove();
      $('#vector-publish').disabled = !items.length;
      $('#vector-publish').textContent = `PUBLIER LES ${items.length} GROUILLO${items.length === 1 ? '' : 'S'} ↗`;
    });
    if (!item.category && category.value) item.category = category.value;
    showDimensions(); rerender();
    return card;
  }
  function renderItems() {
    releaseItems();
    const target = $('#workshop-items');
    items.forEach((item, index) => target.append(createItemCard(item, index)));
    $('#vector-publish').disabled = !items.length;
    $('#vector-publish').textContent = `PUBLIER LES ${items.length} GROUILLO${items.length === 1 ? '' : 'S'} ↗`;
  }
  $('#configure-items').addEventListener('click', async () => {
    if (!sheet || busy) return;
    const selected = groups.filter(group => group.enabled);
    if (!selected.length) return;
    if (items.length) { setStep(3); return; }
    setBusy(true);
    $('#configure-items').disabled = true;
    status.textContent = `Préparation de ${selected.length} découpe(s)…`;
    try {
      const next = [];
      for (const group of selected) {
        const source = await extractGroup(sheet, group, options().smoothing);
        next.push({ id: crypto.randomUUID(), source, name: '', category: '', height: 0, width: 0, tags: '', style: 'classic', stroke: '#000000', fill: '#ffffff', transparent: false, strokeWidth: 0 });
      }
      items = next;
      renderItems();
      status.textContent = 'Renseignez les informations de chaque grouillo avant publication.';
    } catch (error) { report(error); }
    finally { setBusy(false); $('#configure-items').disabled = false; }
    if (items.length) setStep(3);
  });

  $('#vector-publish').addEventListener('click', async () => {
    if (!requireAdmin() || busy || !items.length) return;
    if (items.some(item => !item.name.trim() || !item.category || !(item.width > 0 && item.height > 0))) {
      status.textContent = 'Renseignez un nom, une catégorie et une hauteur positive pour chaque grouillo.'; return;
    }
    const files = items.map(item => ({ item, source: styledSvg(item), path: `${item.id}.svg` }));
    if (files.some(entry => new Blob([entry.source]).size > 500000)) { status.textContent = 'Un SVG dépasse 500 Ko ; augmentez le lissage ou simplifiez le dessin.'; return; }
    setBusy(true);
    $('#vector-publish').disabled = true;
    const uploaded = [];
    try {
      const client = getClient(), storage = client.storage.from('grouillos-svg');
      const existing = await client.from('grouillos').select('id').in('id', items.map(item => item.id));
      if (existing.error) throw existing.error;
      if (existing.data.length) throw new Error('Certaines lignes existent déjà : vérifiez la galerie avant de réessayer.');
      const rows = [];
      for (const entry of files) {
        status.textContent = `Envoi de ${rows.length + 1} / ${files.length}…`;
        const upload = await storage.upload(entry.path, new Blob([entry.source], { type: 'image/svg+xml' }), { contentType: 'image/svg+xml', upsert: true });
        if (upload.error) throw new Error(`Envoi de ${entry.path} non confirmé : ${upload.error.message}`);
        uploaded.push(entry.path);
        const item = entry.item;
        rows.push({ id: item.id, name: item.name.trim(), category: item.category, svg_url: storage.getPublicUrl(entry.path).data.publicUrl,
          svg_code: entry.source, scale_1_width_cm: item.width, scale_1_height_cm: item.height, is_hidden: false,
          author: author() || null, tags: item.tags.split(',').map(tag => tag.trim()).filter(Boolean) });
      }
      const result = await client.from('grouillos').insert(rows);
      if (result.error) throw new Error(`Insertion groupée non confirmée : ${result.error.message}. Vérifiez les lignes et les fichiers Storage avant de réessayer.`);
      setBusy(false);
      dialog.close();
      try { await refresh(); notify(`${rows.length} grouillo(s) publié(s).`); }
      catch (error) { console.error(error); notify(`Publication enregistrée, actualisation impossible : ${error.message}`); }
    } catch (error) {
      if (uploaded.length) error.message += ` Fichiers envoyés à vérifier dans Storage : ${uploaded.join(', ')}. Vous pouvez réessayer sans fermer l’atelier.`;
      report(error);
    }
    finally { setBusy(false); $('#vector-publish').disabled = !items.length; }
  });
  dialog.addEventListener('close', () => {
    clearTimeout(timer); request++; file = null; traced = null;
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = null; clearSheet();
    $('#source-preview').replaceChildren(); $('#vector-preview').replaceChildren();
    $('#vector-next').disabled = true; status.textContent = ''; manual = false;
    setStep(1);
  });
  setStep(1);
  return { open() { if (requireAdmin()) dialog.showModal(); } };
}
