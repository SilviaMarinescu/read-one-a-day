// netlify/functions/get-book-facts.js
//
// Calls the Anthropic API directly (no caching layer — Netlify Blobs caching
// caused persistent issues on Play One A Day, so this mirrors that project's
// "direct call every time" approach).
//
// IMPORTANT (copyright): this function must never return verbatim quotes
// from the book. The "teaser" field is an AI-generated impression of the
// book's themes/spirit in Claude's own words, not a quotation. Any real
// quotes on the site come only from Silvia's own curated overrides file.

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  const { title, author, originalPubYear, description } = payload;
  if (!title || !author) {
    return { statusCode: 400, body: JSON.stringify({ error: 'title and author are required' }) };
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Server missing API key' }) };
  }

  const systemPrompt = `You are a knowledgeable, dry-witted reference librarian helping populate a "book of the day" card for a personal reading site.

Given a book's title, author, and (optionally) original publication year and a short description, respond with ONLY a JSON object (no markdown fences, no preamble) in this exact shape:

{
  "facts": ["fact 1", "fact 2", "fact 3"],
  "authorWikipediaUrl": "https://en.wikipedia.org/wiki/..." or null,
  "teaser": "one or two sentences"
}

Rules:
- "facts": 3 short, specific, interesting facts about the BOOK and/or its AUTHOR (mix of both is good). Each fact should be one sentence, plain language, no fluff. Prefer surprising or concrete details (context of writing, reception, adaptations, author's life) over generic praise. If you are not confident about a specific fact, prefer a more general but still true statement over risking a fabrication.
- "authorWikipediaUrl": your best guess at the author's real Wikipedia URL in the form https://en.wikipedia.org/wiki/Author_Name. If you are not reasonably confident such a page exists, return null.
- "teaser": a SHORT, evocative one-to-two sentence original description of the book's central theme or mood, written in your own words. This is explicitly NOT a quotation from the book — never output text as if it were lifted from the book itself, and never wrap it in quotation marks as if attributing it to the author. Think "back-of-a-library-card blurb," not "pulled quote."
- Keep the tone warm, literate, a little dry — like a well-read friend, not a marketing blurb.
- Return ONLY the JSON object, nothing else.`;

  const userPrompt = `Title: ${title}
Author: ${author}
${originalPubYear ? `Original publication year: ${originalPubYear}` : ''}
${description ? `Description (from Google Books, may be truncated): ${description.slice(0, 600)}` : ''}`;

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-5',
        max_tokens: 600,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error('Anthropic API error:', errText);
      return { statusCode: 502, body: JSON.stringify({ error: 'Upstream API error' }) };
    }

    const data = await response.json();
    const textBlock = (data.content || []).find(b => b.type === 'text');
    if (!textBlock) {
      return { statusCode: 502, body: JSON.stringify({ error: 'No text in response' }) };
    }

    let cleaned = textBlock.text.trim();
    cleaned = cleaned.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/```\s*$/, '');

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e) {
      console.error('Failed to parse model JSON:', cleaned);
      return { statusCode: 502, body: JSON.stringify({ error: 'Malformed model output' }) };
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed),
    };
  } catch (err) {
    console.error('get-book-facts error:', err);
    return { statusCode: 500, body: JSON.stringify({ error: 'Internal error' }) };
  }
};
