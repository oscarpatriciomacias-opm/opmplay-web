const seedUrl = 'https://assets.local/noticias.json';
const byteLimit = 75_000;
const encoder = new TextEncoder();

const syncIsCurrent = `EXISTS (
  SELECT 1 FROM instagram_sync WHERE singleton = 1 AND run_id = ?
)`;

const insertSeed = `
  INSERT INTO instagram_posts (id, published_at, post, editorial_title, editorial_category)
  SELECT json_extract(value, '$.id'), json_extract(value, '$.fecha'), value,
         json_extract(value, '$.titulo'), json_extract(value, '$.categoria')
  FROM json_each(?)
  WHERE ${syncIsCurrent}
  ON CONFLICT(id) DO NOTHING
`;

const upsertPosts = `
  INSERT INTO instagram_posts (id, published_at, post, last_seen_run)
  SELECT json_extract(value, '$.id'), json_extract(value, '$.fecha'), value, ?
  FROM json_each(?)
  WHERE ${syncIsCurrent}
  ON CONFLICT(id) DO UPDATE SET
    published_at = excluded.published_at,
    post = excluded.post,
    last_seen_run = excluded.last_seen_run,
    missing_scans = 0
`;

function* jsonBatches(posts) {
  let chunks = [];
  let size = 2;
  for (const post of posts) {
    const item = JSON.stringify(post);
    const bytes = encoder.encode(item).length + 1;
    if (chunks.length && size + bytes > byteLimit) {
      yield '[' + chunks.join(',') + ']';
      chunks = [];
      size = 2;
    }
    chunks.push(item);
    size += bytes;
  }
  if (chunks.length) yield '[' + chunks.join(',') + ']';
}

async function readSeed(assets) {
  const response = await assets.fetch(seedUrl);
  if (!response.ok) throw new Error('instagram_seed_unavailable');
  const data = await response.json();
  if (!Array.isArray(data.publicaciones)) throw new Error('instagram_seed_invalid');
  return data.publicaciones.map(post => {
    // The previous importer wrote UTC dates as YYYY-MM-DD HH:mm:ss.
    const legacy = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(post.fecha);
    const date = Date.parse(legacy ? post.fecha.replace(' ', 'T') + 'Z' : post.fecha);
    if (typeof post.id !== 'string' || !post.id || !Number.isFinite(date)) {
      throw new Error('instagram_seed_invalid');
    }
    return { ...post, fecha: new Date(date).toISOString() };
  });
}

export async function storeFeed(env, posts, startedAt) {
  const db = env.DB;
  const { completed_at: completedAt } = await db.prepare(
    'SELECT completed_at FROM instagram_sync WHERE singleton = 1',
  ).first();
  if (posts.length === 0) throw new Error('instagram_empty_media_collection');

  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = [db.prepare(`
    UPDATE instagram_sync SET run_id = ?, started_at = ?, completed_at = ?
    WHERE singleton = 1 AND started_at < ?
  `).bind(runId, startedAt, now, startedAt)];
  if (!completedAt) {
    const seed = await readSeed(env.ASSETS);
    for (const batch of jsonBatches(seed)) {
      statements.push(db.prepare(insertSeed).bind(batch, runId));
    }
  }

  for (const batch of jsonBatches(posts)) {
    statements.push(db.prepare(upsertPosts).bind(runId, batch, runId));
  }
  // Only posts previously seen by Meta can be removed from the public feed.
  statements.push(db.prepare(`
    UPDATE instagram_posts SET missing_scans = missing_scans + 1
    WHERE last_seen_run IS NOT NULL AND last_seen_run != ? AND missing_scans < 2
      AND ${syncIsCurrent}
  `).bind(runId, runId));
  const [run] = await db.batch(statements);
  return run.meta.changes === 1;
}

export async function readFeed(env) {
  const query = await env.DB.prepare(`
    SELECT sync.completed_at, entry.post, entry.editorial_title, entry.editorial_category
    FROM instagram_sync AS sync
    LEFT JOIN instagram_posts AS entry ON entry.missing_scans < 2
    WHERE sync.singleton = 1
    ORDER BY entry.published_at DESC, entry.id DESC
  `).all();
  const updated = query.results[0]?.completed_at;
  if (!updated) return null;

  const publicaciones = query.results.filter(row => row.post).map(row => {
    const post = JSON.parse(row.post);
    if (row.editorial_title) post.titulo = row.editorial_title;
    if (row.editorial_category) post.categoria = row.editorial_category;
    return post;
  });
  return {
    fuente: 'Instagram @' + env.INSTAGRAM_USERNAME,
    actualizado: updated,
    total: publicaciones.length,
    publicaciones,
  };
}
