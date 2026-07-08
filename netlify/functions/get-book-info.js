// netlify/functions/get-book-info.js
//
// Resolves cover art + metadata server-side and returns it as a single JSON
// payload (cover embedded as a base64 data URI). This exists because
// client-side <img>/fetch calls to covers.openlibrary.org and googleapis.com
// were getting silently dropped by ad blockers / browser privacy shields in
// testing — moving the lookup here makes the client only ever talk to its
// own origin, which nothing blocks.

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  const { title, author, isbn13, isbn } = payload;
  const isbnVal = isbn13 || isbn || null;

  async function fetchImageAsDataUri(url) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'ReadOneADay/1.0 (personal site)' } });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      // Open Library's "no cover" placeholder is tiny; guard against it.
      if (buf.length < 400) return null;
      return `data:${contentType};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  let cover = null;
  let coverSource = null;
  let meta = { description: null, pageCount: null, publishedDate: null, infoLink: null };

  // 1. Try Open Library cover by ISBN (fast, no quota).
  if (isbnVal) {
    cover = await fetchImageAsDataUri(`https://covers.openlibrary.org/b/isbn/${isbnVal}-L.jpg?default=false`);
    if (cover) coverSource = 'Open Library';
  }

  // 2. Google Books — always fetched for metadata, and used as cover fallback.
  try {
    const q = isbnVal
      ? `isbn:${isbnVal}`
      : `intitle:${encodeURIComponent(title || '')}+inauthor:${encodeURIComponent(author || '')}`;
    const gRes = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=1`);
    if (gRes.ok) {
      const data = await gRes.json();
      const item = data.items && data.items[0];
      if (item) {
        const info = item.volumeInfo || {};
        meta = {
          description: info.description || null,
          pageCount: info.pageCount || null,
          publishedDate: info.publishedDate || null,
          infoLink: info.infoLink || item.selfLink || null,
        };
        if (!cover) {
          const thumb = info.imageLinks && (info.imageLinks.thumbnail || info.imageLinks.smallThumbnail);
          if (thumb) {
            cover = await fetchImageAsDataUri(thumb.replace('http://', 'https://'));
            if (cover) coverSource = 'Google Books';
          }
        }
      }
    }
  } catch (err) {
    console.warn('Google Books metadata fetch failed:', err);
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cover, coverSource, ...meta }),
  };
};
