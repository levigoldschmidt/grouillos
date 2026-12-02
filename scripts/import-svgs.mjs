// Importe data/grouillos.json (+ SVG de assets/svg/) dans le bucket grouillos-svg et la table grouillos.
// Usage : $env:SUPABASE_ADMIN_PASSWORD='...'; node scripts/import-svgs.mjs   (compte admin avec mot de passe)
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../js/supabase-config.js';

const email = 'levi.goldschmidt@gmail.com';
const password = process.env.SUPABASE_ADMIN_PASSWORD;
if (!password) throw new Error('Définissez SUPABASE_ADMIN_PASSWORD.');
const root = new URL('../', import.meta.url);

const login = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password })
});
if (!login.ok) throw new Error(`Connexion refusée : ${await login.text()}`);
const { access_token: token } = await login.json();
const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` };

const existing = await (await fetch(`${SUPABASE_URL}/rest/v1/grouillos?select=svg_url`, { headers })).json();
if (!Array.isArray(existing)) throw new Error(`Lecture impossible : ${JSON.stringify(existing)}`);
const known = new Set(existing.map(row => decodeURIComponent(row.svg_url.split('/').pop())));

const catalog = JSON.parse(await readFile(new URL('data/grouillos.json', root), 'utf8'));
let imported = 0, skipped = 0;
for (const item of catalog) {
  const path = `${item.id}.svg`;
  if (known.has(path)) { skipped++; continue; }
  const svg = await readFile(new URL(item.file, root), 'utf8');
  const box = /viewBox="([^"]+)"/.exec(svg)?.[1].trim().split(/[\s,]+/).map(Number);
  if (!box || box.length !== 4 || !(box[2] > 0 && box[3] > 0)) throw new Error(`${item.file} : viewBox invalide.`);
  const upload = await fetch(`${SUPABASE_URL}/storage/v1/object/grouillos-svg/${encodeURIComponent(path)}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'image/svg+xml', 'x-upsert': 'true' }, body: svg
  });
  if (!upload.ok) throw new Error(`Upload ${path} : ${await upload.text()}`);
  const heightCm = item.realHeight * 100;
  const insert = await fetch(`${SUPABASE_URL}/rest/v1/grouillos`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: randomUUID(), name: item.name, category: item.category,
      svg_url: `${SUPABASE_URL}/storage/v1/object/public/grouillos-svg/${encodeURIComponent(path)}`,
      svg_code: svg, scale_1_height_cm: heightCm, scale_1_width_cm: heightCm * box[2] / box[3], is_hidden: false, tags: item.tags || []
    })
  });
  if (!insert.ok) throw new Error(`Insertion ${path} : ${await insert.text()}`);
  imported++;
}
console.log(`Import terminé : ${imported} ajouté(s), ${skipped} déjà présent(s).`);
