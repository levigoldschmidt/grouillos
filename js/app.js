import { vectorize } from './vectorizer.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js';

const $ = selector => document.querySelector(selector);
const categories = { tous: 'Tous', personnages: 'Personnages', arbres: 'Arbres', nature: 'Nature', feuilles: 'Feuilles', mobilier: 'Mobilier', divers: 'Divers' };
const state = { items: [], category: 'tous', query: '', scale: 100, selected: null, editing: null, traced: null, renderUrls: [], heightOverrides: new Map(), legacyMode: false, categories: [] };
const formatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
const fmt = value => formatter.format(value);
const svgNS = 'http://www.w3.org/2000/svg';
const bucket = 'grouillos-svg';
const ADMIN_EMAIL = 'levi.goldschmidt@gmail.com';
const maxSvgBytes = 500000;
const supabaseClient = window.supabase?.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const loadStatus = { local: '', cloud: '' };
const auth = { ready: false, session: null, mode: 'signin' };
const exportMessage = 'Connectez-vous gratuitement pour copier ou glisser ce grouillo';
let toastTimer;

function updateLoadStatus() {
  $('#cloud-status').textContent = Object.values(loadStatus).filter(Boolean).join(' ');
}

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4500);
}

function isAdmin() {
  const user = auth.session?.user;
  return user?.email === ADMIN_EMAIL;
}

function updateAuthUI() {
  const user = auth.session?.user;
  $('#auth-open').hidden = Boolean(user);
  $('#account-open').hidden = !user;
  $('#admin-import').hidden = !isAdmin();
  $('#categories-open').hidden = !isAdmin();
  $('#open-vectorizer').hidden = !isAdmin();
  $('#vector-publish').hidden = !isAdmin();
  if (!isAdmin() && $('#vectorizer').open) $('#vectorizer').close();
  document.body.classList.toggle('is-admin', isAdmin());
  if (!user && $('#account-dialog').open) $('#account-dialog').close();
}

function validUsername(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 100 && !value.includes('@');
}

function usernameFor(user) {
  const metadata = user?.user_metadata;
  return [metadata?.username, metadata?.pseudo].find(validUsername)?.trim() || '';
}

function publicAuthor(author) {
  return validUsername(author) ? author.trim() : '';
}

async function openAccount() {
  if (!requireAuth('Connectez-vous pour accéder à votre compte.')) return;
  const user = auth.session.user;
  const username = usernameFor(user);
  $('#account-username').textContent = username || 'À renseigner';
  $('#account-email').textContent = user.email || 'Non renseignée';
  const date = new Date(user.created_at);
  $('#account-created').textContent = Number.isNaN(date.getTime()) ? 'Non renseignée' : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(date);
  $('#account-username-form [name="username"]').value = username;
  $('#account-feedback').textContent = username ? '' : 'Renseignez un pseudonyme avant d’ajouter un grouillo.';
  $('#account-count').textContent = 'Chargement…';
  if (!$('#account-dialog').open) $('#account-dialog').showModal();
  try {
    const { count, error } = await getClient().from('grouillos').select('id', { count: 'exact', head: true }).eq('user_id', user.id);
    if (error) throw error;
    if (auth.session?.user?.id === user.id && $('#account-dialog').open) {
      if (count === null) throw new Error('Le nombre de contributions est indisponible.');
      $('#account-count').textContent = new Intl.NumberFormat('fr-FR').format(count);
    }
  } catch (error) {
    console.error(error);
    if (auth.session?.user?.id === user.id && $('#account-dialog').open) {
      $('#account-count').textContent = 'Impossible à charger';
      $('#account-feedback').textContent = `Comptage impossible : ${error.message || 'vérifiez votre connexion.'}`;
    }
  }
}

function openAuth(message) {
  $('#auth-message').textContent = message;
  $('#auth-feedback').textContent = '';
  if (!$('#auth-dialog').open) $('#auth-dialog').showModal();
}

function requireAuth(message) {
  if (!auth.ready) {
    notify('Vérification de la connexion en cours.');
    return false;
  }
  if (auth.session?.user) return true;
  openAuth(message);
  if (!supabaseClient) $('#auth-feedback').textContent = 'Authentification indisponible. Vérifiez votre connexion et rechargez la page.';
  return false;
}

function setAuthMode(mode) {
  auth.mode = mode;
  $('#auth-signin-tab').setAttribute('aria-selected', String(mode === 'signin'));
  $('#auth-signup-tab').setAttribute('aria-selected', String(mode === 'signup'));
  $('#auth-submit').textContent = mode === 'signin' ? 'SE CONNECTER ↗' : 'CRÉER UN COMPTE ↗';
  $('#auth-form [name="password"]').autocomplete = mode === 'signin' ? 'current-password' : 'new-password';
  $('#signup-username-field').hidden = mode !== 'signup';
  $('#auth-form [name="username"]').required = mode === 'signup';
  $('#auth-feedback').textContent = '';
}

if (supabaseClient) {
  supabaseClient.auth.onAuthStateChange((event, session) => {
    const wasAdmin = isAdmin();
    auth.session = session;
    auth.ready = true;
    updateAuthUI();
    if (event === 'SIGNED_IN' && $('#auth-dialog').open) {
      $('#auth-dialog').close();
      notify('Connexion réussie.');
    }
    if (wasAdmin !== isAdmin()) {
      state.items = state.items.filter(item => item.origin !== 'cloud');
      if ($('#edit-dialog').open) $('#edit-dialog').close();
      if ($('#categories-dialog').open) $('#categories-dialog').close();
      render();
      setTimeout(() => refreshCloud().catch(reportCloudError));
    }
  });
} else {
  auth.ready = true;
  updateAuthUI();
}

function parseSvg(source) {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.localName !== 'svg' || svg.namespaceURI !== svgNS || doc.querySelector('parsererror')) throw new Error('SVG invalide.');
  if (doc.doctype) throw new Error('Les déclarations DOCTYPE ne sont pas autorisées dans les SVG.');
  const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) {
    throw new Error('Le SVG doit posséder un viewBox valide.');
  }
  if (svg.querySelector('script, foreignObject, iframe, object, embed, image, style, animate, animateMotion, animateTransform, set, discard')) throw new Error('Le SVG contient un élément actif ou externe non autorisé.');
  for (const element of [svg, ...svg.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      const value = attribute.value;
      const urls = [...value.matchAll(/url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi)];
      if (/^on/i.test(attribute.name) || /^xml:base$/i.test(attribute.name) ||
          /^(href|xlink:href)$/i.test(attribute.name) && !/^#[\w:.-]+$/.test(value) ||
          /(?:javascript:|@import|expression\s*\(|\\)/i.test(value) ||
          /url\s*\(/i.test(value) && (!urls.length || urls.some(match => !/^#[\w:.-]+$/.test(match[2])))) {
        throw new Error('Le SVG contient une référence ou un événement non autorisé.');
      }
    }
  }
  return { doc, svg, box };
}

function prepareSvg(source, height, scale, widthCm, name) {
  const { doc, svg, box } = parseSvg(source);
  svg.querySelectorAll(':scope > [data-grouillos-background="true"]').forEach(element => element.remove());
  const outline = svg.querySelector(':scope > [data-outline="true"]');
  const embeddedOutline = svg.querySelector(':scope > g#grouillo > path[data-outline="true"]');
  let background;
  if (outline) {
    background = outline.cloneNode(true);
    background.removeAttribute('id');
    background.removeAttribute('data-outline');
    background.setAttribute('fill', '#FFFFFF');
    background.setAttribute('stroke', 'none');
    background.removeAttribute('style');
  } else if (!embeddedOutline) {
    background = doc.createElementNS(svgNS, 'rect');
    background.setAttribute('x', box[0]);
    background.setAttribute('y', box[1]);
    background.setAttribute('width', box[2]);
    background.setAttribute('height', box[3]);
    background.setAttribute('fill', '#FFFFFF');
  }
  if (background) {
    background.setAttribute('data-grouillos-background', 'true');
    svg.insertBefore(background, svg.firstChild);
  }
  if (name) {
    let title = svg.querySelector(':scope > title');
    if (!title) {
      title = doc.createElementNS(svgNS, 'title');
      svg.insertBefore(title, svg.firstChild);
    }
    title.textContent = name;
  }
  svg.setAttribute('xmlns', svgNS);
  svg.setAttribute('width', `${(widthCm ? widthCm * 10 : height * 1000 * box[2] / box[3]) / scale}mm`);
  svg.setAttribute('height', `${height * 1000 / scale}mm`);
  if (widthCm) svg.setAttribute('preserveAspectRatio', 'none');
  return { text: new XMLSerializer().serializeToString(svg), ratio: box[2] / box[3], hasOutline: Boolean(outline || embeddedOutline) };
}

function svgUrl(text) {
  return URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
}
function filename(name) {
  return `${name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'grouillo'}.svg`;
}
function preparedItem(item) {
  const width = item.widthCm && item.baseHeight ? item.widthCm * item.realHeight / item.baseHeight : undefined;
  return prepareSvg(item.source, item.realHeight, state.scale, width, item.name);
}
function download(item) {
  const url = svgUrl(preparedItem(item).text);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename(item.name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  notify('SVG téléchargé à l’échelle 1:' + state.scale + '.');
}
async function copy(item, button) {
  if (!requireAuth(exportMessage)) return;
  const text = preparedItem(item).text;
  try {
    if (!navigator.clipboard) throw new Error('Presse-papiers indisponible.');
    if (window.ClipboardItem && ClipboardItem.supports?.('image/svg+xml')) {
      await navigator.clipboard.write([new ClipboardItem({
        'image/svg+xml': new Blob([text], { type: 'image/svg+xml' }),
        'text/plain': new Blob([text], { type: 'text/plain' })
      })]);
    } else {
      await navigator.clipboard.writeText(text);
    }
    if (button) {
      button.textContent = 'Copié';
      clearTimeout(button.copyTimer);
      button.copyTimer = setTimeout(() => { button.textContent = 'Copier'; }, 1500);
    } else {
      notify('SVG copié à l’échelle 1:' + state.scale + '.');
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
    button.textContent = label;
    button.addEventListener('click', () => { state.category = key; render(); });
    nav.append(button);
  }
}
function storagePath(svgUrlValue) {
  const url = new URL(svgUrlValue);
  if (url.origin !== new URL(SUPABASE_URL).origin) return null;
  for (const storageBucket of [bucket, 'svg-files']) {
    const prefix = `/storage/v1/object/public/${storageBucket}/`;
    if (url.pathname.startsWith(prefix)) return { bucket: storageBucket, path: decodeURIComponent(url.pathname.slice(prefix.length)) };
  }
  return null;
}

function requireAdmin() {
  if (isAdmin()) return true;
  notify('Action réservée à l’administrateur.');
  return false;
}

function categoryOptions(select, selected) {
  select.replaceChildren();
  for (const [slug, name] of Object.entries(categories)) {
    if (slug === 'tous') continue;
    const option = document.createElement('option');
    option.value = slug;
    option.textContent = name;
    select.append(option);
  }
  select.value = selected;
}

function openEditor(item) {
  if (!requireAdmin()) return;
  state.editing = item;
  const form = $('#edit-form');
  form.elements.name.value = item.name;
  categoryOptions(form.elements.category, item.category);
  form.elements.width.value = item.widthCm || item.realHeight * 100 * parseSvg(item.source).box[2] / parseSvg(item.source).box[3];
  form.elements.height.value = (item.baseHeight || item.realHeight) * 100;
  form.elements.tags.value = item.tags.join(', ');
  form.elements.hidden.checked = item.hidden;
  $('#edit-feedback').textContent = '';
  $('#edit-dialog').showModal();
}

$('#edit-form').addEventListener('submit', event => event.preventDefault());
$('#edit-form').addEventListener('change', async event => {
  const item = state.editing;
  const input = event.target;
  if (!item || !requireAdmin() || !input.name) return;
  if (!input.reportValidity()) return;
  const key = { name: 'name', category: 'category', width: 'scale_1_width_cm', height: 'scale_1_height_cm', tags: 'tags', hidden: 'is_hidden' }[input.name];
  let value = input.type === 'checkbox' ? input.checked : input.value.trim();
  if (input.name === 'tags') value = value.split(',').map(tag => tag.trim()).filter(Boolean);
  if (input.type === 'number') value = Number(value);
  if (input.name === 'name' && !value) { $('#edit-feedback').textContent = 'Le nom ne peut pas être vide.'; return; }
  input.disabled = true;
  $('#edit-feedback').textContent = 'Enregistrement…';
  try {
    const { data, error } = await getClient().from('grouillos').update({ [key]: value }).eq('id', item.id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Aucune ligne modifiée.');
    if (input.name === 'width') item.widthCm = value;
    else if (input.name === 'height') {
      item.realHeight = value / 100;
      item.baseHeight = value / 100;
      state.heightOverrides.delete(item.id);
    } else item[input.name] = value;
    $('#edit-feedback').textContent = 'Enregistré.';
    render();
  } catch (error) {
    console.error(error);
    $('#edit-feedback').textContent = `Enregistrement impossible : ${error.message}`;
  } finally {
    input.disabled = false;
  }
});
$('#edit-delete').addEventListener('click', () => { if (state.editing) deleteItem(state.editing); });

function renderCategoryManager() {
  const list = $('#categories-list');
  list.replaceChildren();
  for (const category of state.categories) {
    const row = document.createElement('form');
    row.className = 'category-row';
    const name = document.createElement('input');
    name.value = category.name;
    name.required = true;
    name.maxLength = 100;
    name.setAttribute('aria-label', `Nom de ${category.name}`);
    const save = document.createElement('button');
    save.className = 'button';
    save.textContent = 'Renommer';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button';
    remove.textContent = 'Supprimer';
    row.addEventListener('submit', async event => {
      event.preventDefault();
      if (!requireAdmin() || !name.value.trim()) return;
      await changeCategory(() => getClient().from('categories').update({ name: name.value.trim() }).eq('id', category.id).select('id'));
    });
    remove.addEventListener('click', async () => {
      if (!requireAdmin() || !confirm(`Supprimer la catégorie « ${category.name} » ? Elle doit être vide.`)) return;
      await changeCategory(() => getClient().from('categories').delete().eq('id', category.id).select('id'));
    });
    row.append(name, save, remove);
    list.append(row);
  }
}

async function changeCategory(operation) {
  $('#categories-feedback').textContent = 'Enregistrement…';
  try {
    const { data, error } = await operation();
    if (error) throw error;
    if (!data?.length) throw new Error('Aucune catégorie modifiée.');
    await refreshCloud();
    renderCategoryManager();
    $('#categories-feedback').textContent = 'Enregistré.';
  } catch (error) {
    console.error(error);
    $('#categories-feedback').textContent = `Opération impossible : ${error.message}`;
  }
}

$('#categories-open').addEventListener('click', () => {
  if (!requireAdmin()) return;
  renderCategoryManager();
  $('#categories-feedback').textContent = '';
  $('#categories-dialog').showModal();
});
$('#category-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!requireAdmin()) return;
  const input = event.currentTarget.elements.name;
  const name = input.value.trim();
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!name || !slug || slug === 'tous') { $('#categories-feedback').textContent = 'Nom de catégorie invalide.'; return; }
  await changeCategory(() => getClient().from('categories').insert({ name, slug, sort_order: state.categories.length }).select('id'));
});

async function deleteItem(item) {
  if (!requireAdmin()) return;
  if (!confirm(`Supprimer définitivement « ${item.name} » (base et fichier SVG) ?`)) return;
  try {
    const client = getClient();
    if (item.path) {
      const removed = await client.storage.from(item.storageBucket).remove([item.path]);
      if (removed.error) throw removed.error;
    }
    const { data, error } = await client.from('grouillos').delete().eq('id', item.id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Aucune ligne supprimée (droits Supabase ?).');
    state.items = state.items.filter(entry => entry !== item);
    $('#edit-dialog').close();
    notify('Grouillo supprimé.');
    render();
  } catch (error) {
    console.error(error);
    notify(`Suppression incomplète : ${error.message}. Vérifiez la ligne et le fichier Storage avant de réessayer.`);
  }
}

function render() {
  for (const url of state.renderUrls) URL.revokeObjectURL(url);
  state.renderUrls = [];
  refreshCategories();
  const query = state.query.trim().toLocaleLowerCase('fr');
  const items = state.items.filter(item => (item.origin !== 'local' || state.legacyMode) && (state.category === 'tous' || item.category === state.category) &&
    [item.name, categories[item.category], item.species, item.viewType, publicAuthor(item.author), ...(item.tags || [])].filter(Boolean).join(' ').toLocaleLowerCase('fr').includes(query));
  $('#empty').hidden = items.length > 0;
  const gallery = $('#gallery');
  gallery.replaceChildren();
  for (const item of items) {
    const prepared = preparedItem(item);
    const card = document.createElement('article');
    card.className = 'card';
    card.tabIndex = 0;
    card.draggable = true;
    card.setAttribute('aria-label', `${item.name}, ouvrir les détails`);
    const art = document.createElement('div');
    art.className = 'card-art';
    art.append(imageFor(item, prepared));
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    const copyButton = document.createElement('button');
    copyButton.className = 'card-action card-copy';
    copyButton.textContent = 'Copier';
    copyButton.setAttribute('aria-label', `Copier ${item.name}`);
    copyButton.addEventListener('click', event => { event.stopPropagation(); copy(item, copyButton); });
    const downloadButton = document.createElement('button');
    downloadButton.className = 'card-action card-download';
    downloadButton.textContent = 'Télécharger';
    downloadButton.setAttribute('aria-label', `Télécharger ${item.name}`);
    downloadButton.addEventListener('click', event => { event.stopPropagation(); download(item); });
    actions.append(copyButton, downloadButton);
    art.append(actions);
    card.append(art);
    if (item.hidden) {
      card.classList.add('is-hidden-item');
      const badge = document.createElement('span');
      badge.className = 'badge-hidden';
      badge.textContent = 'Masqué';
      art.append(badge);
    }
    if (isAdmin() && item.origin === 'cloud') {
      const edit = document.createElement('button');
      edit.className = 'card-edit';
      edit.textContent = 'Éditer';
      edit.setAttribute('aria-label', `Modifier ${item.name}`);
      edit.addEventListener('click', event => { event.stopPropagation(); openEditor(item); });
      art.append(edit);
    }
    card.addEventListener('click', () => openDetail(item));
    card.addEventListener('keydown', event => {
      if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        openDetail(item);
      }
    });
    card.addEventListener('dragstart', event => {
      if (!requireAuth(exportMessage)) {
        event.preventDefault();
        return;
      }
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
  const prepared = preparedItem(item);
  $('#detail-preview').replaceChildren(imageFor(item, prepared));
  $('#detail-category').textContent = categories[item.category].toUpperCase();
  $('#detail-title').textContent = item.name;
  $('#detail-tags').textContent = [item.species, ...(item.tags || [])].filter(Boolean).join(' / ');
  $('#detail-category-value').textContent = categories[item.category];
  $('#detail-author').textContent = publicAuthor(item.author) || 'Non renseigné';
  $('#detail-view').textContent = item.viewType || 'Non renseignée';
  const width = item.widthCm && item.baseHeight ? item.widthCm / 100 * item.realHeight / item.baseHeight : item.realHeight * prepared.ratio;
  $('#detail-width').textContent = `${fmt(width)} m`;
  $('#detail-plan').textContent = `${fmt(width * 1000 / state.scale)} × ${fmt(item.realHeight * 1000 / state.scale)} mm (1:${state.scale})`;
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
  if (!state.traced) { notify('Sélectionnez d’abord un fichier SVG, PNG ou JPEG.'); return null; }
  const data = new FormData(form);
  const height = Number(data.get('height')) / 100;
  if (!Number.isFinite(height) || height <= 0) { notify('La hauteur doit être supérieure à zéro.'); return null; }
  const name = String(data.get('name')).trim();
  if (!name) { notify('Saisissez un nom pour cet élément.'); return null; }
  const author = usernameFor(auth.session?.user);
  const tags = String(data.get('tags') || '').split(',').map(tag => tag.trim()).filter(Boolean);
  return { id: crypto.randomUUID(), name, category: String(data.get('category')), realHeight: height, author, source: state.traced, viewType: 'Non renseignée', tags };
}

$('#search').addEventListener('input', event => { state.query = event.target.value; render(); });
document.querySelectorAll('[data-scale]').forEach(button => button.addEventListener('click', () => {
  state.scale = Number(button.dataset.scale);
  document.querySelectorAll('[data-scale]').forEach(option => option.setAttribute('aria-pressed', String(option === button)));
  render();
}));
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#search').focus(); }
});
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => $(`#${button.dataset.close}`).close()));
$('#auth-open').addEventListener('click', () => openAuth('Connectez-vous ou créez votre compte.'));
$('#account-open').addEventListener('click', openAccount);
$('#auth-signin-tab').addEventListener('click', () => setAuthMode('signin'));
$('#auth-signup-tab').addEventListener('click', () => setAuthMode('signup'));
$('#auth-dialog').addEventListener('close', () => { $('#auth-form [name="password"]').value = ''; });
$('#auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const button = $('#auth-submit');
  const data = new FormData(form);
  const email = String(data.get('email')).trim();
  const password = String(data.get('password'));
  const username = String(data.get('username') || '').trim();
  if (auth.mode === 'signup' && !validUsername(username)) {
    $('#auth-feedback').textContent = 'Saisissez un pseudonyme public sans adresse e-mail ni caractère @.';
    return;
  }
  button.disabled = true;
  $('#auth-feedback').textContent = auth.mode === 'signin' ? 'Connexion en cours…' : 'Inscription en cours…';
  try {
    const client = getClient();
    if (auth.mode === 'signin') {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
    } else {
      const { data: result, error } = await client.auth.signUp({
        email, password, options: { data: { username }, emailRedirectTo: new URL('./', document.baseURI).href }
      });
      $('#account-username-form').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity() || !requireAuth('Connectez-vous pour modifier votre compte.')) return;
        const username = form.elements.username.value.trim();
        if (!validUsername(username)) {
          $('#account-feedback').textContent = 'Saisissez un pseudonyme public sans adresse e-mail ni caractère @.';
          return;
        }
        const userId = auth.session.user.id;
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        $('#account-feedback').textContent = 'Enregistrement en cours…';
        try {
          const { data, error } = await getClient().auth.updateUser({ data: { username } });
          if (error) throw error;
          if (auth.session?.user?.id === userId && data.user?.id === userId) {
            auth.session.user = data.user;
            $('#account-username').textContent = usernameFor(data.user) || 'À renseigner';
            $('#account-feedback').textContent = 'Pseudonyme enregistré. Les contributions existantes conservent leur auteur.';
          }
        } catch (error) {
          $('#account-feedback').textContent = `Enregistrement impossible : ${error.message || 'vérifiez votre connexion.'}`;
        } finally {
          button.disabled = false;
        }
      });
      if (error) throw error;
      if (!result.session) {
        form.elements.password.value = '';
        $('#auth-feedback').textContent = 'Si l’inscription est possible, vérifiez votre e-mail et suivez le lien de confirmation avant de vous connecter.';
      }
    }
  } catch (error) {
    $('#auth-feedback').textContent = `Authentification impossible : ${error.message || 'vérifiez votre connexion.'}`;
  } finally {
    button.disabled = false;
  }
});
$('#auth-logout').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { error } = await getClient().auth.signOut({ scope: 'local' });
    if (error) throw error;
    notify('Vous êtes déconnecté.');
  } catch (error) {
    notify(`Déconnexion impossible : ${error.message || 'vérifiez votre connexion.'}`);
  } finally {
    button.disabled = false;
  }
});
$('#open-vectorizer').addEventListener('click', () => { if (requireAdmin()) $('#vectorizer').showModal(); });
$('#detail-copy').addEventListener('click', () => copy(state.selected));
$('#detail-download').addEventListener('click', () => download(state.selected));
$('#detail-height').addEventListener('input', event => {
  const height = Number(event.target.value);
  if (event.target.validity.valid && Number.isFinite(height) && height > 0) {
    state.selected.realHeight = height;
    state.heightOverrides.set(state.selected.id, height);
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
$('#image-file').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  loadImage(file);
});
let imageRequest = 0;
let imageFile = null;
let sourceUrl = null;
let vectorTimer;
function updateVectorWidth() {
  const height = Number($('#vector-form [name="height"]').value);
  if (!state.traced || !Number.isFinite(height) || height <= 0) {
    $('#vector-width').textContent = '—';
    return;
  }
  const box = parseSvg(state.traced).box;
  $('#vector-width').textContent = fmt(height * box[2] / box[3]);
}
function loadImage(file) {
  if (!file || !requireAdmin()) return;
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  imageFile = file;
  sourceUrl = URL.createObjectURL(file);
  const img = document.createElement('img');
  img.alt = 'Image source';
  img.src = sourceUrl;
  $('#source-preview').replaceChildren(img);
  scheduleVectorize();
}
function scheduleVectorize() {
  clearTimeout(vectorTimer);
  const request = ++imageRequest;
  state.traced = null;
  $('#vector-publish').disabled = true;
  updateVectorWidth();
  if (!imageFile) return;
  $('#vector-status').textContent = 'Vectorisation en cours…';
  vectorTimer = setTimeout(async () => {
    try {
      const source = await vectorize(imageFile, {
        threshold: Number($('#vector-threshold').value),
        smoothing: Number($('#vector-smoothing').value),
        thickness: Number($('#vector-thickness').value)
      });
      if (request !== imageRequest || !isAdmin()) return;
      parseSvg(source);
      state.traced = source;
      const img = document.createElement('img');
      img.alt = 'Aperçu du SVG vectorisé';
      const url = svgUrl(source);
      img.onload = () => URL.revokeObjectURL(url);
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
      $('#vector-preview').replaceChildren(img);
      $('#vector-status').textContent = 'Vérifiez le masque blanc sur le damier avant publication.';
      $('#vector-publish').disabled = false;
      updateVectorWidth();
    } catch (error) {
      if (request !== imageRequest) return;
      console.error(error);
      $('#vector-preview').replaceChildren();
      $('#vector-status').textContent = error.message || 'Impossible de vectoriser cette image.';
    }
  }, 150);
}
for (const name of ['threshold', 'smoothing', 'thickness']) {
  $(`#vector-${name}`).addEventListener('input', event => {
    $(`#${name}-value`).textContent = event.target.value;
    scheduleVectorize();
  });
}
$('#vector-form [name="height"]').addEventListener('input', updateVectorWidth);
$('#vectorizer').addEventListener('close', () => {
  clearTimeout(vectorTimer);
  imageRequest++;
  imageFile = null;
  state.traced = null;
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = null;
  $('#source-preview').replaceChildren();
  $('#vector-preview').replaceChildren();
  $('#vector-status').textContent = '';
  $('#vector-publish').disabled = true;
  updateVectorWidth();
});

function getClient() {
  if (!supabaseClient) throw new Error('La bibliothèque Supabase est indisponible. Vérifiez votre connexion.');
  return supabaseClient;
}

async function loadCloud() {
  const data = [];
  const pageSize = 500;
  const admin = isAdmin();
  for (let offset = 0; ; offset += pageSize) {
    let query = getClient().from('grouillos')
      .select('id,created_at,name,category,tags,svg_url,svg_code,scale_1_width_cm,scale_1_height_cm,is_hidden');
    if (!admin) query = query.eq('is_hidden', false);
    const result = await query
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (result.error) throw new Error(`Lecture Supabase impossible : ${result.error.message}`);
    data.push(...result.data);
    if (result.data.length < pageSize) break;
  }
  const results = await Promise.allSettled(data.map(async row => {
    const heightCm = Number(row.scale_1_height_cm);
    if (!row.id || !row.name || !categories[row.category] || row.category === 'tous' || !Number.isFinite(heightCm) || heightCm <= 0 || !row.svg_url) {
      throw new Error('Contribution Supabase invalide.');
    }
    const url = new URL(row.svg_url);
    const storage = storagePath(row.svg_url);
    if (!storage || !storage.path) {
      throw new Error(`${row.name} : URL de stockage non autorisée.`);
    }
    let source = row.svg_code;
    if (!source) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${row.name} : fichier inaccessible (${response.status}).`);
      source = await response.text();
    }
    parseSvg(source);
    return {
      id: row.id, name: row.name, category: row.category,
      realHeight: state.heightOverrides.get(row.id) ?? heightCm / 100, baseHeight: heightCm / 100,
      widthCm: Number(row.scale_1_width_cm) || 0, hidden: row.is_hidden === true,
      path: storage.path, storageBucket: storage.bucket, author: '', source, origin: 'cloud', tags: Array.isArray(row.tags) ? row.tags : []
    };
  }));
  const errors = results.filter(result => result.status === 'rejected');
  errors.forEach(result => console.error(result.reason));
  if (admin !== isAdmin()) return;
  state.items = [...results.filter(result => result.status === 'fulfilled').map(result => result.value), ...state.items.filter(item => item.origin !== 'cloud')];
  state.legacyMode = false;
  loadStatus.cloud = errors.length ? `${errors.length} contribution(s) en ligne n’ont pas pu être chargées. Consultez la console.` : '';
  updateLoadStatus();
  render();
}

async function refreshCloud() {
  const { data, error } = await getClient().from('categories').select('id,name,slug,sort_order').order('sort_order').order('name');
  if (error) {
    const check = await getClient().from('grouillos').select('is_hidden').limit(1);
    state.legacyMode = check.error?.code === '42703';
    throw new Error(`Lecture des catégories impossible : ${error.message}. Migration Supabase requise.`);
  }
  state.categories = data;
  for (const key of Object.keys(categories)) if (key !== 'tous') delete categories[key];
  for (const row of data) categories[row.slug] = row.name;
  if (!categories[state.category]) state.category = 'tous';
  categoryOptions($('#vector-form [name="category"]'), $('#vector-form [name="category"]').value);
  if (!$('#vector-form [name="category"]').value && data.length) $('#vector-form [name="category"]').value = data[0].slug;
  await loadCloud();
}

function reportCloudError(error) {
  console.error(error);
  loadStatus.cloud = `Bibliothèque en ligne indisponible : ${error.message}`;
  updateLoadStatus();
  notify('Impossible de charger la bibliothèque en ligne.');
  render();
}

async function loadLocal() {
  const response = await fetch('./data/grouillos.json');
  if (!response.ok) throw new Error(`Catalogue inaccessible (${response.status}).`);
  const catalog = await response.json();
  if (!Array.isArray(catalog)) throw new Error('Le catalogue doit être une liste.');
  const results = await Promise.allSettled(catalog.map(async item => {
    if (!item.id || !item.name || typeof item.category !== 'string' || !item.category || item.category === 'tous' || !Number.isFinite(item.realHeight) || item.realHeight <= 0 || typeof item.file !== 'string') throw new Error('Entrée de catalogue invalide.');
    const url = new URL(item.file, document.baseURI);
    if (url.origin !== location.origin) throw new Error('Les SVG du catalogue doivent être locaux.');
    const result = await fetch(url);
    if (!result.ok) throw new Error(`${item.name} : fichier inaccessible (${result.status}).`);
    const source = await result.text();
    parseSvg(source);
    return { ...item, source, origin: 'local' };
  }));
  state.items = [...state.items.filter(item => item.origin !== 'local'), ...results.filter(result => result.status === 'fulfilled').map(result => result.value)];
  const errors = results.filter(result => result.status === 'rejected');
  if (errors.length) {
    errors.forEach(result => console.error(result.reason));
    notify(`${errors.length} élément(s) du catalogue n’ont pas pu être chargés. Consultez la console.`);
  }
  render();
}

async function publish(item) {
  const client = getClient();
  const svg = item.source;
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  if (blob.size > maxSvgBytes) throw new Error('Le SVG final dépasse la limite de 500 Ko.');
  const path = `${item.id}.svg`;
  const storage = client.storage.from(bucket);
  const upload = await storage.upload(path, blob, { contentType: 'image/svg+xml', upsert: false });
  if (upload.error) throw new Error(`Envoi du SVG non confirmé : ${upload.error.message}. Vérifiez le fichier ${path} dans Storage avant de réessayer.`);
  const { data: publicUrl } = storage.getPublicUrl(path);
  const ratio = parseSvg(svg).box;
  const heightCm = item.realHeight * 100;
  const { error } = await client.from('grouillos').insert({
    id: item.id, name: item.name, category: item.category, svg_url: publicUrl.publicUrl, svg_code: svg,
    scale_1_height_cm: heightCm, scale_1_width_cm: heightCm * ratio[2] / ratio[3], is_hidden: false,
    author: item.author || null, tags: item.tags
  });
  if (error) {
    throw new Error(`Enregistrement non confirmé : ${error.message}. Vérifiez la table et le fichier ${path} dans Storage avant de réessayer.`);
  }
}

async function importLocalSvgs() {
  if (!requireAdmin()) return;
  const button = $('#admin-import');
  button.disabled = true;
  try {
    const client = getClient();
    const storage = client.storage.from(bucket);
    const existing = new Set(state.items.filter(item => item.origin === 'cloud').map(item => item.path));
    let imported = 0, skipped = 0, failed = 0;
    for (const item of state.items.filter(entry => entry.origin === 'local')) {
      const path = `${item.id}.svg`;
      if (existing.has(path)) { skipped++; continue; }
      try {
        const { box } = parseSvg(item.source);
        const upload = await storage.upload(path, new Blob([item.source], { type: 'image/svg+xml' }), { contentType: 'image/svg+xml', upsert: true });
        if (upload.error) throw upload.error;
        const heightCm = item.realHeight * 100;
        const { error } = await client.from('grouillos').insert({
          id: crypto.randomUUID(), name: item.name, category: item.category,
          svg_url: storage.getPublicUrl(path).data.publicUrl, svg_code: item.source,
          scale_1_height_cm: heightCm, scale_1_width_cm: heightCm * box[2] / box[3], is_hidden: false, tags: item.tags || []
        });
        if (error) throw error;
        imported++;
        button.textContent = `Import… ${imported}`;
      } catch (error) {
        failed++;
        console.error(item.id, error);
      }
    }
    notify(`Import terminé : ${imported} ajouté(s), ${skipped} déjà présent(s), ${failed} en erreur.`);
    await loadCloud();
  } catch (error) {
    console.error(error);
    notify(`Import impossible : ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = 'Importer les SVG locaux';
  }
}

$('#admin-import').addEventListener('click', importLocalSvgs);

$('#vector-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!requireAdmin()) return;
  const item = formItem();
  if (!item) return;
  const button = $('#vector-publish');
  button.disabled = true;
  button.textContent = 'PUBLICATION EN COURS…';
  try {
    await publish(item);
    state.category = 'tous';
    state.query = '';
    $('#search').value = '';
    $('#vectorizer').close();
    try {
      await loadCloud();
      if (!state.items.some(entry => entry.origin === 'cloud' && entry.id === item.id)) {
        loadStatus.cloud = 'Contribution enregistrée, mais non visible : vérifiez les règles de lecture Supabase.';
        updateLoadStatus();
        notify('Publication enregistrée, mais non visible dans la galerie.');
      } else {
        notify('Contribution publiée dans la bibliothèque.');
      }
    } catch (error) {
      console.error(error);
      loadStatus.cloud = `Contribution enregistrée, mais actualisation impossible : ${error.message}`;
      updateLoadStatus();
      notify('Publication enregistrée ; actualisation impossible.');
    }
  } catch (error) {
    console.error(error);
    $('#vector-status').textContent = error.message || 'Publication impossible.';
    notify('Publication impossible. Consultez le message dans la fenêtre.');
  } finally {
    button.disabled = !state.traced;
    button.textContent = 'PUBLIER LE GROUILLO ↗';
  }
});

loadLocal().catch(error => {
  console.error(error);
  loadStatus.local = `Catalogue local indisponible : ${error.message}`;
  updateLoadStatus();
  notify('Impossible de charger le catalogue local.');
  render();
});
refreshCloud().catch(reportCloudError);
