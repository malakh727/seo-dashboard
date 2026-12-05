import type { SeoData } from './seo/parse';
import type { ScoreItem } from './seo/score';

/** API shape of a stored analysis. `_id` keeps the field name the frontend already uses. */
export interface Analysis extends SeoData {
  _id: string;
  url: string;
  analyzedAt: string;
  score: number;
  scoreBreakdown: ScoreItem[];
}

export type NewAnalysis = Omit<Analysis, '_id' | 'analyzedAt'>;

interface AnalysisRow {
  id: string;
  url: string;
  analyzed_at: string;
  title: string;
  meta_description: string;
  h1: string;
  h2: string;
  og_title: string;
  og_description: string;
  og_image: string;
  canonical_url: string;
  image_count: number;
  images_without_alt: number;
  word_count: number;
  score: number;
  score_breakdown: string;
}

/** The history endpoint returns at most this many rows (newest first). */
export const HISTORY_LIMIT = 200;

const fromRow = (r: AnalysisRow): Analysis => ({
  _id: r.id,
  url: r.url,
  analyzedAt: r.analyzed_at,
  title: r.title,
  metaDescription: r.meta_description,
  h1: JSON.parse(r.h1),
  h2: JSON.parse(r.h2),
  ogTitle: r.og_title,
  ogDescription: r.og_description,
  ogImage: r.og_image,
  canonicalUrl: r.canonical_url,
  imageCount: r.image_count,
  imagesWithoutAlt: r.images_without_alt,
  wordCount: r.word_count,
  score: r.score,
  scoreBreakdown: JSON.parse(r.score_breakdown),
});

// rowid breaks ties between rows written in the same millisecond.
const NEWEST_FIRST = 'ORDER BY analyzed_at DESC, rowid DESC';

// `visitor` below is the hashed visitor id from ./visitor.ts. History, previous
// scores and deletes only ever touch that visitor's rows. Reading one analysis
// by id does not check it: the random id in a report link is what grants access.

export async function insertAnalysis(
  db: D1Database,
  visitor: string,
  input: NewAnalysis,
  now = new Date(),
): Promise<Analysis> {
  const { url, ...fields } = input;
  const analysis: Analysis = { _id: crypto.randomUUID(), url, analyzedAt: now.toISOString(), ...fields };
  await db
    .prepare(
      `INSERT INTO analyses (id, visitor_hash, url, analyzed_at, title, meta_description, h1, h2, og_title,
         og_description, og_image, canonical_url, image_count, images_without_alt, word_count, score, score_breakdown)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      analysis._id,
      visitor,
      analysis.url,
      analysis.analyzedAt,
      analysis.title,
      analysis.metaDescription,
      JSON.stringify(analysis.h1),
      JSON.stringify(analysis.h2),
      analysis.ogTitle,
      analysis.ogDescription,
      analysis.ogImage,
      analysis.canonicalUrl,
      analysis.imageCount,
      analysis.imagesWithoutAlt,
      analysis.wordCount,
      analysis.score,
      JSON.stringify(analysis.scoreBreakdown),
    )
    .run();
  return analysis;
}

export async function listAnalyses(db: D1Database, visitor: string, limit = HISTORY_LIMIT): Promise<Analysis[]> {
  const { results } = await db
    .prepare(`SELECT * FROM analyses WHERE visitor_hash = ? ${NEWEST_FIRST} LIMIT ?`)
    .bind(visitor, limit)
    .all<AnalysisRow>();
  return results.map(fromRow);
}

export async function getAnalysis(db: D1Database, id: string): Promise<Analysis | null> {
  const row = await db.prepare('SELECT * FROM analyses WHERE id = ?').bind(id).first<AnalysisRow>();
  return row ? fromRow(row) : null;
}

/** Score of this visitor's most recent analysis of exactly this URL, or null. */
export async function latestScoreFor(db: D1Database, visitor: string, url: string): Promise<number | null> {
  return db
    .prepare(`SELECT score FROM analyses WHERE visitor_hash = ? AND url = ? ${NEWEST_FIRST} LIMIT 1`)
    .bind(visitor, url)
    .first<number>('score');
}

export async function deleteAnalysis(db: D1Database, visitor: string, id: string): Promise<boolean> {
  const { meta } = await db.prepare('DELETE FROM analyses WHERE id = ? AND visitor_hash = ?').bind(id, visitor).run();
  return meta.changes > 0;
}

export async function deleteAllAnalyses(db: D1Database, visitor: string): Promise<void> {
  await db.prepare('DELETE FROM analyses WHERE visitor_hash = ?').bind(visitor).run();
}
