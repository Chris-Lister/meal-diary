import { mealBatches } from './db.js';
import { validDate, slots, localDate } from './dates.js';
import { blobToDataURL, processPhoto, imageFromBlob, toBlob, mealBytes } from './images.js';
const MAX_PHOTO = 8 * 1024 * 1024;
const fields = ['id', 'date', 'slot', 'name', 'stars', 'comment', 'photo', 'thumb', 'createdAt', 'updatedAt'];
const fail = () => { throw new Error('This is not a valid meals backup. No meals were changed.'); };
function iso(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function decodePhoto(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_PHOTO / 3) * 4 + 40) fail();
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
  if (!match || !match[2] || match[2].length % 4 !== 0) fail();
  let binary;
  try { binary = atob(match[2]); } catch { fail(); }
  if (!binary.length || binary.length >= MAX_PHOTO || btoa(binary) !== match[2]) fail();
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const type = match[1];
  // Check signatures as well as the data URL before asking the image decoder to open it.
  if (type === 'jpeg' && !(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)) fail();
  if (type === 'png' && ![137,80,78,71,13,10,26,10].every((v, i) => bytes[i] === v)) fail();
  if (type === 'webp' && !(binary.slice(0, 4) === 'RIFF' && binary.slice(8, 12) === 'WEBP')) fail();
  return new Blob([bytes], { type: `image/${type}` });
}
export async function makeBackup(meals, isCurrent = () => true) {
  const prefix = JSON.stringify({ app: 'meal-diary', version: 1, exportedAt: new Date().toISOString() }).slice(0, -1) + ',"meals":[';
  const suffix = ']}';
  const overhead = new Blob([prefix, suffix]).size;
  const parts = [], date = localDate();
  let rows = [], size = overhead;
  const finish = () => {
    parts.push(new File([prefix, ...rows.flatMap((row, i) => i ? [',', row] : [row]), suffix], `meals-backup-${date}.json`, { type: 'application/json' }));
    rows = []; size = overhead;
  };
  async function append(meal) {
    let photo = meal.photo ? toBlob(meal.photo) : null;
    // Older diaries may still contain larger photos. Bound those exports too,
    // without changing the stored meal or its thumbnail.
    if (photo) {
      const image = await imageFromBlob(photo);
      if (photo.type !== 'image/jpeg' || photo.size >= MAX_PHOTO || Math.max(image.naturalWidth, image.naturalHeight) > 1440) photo = (await processPhoto(photo)).photo;
    }
    const row = JSON.stringify({ ...meal, photo: photo ? await blobToDataURL(photo) : null, thumb: meal.thumb ? await blobToDataURL(meal.thumb) : null });
    const bytes = new Blob([row]).size;
    if (rows.length && (rows.length >= 120 || size + 1 + bytes > 60 * 1024 * 1024)) finish();
    if (overhead + bytes > 60 * 1024 * 1024) throw new Error('A meal is too large to back up. Please choose a smaller photo.');
    size += bytes + (rows.length ? 1 : 0); rows.push(row);
  }
  // Finish and release each batch before requesting the next cursor page.
  // An optional array keeps the helper usable for standalone backup fixtures.
  function* arrayBatches() {
    for (let i = 0; i < meals.length; i += 120) yield meals.slice(i, i + 120);
  }
  for await (const batch of meals ? arrayBatches() : mealBatches()) {
    for (let i = 0; i < batch.length; i++) {
      if (!isCurrent()) return [];
      await append(batch[i]);
      batch[i] = null;
    }
    if (rows.length) finish();
  }
  if (!parts.length) finish();
  return parts.map((part, i) => new File([part], `meals-backup-${date}${parts.length > 1 ? `-part-${i + 1}-of-${parts.length}` : ''}.json`, { type: 'application/json' }));
}
export async function readBackup(file) {
  // A bound on the whole document also avoids accidentally reading huge unrelated files.
  if (!file || file.size > 200 * 1024 * 1024) throw new Error('Please choose a meals backup smaller than 200 MB.');
  let data;
  try { data = JSON.parse(await file.text()); } catch { fail(); }
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => !['app', 'version', 'exportedAt', 'meals'].includes(key)) || data.app !== 'meal-diary' || data.version !== 1 || !iso(data.exportedAt) || !Array.isArray(data.meals) || data.meals.length > 10000) fail();
  const ids = new Set();
  const validated = data.meals.map(meal => {
    if (!meal || typeof meal !== 'object' || Array.isArray(meal) || Object.keys(meal).length !== fields.length || fields.some(key => !Object.hasOwn(meal, key))) fail();
    if (typeof meal.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(meal.id) || ids.has(meal.id)) fail();
    ids.add(meal.id);
    if (!validDate(meal.date) || !slots.includes(meal.slot) || typeof meal.name !== 'string' || meal.name.length > 80 || meal.name !== meal.name.trim() || typeof meal.comment !== 'string' || meal.comment.length > 1000 || !Number.isInteger(meal.stars) || meal.stars < 0 || meal.stars > 5 || !iso(meal.createdAt) || !iso(meal.updatedAt) || meal.updatedAt < meal.createdAt) fail();
    return { ...meal, photo: decodePhoto(meal.photo), thumb: decodePhoto(meal.thumb) };
  });
  for (const meal of validated) {
    try {
      // Decode every supplied image. Keep our own JPEGs byte-for-byte on a round trip.
      const thumbImage = meal.thumb ? await imageFromBlob(meal.thumb) : null;
      if (meal.photo) {
        const image = await imageFromBlob(meal.photo);
        const keepPhoto = meal.photo.type === 'image/jpeg' && Math.max(image.naturalWidth, image.naturalHeight) <= 1440;
        const keepThumb = meal.thumb?.type === 'image/jpeg' && thumbImage?.naturalWidth === 360 && thumbImage?.naturalHeight === 360;
        if (!keepPhoto || !keepThumb) {
          const processed = await processPhoto(meal.photo);
          if (!keepPhoto) meal.photo = processed.photo;
          meal.thumb = processed.thumb;
        }
      } else if (meal.thumb) fail();
    } catch { fail(); }
  }
  for (let i = 0; i < validated.length; i++) validated[i] = await mealBytes(validated[i]);
  return validated;
}
