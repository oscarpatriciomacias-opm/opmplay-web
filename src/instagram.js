const base = 'https://graph.instagram.com';
const pageSize = 50;
const mediaFields = [
  'id', 'caption', 'media_type', 'media_product_type', 'media_url', 'permalink',
  'thumbnail_url', 'timestamp', 'children{media_type,media_url,thumbnail_url}',
].join(',');

export class InstagramError extends Error {
  constructor(operation, status, code) {
    super(operation);
    this.status = status;
    this.code = code;
  }
}

async function graph(url, operation, fetcher, token) {
  let response;
  try {
    response = await fetcher(url, {
      headers: token ? { Authorization: 'Bearer ' + token } : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new InstagramError(operation);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.error) {
    const code = payload?.error?.code;
    throw new InstagramError(operation, response.status, Number.isInteger(code) ? code : undefined);
  }
  return payload;
}

function instagramUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && /(^|\.)instagram\.com$/i.test(url.hostname)
      && /^\/(p|reel|tv)\/[\w-]+\/?$/.test(url.pathname)) {
      return url.origin + url.pathname;
    }
  } catch {
    // The feed keeps the profile link available when a post has no permalink.
  }
  return '';
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function toPost(media) {
  const instant = Date.parse(media.timestamp);
  if (typeof media.id !== 'string' || !/^\d+$/.test(media.id) || !Number.isFinite(instant)) {
    throw new InstagramError('invalid_media');
  }

  const type = media.media_type;
  const lead = media.children?.data?.[0];
  const isVideo = type === 'VIDEO';
  const image = isVideo ? '' : httpsUrl(media.media_url)
    || httpsUrl(lead?.media_type === 'VIDEO' ? lead.thumbnail_url : lead?.media_url);
  const text = typeof media.caption === 'string' ? media.caption.trim() : '';
  const post = {
    id: media.id,
    fecha: new Date(instant).toISOString(),
    tipo: type || 'UNKNOWN',
    enlace: instagramUrl(media.permalink),
    texto: text,
    imagen: image,
    miniatura: isVideo ? httpsUrl(media.thumbnail_url) : '',
    origen: 'Instagram',
  };
  if (media.media_product_type === 'REELS') post.formato = 'REELS';
  if (/(^|[^\p{L}\p{N}_])#CalendarioChilote(?![\p{L}\p{N}_])/iu.test(text)) {
    post.categoria = 'agenda';
  }
  return post;
}

export async function getInstagramPosts(env, token, fetcher = fetch) {
  const version = env.INSTAGRAM_GRAPH_VERSION;
  if (!/^v\d+\.\d+$/.test(version ?? '')) throw new InstagramError('invalid_graph_version');
  const profile = new URL('/' + version + '/me', base);
  profile.searchParams.set('fields', 'user_id,username');
  const account = await graph(profile, 'instagram_profile', fetcher, token);
  const id = account.user_id ?? account.id;
  if (typeof id !== 'string' || !/^\d+$/.test(id)
    || account.username?.toLowerCase() !== env.INSTAGRAM_USERNAME?.toLowerCase()) {
    throw new InstagramError('unexpected_instagram_account');
  }

  const posts = new Map();
  const cursors = new Set();
  let cursor;
  do {
    const media = new URL('/' + version + '/' + id + '/media', base);
    media.searchParams.set('fields', mediaFields);
    media.searchParams.set('limit', pageSize);
    if (cursor) media.searchParams.set('after', cursor);

    const payload = await graph(media, 'instagram_media', fetcher, token);
    if (!Array.isArray(payload.data)) throw new InstagramError('invalid_media_page');
    for (const item of payload.data) {
      const post = toPost(item);
      if (!posts.has(post.id)) posts.set(post.id, post);
    }

    if (!payload.paging?.next) break;
    cursor = payload.paging.cursors?.after;
    if (!cursor) {
      try {
        cursor = new URL(payload.paging.next).searchParams.get('after');
      } catch {
        throw new InstagramError('invalid_pagination');
      }
    }
    if (!cursor || cursors.has(cursor)) throw new InstagramError('invalid_pagination');
    cursors.add(cursor);
  } while (cursor);
  return [...posts.values()];
}

export async function refreshInstagramToken(token, fetcher = fetch) {
  const url = new URL('/refresh_access_token', base);
  url.searchParams.set('grant_type', 'ig_refresh_token');
  url.searchParams.set('access_token', token);
  const payload = await graph(url, 'instagram_token_refresh', fetcher);
  if (typeof payload.access_token !== 'string' || !payload.access_token
    || !Number.isFinite(payload.expires_in) || payload.expires_in <= 0) {
    throw new InstagramError('invalid_refreshed_token');
  }
  return { token: payload.access_token, expiresAt: Date.now() + payload.expires_in * 1000 };
}
