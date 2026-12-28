import { date, description, isAgenda, normalize, photo, title } from './news-format.js';

const byId = id => document.getElementById(id);
const feed = byId('news-feed');
const status = byId('news-status');
const calendar = byId('calendar-feed');
const calendarStatus = byId('calendar-status');
const archive = byId('archive-feed');
const archiveStatus = byId('archive-status');
const calendarArchive = byId('calendar-archive-feed');
const calendarArchiveStatus = byId('calendar-archive-status');
const search = byId('archive-search');
const dialog = byId('article-dialog');
const detail = byId('article-content');
let allNews = [];
let allAgendas = [];
let loaded = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function image(post, className, eager = false) {
  const source = photo(post);
  const fallback = () => element('div', 'news-image-fallback', 'OPM PLAY');
  if (!source) return fallback();
  const node = element('img', className);
  node.loading = eager ? 'eager' : 'lazy';
  node.decoding = 'async';
  node.alt = title(post);
  node.src = source;
  node.onerror = () => node.replaceWith(fallback());
  return node;
}

function instagramLink(post, label) {
  const link = element('a', 'news-open', label);
  link.href = 'https://www.instagram.com/opm_play/';
  try {
    const url = new URL(post.enlace);
    if (url.protocol === 'https:' && /(^|\.)instagram\.com$/i.test(url.hostname)) {
      link.href = url.href;
    }
  } catch {
    // Use the profile when the original publication link is unavailable.
  }
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function originalLabel(post) {
  return post.formato === 'REELS' ? 'Ver reel en Instagram →' : 'Ver publicación original en Instagram →';
}

function newsCard(post, index) {
  const card = element('article', 'card news-card' + (index === 0 ? ' featured' : ''));
  card.append(image(post, 'news-image', index < 2));
  const body = element('div', 'body');
  body.append(
    element('div', 'news-meta', date(post) + ' · Instagram'),
    element('h3', '', title(post)),
    element('p', 'news-text', description(post)),
    instagramLink(post, originalLabel(post)),
  );
  card.append(body);
  return card;
}

function agendaCard(post) {
  const card = element('article', 'card agenda-card');
  const link = instagramLink(post, '');
  link.className = 'agenda-image-link';
  link.setAttribute('aria-label', 'Ver la programación completa en Instagram para ' + title(post));
  link.append(image(post, 'agenda-image'));
  card.append(link);
  const body = element('div', 'body');
  body.append(
    element('div', 'news-meta', date(post)),
    element('h3', '', title(post)),
    element('p', '', description(post)),
    instagramLink(post, 'Ver programación completa →'),
  );
  card.append(body);
  return card;
}

function showDetail(post) {
  const heading = element('h2', '', title(post));
  heading.id = 'article-title';
  detail.replaceChildren(
    element('div', 'news-meta', date(post)),
    heading,
    image(post, '', true),
    element('p', '', description(post)),
    instagramLink(post, originalLabel(post)),
  );
  dialog.showModal();
}

function renderCalendarArchive() {
  calendarArchive.replaceChildren(...allAgendas.map(agendaCard));
  calendarArchiveStatus.hidden = allAgendas.length > 0;
  calendarArchiveStatus.textContent = allAgendas.length ? '' : 'Aún no hay agendas publicadas.';
}

function renderArchive() {
  if (!loaded) return;
  const term = normalize(search.value.trim());
  const posts = allNews.filter(post => !term || normalize(title(post) + ' ' + post.texto + ' ' + date(post)).includes(term));
  const fragment = document.createDocumentFragment();
  for (const post of posts) {
    const item = element('button', 'archive-item');
    item.type = 'button';
    item.setAttribute('aria-label', title(post) + ' — ' + date(post));
    const text = element('div');
    text.append(element('div', 'news-meta', date(post)), element('h3', '', title(post)));
    item.append(image(post, 'archive-image'), text);
    item.addEventListener('click', () => showDetail(post));
    fragment.append(item);
  }
  archive.replaceChildren(fragment);
  archiveStatus.hidden = posts.length > 0;
  archiveStatus.textContent = posts.length ? '' : 'No se encontraron noticias para esta búsqueda.';
}

const archiveViews = ['publicaciones-anteriores', 'calendarios-anteriores'];

function renderActiveArchive(view) {
  if (!loaded) return;
  if (view === archiveViews[0]) renderArchive();
  if (view === archiveViews[1]) renderCalendarArchive();
}

function route() {
  const view = location.hash.slice(1);
  const inArchive = archiveViews.includes(view);
  for (const section of document.querySelectorAll('main > section')) {
    section.hidden = inArchive ? section.id !== view : archiveViews.includes(section.id);
  }
  if (inArchive) {
    window.scrollTo(0, 0);
    renderActiveArchive(view);
  } else {
    const target = byId(view);
    if (target) requestAnimationFrame(() => target.scrollIntoView());
  }
}

byId('article-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target === dialog) dialog.close();
});
search.addEventListener('input', renderArchive);
addEventListener('hashchange', route);
route();

try {
  const response = await fetch('./noticias.json');
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const data = await response.json();
  const posts = data.publicaciones.slice().sort((a, b) =>
    String(b.fecha).localeCompare(String(a.fecha)) || String(b.id).localeCompare(String(a.id)),
  );
  for (const post of posts) {
    if (isAgenda(post)) allAgendas.push(post);
    else allNews.push(post);
  }

  feed.append(...allNews.slice(0, 20).map(newsCard));
  status.hidden = allNews.length > 0;
  status.textContent = allNews.length ? '' : 'Todavía no hay noticias publicadas.';

  calendar.append(...allAgendas.slice(0, 3).map(agendaCard));
  calendarStatus.hidden = allAgendas.length > 0;
  calendarStatus.textContent = allAgendas.length ? '' : 'Aún no hay agendas publicadas.';
  loaded = true;
  renderActiveArchive(location.hash.slice(1));
} catch {
  status.hidden = false;
  status.textContent = 'No se pudieron cargar las noticias en este momento.';
  calendarStatus.hidden = false;
  calendarStatus.textContent = 'No se pudieron cargar las agendas.';
  archiveStatus.hidden = false;
  archiveStatus.textContent = 'No se pudo cargar el historial.';
  calendarArchiveStatus.hidden = false;
  calendarArchiveStatus.textContent = 'No se pudo cargar el historial de calendarios.';
  feed.append(instagramLink({}, 'Ver noticias en Instagram'));
}
