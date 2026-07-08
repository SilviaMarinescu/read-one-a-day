/* ============================================
   Read One A Day — app.js
   ============================================ */

const HISTORY_KEY = 'readOneADay_history_v1';
const THEME_KEY = 'readOneADay_theme';
const SESSION_RANDOMIZE_KEY = 'readOneADay_randomizesLeft';

let BOOKS = [];
let OVERRIDES = {};       // { "2026-07-08": bookId }
let TEASER_OVERRIDES = {}; // { "2026-07-08": "curated quote text" }

let currentBook = null;
let currentPoolIndex = null; // index into weighted pool used for randomize continuity
let weightedPool = [];
let randomizesLeft = 3;

/* ---------------- Date helpers ---------------- */

// Always use the *local* date, never UTC — this bit Play One A Day before.
function localDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function prettyDate(dateStr) {
  // dateStr: YYYY-MM-DD (local, no timezone conversion)
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function tomorrowStr() {
  const t = new Date();
  t.setDate(t.getDate() + 1);
  return localDateStr(t);
}

// Edition number: day count since launch, using UTC-midnight day math on the
// *local* calendar dates so it can't drift with DST changes.
const LAUNCH_DATE = '2026-07-08';
function editionNumber(dateStr) {
  const [ly, lm, ld] = LAUNCH_DATE.split('-').map(Number);
  const [y, m, d] = dateStr.split('-').map(Number);
  const launch = Date.UTC(ly, lm - 1, ld);
  const today = Date.UTC(y, m - 1, d);
  return Math.max(1, Math.round((today - launch) / 86400000) + 1);
}

/* ---------------- Seeded RNG (mulberry32) ---------------- */

function hashStringToSeed(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822519);
    h = Math.imul(h ^ (h >>> 13), 3266489917);
    h = (h ^= h >>> 16) >>> 0;
    return h;
  };
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rngForSeed(seedStr) {
  const seedFn = hashStringToSeed(seedStr);
  return mulberry32(seedFn());
}

/* ---------------- Weighted pool ---------------- */
// Rating weighting mirrors Play One A Day's playlist weighting:
// 5-star reads are 3x as likely to come up, 4-star 2x, everything else 1x.

function buildWeightedPool(books) {
  const pool = [];
  for (const b of books) {
    let weight = 1;
    if (b.rating === 5) weight = 3;
    else if (b.rating === 4) weight = 2;
    for (let i = 0; i < weight; i++) pool.push(b);
  }
  return pool;
}

function pickForDate(dateStr) {
  if (OVERRIDES[dateStr]) {
    const forced = BOOKS.find(b => b.id === OVERRIDES[dateStr]);
    if (forced) return forced;
  }
  const rng = rngForSeed('read-one-a-day:' + dateStr);
  const idx = Math.floor(rng() * weightedPool.length);
  return weightedPool[idx];
}

function pickRandom() {
  const rng = Math.random;
  const idx = Math.floor(rng() * weightedPool.length);
  return weightedPool[idx];
}

/* ---------------- Book info (Netlify function — cover + metadata) ---------------- */
// Deliberately routed through our own function rather than calling
// covers.openlibrary.org / googleapis.com from the browser: those third-party
// calls were getting silently dropped by ad blockers and browser privacy
// shields, which is why covers weren't showing up. Same-origin calls don't
// have that problem.

async function fetchBookInfo(book) {
  try {
    const res = await fetch('/.netlify/functions/get-book-info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: book.title,
        author: book.author,
        isbn13: book.isbn13 || null,
        isbn: book.isbn || null,
      }),
    });
    if (!res.ok) throw new Error('book info function error');
    return await res.json();
  } catch (err) {
    console.warn('Book info error:', err);
    return null;
  }
}

/* ---------------- AI facts (Netlify function) ---------------- */

async function fetchAiFacts(book, googleInfo) {
  try {
    const res = await fetch('/.netlify/functions/get-book-facts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: book.title,
        author: book.author,
        originalPubYear: book.originalPubYear,
        description: googleInfo ? googleInfo.description : null,
      }),
    });
    if (!res.ok) throw new Error('facts function error');
    return await res.json();
  } catch (err) {
    console.warn('AI facts error:', err);
    return null;
  }
}

/* ---------------- Rendering ---------------- */

function setDateline(dateStr) {
  document.getElementById('editionLabel').textContent = `Entry No. ${editionNumber(dateStr)}`;
  document.getElementById('stampMount').textContent = prettyDate(dateStr).toUpperCase();
}

function ratingStars(rating) {
  if (!rating || rating === 0) return 'Unrated';
  return '★'.repeat(rating) + '☆'.repeat(5 - rating);
}

function goodreadsUrl(book) {
  return `https://www.goodreads.com/book/show/${book.id}`;
}

async function renderBook(book, dateStr) {
  currentBook = book;

  const loading = document.getElementById('loadingState');
  const content = document.getElementById('cardContent');
  loading.hidden = false;
  content.hidden = true;

  setDateline(dateStr);

  document.getElementById('catalogNumber').textContent = `REF. NO. ${book.id}`;
  document.getElementById('bookTitle').textContent = book.title;
  document.getElementById('bookAuthor').textContent = book.author;
  document.getElementById('metaDateRead').textContent = book.dateRead
    ? book.dateRead.replaceAll('/', '-')
    : 'Date not logged';
  document.getElementById('metaPublished').textContent = book.originalPubYear || book.yearPublished || 'Unknown';
  document.getElementById('metaPages').textContent = book.pages ? `${book.pages}` : 'Unknown';
  document.getElementById('metaRating').textContent = ratingStars(book.rating);

  document.getElementById('goodreadsBtn').href = goodreadsUrl(book);
  const glink = document.getElementById('googleBooksLink');
  glink.href = '#';
  glink.style.visibility = 'hidden';

  const cover = document.getElementById('coverImg');
  const fallback = document.getElementById('coverFallback');
  const caption = document.getElementById('coverCaption');
  cover.hidden = true;
  fallback.hidden = true;
  caption.hidden = true;
  cover.removeAttribute('src');

  document.getElementById('factsBody').innerHTML = '<p class="facts-loading">Consulting the reference desk&hellip;</p>';
  const teaserBody = document.getElementById('teaserBody');
  const teaserLabel = document.getElementById('teaserLabel');
  const teaserDisclaimer = document.getElementById('teaserDisclaimer');
  teaserBody.textContent = '…';

  resetReactionButtons(dateStr);

  loading.hidden = true;
  content.hidden = false;

  // Kick off async enrichment. One same-origin call resolves cover art
  // (Open Library, falling back to Google Books, resolved server-side) plus
  // description/page count/link metadata.
  const bookInfoPromise = fetchBookInfo(book);

  bookInfoPromise.then((bookInfo) => {
    if (bookInfo && bookInfo.cover) {
      cover.src = bookInfo.cover;
      cover.alt = `Cover of ${book.title}`;
      cover.hidden = false;
      fallback.hidden = true;
      caption.hidden = false;
      caption.textContent = `Cover art via ${bookInfo.coverSource || 'archive'}`;
    } else {
      cover.hidden = true;
      fallback.hidden = false;
      caption.hidden = true;
    }
  });

  const bookInfo = await bookInfoPromise;

  if (bookInfo && bookInfo.infoLink) {
    glink.href = bookInfo.infoLink;
    glink.style.visibility = 'visible';
  }
  if (bookInfo && bookInfo.pageCount && !book.pages) {
    document.getElementById('metaPages').textContent = `${bookInfo.pageCount}`;
  }

  // Curated teaser override takes priority over AI-generated teaser
  const curatedTeaser = TEASER_OVERRIDES[dateStr];

  const aiData = await fetchAiFacts(book, bookInfo);

  renderFacts(aiData);

  if (curatedTeaser) {
    teaserLabel.textContent = 'A line worth sitting with';
    teaserBody.textContent = curatedTeaser;
    teaserDisclaimer.textContent = "Silvia's own pick — a real line from the book.";
  } else if (aiData && aiData.teaser) {
    teaserLabel.textContent = 'The gist of it';
    teaserBody.textContent = aiData.teaser;
    teaserDisclaimer.textContent = "An AI-generated impression of the book's spirit — not a verbatim quote.";
  } else {
    teaserLabel.textContent = 'The gist of it';
    teaserBody.textContent = 'No teaser available for this one yet.';
    teaserDisclaimer.textContent = '';
  }
}

function renderFacts(aiData) {
  const body = document.getElementById('factsBody');
  if (!aiData || !aiData.facts || !aiData.facts.length) {
    body.innerHTML = '<p class="facts-loading">No facts could be loaded for this book right now.</p>';
    return;
  }
  const items = aiData.facts.map(f => `<li>${escapeHtml(f)}</li>`).join('');
  let wikiLink = '';
  if (aiData.authorWikipediaUrl) {
    wikiLink = `<li><a href="${escapeHtml(aiData.authorWikipediaUrl)}" target="_blank" rel="noopener">More about ${escapeHtml(currentBook.author)} on Wikipedia &rarr;</a></li>`;
  }
  body.innerHTML = `<ul>${items}${wikiLink}</ul>`;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/* ---------------- Reactions + history ---------------- */

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || {};
  } catch { return {}; }
}

function saveHistory(hist) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(hist));
}

function resetReactionButtons(dateStr) {
  const rememberBtn = document.getElementById('rememberBtn');
  const forgotBtn = document.getElementById('forgotBtn');
  const note = document.getElementById('reactionNote');
  rememberBtn.disabled = false;
  forgotBtn.disabled = false;
  note.hidden = true;

  const hist = loadHistory();
  const entry = hist[dateStr];
  if (entry && entry.reaction) {
    lockReaction(entry.reaction);
  }
}

function lockReaction(reaction) {
  const rememberBtn = document.getElementById('rememberBtn');
  const forgotBtn = document.getElementById('forgotBtn');
  const note = document.getElementById('reactionNote');
  rememberBtn.disabled = true;
  forgotBtn.disabled = true;
  note.hidden = false;
  note.textContent = reaction === 'remember'
    ? "Noted — filed under 'unforgettable.'"
    : "Noted — happens to the best of us.";
}

function recordReaction(reaction) {
  if (!currentBook) return;
  const dateStr = getActiveDateStr();
  const hist = loadHistory();
  hist[dateStr] = {
    bookId: currentBook.id,
    title: currentBook.title,
    author: currentBook.author,
    reaction,
    shownAt: new Date().toISOString(),
  };
  saveHistory(hist);
  lockReaction(reaction);
  if (reaction === 'remember') fireConfetti();
}

/* ---------------- Confetti ---------------- */

function fireConfetti() {
  const canvas = document.getElementById('confettiCanvas');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const ctx = canvas.getContext('2d');
  const colors = ['#A63D2F', '#3F5E4A', '#B08A3E', '#C9A876', '#23303F'];
  const pieces = Array.from({ length: 120 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.3,
    r: 4 + Math.random() * 5,
    color: colors[Math.floor(Math.random() * colors.length)],
    vy: 2 + Math.random() * 3,
    vx: -1.5 + Math.random() * 3,
    rot: Math.random() * 360,
    vrot: -6 + Math.random() * 12,
  }));

  let frame = 0;
  function tick() {
    frame++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let stillFalling = false;
    for (const p of pieces) {
      p.x += p.vx; p.y += p.vy; p.rot += p.vrot;
      if (p.y < canvas.height + 20) stillFalling = true;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.rot * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 0.6);
      ctx.restore();
    }
    if (stillFalling && frame < 240) {
      requestAnimationFrame(tick);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
  requestAnimationFrame(tick);
}

/* ---------------- History modal ---------------- */

function openHistoryModal() {
  const hist = loadHistory();
  const entries = Object.entries(hist).sort((a, b) => b[0].localeCompare(a[0]));

  const total = entries.length;
  const remembered = entries.filter(([, v]) => v.reaction === 'remember').length;
  const forgotten = entries.filter(([, v]) => v.reaction === 'forgot').length;

  document.getElementById('modalStats').innerHTML = `
    <span>${total} card${total === 1 ? '' : 's'} pulled</span>
    <span>${remembered} remembered</span>
    <span>${forgotten} forgotten</span>
  `;

  const list = document.getElementById('modalList');
  if (!entries.length) {
    list.innerHTML = '<p class="modal-empty">No cards pulled yet — check back after today\'s book.</p>';
  } else {
    list.innerHTML = entries.map(([date, v]) => `
      <div class="modal-entry">
        <div>
          <div class="entry-title">${escapeHtml(v.title)}</div>
          <div class="entry-author">${escapeHtml(v.author)}</div>
        </div>
        <div style="text-align:right;">
          <div class="entry-date">${date}</div>
          <div class="entry-reaction">${v.reaction === 'remember' ? '📖' : v.reaction === 'forgot' ? '🤷' : '—'}</div>
        </div>
      </div>
    `).join('');
  }

  document.getElementById('historyModal').hidden = false;
}

function closeHistoryModal() {
  document.getElementById('historyModal').hidden = true;
}

/* ---------------- Theme ---------------- */

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const preferDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = saved || (preferDark ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem(THEME_KEY, next);
}

/* ---------------- Randomize / Tomorrow ---------------- */

let activeDateStr = null;
let isPreviewingTomorrow = false;

function getActiveDateStr() {
  return activeDateStr;
}

function initSessionRandomizes() {
  const stored = sessionStorage.getItem(SESSION_RANDOMIZE_KEY);
  randomizesLeft = stored !== null ? parseInt(stored, 10) : 3;
  updateRandomizeButton();
}

function updateRandomizeButton() {
  document.getElementById('randomizeCount').textContent = `${randomizesLeft} left`;
  document.getElementById('randomizeBtn').disabled = randomizesLeft <= 0;
  document.getElementById('randomizeBtn').style.opacity = randomizesLeft <= 0 ? 0.5 : 1;
}

async function handleRandomize() {
  if (randomizesLeft <= 0) return;
  randomizesLeft--;
  sessionStorage.setItem(SESSION_RANDOMIZE_KEY, String(randomizesLeft));
  updateRandomizeButton();
  isPreviewingTomorrow = false;
  const pick = pickRandom();
  activeDateStr = localDateStr(); // randomize reactions still file under today
  await renderBook(pick, activeDateStr);
}

function handleTomorrow() {
  // Running gag carried over from Play One A Day: tomorrow's preview always rickrolls.
  window.open('https://www.youtube.com/watch?v=dQw4w9WgXcQ', '_blank', 'noopener');
}

/* ---------------- Browse / pick a specific book ---------------- */

function openBrowseModal() {
  document.getElementById('browseSearchInput').value = '';
  document.getElementById('browseResults').innerHTML = '<p class="modal-empty">Start typing a title or author.</p>';
  document.getElementById('browseModal').hidden = false;
  document.getElementById('browseSearchInput').focus();
}

function closeBrowseModal() {
  document.getElementById('browseModal').hidden = true;
}

function renderBrowseResults(query) {
  const results = document.getElementById('browseResults');
  const q = query.trim().toLowerCase();
  if (!q) {
    results.innerHTML = '<p class="modal-empty">Start typing a title or author.</p>';
    return;
  }
  const matches = BOOKS.filter(b =>
    b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q)
  ).slice(0, 30);

  if (!matches.length) {
    results.innerHTML = '<p class="modal-empty">No matches in the archive.</p>';
    return;
  }

  results.innerHTML = matches.map(b => `
    <button class="browse-entry" data-book-id="${escapeHtml(b.id)}">
      <span class="entry-title">${escapeHtml(b.title)}</span>
      <span class="entry-author">${escapeHtml(b.author)}</span>
    </button>
  `).join('');

  results.querySelectorAll('.browse-entry').forEach(btn => {
    btn.addEventListener('click', async () => {
      const book = BOOKS.find(b => b.id === btn.dataset.bookId);
      if (!book) return;
      closeBrowseModal();
      isPreviewingTomorrow = false;
      activeDateStr = localDateStr();
      await renderBook(book, activeDateStr);
    });
  });
}

/* ---------------- Init ---------------- */

async function init() {
  initTheme();

  try {
    const [booksRes, overridesRes, teasersRes] = await Promise.all([
      fetch('books.json'),
      fetch('overrides.json').catch(() => null),
      fetch('teaser-overrides.json').catch(() => null),
    ]);
    BOOKS = await booksRes.json();
    if (overridesRes && overridesRes.ok) OVERRIDES = await overridesRes.json();
    if (teasersRes && teasersRes.ok) TEASER_OVERRIDES = await teasersRes.json();
  } catch (err) {
    console.error('Failed to load book data', err);
    document.getElementById('loadingState').innerHTML = '<p>Could not load the library catalog. Please refresh.</p>';
    return;
  }

  weightedPool = buildWeightedPool(BOOKS);

  activeDateStr = localDateStr();
  const todaysBook = pickForDate(activeDateStr);
  await renderBook(todaysBook, activeDateStr);

  initSessionRandomizes();

  document.getElementById('rememberBtn').addEventListener('click', () => recordReaction('remember'));
  document.getElementById('forgotBtn').addEventListener('click', () => recordReaction('forgot'));
  document.getElementById('randomizeBtn').addEventListener('click', handleRandomize);
  document.getElementById('tomorrowBtn').addEventListener('click', handleTomorrow);
  document.getElementById('historyBtn').addEventListener('click', openHistoryModal);
  document.getElementById('closeHistoryBtn').addEventListener('click', closeHistoryModal);
  document.getElementById('historyModal').addEventListener('click', (e) => {
    if (e.target.id === 'historyModal') closeHistoryModal();
  });
  document.getElementById('clearHistoryBtn').addEventListener('click', () => {
    if (confirm('Clear all checkout history? This cannot be undone.')) {
      localStorage.removeItem(HISTORY_KEY);
      openHistoryModal();
    }
  });
  document.getElementById('themeToggle').addEventListener('click', toggleTheme);
  document.getElementById('browseBtn').addEventListener('click', openBrowseModal);
  document.getElementById('closeBrowseBtn').addEventListener('click', closeBrowseModal);
  document.getElementById('browseModal').addEventListener('click', (e) => {
    if (e.target.id === 'browseModal') closeBrowseModal();
  });
  document.getElementById('browseSearchInput').addEventListener('input', (e) => {
    renderBrowseResults(e.target.value);
  });
}

document.addEventListener('DOMContentLoaded', init);
