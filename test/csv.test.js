import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardsToCsv, parseCardsCsv, parseCsv } from '../src/csv.js';

test('parses a simple headered CSV', () => {
  const cards = parseCardsCsv('front,back,notes,tags\nHola,Hello,,greeting\nAdiós,Goodbye,Informal,');
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[0], { front: 'Hola', back: 'Hello', notes: '', tags: 'greeting' });
  assert.equal(cards[1].front, 'Adiós');
});

test('supports question/answer headers and extra columns', () => {
  const cards = parseCardsCsv('question,answer,id\nWhat is ATP?,Energy currency,1');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].front, 'What is ATP?');
  assert.equal(cards[0].back, 'Energy currency');
});

test('handles quoted commas, escaped quotes and newlines', () => {
  const text = 'front,back\n"Which city, exactly?","Paris, ""the City of Light"""\n"Line one\nLine two",Answer';
  const cards = parseCardsCsv(text);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].front, 'Which city, exactly?');
  assert.equal(cards[0].back, 'Paris, "the City of Light"');
  assert.equal(cards[1].front, 'Line one\nLine two');
});

test('detects semicolon delimiters', () => {
  const cards = parseCardsCsv('front;back\nUno;One\nDos;Two');
  assert.equal(cards.length, 2);
  assert.equal(cards[1].back, 'Two');
});

test('treats headerless rows as front, back, notes, tags', () => {
  const cards = parseCardsCsv('A,B,note,tag\nC,D,,');
  assert.deepEqual(cards[0], { front: 'A', back: 'B', notes: 'note', tags: 'tag' });
  assert.equal(cards[1].front, 'C');
});

test('skips rows missing a front or back and strips a BOM', () => {
  const cards = parseCardsCsv('\uFEFFfront,back\nOnly front,\n,Only back\nOk,Fine');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].front, 'Ok');
});

test('parseCsv keeps empty rows out', () => {
  const rows = parseCsv('a,b\n\n c , d \n');
  assert.deepEqual(rows, [['a', 'b'], ['c', 'd']]);
});

test('export round-trips through the parser', () => {
  const original = [
    { front: 'Comma, inside', back: 'Quote " inside', notes: 'Line\nbreak', tags: 'a,b' },
    { front: 'Plain', back: 'Answer', notes: '', tags: '' },
  ];
  const csv = cardsToCsv(original);
  assert.match(csv, /^front,back,notes,tags\r\n/);
  const parsed = parseCardsCsv(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].front, 'Comma, inside');
  assert.equal(parsed[0].back, 'Quote " inside');
  assert.equal(parsed[0].notes, 'Line\nbreak');
  assert.equal(parsed[1].back, 'Answer');
});
