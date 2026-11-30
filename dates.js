export function localDate(date = new Date()) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function parseDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(12, 0, 0, 0);
  return date;
}
export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '0001-01-01' && localDate(parseDate(value)) === value;
}
export function addDays(value, count) {
  const date = parseDate(value);
  date.setDate(date.getDate() + count);
  return localDate(date);
}
export function weekRange(value = localDate(), offset = 0) {
  const date = parseDate(value);
  const from = addDays(value, -((date.getDay() + 6) % 7) + offset * 7);
  return [from, addDays(from, 6)];
}
export function monthRange(value = localDate()) {
  const date = parseDate(value);
  date.setDate(1);
  const first = localDate(date);
  date.setMonth(date.getMonth() + 1, 0);
  return [first, localDate(date)];
}
export const shortDate = value => parseDate(value).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
export const monthLabel = value => parseDate(value).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
export function rangeLabel(from, to) {
  if (from === to) return shortDate(from);
  const a = parseDate(from), b = parseDate(to);
  const left = a.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', ...(a.getMonth() !== b.getMonth() || a.getFullYear() !== b.getFullYear() ? { month: 'short' } : {}), ...(a.getFullYear() !== b.getFullYear() ? { year: 'numeric' } : {}) });
  return `${left} – ${shortDate(to)}${a.getFullYear() !== b.getFullYear() ? ` ${b.getFullYear()}` : ''}`;
}
export const slots = ['breakfast', 'lunch', 'dinner', 'other'];
export const capitalise = value => value[0].toUpperCase() + value.slice(1);
export const scoreLabels = ['Tap a star to score it', "Didn't like it", 'Not great', 'OK', 'Really good', 'Loved it'];
export const starText = stars => stars ? '★'.repeat(stars) + '☆'.repeat(5 - stars) : 'Not scored';
export const mealName = meal => meal.name || 'Untitled meal';
export const sortMeals = (a, b) => a.date.localeCompare(b.date) || slots.indexOf(a.slot) - slots.indexOf(b.slot) || a.createdAt.localeCompare(b.createdAt);
