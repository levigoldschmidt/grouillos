export async function vectorize(file) {
  if (!file || !['image/png', 'image/jpeg'].includes(file.type)) {
    throw new Error('Choisissez une image PNG ou JPEG.');
  }

  if (!window.ImageTracer) {
    throw new Error('ImageTracer est indisponible. Vérifiez votre connexion et rechargez la page.');
  }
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
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const luminance = pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114;
      const color = luminance < 160 ? 0 : 255;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = color;
      pixels.data[i + 3] = 255;
    }
    return window.ImageTracer.imagedataToSVG(pixels, {
      pal: [{ r: 0, g: 0, b: 0, a: 255 }, { r: 255, g: 255, b: 255, a: 255 }],
      numberofcolors: 2, colorquantcycles: 1, strokewidth: 0, viewbox: true
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function importOrVectorize(file) {
  if (!file) throw new Error('Choisissez un fichier SVG, PNG ou JPEG.');
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    if (file.size > 500000) throw new Error('Le fichier SVG dépasse la limite de 500 Ko.');
    return file.text();
  }
  return vectorize(file);
}
