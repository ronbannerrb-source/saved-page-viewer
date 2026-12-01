'use strict';

const FORMAT = 'p1';
const MAX_COMPRESSED_BYTES = 16384;
const MAX_PLAN_BYTES = 131072;
const root = document.getElementById('plan');

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function decodePlan(hash) {
  if (hash.length > 23000) throw new Error('Invalid link');
  const match = /^#([a-z0-9]+)\.([0-9a-f]{64})\.([A-Za-z0-9_-]+)$/.exec(hash);
  if (!match || match[1] !== FORMAT) throw new Error('Invalid link');
  const [, , expected, payload] = match;
  const compressed = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
  if (compressed.length > MAX_COMPRESSED_BYTES || compressed[0] !== 31 || compressed[1] !== 139) throw new Error('Invalid gzip');
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PLAN_BYTES) {
      await reader.cancel();
      throw new Error('Plan too large');
    }
    chunks.push(value);
  }
  const bytes = await new Blob(chunks).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') !== expected) throw new Error('Bad digest');
  const text = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
  if (!/^Workout Coach\r?\n[^\r\n]/.test(text)) throw new Error('Invalid routine');
  return text;
}

function contentLine(line) {
  const media = /^((?:GIF|Image(?: sequence)?|Video|Short video)(?: \([^()]+\))?):\s*(https:\/\/\S+)$/i.exec(line);
  if (media) {
    try {
      const url = new URL(media[2]);
      if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) {
        const link = element('a', media[1], 'illustration');
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
        return link;
      }
    } catch { /* Keep unparsed text readable. */ }
  }
  return element('p', line);
}

function fillLines(section, lines) {
  let list;
  for (const line of lines) {
    const bullet = /^[•*-]\s+(.+)/.exec(line);
    if (bullet) {
      if (!list) { list = element('ul'); section.append(list); }
      list.append(element('li', bullet[1]));
    } else {
      list = undefined;
      section.append(contentLine(line));
    }
  }
}

function exerciseSection(lines, exercises) {
  const section = element('section', undefined, 'exercise');
  section.tabIndex = -1;
  const heading = element('h2', lines[0]);
  section.append(heading);
  const hasDose = lines.length > 1 && !/^[•*-]\s/.test(lines[1]);
  const dose = hasDose ? lines[1] : '';
  if (dose) section.append(element('p', dose, 'dose'));
  fillLines(section, lines.slice(hasDose ? 2 : 1));
  const split = /^(.*?)\s*;\s*rest\b\s*:?\s*(.+)$/i.exec(dose);
  exercises.push({section, name:lines[0], dose:split ? split[1] : dose, rest:split ? split[2] : ''});
  return section;
}

function exerciseTable(exercises) {
  const table = element('table');
  table.setAttribute('aria-label', 'Strength workout overview');
  const head = table.createTHead().insertRow();
  for (const name of ['Exercise', 'Dose', 'Rest']) {
    const column = element('th', name); column.scope = 'col'; head.append(column);
  }
  const body = table.createTBody();
  for (const exercise of exercises) {
    const row = body.insertRow();
    const name = element('th'); name.scope = 'row';
    const button = element('button', exercise.name, 'jump');
    button.type = 'button';
    // Preserve the saved-plan fragment when moving to exercise details.
    button.addEventListener('click', () => {
      exercise.section.focus({preventScroll:true});
      exercise.section.scrollIntoView({block:'start'});
    });
    name.append(button); row.append(name);
    row.insertCell().textContent = exercise.dose || '—';
    row.insertCell().textContent = exercise.rest || '—';
  }
  return table;
}

function runStep(time, instruction) {
  const step = element('div', undefined, 'step');
  step.append(element('span', time + ' min', 'time'));
  const fields = /^(.*?)\s+Effort:\s*(.*?)\s+HR:\s*(.+)$/i.exec(instruction);
  step.append(element('p', fields ? fields[1] : instruction, 'action'));
  if (fields) {
    const metric = element('p', undefined, 'metric');
    metric.append(element('strong', 'Effort '), fields[2], '   ·   ', element('strong', 'HR '), fields[3]);
    step.append(metric);
  }
  return step;
}

function notesSection(lines) {
  const node = element('section', undefined, 'notes');
  let timeline;
  for (const line of lines) {
    const time = /^[•*\-]?\s*(\d{1,3}(?::\d{2})?\s*[–—-]\s*\d{1,3}(?::\d{2})?)\s*min\s*[:—–-]\s*(.+)$/.exec(line);
    if (time) {
      if (!timeline) { timeline = element('div', undefined, 'timeline'); node.append(timeline); }
      timeline.append(runStep(time[1], time[2]));
    } else {
      timeline = undefined;
      node.append(contentLine(line));
    }
  }
  return node;
}

function render(text) {
  const blocks = text.trim().split(/\r?\n\s*\r?\n/).map(block => block.split(/\r?\n/));
  const headerLines = blocks.shift();
  const header = element('header');
  header.append(element('p', headerLines[0], 'context'), element('h1', headerLines[1]));
  for (const line of headerLines.slice(2)) header.append(contentLine(line));
  const overview = element('section', undefined, 'overview');
  overview.setAttribute('aria-label', 'Workout summary');
  const details = document.createDocumentFragment();
  const exercises = [];
  for (const lines of blocks) {
    if (lines[0].startsWith('Plan basis: ')) {
      const basis = element('div', undefined, 'basis');
      basis.append(element('h2', 'Plan basis'), element('p', lines[0].slice(12)));
      fillLines(basis, lines.slice(1)); overview.append(basis);
    } else if (/^\d+[.)]\s+/.test(lines[0])) {
      details.append(exerciseSection(lines, exercises));
    } else if (lines[0] === 'Selection basis' || lines[0] === 'Running zone reference — Intervals.icu') {
      const extra = element('details'); extra.append(element('summary', lines[0]));
      fillLines(extra, lines.slice(1)); details.append(extra);
    } else {
      details.append(notesSection(lines));
    }
  }
  if (exercises.length) overview.append(exerciseTable(exercises));
  root.replaceChildren(header);
  if (overview.childElementCount) root.append(overview);
  root.append(details);
  document.title = headerLines[1] + ' · Workout Coach';
}

let navigation = 0;
async function showPlan() {
  const request = ++navigation;
  if (!location.hash) {
    root.replaceChildren(element('h1', 'Saved workout'), element('p', 'Open the full link from your workout message.'));
    return;
  }
  try {
    const text = await decodePlan(location.hash);
    if (request === navigation) render(text);
  } catch {
    if (request !== navigation) return;
    root.replaceChildren(element('h1', 'Workout could not open'), element('p', 'Open the complete link in a current version of Chrome, Safari, Edge, or Firefox.'));
  }
}
window.addEventListener('hashchange', showPlan);
showPlan();
