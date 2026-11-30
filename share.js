import { shortDate, rangeLabel, mealName, capitalise, starText, sortMeals } from './dates.js';
import { imageFromBlob, canvasBlob, downloadFile } from './images.js';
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
function wrapped(ctx, text, width, maxLines = Infinity) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= width) { line = candidate; continue; }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (ctx.measureText(line + char).width > width && line) { lines.push(line); line = ''; }
        line += char;
      }
    }
    lines.push(line.trimEnd());
  }
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let end = lines[maxLines - 1];
    while (ctx.measureText(end + '…').width > width) end = end.slice(0, -1);
    lines[maxLines - 1] = end.trimEnd() + '…';
  }
  return lines;
}
function lines(ctx, text, x, y, width, lineHeight, maxLines) {
  const result = wrapped(ctx, text, width, maxLines);
  for (const line of result) { ctx.fillText(line, x, y); y += lineHeight; }
  return y;
}
export async function summaryImages(meals, from, to, note) {
  const ordered = grouped(meals).flatMap(group => group.meals);
  const files = [];
  for (let start = 0; start < ordered.length; start += 10) {
    const batch = ordered.slice(start, start + 10);
    const canvas = document.createElement('canvas'); canvas.width = 1080;
    let ctx = canvas.getContext('2d');
    ctx.font = '32px -apple-system, BlinkMacSystemFont, sans-serif';
    const noteLines = note.trim() ? wrapped(ctx, note.trim(), 936).length : 0;
    ctx.font = 'bold 43px -apple-system, BlinkMacSystemFont, sans-serif';
    const titleLines = wrapped(ctx, `Meals, ${rangeLabel(from, to)}`, 952, 2).length;
    const headerHeight = 99 + titleLines * 53 + 22 + (noteLines ? noteLines * 42 + 22 : 0);
    const rowHeights = new Map(batch.map(meal => {
      ctx.font = 'bold 34px -apple-system, BlinkMacSystemFont, sans-serif';
      const nameLines = wrapped(ctx, mealName(meal), 682, 2).length;
      ctx.font = '28px -apple-system, BlinkMacSystemFont, sans-serif';
      const commentLines = wrapped(ctx, meal.comment, 682, 5).length;
      return [meal, Math.max(268, 64 + nameLines * 40 + 48 + commentLines * 31 + 24)];
    }));
    canvas.height = headerHeight + [...rowHeights.values()].reduce((sum, height) => sum + height + 20, 0) + grouped(batch).length * 78 + 80;
    ctx = canvas.getContext('2d'); ctx.textBaseline = 'top';
    ctx.fillStyle = '#faf7f2'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#a64324'; ctx.font = '600 27px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText("PAOLA’S MEALS", 64, 48);
    ctx.fillStyle = '#2e2924'; ctx.font = 'bold 43px -apple-system, BlinkMacSystemFont, sans-serif';
    let y = lines(ctx, `Meals, ${rangeLabel(from, to)}`, 64, 99, 952, 53, 2) + 22;
    if (note.trim()) { ctx.font = '32px -apple-system, BlinkMacSystemFont, sans-serif'; y = lines(ctx, note.trim(), 64, y, 936, 42) + 22; }
    for (const group of grouped(batch)) {
      ctx.fillStyle = '#a64324'; ctx.font = 'bold 32px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(group.name, 64, y + 16); y += 78;
      for (const meal of group.meals) {
        const rowHeight = rowHeights.get(meal);
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(48, y, 984, rowHeight, 22); ctx.fill();
        ctx.save(); ctx.beginPath(); ctx.roundRect(72, y + 24, 220, 220, 16); ctx.clip();
        ctx.fillStyle = '#eee5d9'; ctx.fillRect(72, y + 24, 220, 220);
        if (meal.thumb || meal.photo) {
          const image = await imageFromBlob(meal.thumb || meal.photo);
          const edge = Math.min(image.naturalWidth, image.naturalHeight);
          ctx.drawImage(image, (image.naturalWidth - edge) / 2, (image.naturalHeight - edge) / 2, edge, edge, 72, y + 24, 220, 220);
        } else {
          ctx.strokeStyle = '#c9b69f'; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(182, y + 134, 67, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
        ctx.fillStyle = '#70665e'; ctx.font = '27px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText(`${shortDate(meal.date)} · ${capitalise(meal.slot)}`, 320, y + 24);
        ctx.fillStyle = '#2e2924'; ctx.font = 'bold 34px -apple-system, BlinkMacSystemFont, sans-serif';
        const nameY = lines(ctx, mealName(meal), 320, y + 64, 682, 40, 2);
        ctx.font = '34px -apple-system, BlinkMacSystemFont, sans-serif';
        if (meal.stars) {
          for (let star = 0; star < 5; star++) { ctx.fillStyle = star < meal.stars ? '#a97608' : '#a69d93'; ctx.fillText(star < meal.stars ? '★' : '☆', 320 + star * 40, nameY + 3); }
        } else { ctx.fillStyle = '#70665e'; ctx.font = '26px -apple-system, BlinkMacSystemFont, sans-serif'; ctx.fillText('Not scored', 320, nameY + 8); }
        ctx.fillStyle = '#504840'; ctx.font = '28px -apple-system, BlinkMacSystemFont, sans-serif';
        lines(ctx, meal.comment, 320, nameY + 48, 682, 31, 5);
        y += rowHeight + 20;
      }
    }
    ctx.fillStyle = '#70665e'; ctx.font = '24px -apple-system, BlinkMacSystemFont, sans-serif';
    if (ordered.length > 10) ctx.fillText(`Picture ${Math.floor(start / 10) + 1} of ${Math.ceil(ordered.length / 10)}`, 64, canvas.height - 52);
    files.push(new File([await canvasBlob(canvas, 0.85)], `meals-${from}-${Math.floor(start / 10) + 1}.jpg`, { type: 'image/jpeg' }));
    canvas.width = canvas.height = 0;
  }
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
