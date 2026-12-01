import { vectorize } from './vectorizer.js';

const $ = selector => document.querySelector(selector);
const categories = { tous: 'Tous les éléments', personnages: 'Personnages', arbres: 'Arbres', nature: 'Nature', feuilles: 'Feuilles', mobilier: 'Mobilier' };
const state = { items: [], category: 'tous', query: '', scale: 100, selected: null, traced: null, renderUrls: [] };
const formatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
const fmt = value => formatter.format(value);
const svgNS = 'http://www.w3.org/2000/svg';
let toastTimer;

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4500);
}

function parseSvg(source) {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error('SVG invalide.');
  const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) {
    throw new Error('Le SVG doit posséder un viewBox valide.');
  }
  if (svg.querySelector('script, foreignObject, iframe, object, embed')) throw new Error('Le SVG contient un élément non autorisé.');
  for (const element of [svg, ...svg.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      if (/^on/i.test(attribute.name) || /^(href|xlink:href)$/i.test(attribute.name) && !attribute.value.startsWith('#')) {
        throw new Error('Le SVG contient une référence ou un événement non autorisé.');
      }
    }
  }
  return { doc, svg, box };
}

function prepareSvg(source, height, scale) {
  const { doc, svg, box } = parseSvg(source);
  const outline = svg.querySelector(':scope > [data-outline="true"]');
  let background;
  if (outline) {
    background = outline.cloneNode(true);
    background.removeAttribute('id');
    background.removeAttribute('data-outline');
    background.setAttribute('fill', '#FFFFFF');
    background.setAttribute('stroke', 'none');
    background.removeAttribute('style');
  } else {
    background = doc.createElementNS(svgNS, 'rect');
    background.setAttribute('x', box[0]);
    background.setAttribute('y', box[1]);
    background.setAttribute('width', box[2]);
    background.setAttribute('height', box[3]);
    background.setAttribute('fill', '#FFFFFF');
  }
  svg.insertBefore(background, svg.firstChild);
  svg.setAttribute('xmlns', svgNS);
  svg.setAttribute('width', `${height * 1000 / scale * box[2] / box[3]}mm`);
  svg.setAttribute('height', `${height * 1000 / scale}mm`);
  return { text: new XMLSerializer().serializeToString(svg), ratio: box[2] / box[3], hasOutline: Boolean(outline) };
}

function svgUrl(text) {
  return URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
}
function filename(name) {
  return `${name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'grouillo'}.svg`;
}
function download(item) {
  const url = svgUrl(prepareSvg(item.source, item.realHeight, state.scale).text);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename(item.name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  notify('SVG téléchargé à l’échelle 1:' + state.scale + '.');
}
async function copy(item) {
  const text = prepareSvg(item.source, item.realHeight, state.scale).text;
  try {
    if (!navigator.clipboard) throw new Error('Presse-papiers indisponible.');
    if (window.ClipboardItem && ClipboardItem.supports?.('image/svg+xml')) {
      await navigator.clipboard.write([new ClipboardItem({
        'image/svg+xml': new Blob([text], { type: 'image/svg+xml' }),
        'text/plain': new Blob([text], { type: 'text/plain' })
      })]);
      notify('SVG copié à l’échelle 1:' + state.scale + '.');
    } else {
      await navigator.clipboard.writeText(text);
      notify('Code SVG copié. Pour Affinity, utilisez plutôt le téléchargement.');
    }
  } catch (error) {
    console.error(error);
    notify('Copie impossible : utilisez le téléchargement.');
  }
}
function imageFor(item, prepared) {
  const img = document.createElement('img');
  img.alt = '';
  const url = svgUrl(prepared.text);
  state.renderUrls.push(url);
  img.src = url;
  return img;
}
function refreshCategories() {
  const nav = $('#categories');
  nav.replaceChildren();
  for (const [key, label] of Object.entries(categories)) {
    const button = document.createElement('button');
    button.className = `category${state.category === key ? ' active' : ''}`;
    button.setAttribute('aria-pressed', String(state.category === key));
    const title = document.createElement('span');
    title.textContent = key === 'tous' ? 'TOUS' : label.toUpperCase();
    const count = document.createElement('span');
    count.textContent = String(key === 'tous' ? state.items.length : state.items.filter(item => item.category === key).length).padStart(2, '0');
    button.append(title, count);
    button.addEventListener('click', () => { state.category = key; render(); });
    nav.append(button);
  }
}
function render() {
  for (const url of state.renderUrls) URL.revokeObjectURL(url);
  state.renderUrls = [];
  refreshCategories();
  const query = state.query.trim().toLocaleLowerCase('fr');
  const items = state.items.filter(item => (state.category === 'tous' || item.category === state.category) &&
    [item.name, categories[item.category], item.species, item.viewType, ...(item.tags || [])].filter(Boolean).join(' ').toLocaleLowerCase('fr').includes(query));
  $('#gallery-title').textContent = categories[state.category];
  $('#breadcrumb').textContent = categories[state.category].toUpperCase();
  $('#result-count').textContent = `${String(items.length).padStart(2, '0')} ÉLÉMENT${items.length === 1 ? '' : 'S'}`;
  $('#empty').hidden = items.length > 0;
  const gallery = $('#gallery');
  gallery.replaceChildren();
  for (const item of items) {
    const prepared = prepareSvg(item.source, item.realHeight, state.scale);
    const card = document.createElement('article');
    card.className = 'card';
    card.tabIndex = 0;
    card.draggable = true;
    card.setAttribute('aria-label', `${item.name}, ouvrir les détails`);
    const art = document.createElement('div');
    art.className = 'card-art';
    art.append(imageFor(item, prepared));
    const info = document.createElement('div');
    info.className = 'card-info';
    const name = document.createElement('p');
    name.className = 'card-name';
    name.textContent = item.name;
    const meta = document.createElement('p');
    meta.className = 'card-meta';
    meta.textContent = `Réel : ${fmt(item.realHeight)} m  •  Plan (1:${state.scale}) : ${fmt(item.realHeight * 1000 / state.scale)} mm`;
    info.append(name, meta);
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    for (const [label, action] of [['COPIER SVG', copy], ['TÉLÉCHARGER', download]]) {
      const button = document.createElement('button');
      button.textContent = label;
      button.addEventListener('click', event => { event.stopPropagation(); action(item); });
      actions.append(button);
    }
    card.append(art, info, actions);
    card.addEventListener('click', () => openDetail(item));
    card.addEventListener('keydown', event => {
      if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        openDetail(item);
      }
    });
    card.addEventListener('dragstart', event => {
      const url = svgUrl(prepared.text);
      state.renderUrls.push(url);
      event.dataTransfer.setData('DownloadURL', `image/svg+xml:${filename(item.name)}:${url}`);
      event.dataTransfer.setData('text/plain', prepared.text);
      event.dataTransfer.effectAllowed = 'copy';
    });
    gallery.append(card);
  }
  if ($('#drawer').open && state.selected) renderDetail();
}
function renderDetail() {
  const item = state.selected;
  const prepared = prepareSvg(item.source, item.realHeight, state.scale);
  $('#detail-preview').replaceChildren(imageFor(item, prepared));
  $('#detail-category').textContent = categories[item.category].toUpperCase();
  $('#detail-title').textContent = item.name;
  $('#detail-tags').textContent = [item.species, ...(item.tags || [])].filter(Boolean).join(' / ');
  $('#detail-category-value').textContent = categories[item.category];
  $('#detail-view').textContent = item.viewType || 'Non renseignée';
  $('#detail-width').textContent = `${fmt(item.realHeight * prepared.ratio)} m`;
  $('#detail-plan').textContent = `${fmt(item.realHeight * 1000 / state.scale * prepared.ratio)} × ${fmt(item.realHeight * 1000 / state.scale)} mm (1:${state.scale})`;
  if (document.activeElement !== $('#detail-height')) $('#detail-height').value = item.realHeight;
  $('#detail-preview').title = prepared.hasOutline ? 'Masque suivant le contour fourni' : 'Masque rectangulaire : aucun contour explicite';
}
function openDetail(item) {
  state.selected = item;
  renderDetail();
  $('#drawer').showModal();
}
function formItem() {
  const form = $('#vector-form');
  if (!form.reportValidity()) return null;
  if (!state.traced) { notify('Sélectionnez d’abord une image à vectoriser.'); return null; }
  const data = new FormData(form);
  const height = Number(data.get('height'));
  if (!Number.isFinite(height) || height <= 0) { notify('La hauteur doit être supérieure à zéro.'); return null; }
  const name = String(data.get('name')).trim();
  if (!name) { notify('Saisissez un nom pour cet élément.'); return null; }
  return { id: crypto.randomUUID(), name, category: String(data.get('category')), realHeight: height, source: state.traced, viewType: 'Non renseignée', tags: ['vectorisé'] };
}

$('#search').addEventListener('input', event => { state.query = event.target.value; render(); });
$('#scale').addEventListener('change', event => { state.scale = Number(event.target.value.split(':')[1]); render(); });
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#search').focus(); }
});
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => $(`#${button.dataset.close}`).close()));
$('#open-vectorizer').addEventListener('click', () => $('#vectorizer').showModal());
$('#detail-copy').addEventListener('click', () => copy(state.selected));
$('#detail-download').addEventListener('click', () => download(state.selected));
$('#detail-height').addEventListener('input', event => {
  const height = Number(event.target.value);
  if (event.target.validity.valid && Number.isFinite(height) && height > 0) {
    state.selected.realHeight = height;
    render();
  }
});
$('#detail-height').addEventListener('change', event => {
  const height = Number(event.target.value);
  if (!event.target.validity.valid || !Number.isFinite(height) || height <= 0) {
    event.target.value = state.selected.realHeight;
    notify('La hauteur doit être supérieure ou égale à 0,001 m.');
    return;
  }
});

const dropZone = $('#drop-zone');
dropZone.addEventListener('click', () => $('#image-file').click());
dropZone.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('#image-file').click(); } });
for (const type of ['dragenter', 'dragover']) dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.add('over'); });
for (const type of ['dragleave', 'drop']) dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.remove('over'); });
dropZone.addEventListener('drop', event => loadImage(event.dataTransfer.files[0]));
$('#image-file').addEventListener('change', event => loadImage(event.target.files[0]));
let imageRequest = 0;
async function loadImage(file) {
  if (!file) return;
  const request = ++imageRequest;
  state.traced = null;
  $('#vector-preview').textContent = 'Vectorisation en cours…';
  $('#vector-status').textContent = 'Analyse de l’image en cours.';
  try {
    await new Promise(resolve => setTimeout(resolve, 20));
    const source = await vectorize(file);
    if (request !== imageRequest) return;
    const prepared = prepareSvg(source, 1, 100);
    state.traced = source;
    const img = document.createElement('img');
    img.alt = 'Aperçu de l’image vectorisée';
    const url = svgUrl(prepared.text);
    img.onload = () => URL.revokeObjectURL(url);
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
    $('#vector-preview').replaceChildren(img);
    $('#vector-status').textContent = 'Image vectorisée. Le fond blanc couvre le rectangle de l’image.';
  } catch (error) {
    if (request !== imageRequest) return;
    console.error(error);
    $('#vector-preview').textContent = 'Cliquez pour choisir une autre image';
    $('#vector-status').textContent = error.message || 'Impossible de vectoriser cette image.';
  }
}
$('#vector-form').addEventListener('submit', event => {
  event.preventDefault();
  const item = formItem();
  if (!item) return;
  state.items.push(item);
  state.category = 'tous';
  state.query = '';
  $('#search').value = '';
  render();
  $('#vectorizer').close();
  notify('Élément ajouté temporairement à la galerie.');
});
$('#vector-download').addEventListener('click', () => { const item = formItem(); if (item) download(item); });

async function initialize() {
  try {
    const response = await fetch('data/grouillos.json');
    if (!response.ok) throw new Error(`Catalogue inaccessible (${response.status}).`);
    const catalog = await response.json();
    if (!Array.isArray(catalog)) throw new Error('Le catalogue doit être une liste.');
    const results = await Promise.allSettled(catalog.map(async item => {
      if (!item.id || !item.name || !categories[item.category] || item.category === 'tous' || !Number.isFinite(item.realHeight) || item.realHeight <= 0 || typeof item.file !== 'string') throw new Error('Entrée de catalogue invalide.');
      const url = new URL(item.file, document.baseURI);
      if (url.origin !== location.origin) throw new Error('Les SVG du catalogue doivent être locaux.');
      const result = await fetch(url);
      if (!result.ok) throw new Error(`${item.name} : fichier inaccessible (${result.status}).`);
      const source = await result.text();
      parseSvg(source);
      return { ...item, source };
    }));
    state.items = results.filter(result => result.status === 'fulfilled').map(result => result.value);
    const errors = results.filter(result => result.status === 'rejected');
    if (errors.length) {
      errors.forEach(result => console.error(result.reason));
      notify(`${errors.length} élément(s) du catalogue n’ont pas pu être chargés. Consultez la console.`);
    }
    render();
  } catch (error) {
    console.error(error);
    $('#empty').hidden = false;
    $('#empty').textContent = `Impossible de charger la bibliothèque : ${error.message}. Utilisez un serveur HTTP.`;
    notify('Impossible de charger le catalogue.');
    refreshCategories();
  }
}
initialize();
