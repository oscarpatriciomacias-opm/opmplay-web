export const normalize = value => String(value ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase();

const lines = post => String(post.texto ?? '').split(/\n+/).map(line => line.trim()).filter(Boolean);

export function title(post) {
  if (post.titulo) return String(post.titulo);
  const heading = lines(post)[0] || 'Publicación OPM Play';
  if (heading.length <= 120) return heading;
  const cutoff = heading.lastIndexOf(' ', 119);
  return heading.slice(0, cutoff > 70 ? cutoff : 119) + '…';
}

export function description(post) {
  const paragraphs = lines(post);
  if (paragraphs.length > 1 && normalize(paragraphs[0]) === normalize(title(post))) {
    return paragraphs.slice(1).join('\n\n');
  }
  return paragraphs.join('\n\n');
}

const chileDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago' });

export function date(post) {
  let value = String(post.fecha ?? '');
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    value = value.replace(' ', 'T') + 'Z';
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? chileDate.format(timestamp) : 'Fecha no disponible';
}

export function isAgenda(post) {
  const category = normalize(post.categoria || post.seccion || post.clasificacion || post.category);
  if (/agenda|calendario|panorama|programacion/.test(category)) return true;
  if (/noticia|actualidad/.test(category)) return false;
  const opening = lines(post).slice(0, 2).join(' ');
  if (/(^|[^\p{L}\p{N}_])#calendariochilote(?![\p{L}\p{N}_])/u.test(normalize(post.texto))) return true;
  return /\bagenda\s*(?:semanal|de la semana|del? fin de semana|de actividades|chilote|opm play|cultural|de panoramas)|\bcalendario chilote\b|\bplanifica tu (?:semana|fin de semana)\b|\bpanoramas?\s+(?:(?:de la |para la )?semana|(?:del? |para el )?fin de semana)\b|\bprogramacion (?:semanal|del fin de semana|de actividades)\b/.test(normalize(post.titulo || lines(post)[0]))
    || /\b(?:nuestra|la|una)\s+agenda\s+(?:semanal|del fin de semana|de fin de semana)\s+(?:de )?opm play\b/.test(normalize(opening));
}

export function photo(post) {
  return post.tipo === 'VIDEO' || post.formato === 'REELS'
    ? post.miniatura : post.imagen || post.miniatura;
}
