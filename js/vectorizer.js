const svgNS = 'http://www.w3.org/2000/svg';

export function connectedComponents(mask, width, height, minArea = 1) {
  const labels = new Int32Array(mask.length);
  const queue = new Int32Array(mask.length);
  const components = [];
  let id = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    id++;
    let first = 0, last = 0;
    queue[last++] = start;
    labels[start] = id;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    while (first < last) {
      const current = queue[first++];
      const x = current % width, y = Math.floor(current / width);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((!dx && !dy) || nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const next = ny * width + nx;
        if (mask[next] && !labels[next]) { labels[next] = id; queue[last++] = next; }
      }
    }
    if (last < minArea) {
      for (let i = 0; i < last; i++) labels[queue[i]] = -1;
    } else {
      components.push({ id, minX, minY, maxX, maxY, area: last });
    }
  }
  return { labels, components };
}

function traceMask(mask, width, height, smoothing) {
  const pixels = new ImageData(width, height);
  for (let i = 0; i < mask.length; i++) {
    const color = mask[i] ? 0 : 255;
    pixels.data.set([color, color, color, 255], i * 4);
  }
  const traced = window.ImageTracer.imagedataToSVG(pixels, {
    pal: [{ r: 0, g: 0, b: 0, a: 255 }, { r: 255, g: 255, b: 255, a: 255 }],
    numberofcolors: 2, colorquantcycles: 1, strokewidth: 0, pathomit: 0,
    ltres: smoothing, qtres: smoothing, viewbox: true
  });
  const doc = new DOMParser().parseFromString(traced, 'image/svg+xml');
  if (doc.querySelector('parsererror')) throw new Error('Impossible de tracer le dessin.');
  return [...doc.querySelectorAll('path')].filter(path => {
    const color = (path.getAttribute('fill') || '').replace(/\s/g, '').toLowerCase();
    return color === 'rgb(0,0,0)' || color === '#000000';
  });
}

export async function vectorize(file, { threshold = 160, smoothing = 1, thickness = 0, specks = 0 } = {}) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Choisissez une image PNG, JPEG ou WebP.');
  }
  if (file.size > 15000000) throw new Error('L’image dépasse la limite de 15 Mo.');
  if (!window.ImageTracer) throw new Error('ImageTracer est indisponible. Vérifiez votre connexion.');

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const factor = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * factor));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * factor));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Impossible de lire cette image.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const w = canvas.width, h = canvas.height;
    const black = new Uint8Array(w * h);
    for (let i = 0; i < black.length; i++) {
      const p = i * 4;
      black[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114 < threshold ? 1 : 0;
    }
    if (specks > 1) {
      const { labels } = connectedComponents(black, w, h, specks);
      for (let i = 0; i < black.length; i++) if (labels[i] === -1) black[i] = 0;
    }

    const expanded = new Uint8Array(black.length);
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!black[y * w + x]) continue;
      for (let dy = -thickness; dy <= thickness; dy++) for (let dx = -thickness; dx <= thickness; dx++) {
        const px = x + dx, py = y + dy;
        if (px < 0 || px >= w || py < 0 || py >= h || dx * dx + dy * dy > thickness * thickness) continue;
        expanded[py * w + px] = 1;
        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
        minY = Math.min(minY, py); maxY = Math.max(maxY, py);
      }
    }
    if (maxX < minX) throw new Error('Aucun trait noir détecté. Ajustez le seuil.');
    const width = maxX - minX + 3, height = maxY - minY + 3;
    const lines = new Uint8Array(width * height);
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      lines[(y - minY + 1) * width + x - minX + 1] = expanded[y * w + x];
    }

    // Marquer l'extérieur depuis la bordure ; les zones fermées restantes forment le masque.
    const outside = new Uint8Array(lines.length);
    const queue = new Int32Array(lines.length);
    let first = 0, last = 0;
    queue[last++] = 0;
    outside[0] = 1;
    while (first < last) {
      const index = queue[first++];
      const x = index % width, y = Math.floor(index / width);
      for (let direction = 0; direction < 4; direction++) {
        if (direction === 0 && x === 0 || direction === 1 && x === width - 1 ||
            direction === 2 && y === 0 || direction === 3 && y === height - 1) continue;
        const next = index + (direction === 0 ? -1 : direction === 1 ? 1 : direction === 2 ? -width : width);
        if (!outside[next] && !lines[next]) { outside[next] = 1; queue[last++] = next; }
      }
    }
    const silhouette = Uint8Array.from(outside, value => value ? 0 : 1);
    const whitePaths = traceMask(silhouette, width, height, smoothing);
    const blackPaths = traceMask(lines, width, height, smoothing);
    if (!whitePaths.length || !blackPaths.length) throw new Error('Aucun tracé exploitable détecté.');
    const doc = document.implementation.createDocument(svgNS, 'svg', null);
    const svg = doc.documentElement;
    svg.setAttribute('viewBox', `1 1 ${width - 2} ${height - 2}`);
    const group = doc.createElementNS(svgNS, 'g');
    group.setAttribute('id', 'grouillo');
    group.setAttribute('data-grouillos-vectorized', 'true');
    const append = (paths, fill) => paths.forEach(source => {
      const path = doc.createElementNS(svgNS, 'path');
      path.setAttribute('d', source.getAttribute('d'));
      path.setAttribute('fill', fill);
      path.setAttribute('stroke', 'none');
      if (source.hasAttribute('fill-rule')) path.setAttribute('fill-rule', source.getAttribute('fill-rule'));
      if (fill === '#FFFFFF') path.setAttribute('data-outline', 'true');
      group.append(path);
    });
    append(whitePaths, '#FFFFFF');
    append(blackPaths, '#000000');
    svg.append(group);
    const measure = document.importNode(svg, true);
    measure.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;visibility:hidden';
    document.body.append(measure);
    try {
      const bounds = measure.querySelector('g').getBBox();
      if (!(bounds.width > 0 && bounds.height > 0)) throw new Error('Dimensions du tracé invalides.');
      svg.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`);
    } finally {
      measure.remove();
    }
    return new XMLSerializer().serializeToString(svg);
  } finally {
    URL.revokeObjectURL(url);
  }
}
