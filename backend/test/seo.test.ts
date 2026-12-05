import { describe, expect, it } from 'vitest';
import { parseSeo } from '../src/seo/parse';
import { calculateScore } from '../src/seo/score';

const PAGE = `<!doctype html>
<html><head>
  <title>  A Great Page Title Right Here  </title>
  <meta name="description" content="Short description">
  <meta property="og:title" content="OG Title">
  <meta property="og:description" content="OG Desc">
  <meta property="og:image" content="https://example.com/img.png">
  <link rel="canonical" href="https://example.com/">
</head><body>
  <svg><title>icon</title></svg>
  <h1>Main Heading</h1>
  <h2>Section One</h2><h2> Section  Two </h2>
  <p>Four words of text.</p>
  <img src="a.png" alt="A"><img src="b.png"><img src="c.png" alt="  ">
</body></html>`;

describe('parseSeo (cheerio in workerd)', () => {
  it('extracts the SEO fields', () => {
    expect(parseSeo(PAGE)).toEqual({
      title: 'A Great Page Title Right Here',
      metaDescription: 'Short description',
      h1: ['Main Heading'],
      h2: ['Section One', 'Section  Two'],
      ogTitle: 'OG Title',
      ogDescription: 'OG Desc',
      ogImage: 'https://example.com/img.png',
      canonicalUrl: 'https://example.com/',
      imageCount: 3,
      imagesWithoutAlt: 2,
      wordCount: 11, // icon, Main Heading, Section One, Section Two, Four words of text.
    });
  });

  it('uses the document <title>, not <title> elements inside inline SVG', () => {
    expect(parseSeo('<title>Real</title><body><svg><title>Icon</title></svg></body>').title).toBe('Real');
  });

  it('returns empty values for an empty document', () => {
    expect(parseSeo('')).toMatchObject({ title: '', metaDescription: '', h1: [], h2: [], imageCount: 0, wordCount: 0 });
  });

  it('counts words when the document has no <body> tag', () => {
    expect(parseSeo('<p>one two three</p>').wordCount).toBe(3);
  });

  it('caps headings and long text so rows stay small', () => {
    const many = Array.from({ length: 150 }, (_, i) => `<h2>H${i}</h2>`).join('');
    const parsed = parseSeo(`<title>${'x'.repeat(5000)}</title><body>${many}</body>`);
    expect(parsed.h2).toHaveLength(100);
    expect(parsed.title).toHaveLength(1000);
  });
});

describe('calculateScore', () => {
  const optimised = {
    title: 'A Great Page Title Right Here', // 29 chars: one short of the 30-60 range
    metaDescription:
      'This is a meta description that is long enough to be within the ideal range for search engine optimization purposes yes.',
    h1: ['Main Heading'],
    h2: ['Section One', 'Section Two'],
  };

  it('returns 100 for a fully optimised page', () => {
    expect(calculateScore({ ...optimised, title: 'A Great Page Title Right Here!' }).score).toBe(100);
  });

  it('returns 0 when everything is missing', () => {
    expect(calculateScore({ title: '', metaDescription: '', h1: [], h2: [] }).score).toBe(0);
  });

  it('awards 10 for a title and 15 more when it is 30-60 chars', () => {
    expect(calculateScore({ title: 'Hi', metaDescription: '', h1: [], h2: [] }).score).toBe(10);
    expect(calculateScore({ title: 'A title that is exactly in range ok!', metaDescription: '', h1: [], h2: [] }).score).toBe(25);
  });

  it('gives the single-H1 points only for exactly one H1', () => {
    expect(calculateScore({ title: '', metaDescription: '', h1: ['A', 'B'], h2: [] }).score).toBe(15);
    expect(calculateScore({ title: '', metaDescription: '', h1: ['A'], h2: [] }).score).toBe(30);
  });

  it('has 7 breakdown items that sum to the score', () => {
    const { score, scoreBreakdown } = calculateScore(optimised);
    expect(scoreBreakdown).toHaveLength(7);
    expect(scoreBreakdown.reduce((sum, i) => sum + i.points, 0)).toBe(score);
    expect(scoreBreakdown.map((i) => i.label)).toContain('Meta description length (120–160 chars)');
  });
});
