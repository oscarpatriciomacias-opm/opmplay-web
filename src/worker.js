import { getInstagramToken } from './credentials.js';
import { readFeed, storeFeed } from './feed.js';
import { getInstagramPosts, InstagramError } from './instagram.js';

export async function syncInstagram(env, fetcher = fetch, startedAt = Date.now()) {
  const token = await getInstagramToken(env, fetcher);
  if (!token) return { configured: false };
  const posts = await getInstagramPosts(env, token, fetcher);
  const committed = await storeFeed(env, posts, startedAt);
  return { configured: true, committed, posts: posts.length };
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== '/noticias.json' || !['GET', 'HEAD'].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    try {
      const feed = await readFeed(env);
      if (feed) {
        return new Response(request.method === 'HEAD' ? null : JSON.stringify(feed), {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=60',
          },
        });
      }
    } catch {
      console.error('instagram_feed_database_unavailable');
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller, env) {
    try {
      const result = await syncInstagram(env);
      if (result.configured) console.info('instagram_sync_complete', result);
      else console.info('instagram_sync_pending_configuration');
    } catch (error) {
      const details = error instanceof InstagramError
        ? { operation: error.message, status: error.status, code: error.code }
        : { operation: error instanceof Error && /^instagram_[a-z_]+$/.test(error.message)
          ? error.message : 'sync_runtime' };
      console.error('instagram_sync_failed', details);
      throw new Error('instagram_sync_failed');
    }
  },
};
