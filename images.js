// v1/v2 used IndexedDB Blob files. New writes use inline bytes so WebKit cannot
// invalidate a photo when its old record is replaced. Keep both readable.
export const toBlob = value => value instanceof Blob ? value : new Blob([value.bytes], { type: value.type });
export const imageBytes = async value => value == null ? null : value instanceof Blob ? { bytes: await value.arrayBuffer(), type: value.type } : value;
export async function mealBytes(meal) {
  return { ...meal, photo: await imageBytes(meal.photo), thumb: await imageBytes(meal.thumb) };
}
export function loadImage(source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This photo could not be opened. Please choose another photo.'));
    img.src = source;
  });
}
export async function imageFromBlob(blob) {
  const url = URL.createObjectURL(toBlob(await imageBytes(blob)));
  try { return await loadImage(url); }
  finally { URL.revokeObjectURL(url); }
}
export function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare the picture. Please try again.')), 'image/jpeg', quality));
}
export async function processPhoto(file) {
  const image = await imageFromBlob(file);
  const ratio = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  let ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const photo = await canvasBlob(canvas, 0.8);
  canvas.width = canvas.height = 360;
  ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 360, 360);
  const edge = Math.min(image.naturalWidth, image.naturalHeight);
  ctx.drawImage(image, (image.naturalWidth - edge) / 2, (image.naturalHeight - edge) / 2, edge, edge, 0, 0, 360, 360);
  const thumb = await canvasBlob(canvas, 0.72);
  canvas.width = canvas.height = 0;
  return { photo: await imageBytes(photo), thumb: await imageBytes(thumb) };
}
export const blobToDataURL = blob => new Promise((resolve, reject) => {
  const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(toBlob(blob));
});
export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a'); link.href = url; link.download = file.name;
  document.body.append(link); link.click(); link.remove();
  // Safari needs the URL alive until it has begun the download.
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
