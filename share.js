import { shortDate, rangeLabel, mealName, capitalise, starText, sortMeals } from './dates.js';
import { imageFromBlob, canvasBlob, downloadFile } from './images.js';
const font = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif';
export const groups = [
  { name: 'Good', test: meal => meal.stars >= 4 },
  { name: 'OK', test: meal => meal.stars === 3 },
  { name: 'Not so good', test: meal => meal.stars === 1 || meal.stars === 2 },
  { name: 'Not scored', test: meal => meal.stars === 0 },
];
export const grouped = meals => groups.map(group => ({ ...group, meals: meals.filter(group.test).sort(sortMeals) })).filter(group => group.meals.length);
export function summaryText(meals, from, to, note) {
  return [`Meals, ${rangeLabel(from, to)}`, note.trim(), ...grouped(meals).map(group => `\n${group.name}\n${group.meals.map(meal => `• ${shortDate(meal.date)}, ${meal.slot}: ${mealName(meal)} ${starText(meal.stars)}${meal.comment ? ` (${meal.comment})` : ''}`).join('\n')}`)].filter(Boolean).join('\n');
}
function wrapped(ctx, text, width) {
  const result = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= width) { line = candidate; continue; }
      if (line) result.push(line);
      line = '';
      for (const char of word) {
        if (ctx.measureText(line + char).width > width && line) { result.push(line); line = ''; }
        line += char;
      }
    }
    result.push(line.trimEnd());
  }
  return result;
}
function drawLines(ctx, textLines, x, y, lineHeight) {
  for (const line of textLines) { ctx.fillText(line, x, y); y += lineHeight; }
  return y;
}
export async function summaryImages(meals, from, to, note) {
  const canvas = document.createElement('canvas'); canvas.width = 1080;
  let ctx = canvas.getContext('2d');
  ctx.font = `bold 43px ${font}`;
  const title = wrapped(ctx, `Meals, ${rangeLabel(from, to)}`, 952);
  ctx.font = `32px ${font}`;
  const noteLines = note.trim() ? wrapped(ctx, note.trim(), 936) : [];
  const titleHeight = 48 + title.length * 53 + 22;
  const pages = [];
  // Even a note made entirely of newlines must fit. Long notes get introductory
  // pages; ordinary notes remain above the meals on each picture.
  while (noteLines.length > 120) {
    const part = noteLines.splice(0, 120);
    pages.push({ note: part, rows: [], height: titleHeight + part.length * 42 + 22 + 80 });
  }
  const headerHeight = titleHeight + (noteLines.length ? noteLines.length * 42 + 22 : 0);
  const newPage = () => ({ note: noteLines, rows: [], height: headerHeight + 80 });
  let page = newPage();
  const rowHeight = row => Math.max(268, 64 + row.names.length * 40 + 48 + row.comments.length * 31 + 24);
  const finish = () => { if (page.rows.length) pages.push(page); page = newPage(); };
  for (const group of grouped(meals)) for (const meal of group.meals) {
    ctx.font = `bold 34px ${font}`;
    const names = wrapped(ctx, mealName(meal), 682);
    ctx.font = `28px ${font}`;
    const comments = wrapped(ctx, meal.comment, 682);
    do {
      let row = { meal, group: group.name, names: [...names], comments: [...comments] };
      let groupHeight = page.rows.at(-1)?.group === group.name ? 0 : 78;
      if (page.rows.length && (page.rows.length >= 10 || page.height + groupHeight + rowHeight(row) + 20 > 8000)) {
        finish(); groupHeight = 78;
      }
      const available = 8000 - page.height - groupHeight - 20;
      if (rowHeight(row) > available) {
        // A single accepted comment can contain hundreds of newlines. Continue
        // that meal on another picture rather than clipping its oversized row.
        let room = available - 64 - 48 - 24;
        const nameCount = Math.min(names.length, Math.floor(room / 40));
        row.names = names.splice(0, nameCount); room -= nameCount * 40;
        row.comments = comments.splice(0, Math.max(0, Math.floor(room / 31)));
      } else { names.length = 0; comments.length = 0; }
      row.height = rowHeight(row);
      page.rows.push(row); page.height += groupHeight + row.height + 20;
      if (names.length || comments.length) finish();
    } while (names.length || comments.length);
  }
  finish();
  const files = [];
  for (const [index, page] of pages.entries()) {
    canvas.height = page.height;
    ctx = canvas.getContext('2d'); ctx.textBaseline = 'top';
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000'; ctx.font = `bold 43px ${font}`;
    let y = drawLines(ctx, title, 64, 48, 53) + 22;
    if (page.note.length) { ctx.fillStyle = '#6C6C70'; ctx.font = `32px ${font}`; y = drawLines(ctx, page.note, 64, y, 42) + 22; }
    let previousGroup;
    for (const row of page.rows) {
      const { meal, group } = row;
      if (group !== previousGroup) {
        ctx.fillStyle = '#000000'; ctx.font = `bold 32px ${font}`;
        ctx.fillText(group, 64, y + 16);
        ctx.fillStyle = '#D1D1D6'; ctx.fillRect(64, y + 63, 952, 1); y += 78;
        previousGroup = group;
      }
      ctx.save(); ctx.beginPath(); ctx.roundRect(72, y + 24, 220, 220, 12); ctx.clip();
      ctx.fillStyle = '#F2F2F7'; ctx.fillRect(72, y + 24, 220, 220);
      if (meal.thumb || meal.photo) {
        const image = await imageFromBlob(meal.thumb || meal.photo);
        const edge = Math.min(image.naturalWidth, image.naturalHeight);
        ctx.drawImage(image, (image.naturalWidth - edge) / 2, (image.naturalHeight - edge) / 2, edge, edge, 72, y + 24, 220, 220);
      }
      ctx.restore();
      ctx.fillStyle = '#6C6C70'; ctx.font = `27px ${font}`;
      ctx.fillText(`${shortDate(meal.date)} · ${capitalise(meal.slot)}`, 320, y + 24);
      ctx.fillStyle = '#000000'; ctx.font = `bold 34px ${font}`;
      const nameY = drawLines(ctx, row.names, 320, y + 64, 40);
      ctx.font = `34px ${font}`;
      if (meal.stars) {
        for (let star = 0; star < 5; star++) { ctx.fillStyle = star < meal.stars ? '#9C5700' : '#76767B'; ctx.fillText(star < meal.stars ? '★' : '☆', 320 + star * 40, nameY + 3); }
      } else { ctx.fillStyle = '#6C6C70'; ctx.font = `26px ${font}`; ctx.fillText('Not scored', 320, nameY + 8); }
      ctx.fillStyle = '#6C6C70'; ctx.font = `28px ${font}`;
      drawLines(ctx, row.comments, 320, nameY + 48, 31);
      ctx.fillStyle = '#D1D1D6'; ctx.fillRect(64, y + row.height + 9, 952, 1);
      y += row.height + 20;
    }
    ctx.fillStyle = '#6C6C70'; ctx.font = `24px ${font}`;
    if (pages.length > 1) ctx.fillText(`Picture ${index + 1} of ${pages.length}`, 64, canvas.height - 52);
    files.push(new File([await canvasBlob(canvas, 0.85)], `meals-${from}-${index + 1}.jpg`, { type: 'image/jpeg' }));
  }
  canvas.width = canvas.height = 0;
  return files;
}
export function canShareFiles(files) {
  try { return !!navigator.share && !!navigator.canShare?.({ files }); } catch { return false; }
}
export async function shareFiles(files, title) {
  if (canShareFiles(files)) { await navigator.share({ files, title }); return 'Shared'; }
  for (const file of files) downloadFile(file);
  return files.length > 1 ? 'Files downloaded' : 'File downloaded';
}
