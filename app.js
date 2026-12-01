import { localDate, parseDate, validDate, addDays, weekRange, monthRange, shortDate, monthLabel, rangeLabel, slots, capitalise, scoreLabels, mealName, sortMeals } from './dates.js';
import { mealsInRange, countMeals, recentDishNames, currentDraft, getMeal, saveMeal, deleteMeal, getMeta, setMeta, deleteMeta, deleteAll, mergeMeals } from './db.js';
import { processPhoto, toBlob, imageBytes, mealBytes } from './images.js';
import { makeBackup, readBackup } from './backup.js';
import { grouped, summaryText, summaryImages, shareFiles } from './share.js';

const app = document.querySelector('#app');
const staleDraftMessage = 'Your unsaved changes were older than the saved meal, so they were discarded';
let month = monthRange()[0];
let viewId = 0;
let urls = new Set();
let toastTimer;
let calendarDate;
let editorGuard, renderedPath, renderedState, restoringHistory, checkingHistory;
let suppressAddUntil = 0, sharing = false;
const shareControls = new Set();
async function mayLeaveEditor() {
  if (!editorGuard) return true;
  if (editorGuard.busy()) return false;
  if (!editorGuard.dirty()) { await editorGuard.flush().catch(report); return true; }
  await editorGuard.flush().catch(report);
  const discard = await confirmSheet('Discard this meal?', 'Your changes have not been saved.', 'Discard', 'Keep editing');
  if (discard) { await editorGuard.clear(); editorGuard = null; }
  return discard;
}
async function historyChanged() {
  const path = location.hash.slice(1) || '/';
  if (restoringHistory) {
    if (path === renderedPath) { restoringHistory(); restoringHistory = null; }
    // popstate and hashchange can both announce the traversal being restored.
    // The sheet opens only after that restoration finishes.
    return;
  }
  if (checkingHistory) {
    if (path !== renderedPath || history.state?.diaryDepth !== renderedState.diaryDepth) {
      // A sheet is already deciding the first navigation. Pin the draft again
      // immediately, without opening another sheet or changing that destination.
      checkingHistory.pinnedPath = path;
      if (history.state?.diaryDepth == null) history.replaceState({ diaryDepth: renderedState.diaryDepth + 1, previousPath: renderedPath }, '');
      renderedState = { diaryDepth: history.state.diaryDepth + 1, previousPath: path };
      history.pushState(renderedState, '', `#${renderedPath}`);
    }
    return;
  }
  if (path === renderedPath) return;
  if (editorGuard && (editorGuard.dirty() || editorGuard.busy())) {
    const navigation = checkingHistory = { path };
    // Hash links create an unnumbered forward entry; our routes carry their depth.
    const delta = history.state?.diaryDepth != null ? history.state.diaryDepth - renderedState.diaryDepth : 1;
    await new Promise(resolve => { restoringHistory = resolve; history.go(-(delta || 1)); });
    const leave = await mayLeaveEditor();
    checkingHistory = null;
    if (leave) {
      editorGuard = null;
      if (!navigation.pinnedPath) history.go(delta || 1);
      // Re-pushing leaves exactly one entry above the most recent traversal.
      // Only go Back if that entry is the originally requested destination.
      else if (navigation.pinnedPath === navigation.path) history.back();
      else route(navigation.path, true);
    }
    return;
  }
  if (history.state?.diaryDepth == null) history.replaceState({ diaryDepth: (renderedState?.diaryDepth || 0) + 1, previousPath: renderedPath }, '');
  render();
}
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), event => {
      try { Promise.resolve(value(event)).catch(report); } catch (error) { report(error); }
    });
    else if (key === 'class') element.className = value;
    else if (['value', 'checked', 'disabled', 'hidden'].includes(key)) element[key] = value;
    else element.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) if (child !== null && child !== undefined) element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return element;
}
function button(label, action, className = 'button secondary', attrs = {}) {
  return h('button', { type: 'button', class: className, onclick: action, ...attrs }, label);
}
function starDisplay(stars) {
  return stars ? [h('span', { class: 'star-filled' }, '★'.repeat(stars)), h('span', { class: 'star-empty' }, '☆'.repeat(5 - stars))] : 'Not scored';
}
function route(path, replace = false) {
  history[replace ? 'replaceState' : 'pushState']({ diaryDepth: (history.state?.diaryDepth || 0) + (replace ? 0 : 1), previousPath: replace ? history.state?.previousPath : location.hash.slice(1) || '/' }, '', `#${path}`);
  render();
}
async function back(fallback = '/') {
  if (document.querySelector('#confirm-sheet').open) return;
  // A save in progress finishes its own navigation; Back must not race it.
  if (editorGuard?.busy()) return;
  // Browser and in-app Back share the same pending navigation and sheet.
  if (history.state?.diaryDepth > 0) history.back();
  else if (await mayLeaveEditor()) { editorGuard = null; route(fallback, true); }
}
function returnToDay(date) {
  if (history.state?.previousPath === `/day/${date}`) history.back();
  else route(`/day/${date}`, true);
}
function toast(message) {
  const node = document.querySelector('#toast'); node.textContent = message; node.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { node.hidden = true; }, 4200);
}
async function shareWithRetry(share, complete = () => {}) {
  if (sharing) return;
  sharing = true;
  for (const update of shareControls) update();
  try { await attemptShare(share, complete); }
  finally { sharing = false; for (const update of shareControls) update(); }
}
async function attemptShare(share, complete) {
  const bar = document.querySelector('#share-retry');
  bar.hidden = true;
  let result;
  try { result = await share(); }
  catch (error) {
    if (error?.name !== 'NotAllowedError') throw error;
    bar.replaceChildren(h('span', {}, 'Sharing needs another tap.'), button('Tap to share', async event => {
      const retry = event.currentTarget; retry.disabled = true;
      try { await shareWithRetry(share, complete); }
      finally { retry.disabled = false; }
    }, 'button secondary'));
    document.querySelector('#toast').hidden = true;
    bar.hidden = false;
    return;
  }
  await complete(result);
}
function report(error) {
  if (error?.name === 'AbortError') return;
  toast(error?.name === 'QuotaExceededError' ? 'This phone is running out of space. Export a backup before removing meals.' : error?.message || 'Something went wrong. Please try again.');
}
function requestPersistence() {
  try { navigator.storage?.persist?.()?.catch(() => {}); } catch { /* Persistence is best effort. */ }
}
function objectURL(blob) { const url = URL.createObjectURL(toBlob(blob)); urls.add(url); return url; }
function revoke(url) { URL.revokeObjectURL(url); urls.delete(url); }
function photo(value, alt, className, reload) {
  const current = viewId;
  let retried = false;
  const img = h('img', { src: objectURL(value), alt, class: className, decoding: 'async', onerror: async () => {
    if (current !== viewId || !img.isConnected) return;
    revoke(img.src);
    if (!retried) {
      retried = true;
      try {
        const fresh = await imageBytes(reload ? await reload() : value);
        if (current !== viewId || !img.isConnected) return;
        if (fresh) { img.src = objectURL(fresh); return; }
      } catch { /* An unreadable old photo still gets a neutral placeholder. */ }
    }
    img.replaceWith(h('span', { class: `${className} no-photo photo-unavailable`, role: 'img', 'aria-label': 'Photo unavailable' }));
  } });
  return img;
}
const freshPhoto = (id, field) => async () => (await getMeal(id))?.[field];
function header(title, fallback = '/', subtitle) {
  return h('header', { class: 'page-header' }, button('‹ Back', () => back(fallback), 'back'), h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null);
}
function dock(...children) { return h('div', { class: 'dock' }, h('div', { class: 'dock-inner' }, children)); }
function empty(title, text) { return h('div', { class: 'empty' }, h('h2', {}, title), h('p', { class: 'muted' }, text)); }
function field(label, control, hint) { return h('div', { class: 'field' }, h('label', { for: control.dataset.controlId || control.id }, label), control, hint ? h('p', { class: 'hint' }, hint) : null); }
function dateControl(input) {
  const display = h('span', { class: 'date-display', 'aria-hidden': 'true' });
  const update = () => { display.textContent = validDate(input.value) ? shortDate(input.value) : 'Choose date'; };
  input.addEventListener('input', update); input.addEventListener('change', update); update();
  return h('div', { class: 'date-control', 'data-control-id': input.id }, display, h('span', { class: 'date-change', 'aria-hidden': 'true' }, '›'), input);
}
function confirmSheet(title, message, yes, no = 'Cancel') {
  const dialog = document.querySelector('#confirm-sheet');
  document.querySelector('#confirm-title').textContent = title;
  document.querySelector('#confirm-message').textContent = message;
  document.querySelector('#confirm-yes').textContent = yes;
  document.querySelector('#confirm-no').textContent = no;
  return new Promise(resolve => {
    const finish = answer => { dialog.close(); cleanup(); resolve(answer); };
    const accept = () => finish(true), decline = () => finish(false);
    const cancel = event => { event.preventDefault(); decline(); };
    function cleanup() {
      document.querySelector('#confirm-yes').removeEventListener('click', accept);
      document.querySelector('#confirm-no').removeEventListener('click', decline);
      dialog.removeEventListener('cancel', cancel);
    }
    document.querySelector('#confirm-yes').addEventListener('click', accept);
    document.querySelector('#confirm-no').addEventListener('click', decline);
    dialog.addEventListener('cancel', cancel);
    dialog.showModal(); document.querySelector('#confirm-no').focus();
  });
}
function moveMonth(count) {
  const value = parseDate(month); value.setDate(1); value.setMonth(value.getMonth() + count); month = localDate(value); render();
}
function calendar(meals, lastBackup, draft, total) {
  const today = localDate();
  calendarDate = today;
  const top = h('header', { class: 'month-header' },
    h('div', { class: 'month-top' },
      button('Backup', () => route('/backup'), 'text-button'),
      h('div', { class: 'month-arrows' },
        button('‹', () => moveMonth(-1), 'icon-button', { 'aria-label': 'Previous month' }),
        button('Today', () => { month = monthRange()[0]; render(); }, 'today-button'),
        button('›', () => moveMonth(1), 'icon-button', { 'aria-label': 'Next month' }))),
    h('h1', {}, monthLabel(month)));
  const grid = h('div', { class: 'calendar-grid', 'aria-label': monthLabel(month) });
  const start = weekRange(month)[0];
  const byDate = new Map();
  for (const meal of [...meals].sort(sortMeals)) { if (!byDate.has(meal.date)) byDate.set(meal.date, []); byDate.get(meal.date).push(meal); }
  for (let i = 0; i < 42; i++) {
    const date = addDays(start, i), rows = byDate.get(date) || [];
    const scored = rows.filter(meal => meal.stars > 0);
    const average = scored.length ? (scored.reduce((sum, meal) => sum + meal.stars, 0) / scored.length).toFixed(1).replace('.0', '') : null;
    const withPhoto = rows.find(meal => meal.thumb);
    const image = withPhoto?.thumb;
    const cell = button('', () => route(`/day/${date}`), `day-cell${date.slice(0, 7) !== month.slice(0, 7) ? ' outside' : ''}${date === today ? ' is-today' : ''}${image ? ' has-photo' : ''}`, { 'data-date': date, 'aria-label': `${shortDate(date)}${date === today ? ', today' : ''}, ${rows.length} ${rows.length === 1 ? 'meal' : 'meals'}`, ...(date === today ? { 'aria-current': 'date' } : {}) });
    cell.append(h('span', { class: 'day-number' }, parseDate(date).getDate()));
    if (image || rows.length > 1) cell.append(h('span', { class: 'cell-thumbnail' }, image ? photo(image, '', 'cell-photo', freshPhoto(withPhoto.id, 'thumb')) : null, rows.length > 1 ? h('span', { class: 'meal-count' }, rows.length) : null));
    if (rows.length) cell.append(h('span', { class: 'cell-score', 'aria-hidden': 'true' }, average ? [h('span', { class: 'star-filled' }, '★'), ` ${average}`] : '•'));
    grid.append(cell);
  }
  let touch;
  grid.addEventListener('touchstart', event => { touch = { x: event.touches[0].clientX, y: event.touches[0].clientY }; }, { passive: true });
  grid.addEventListener('touchend', event => {
    if (!touch) return;
    const dx = event.changedTouches[0].clientX - touch.x, dy = event.changedTouches[0].clientY - touch.y;
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5) moveMonth(dx < 0 ? 1 : -1);
    touch = null;
  }, { passive: true });
  const section = h('section', { class: 'month-view' }, top, h('div', { class: 'calendar-card' }, h('div', { class: 'weekdays' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => h('span', {}, day))), grid),
    h('p', { class: 'calendar-hint' }, 'Tap a day to add a meal'));
  if (draft) section.append(h('aside', { class: 'draft-banner' },
    h('p', {}, 'You have an unsaved meal'), h('div', {},
      button('Continue', () => route(draft.target.startsWith('new:') ? `/meal/new/${draft.target.slice(4)}` : `/meal/${draft.target.slice(5)}`), 'text-button'),
      button('Discard', async () => {
        if (await confirmSheet('Discard this meal?', 'Your unsaved changes will be removed.', 'Discard')) { await deleteMeta('draft'); await render(); }
      }, 'text-button danger-text'))));
  let reminderHiddenUntil = 0;
  try { reminderHiddenUntil = Number(localStorage.getItem('backup-reminder-hidden-until')) || 0; } catch { /* Optional preference. */ }
  if (total >= 5 && (!lastBackup || Date.now() - Date.parse(lastBackup) >= 14 * 86400000) && Date.now() >= reminderHiddenUntil) {
    const banner = h('aside', { class: 'backup-banner' }, button('Back up your meals  ›', () => route('/backup'), 'text-button'));
    banner.append(button('Not now', () => {
      banner.remove();
      try { localStorage.setItem('backup-reminder-hidden-until', String(Date.now() + 7 * 86400000)); } catch { /* Optional preference. */ }
    }, 'text-button'));
    section.append(banner);
  }
  let dismissed = false;
  try { dismissed = localStorage.getItem('home-tip-dismissed') === 'yes'; } catch { /* Private storage may be unavailable. */ }
  if (navigator.standalone === false && !dismissed) {
    const tip = h('aside', { class: 'home-tip' }, h('p', {}, 'Add this to your Home Screen: tap Share, then Add to Home Screen.'));
    tip.append(button('×', () => { tip.remove(); try { localStorage.setItem('home-tip-dismissed', 'yes'); } catch { /* Optional preference. */ } }, 'icon-button', { 'aria-label': 'Dismiss Home Screen tip' })); section.append(tip);
  }
  section.append(dock(button([h('span', { 'aria-hidden': 'true' }, '+'), "Add today's meal"], () => route(`/meal/new/${localDate()}`), 'button primary'), button('Send to Paola', () => route('/send'), 'button secondary')));
  return section;
}
function dayView(date, meals) {
  const rows = meals.filter(meal => meal.date === date).sort(sortMeals);
  const section = h('section', {}, header(shortDate(date), '/', rows.length ? `${rows.length} ${rows.length === 1 ? 'meal' : 'meals'}` : null),
    h('div', { class: 'day-navigation' }, button('‹ Previous day', () => route(`/day/${addDays(date, -1)}`, true), 'text-button'), button('Next day ›', () => route(`/day/${addDays(date, 1)}`, true), 'text-button')));
  if (!rows.length) section.append(empty('No meals yet', 'Add a meal for this day.'));
  else section.append(h('div', { class: 'meal-list' }, rows.map(meal => {
    const card = button('', () => route(`/meal/${meal.id}`), 'meal-card', { 'aria-label': `Edit ${mealName(meal)}` });
    if (meal.photo) card.append(photo(meal.photo, mealName(meal), 'meal-photo', freshPhoto(meal.id, 'photo')));
    card.append(h('span', { class: 'meal-body' }, h('span', { class: 'meal-slot' }, capitalise(meal.slot)), h('span', { class: 'dish-name' }, mealName(meal)), h('span', { class: meal.stars ? 'stars' : 'muted small', 'aria-label': meal.stars ? `${meal.stars} out of 5 stars` : 'Not scored' }, starDisplay(meal.stars)), meal.comment ? h('span', { class: 'comment' }, meal.comment) : null));
    return card;
  })));
  const add = button('+  Add a meal', () => { if (performance.now() >= suppressAddUntil) route(`/meal/new/${date}`); }, 'button primary', { disabled: performance.now() < suppressAddUntil });
  if (add.disabled) setTimeout(() => { add.disabled = false; }, Math.max(0, suppressAddUntil - performance.now()));
  section.append(dock(add));
  return section;
}
function mealEditor(date, existing, names, currentView, draft) {
  const originalDate = date;
  const target = existing ? `edit:${existing.id}` : `new:${date}`;
  const restored = draft?.target === target ? draft : null;
  const values = restored || existing;
  let selectedPhoto = values?.photo || null, thumb = values?.thumb || null, stars = values?.stars || 0;
  let photoChanged = restored?.photoChanged || false;
  if (restored) { date = restored.date; toast('Restored your unsaved changes'); }
  let processing = false, saving = false, photoRequest = 0;
  const now = new Date();
  let slot = values?.slot || (date === localDate() ? now.getHours() < 11 ? 'breakfast' : now.getHours() < 16 ? 'lunch' : 'dinner' : 'dinner');
  const section = h('section', {}, header(existing ? 'Edit meal' : 'Add a meal', `/day/${originalDate}`, validDate(date) ? shortDate(date) : 'Choose date'));
  const form = h('form', { id: 'meal-form' });
  const save = h('button', { type: 'submit', form: 'meal-form', class: 'button primary' }, 'Save');
  const photoArea = h('div', { class: 'photo-area' });
  const camera = h('input', { type: 'file', id: 'take-photo', accept: 'image/*', capture: 'environment', class: 'visually-hidden', tabindex: '-1', 'aria-label': 'Take photo', onchange: event => pickPhoto(event.target) });
  const picker = h('input', { type: 'file', id: 'choose-photo', accept: 'image/*', class: 'visually-hidden', tabindex: '-1', 'aria-label': 'Choose photo', onchange: event => pickPhoto(event.target) });
  let preview;
  function showPhoto() {
    if (preview) { revoke(preview.src); preview = null; }
    photoArea.replaceChildren();
    if (selectedPhoto) {
      preview = photo(selectedPhoto, 'Meal photo preview', 'photo-preview', async () => {
        if (existing && !photoChanged) return (await getMeal(existing.id))?.photo;
        await flushDraft();
        const fresh = await getMeta('draft');
        return fresh?.target === target ? fresh.photo : selectedPhoto;
      });
      photoArea.append(preview, h('div', { class: 'photo-actions' }, button('Change', () => picker.click(), 'button secondary', { disabled: processing }), button('Remove', () => { photoRequest++; photoChanged = true; selectedPhoto = thumb = null; showPhoto(); updateSave(); scheduleDraft(); }, 'button secondary danger-text', { disabled: processing })));
    } else photoArea.append(h('div', { class: 'photo-placeholder' }, h('p', {}, 'Start with a photo'), h('span', { class: 'hint' }, 'Or just tell us what was on the plate')));
    if (!selectedPhoto) photoArea.append(h('div', { class: 'photo-actions' }, button('Take photo', () => camera.click(), 'button secondary', { disabled: processing }), button('Choose photo', () => picker.click(), 'button secondary', { disabled: processing })));
    if (processing) photoArea.append(h('p', { class: 'photo-status', role: 'status' }, 'Saving photo…'));
  }
  async function pickPhoto(input) {
    const file = input.files[0]; if (!file) return;
    const request = ++photoRequest; processing = true; save.disabled = true; showPhoto();
    try {
      const result = await processPhoto(file);
      if (viewId !== currentView || request !== photoRequest) return;
      selectedPhoto = result.photo; thumb = result.thumb; photoChanged = true; scheduleDraft();
    } finally {
      input.value = '';
      if (viewId === currentView && request === photoRequest) { processing = false; updateSave(); showPhoto(); }
    }
  }
  showPhoto(); form.append(camera, picker, photoArea);
  const segmented = h('div', { class: 'segments', role: 'group', 'aria-label': 'Meal' });
  for (const value of slots) segmented.append(button(capitalise(value), () => {
    slot = value;
    for (const child of segmented.children) child.setAttribute('aria-pressed', String(child.dataset.slot === slot));
    scheduleDraft();
  }, 'segment', { 'data-slot': value, 'aria-pressed': String(slot === value) }));
  form.append(h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Meal'), segmented));
  const dateInput = h('input', { id: 'meal-date', type: 'date', value: date, required: '', min: '0001-01-01', max: '9999-12-31' });
  form.append(field('Date', dateControl(dateInput)));
  const name = h('input', { id: 'meal-name', type: 'text', placeholder: 'e.g. Chicken curry', maxlength: '80', value: values?.name || '', list: 'dish-names', autocomplete: 'off' });
  form.append(field('Dish name', name), h('datalist', { id: 'dish-names' }, names.map(value => h('option', { value }))));
  const scoreHint = h('p', { class: 'score-hint' }, scoreLabels[stars]);
  const scoreButtons = h('div', { class: 'score-buttons', role: 'group', 'aria-label': 'Score' });
  function refreshStars() {
    for (const child of scoreButtons.children) { const value = Number(child.dataset.score); child.textContent = value <= stars ? '★' : '☆'; child.classList.toggle('selected', value <= stars); child.setAttribute('aria-pressed', String(value === stars)); }
    scoreHint.textContent = scoreLabels[stars];
  }
  for (let value = 1; value <= 5; value++) scoreButtons.append(button('☆', () => { stars = stars === value ? 0 : value; refreshStars(); updateSave(); scheduleDraft(); }, 'score-button', { 'aria-label': `${value} ${value === 1 ? 'star' : 'stars'}`, 'data-score': value }));
  refreshStars();
  form.append(h('div', { class: 'field score-field' }, h('span', { class: 'field-label' }, 'How was it?'), scoreButtons, scoreHint));
  const comment = h('textarea', { id: 'meal-comment', rows: '4', maxlength: '1000', placeholder: 'What did you think? e.g. Lovely sauce, a bit salty', value: values?.comment || '' });
  form.append(field('Comment', comment));
  const saveHint = h('p', { class: 'hint save-hint', id: 'save-hint' }, 'Add a photo, a name or a score');
  save.setAttribute('aria-describedby', 'save-hint');
  const hasContent = () => !!(selectedPhoto || name.value.trim() || stars || comment.value.trim());
  function updateSave() {
    save.disabled = saving || processing || !hasContent() || !validDate(dateInput.value);
    saveHint.hidden = hasContent();
  }
  const snapshot = () => JSON.stringify([dateInput.value, slot, name.value, stars, comment.value]);
  const initial = snapshot(), initialPhoto = selectedPhoto;
  let draftTimer, stopped = false, hasDraft = !!restored, pending = Promise.resolve();
  const dirty = () => !!restored || processing || snapshot() !== initial || selectedPhoto !== initialPhoto;
  function flushDraft() {
    clearTimeout(draftTimer);
    if (stopped) return pending;
    if (!dirty()) {
      if (hasDraft) { hasDraft = false; pending = deleteMeta('draft'); }
      return pending;
    }
    // Photos are already inline bytes: backgrounding needs no Blob reads before
    // opening the write transaction. IndexedDB orders these transactions;
    // Save/Discard waits for the last one before clearing the draft.
    const value = { target, baseUpdatedAt: existing?.updatedAt, date: dateInput.value, slot, name: name.value, stars, comment: comment.value, photo: selectedPhoto, thumb, photoChanged, savedAt: new Date().toISOString() };
    hasDraft = true;
    pending = setMeta('draft', value);
    return pending;
  }
  function scheduleDraft() {
    // Commit the first change before a quick reload can abort pagehide work;
    // coalesce the rest of a typing burst, then flush its final state.
    if (!draftTimer) flushDraft().catch(report);
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { draftTimer = null; flushDraft().catch(report); }, 400);
  }
  async function clearDraft() {
    stopped = true; clearTimeout(draftTimer);
    await pending.catch(() => {});
    if (hasDraft) { await deleteMeta('draft'); hasDraft = false; }
  }
  editorGuard = { dirty, busy: () => saving, flush: flushDraft, clear: clearDraft, dispose: () => { stopped = true; clearTimeout(draftTimer); } };
  form.addEventListener('input', () => { updateSave(); scheduleDraft(); });
  const updateDate = () => {
    section.querySelector('.page-header p').textContent = validDate(dateInput.value) ? shortDate(dateInput.value) : 'Choose date';
    updateSave(); scheduleDraft();
  };
  dateInput.addEventListener('input', updateDate);
  dateInput.addEventListener('change', updateDate);
  updateSave();
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (saving || processing || !hasContent() || !form.reportValidity()) return;
    if (!validDate(dateInput.value)) { toast('Please choose a valid date.'); return; }
    saving = true; save.disabled = true; save.textContent = 'Saving…';
    try {
      const timestamp = new Date(Math.max(Date.now(), existing ? Date.parse(existing.updatedAt) + 1 : 0)).toISOString();
      await saveMeal({ id: existing?.id || crypto.randomUUID(), date: dateInput.value, slot, name: name.value.trim(), stars, comment: comment.value, photo: selectedPhoto, thumb, createdAt: existing?.createdAt || timestamp, updatedAt: timestamp }, existing ? { baseUpdatedAt: existing.updatedAt } : undefined);
      await clearDraft();
      if (!existing) requestPersistence();
      if (viewId === currentView) { editorGuard = null; suppressAddUntil = performance.now() + 450; returnToDay(dateInput.value); toast('Meal saved'); }
    } catch (error) {
      if (error.name === 'StaleDraftError') {
        await clearDraft();
        if (viewId === currentView) { editorGuard = null; await render(); toast(staleDraftMessage); }
        return;
      }
      saving = false; updateSave(); save.textContent = 'Save'; report(error);
    }
  });
  section.append(form);
  if (existing) section.append(button('Delete meal', async () => {
    if (await confirmSheet('Delete this meal?', 'This meal and its photo will be removed from this phone.', 'Delete meal')) { await deleteMeal(existing.id); await clearDraft(); editorGuard = null; returnToDay(existing.date); toast('Meal deleted'); }
  }, 'text-button danger-text delete-meal'));
  section.append(dock(h('div', { class: 'save-actions' }, saveHint, save)));
  return section;
}
async function sendView(currentView) {
  let meals = [], loadId = 0, loading = false;
  let range = weekRange(), choice = 'This week', selected = new Set(), prepared = [], prepareId = 0, busy = false, prepareTimer;
  const lastWeek = weekRange(localDate(), -1);
  if (!await countMeals(...range) && await countMeals(...lastWeek)) { range = lastWeek; choice = 'Last week'; }
  if (currentView !== viewId) return;
  const section = h('section', {}, header('Send to Paola', '/', 'Pick the dates, check the list, then share.'));
  const chips = h('div', { class: 'range-chips', role: 'group', 'aria-label': 'Date range' });
  const from = h('input', { id: 'from-date', type: 'date', value: range[0], min: '0001-01-01', max: '9999-12-31', onchange: customRange });
  const to = h('input', { id: 'to-date', type: 'date', value: range[1], min: '0001-01-01', max: '9999-12-31', onchange: customRange });
  const custom = h('div', { class: 'date-range', hidden: true }, field('From', dateControl(from)), field('To', dateControl(to)));
  const rangeTitle = h('p', { class: 'range-title' }, rangeLabel(...range));
  const note = h('textarea', { id: 'paola-note', rows: '2', maxlength: '500', placeholder: 'e.g. Thank you Paola!', oninput: prepare });
  const preview = h('div', { class: 'share-preview' });
  const preparation = h('p', { class: 'hint share-status', role: 'status' });
  const picture = button('Share as picture', async () => {
    if (!prepared.length || busy || sharing) return;
    busy = true; picture.disabled = text.disabled = true;
    try { const files = prepared; await shareWithRetry(() => shareFiles(files, 'Meals for Paola'), toast); }
    finally { busy = false; updateShareButtons(); }
  }, 'button primary', { disabled: true });
  const text = button('Share as text', async () => {
    if (sharing || busy || loading || !chosen().length) return;
    const value = summaryText(chosen(), ...range, note.value);
    await shareWithRetry(async () => {
      if (navigator.share) return navigator.share({ text: value });
      try { await navigator.clipboard.writeText(value); toast('Copied'); }
      catch { const copy = h('textarea', { readonly: '', class: 'copy-text', 'aria-label': 'Summary to copy', value }); preview.prepend(copy); copy.focus(); copy.select(); toast('Touch and hold the text to copy it.'); }
    });
  }, 'button secondary', { disabled: true });
  function updateShareButtons() { picture.disabled = sharing || busy || loading || !prepared.length; text.disabled = sharing || busy || loading || !chosen().length; }
  shareControls.add(updateShareButtons);
  function inRange() { return meals.filter(meal => meal.date >= range[0] && meal.date <= range[1]); }
  function chosen() { return inRange().filter(meal => selected.has(meal.id)); }
  function prepare() {
    const id = ++prepareId; prepared = []; updateShareButtons();
    clearTimeout(prepareTimer);
    if (!chosen().length) { preparation.textContent = ''; return; }
    preparation.textContent = 'Preparing your picture…';
    prepareTimer = setTimeout(async () => {
      if (id !== prepareId || currentView !== viewId) return;
      try {
        const files = await summaryImages(chosen(), ...range, note.value);
        if (id !== prepareId || currentView !== viewId) return;
        prepared = files; updateShareButtons(); preparation.textContent = `${chosen().length} meals selected · ${files.length} ${files.length === 1 ? 'picture' : 'pictures'}`;
      } catch (error) { if (id === prepareId && currentView === viewId) { preparation.textContent = 'Could not prepare the picture. You can still share as text.'; report(error); } }
    }, 180);
  }
  function customRange() {
    if (!validDate(from.value) || !validDate(to.value) || from.value > to.value) {
      for (const image of preview.querySelectorAll('img')) revoke(image.src);
      meals = []; loadId++; loading = false; prepareId++; prepared = []; range = ['', '']; selected.clear(); picture.disabled = text.disabled = true; preparation.textContent = ''; preview.replaceChildren(h('p', { class: 'empty-message' }, 'Choose a start date on or before the end date.')); return;
    }
    range = [from.value, to.value]; update().catch(report);
  }
  async function update() {
    const request = ++loadId;
    loading = true; prepareId++; prepared = []; clearTimeout(prepareTimer); updateShareButtons();
    preparation.textContent = 'Loading meals…';
    meals = [];
    for (const image of preview.querySelectorAll('img')) revoke(image.src);
    preview.replaceChildren();
    for (const chip of chips.children) chip.setAttribute('aria-pressed', String(chip.textContent === choice));
    custom.hidden = choice !== 'Choose dates'; rangeTitle.textContent = rangeLabel(...range);
    from.value = range[0]; to.value = range[1]; from.dispatchEvent(new Event('input')); to.dispatchEvent(new Event('input'));
    const rows = await mealsInRange(...range);
    if (request !== loadId || currentView !== viewId) return;
    meals = rows; loading = false; selected = new Set(inRange().map(meal => meal.id));
    if (!inRange().length) preview.append(empty('No meals in these dates yet', 'When you add a meal, it will be ready to share here.'));
    for (const group of grouped(inRange())) {
      preview.append(h('h2', { class: 'group-heading' }, group.name, h('span', { class: 'group-count' }, group.meals.length)));
      for (const meal of group.meals) {
        const check = h('input', { type: 'checkbox', checked: true, 'aria-label': `Include ${mealName(meal)}`, onchange: () => { check.checked ? selected.add(meal.id) : selected.delete(meal.id); prepare(); } });
        const row = h('label', { class: 'share-row' }, check);
        row.append(meal.thumb ? photo(meal.thumb, '', 'share-thumb', freshPhoto(meal.id, 'thumb')) : h('span', { class: 'share-thumb no-photo', 'aria-hidden': 'true' }));
        row.append(h('span', { class: 'share-row-text' }, h('span', { class: 'small muted' }, `${shortDate(meal.date)} · ${capitalise(meal.slot)}`), h('strong', {}, mealName(meal)), h('span', { class: meal.stars ? 'stars small' : 'muted small' }, starDisplay(meal.stars)), meal.comment ? h('span', { class: 'small comment' }, meal.comment) : null));
        preview.append(row);
      }
    }
    prepare();
  }
  for (const label of ['This week', 'Last week', 'This month', 'Choose dates']) chips.append(button(label, () => {
    choice = label; range = label === 'Last week' ? weekRange(localDate(), -1) : label === 'This month' ? monthRange() : label === 'This week' ? weekRange() : validDate(from.value) && validDate(to.value) ? [from.value, to.value] : weekRange(); update().catch(report);
  }, 'chip', { 'aria-pressed': 'false' }));
  section.append(chips, custom, rangeTitle, field('Note for Paola', note), h('div', { class: 'preview-heading' }, h('h2', {}, 'Your summary'), h('span', { class: 'hint' }, 'Untick any to leave out')), preview, preparation, h('p', { class: 'hint privacy-note' }, 'You choose where to send it. Nothing is sent automatically.'), dock(picture, text));
  await update(); return section;
}
function backupView(total, lastBackup, currentView) {
  let files, exporting = false;
  const section = h('section', {}, header('Backup'),
    h('div', { class: 'backup-intro' }, h('p', {}, "Your meals and photos are saved on this phone only. Export a backup now and then so you can't lose them.")));
  const backupDate = h('strong', {}, lastBackup ? shortDate(localDate(new Date(lastBackup))) : 'Never');
  const stats = h('dl', { class: 'backup-stats' }, h('div', {}, h('dt', {}, 'Meals saved'), h('dd', {}, total)), h('div', {}, h('dt', {}, 'Last backup'), h('dd', {}, backupDate)));
  if (navigator.storage?.estimate) navigator.storage.estimate().then(estimate => {
    if (currentView === viewId && typeof estimate.usage === 'number') stats.append(h('div', {}, h('dt', {}, 'Storage used'), h('dd', {}, `${(estimate.usage / 1024 / 1024).toFixed(1)} MB`)));
  }).catch(() => {});
  const exportButton = button('Preparing backup…', async () => {
    if (!files || exporting || sharing) return;
    exporting = true; exportButton.disabled = true;
    try {
      const prepared = files;
      await shareWithRetry(() => shareFiles(prepared, 'Meals backup'), async result => {
        const timestamp = new Date().toISOString(); await setMeta('lastBackupAt', timestamp);
        backupDate.textContent = shortDate(localDate()); toast(result);
      });
    }
    finally { exporting = false; updateExport(); }
  }, 'button primary', { disabled: true });
  function updateExport() { exportButton.disabled = sharing || exporting || !files; }
  shareControls.add(updateExport);
  makeBackup(undefined, () => currentView === viewId).then(result => { if (currentView === viewId) { files = result; exportButton.textContent = 'Export backup'; updateExport(); } }).catch(error => { exportButton.textContent = 'Could not prepare backup'; report(error); });
  const summary = h('p', { class: 'import-summary', role: 'status' });
  const input = h('input', { id: 'import-backup', type: 'file', multiple: '', accept: '.json,application/json', class: 'visually-hidden', tabindex: '-1', 'aria-label': 'Import backup', onchange: async () => {
    const picked = [...input.files]; if (!picked.length) return;
    importButton.disabled = true; summary.textContent = 'Checking your backup…';
    try {
      const rows = [];
      for (const file of picked) rows.push(...await readBackup(file));
      const result = await mergeMeals(rows);
      if (!total && result.added) requestPersistence();
      const message = `Added ${result.added} meals, updated ${result.updated}, skipped ${result.skipped}`;
      if (currentView === viewId) { await render(); document.querySelector('.import-summary').textContent = message; toast(result.draftDiscarded ? staleDraftMessage : message); }
    } catch (error) { summary.textContent = error.message; }
    finally { input.value = ''; importButton.disabled = false; }
  } });
  const importButton = button('Import backup', () => input.click(), 'button secondary');
  section.append(stats, h('div', { class: 'backup-actions' }, exportButton, importButton, input), h('p', { class: 'hint' }, 'Save the export in Files. Importing keeps your existing meals and adds newer entries from the backup.'), summary,
    h('div', { class: 'danger-zone' }, h('p', { class: 'hint' }, 'Removing meals from this phone cannot be undone.'), button('Delete all meals', async () => {
      if (await confirmSheet('Delete all your meals?', 'Every meal and photo on this phone will be removed. Keep a backup first if you want to restore them later.', 'Delete everything')) { await deleteAll(); await render(); toast('All meals deleted'); }
    }, 'text-button danger-text')), h('p', { class: 'version' }, 'Version 1.0.0'));
  return section;
}
async function render() {
  const current = ++viewId;
  renderedPath = location.hash.slice(1) || '/'; renderedState = history.state || { diaryDepth: 0 };
  editorGuard?.flush().catch(report);
  editorGuard?.dispose(); editorGuard = null; shareControls.clear();
  document.querySelector('#share-retry').hidden = true;
  const oldURLs = urls; urls = new Set();
  for (const url of oldURLs) URL.revokeObjectURL(url);
  const dialog = document.querySelector('#confirm-sheet'); if (dialog.open) dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  try {
    const path = location.hash.slice(1) || '/';
    const { draft, discarded } = await currentDraft();
    if (current !== viewId) return;
    if (discarded) toast(staleDraftMessage);
    let view;
    const day = /^\/day\/(\d{4}-\d{2}-\d{2})$/.exec(path);
    const add = /^\/meal\/new\/(\d{4}-\d{2}-\d{2})$/.exec(path);
    const edit = /^\/meal\/([0-9a-f-]+)$/i.exec(path);
    if (path === '/') {
      const start = weekRange(month)[0];
      const [meals, total, lastBackup] = await Promise.all([mealsInRange(start, addDays(start, 41)), countMeals(), getMeta('lastBackupAt')]);
      if (current !== viewId) return;
      view = calendar(meals, lastBackup, draft, total);
    } else if (day && validDate(day[1])) {
      const meals = await mealsInRange(day[1], day[1], true);
      if (current !== viewId) return;
      view = dayView(day[1], meals);
    } else if (add && validDate(add[1])) {
      const names = await recentDishNames();
      if (current !== viewId) return;
      view = mealEditor(add[1], null, names, current, draft);
    } else if (edit) {
      const [stored, names] = await Promise.all([getMeal(edit[1]), recentDishNames()]);
      const meal = stored ? await mealBytes(stored) : null;
      if (current !== viewId) return;
      if (meal) {
        // Recheck against the record actually used to open the editor too.
        let restored = draft;
        if (draft?.target === `edit:${meal.id}` && draft.baseUpdatedAt !== meal.updatedAt) {
          await deleteMeta('draft'); restored = null; toast(staleDraftMessage);
        }
        view = mealEditor(meal.date, meal, names, current, restored);
      }
    } else if (path === '/send') view = await sendView(current);
    else if (path === '/backup') {
      const [total, lastBackup] = await Promise.all([countMeals(), getMeta('lastBackupAt')]);
      if (current !== viewId) return;
      view = backupView(total, lastBackup, current);
    }
    if (current !== viewId) return;
    if (!view) view = h('section', {}, header('This page is no longer here'), empty('Let’s go back to your meals', 'The meal may have been deleted.'), button('Back to calendar', () => route('/', true), 'button primary'));
    app.replaceChildren(view); window.scrollTo(0, 0);
    observeDock();
    document.title = path === '/' ? "Paola's meals" : `${view.querySelector('h1')?.textContent || 'Meals'} · Paola's meals`;
  } catch (error) {
    if (current !== viewId) return;
    app.replaceChildren(h('section', {}, h('h1', {}, "Paola's meals"), h('p', {}, 'Your meals could not be opened. Please check that Safari can save data on this phone.'), button('Try again', render, 'button primary'))); report(error);
  }
}
const dockObserver = new ResizeObserver(entries => {
  const height = entries[0].target.getBoundingClientRect().height;
  app.style.setProperty('--dock-height', `${height}px`);
});
function observeDock() {
  dockObserver.disconnect();
  const bar = app.querySelector('.dock');
  app.style.setProperty('--dock-height', `${bar?.getBoundingClientRect().height || 0}px`);
  if (bar) dockObserver.observe(bar);
}
if (!location.hash || history.state?.diaryDepth == null) history.replaceState({ diaryDepth: 0 }, '', location.hash || '#/');
window.addEventListener('popstate', historyChanged);
window.addEventListener('hashchange', historyChanged);
// Reload begins before pagehide; start the pending write while the document
// can still commit it. No native warning or navigation cancellation is needed.
window.addEventListener('beforeunload', () => { editorGuard?.flush().catch(report); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') editorGuard?.flush().catch(report);
  if (document.visibilityState === 'visible' && (location.hash === '#/' || !location.hash) && calendarDate !== localDate()) {
    if (month === monthRange(calendarDate)[0]) month = monthRange()[0];
    render();
  }
});
window.addEventListener('pagehide', () => { editorGuard?.flush().catch(report); for (const url of urls) URL.revokeObjectURL(url); urls.clear(); });
window.addEventListener('pageshow', event => { if (event.persisted) render(); });
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => { /* The diary still works; offline installation will retry next visit. */ });
