import { connectedComponents, vectorize } from './vectorizer.js';

export async function analyzeSheet(source) {
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  const box = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  const width = Math.max(1, Math.ceil(box[2]));
  const height = Math.max(1, Math.ceil(box[3]));
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    const mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) mask[i] = pixels.data[i * 4 + 3] > 16 ? 1 : 0;
    const { labels, components } = connectedComponents(mask, width, height);
    if (!components.length) throw new Error('Aucun îlot détecté.');
    if (components.length > 500) throw new Error('Trop d’îlots : augmentez la suppression des micro-parasites avant la division.');
    return { width, height, pixels, labels, components, source };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function bounds(a, b) {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}
function distance(a, b) {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
  return Math.hypot(dx, dy);
}
export function groupComponents(components, count) {
  const groups = components.map(component => ({ ...component, ids: [component.id], enabled: true, marked: false }));
  while (groups.length > count) {
    let best = Infinity, first = -1, second = -1;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const d = distance(groups[i], groups[j]);
      if (d < best) { best = d; first = i; second = j; }
    }
    const a = groups[first], b = groups[second];
    groups[first] = { ...bounds(a, b), ids: [...a.ids, ...b.ids], enabled: true, marked: false };
    groups.splice(second, 1);
  }
  return groups.sort((a, b) => a.minY - b.minY || a.minX - b.minX);
}

export function mergeMarked(groups) {
  const selected = groups.filter(group => group.marked);
  if (selected.length < 2) throw new Error('Sélectionnez au moins deux cadres avec Maj + clic.');
  if (selected.some(group => group.region)) throw new Error('Les découpes manuelles ne peuvent pas être regroupées avec des îlots.');
  const merged = selected.reduce((a, b) => ({ ...bounds(a, b), ids: [...a.ids, ...b.ids], enabled: true, marked: false }));
  return [...groups.filter(group => !group.marked), merged];
}

export async function extractGroup(sheet, group, smoothing) {
  const minX = Math.max(0, Math.floor(group.minX)), minY = Math.max(0, Math.floor(group.minY));
  const maxX = Math.min(sheet.width - 1, Math.ceil(group.maxX)), maxY = Math.min(sheet.height - 1, Math.ceil(group.maxY));
  const width = maxX - minX + 1, height = maxY - minY + 1;
  if (width <= 0 || height <= 0) throw new Error('Découpe vide.');
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  const result = context.createImageData(width, height);
  const ids = new Set(group.ids || []);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sourceIndex = (y + minY) * sheet.width + x + minX;
    if (!group.region && !ids.has(sheet.labels[sourceIndex])) continue;
    const target = (y * width + x) * 4;
    result.data.set(sheet.pixels.data.subarray(sourceIndex * 4, sourceIndex * 4 + 4), target);
  }
  context.putImageData(result, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Impossible de créer la découpe.');
  return vectorize(new File([blob], 'decoupe.png', { type: 'image/png' }), { smoothing, threshold: 200 });
}
