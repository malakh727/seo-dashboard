// "cheerio/slim" uses htmlparser2 only. The default "cheerio" entry also loads
// parse5 and, for Node, undici; slim is smaller and ~2-3x faster to parse,
// which matters under the Workers CPU limit.
import { load } from 'cheerio/slim';

export interface SeoData {
  title: string;
  metaDescription: string;
  h1: string[];
  h2: string[];
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  canonicalUrl: string;
  imageCount: number;
  imagesWithoutAlt: number;
  wordCount: number;
}

// Keep stored rows small. Scoring only checks presence, count == 1 and short
// length ranges, so these caps never change a score.
const MAX_TEXT = 1000;
const MAX_HEADINGS = 100;

const clip = (value: string | undefined) => (value ?? '').trim().slice(0, MAX_TEXT);

export function parseSeo(html: string): SeoData {
  const $ = load(html);

  const headings = (selector: string) =>
    $(selector)
      .slice(0, MAX_HEADINGS)
      .map((_, el) => clip($(el).text()))
      .get();

  let imageCount = 0;
  let imagesWithoutAlt = 0;
  $('img').each((_, el) => {
    imageCount++;
    if (!$(el).attr('alt')?.trim()) imagesWithoutAlt++;
  });

  // htmlparser2 does not invent a <body> for documents that omit it.
  const body = $('body');
  const bodyText = (body.length ? body.text() : $.root().text()).replace(/\s+/g, ' ').trim();

  return {
    // first(): inline SVG icons can contain <title> elements too.
    title: clip($('title').first().text()),
    metaDescription: clip($('meta[name="description"]').attr('content')),
    h1: headings('h1'),
    h2: headings('h2'),
    ogTitle: clip($('meta[property="og:title"]').attr('content')),
    ogDescription: clip($('meta[property="og:description"]').attr('content')),
    ogImage: clip($('meta[property="og:image"]').attr('content')),
    canonicalUrl: clip($('link[rel="canonical"]').attr('href')),
    imageCount,
    imagesWithoutAlt,
    wordCount: bodyText ? bodyText.split(' ').length : 0,
  };
}
