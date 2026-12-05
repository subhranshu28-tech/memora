/**
 * CSV import/export for flashcard decks.
 * Handles quoted fields, escaped quotes, embedded newlines, BOM and
 * comma / semicolon / tab delimiters.
 */

const HEADER_ALIASES = {
  front: 'front',
  question: 'front',
  term: 'front',
  word: 'front',
  back: 'back',
  answer: 'back',
  definition: 'back',
  translation: 'back',
  notes: 'notes',
  note: 'notes',
  hint: 'notes',
  tags: 'tags',
  tag: 'tags',
  deck: 'tags',
};

function countDelimiter(line, delimiter) {
  let count = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') i += 1;
      else quoted = !quoted;
    } else if (!quoted && char === delimiter) {
      count += 1;
    }
  }
  return count;
}

function detectDelimiter(text) {
  const sample = text.split(/\r?\n/).slice(0, 5).join('\n');
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestScore = -1;
  for (const delimiter of candidates) {
    const score = countDelimiter(sample, delimiter);
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

/** Parse CSV text into an array of string arrays (RFC 4180-ish). */
export function parseCsv(text, delimiter) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const sep = delimiter ?? detectDelimiter(source);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];

    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === sep) {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char === '\r') {
      // Ignore CR; CRLF is handled by the following LF.
      if (source[i + 1] !== '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      }
    } else {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows
    .map((cells) => cells.map((cell) => cell.trim()))
    .filter((cells) => cells.some((cell) => cell.length > 0));
}

/**
 * Parse import text into card drafts.
 * The first row may be a header using common aliases; otherwise every row
 * is treated as `front, back, notes, tags`.
 */
export function parseCardsCsv(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];

  const header = rows[0].map((cell) => cell.toLowerCase());
  const mapped = header.map((cell) => HEADER_ALIASES[cell] ?? null);
  const hasHeader = mapped.includes('front') && mapped.includes('back');

  const columns = hasHeader
    ? mapped
    : ['front', 'back', 'notes', 'tags'];
  const dataRows = hasHeader ? rows.slice(1) : rows;

  const cards = [];
  for (const cells of dataRows) {
    const draft = { front: '', back: '', notes: '', tags: '' };
    cells.forEach((value, index) => {
      const key = columns[index];
      if (key) draft[key] = value;
    });
    if (draft.front && draft.back) {
      cards.push(draft);
    }
  }
  return cards;
}

function escapeCell(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

/** Serialize cards to CSV with a front,back,notes,tags header. */
export function cardsToCsv(cards) {
  const lines = ['front,back,notes,tags'];
  for (const card of cards) {
    lines.push([card.front, card.back, card.notes, card.tags].map(escapeCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
