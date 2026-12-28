import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { Miniflare } from 'miniflare';
import { date, description, isAgenda, photo, title } from '../news-format.js';
import { getInstagramPosts } from '../src/instagram.js';
import worker, { syncInstagram } from '../src/worker.js';

const seed = JSON.parse(await readFile(new URL('../noticias.json', import.meta.url)));
const migration = await readFile(new URL('../migrations/0001_instagram.sql', import.meta.url), 'utf8');
const feedUrl = 'https://opmplay.example/noticias.json';
const coverUrl = 'https://images.example/cover.jpg';
const username = 'opm_play';
const firstId = '18100000000000001';
const secondId = '18100000000000002';
const accountId = '17841400000000003';
const sample = {
  id: firstId,
  caption: 'Panoramas y actividades #CalendarioChilote',
  timestamp: '2026-12-27T23:30:00+0000',
  media_type: 'CAROUSEL_ALBUM',
  children: { data: [{ media_type: 'IMAGE', media_url: coverUrl }] },
  permalink: 'https://www.instagram.com/p/carousel/',
};
const reel = {
  id: secondId,
  caption: 'Una entrevista de OPM Play',
  media_type: 'VIDEO',
  media_product_type: 'REELS',
  media_url: 'https://images.example/reel.mp4',
  thumbnail_url: coverUrl,
  permalink: 'https://www.instagram.com/reel/sample/',
  timestamp: '2026-12-28T01:10:00+0000',
};

let miniflare;
let env;
let fakeToken;
let instant = Date.now();

before(async () => {
  miniflare = new Miniflare({
    workers: [{
      config: {
        name: 'opmplay-instagram-test',
        compatibilityDate: '2026-10-01',
        manifest: {
          mainModule: 'worker.js',
          modules: {
            'worker.js': { type: 'esm', contents: 'export default {fetch() { return new Response("OK"); }}' },
          },
        },
        env: { DB: { type: 'd1', id: 'opmplay-instagram-test' } },
      },
    }],
  });
  const DB = await miniflare.getD1Database('DB');
  const statements = migration.split(';').map(part => part.trim()).filter(Boolean);
  await DB.batch(statements.map(sql => DB.prepare(sql)));
  fakeToken = 'local-test-token';
  env = {
    DB,
    ASSETS: {
      fetch: async input => {
        assert.equal(new URL(typeof input === 'string' ? input : input.url).pathname, '/noticias.json');
        return Response.json(seed);
      },
    },
    INSTAGRAM_USERNAME: username,
    INSTAGRAM_GRAPH_VERSION: 'v25.0',
    INSTAGRAM_ACCESS_TOKEN: fakeToken,
    INSTAGRAM_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    INSTAGRAM_TOKEN_EXPIRES_AT: new Date(Date.now() + 45 * 86_400_000).toISOString(),
  };
});

after(async () => {
  await miniflare?.dispose();
});

function meta(pages, { account = username, failPage = -1, token = fakeToken } = {}) {
  const called = [];
  const mock = async (url, options) => {
    assert.equal(url.origin, 'https://graph.instagram.com');
    assert.equal(options.headers?.Authorization, 'Bearer ' + token);
    assert.equal(url.searchParams.has('access_token'), false);

    if (url.pathname.endsWith('/me')) {
      return Response.json({ user_id: accountId, username: account });
    }
    assert.equal(url.pathname, '/v25.0/' + accountId + '/media');
    const page = Number(url.searchParams.get('after') ?? '0');
    called.push(page);
    if (page === failPage) return Response.json({ error: { code: 4 } }, { status: 429 });
    const paging = page + 1 < pages.length ? {
      next: 'https://upstream.example/?after=' + (page + 1),
      cursors: { after: String(page + 1) },
    } : {};
    return Response.json({ data: pages[page], paging });
  };
  return { mock, called };
}

async function publicFeed() {
  const response = await worker.fetch(new Request(feedUrl), env);
  assert.equal(response.status, 200);
  return response.json();
}

test('a database without a completed sync serves the original archive', async () => {
  assert.deepEqual(await publicFeed(), seed);
  const pending = await syncInstagram({ ...env, INSTAGRAM_ACCESS_TOKEN: '' });
  assert.deepEqual(pending, { configured: false });
});

test('a paginated sync brings in a calendar and reel and preserves the original archive', async () => {
  const source = meta([[sample, reel], [sample]]);
  assert.deepEqual(await syncInstagram(env, source.mock, ++instant), {
    configured: true, committed: true, posts: 2,
  });
  assert.deepEqual(source.called, [0, 1]);

  const result = await publicFeed();
  assert.equal(result.total, seed.total + 2);
  assert.equal(result.publicaciones.filter(isAgenda).length, 3);
  assert.equal(new Set(result.publicaciones.map(post => post.id)).size, result.total);
  assert.equal(result.publicaciones.find(post => post.id === firstId).imagen, coverUrl);
  const publishedReel = result.publicaciones.find(post => post.id === secondId);
  assert.equal(publishedReel.imagen, '');
  assert.equal(photo(publishedReel), coverUrl);
  assert.equal(publishedReel.formato, 'REELS');
  assert.equal(date(publishedReel), '27/12/2026');
  assert.equal(description(publishedReel), reel.caption);

  const head = await worker.fetch(new Request(feedUrl, { method: 'HEAD' }), env);
  assert.equal(head.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(await head.text(), '');
});

test('a retry upserts edits and protects the latest data from late or failed runs', async () => {
  const updated = { ...reel, caption: 'Entrevista actualizada' };
  const source = meta([[sample, updated]]);
  await syncInstagram(env, source.mock, ++instant);
  const result = await publicFeed();
  assert.equal(result.total, seed.total + 2);
  assert.equal(result.publicaciones.find(post => post.id === secondId).texto, updated.caption);

  const stale = await syncInstagram(env, meta([[sample, reel]]).mock, instant - 1);
  assert.equal(stale.committed, false);
  await assert.rejects(syncInstagram(env, meta([[sample], [reel]], { failPage: 1 }).mock, ++instant),
    { message: 'instagram_media', status: 429 });
  assert.deepEqual(await publicFeed(), result);
});

test('two complete scans reconcile withdrawals while previously imported posts stay archived', async () => {
  await syncInstagram(env, meta([[reel]]).mock, ++instant);
  assert.equal((await publicFeed()).total, seed.total + 2);
  await assert.rejects(syncInstagram(env, meta([[]]).mock, ++instant), /instagram_empty_media_collection/);
  await syncInstagram(env, meta([[reel]]).mock, ++instant);
  assert.equal((await publicFeed()).total, seed.total + 1);
  await syncInstagram(env, meta([[sample, reel]]).mock, ++instant);
  assert.equal((await publicFeed()).total, seed.total + 2);
});

test('a different account and repeated cursors cannot replace the feed', async () => {
  const previous = await publicFeed();
  await assert.rejects(syncInstagram(env, meta([[reel]], { account: 'other' }).mock, ++instant),
    /unexpected_instagram_account/);
  await assert.rejects(getInstagramPosts(env, fakeToken, async url => {
    if (url.pathname.endsWith('/me')) return Response.json({ user_id: accountId, username });
    return Response.json({ data: [reel], paging: { next: 'unused', cursors: { after: 'same' } } });
  }), /invalid_pagination/);
  assert.deepEqual(await publicFeed(), previous);
});

test('an expiring token is renewed, stored encrypted and reused', async () => {
  const renewed = 'local-refreshed-test-token';
  const expiring = { ...env, INSTAGRAM_TOKEN_EXPIRES_AT: new Date().toISOString() };
  let refreshes = 0;
  const source = meta([[sample, reel]], { token: renewed });
  const fetcher = async (url, options) => {
    if (url.pathname === '/refresh_access_token') {
      assert.equal(url.searchParams.get('access_token'), fakeToken);
      assert.equal(url.searchParams.get('grant_type'), 'ig_refresh_token');
      refreshes++;
      return Response.json({ access_token: renewed, expires_in: 60 * 86_400 });
    }
    return source.mock(url, options);
  };

  await syncInstagram(expiring, fetcher, ++instant);
  await syncInstagram(expiring, fetcher, ++instant);
  assert.equal(refreshes, 1);

  const saved = await env.DB.prepare('SELECT sealed_token FROM instagram_credentials').first();
  assert.ok(saved.sealed_token);
  assert.equal(saved.sealed_token.includes(renewed), false);
  assert.equal((await publicFeed()).total, seed.total + 2);
});

test('short captions, explicit calendars and large legacy IDs retain their behavior', () => {
  const long = 'Información de Chiloé '.repeat(10).trim();
  assert.ok(title({ texto: long }).endsWith('…'));
  assert.equal(description({ texto: long }), long);
  assert.equal(isAgenda({ texto: 'Avisos de la semana.\n\n#CalendarioChilote' }), true);
  assert.equal(isAgenda({ texto: '#CalendarioChiloteExtra' }), false);
  assert.equal(date({ fecha: '2026-12-28 01:10:00' }), '27/12/2026');
  assert.ok(seed.publicaciones.every(post => typeof post.id === 'string'));
});
