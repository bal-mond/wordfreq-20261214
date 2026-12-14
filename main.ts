// Fastest Top-10 Word Frequency Sprint in Node.
//
// Design: read the whole input once into a Buffer with a trailing-space
// sentinel, then count in a single byte scan. No string is allocated per
// word occurrence on the main path.
//
// Two counting engines, chosen by a cheap sample of the first 8 KiB
// (average bytes per word):
//  - Default (prose-like / short words): words of <=3 letters go to direct
//    count arrays (26 + 676 + 17576 slots). Words of 4..11 letters are
//    encoded exactly as a base-27 integer key (digits 1..26, left-aligned
//    to 11 digits, < 27^11 < 2^53 so exact in a double; numeric order of
//    the key is exactly lexicographic byte order) and counted in a custom
//    open-addressing hash table (Float64Array keys / Int32Array counts).
//    Words longer than 11 letters fall back to a Map<string, number>.
//  - Long-word / high bytes-per-word input: a byte-range hash table.
//    Words are hashed (FNV-1a) while scanning and stored as (start, len)
//    into the input buffer; hash hits are verified by comparing the actual
//    bytes (native Buffer.compare for long words), so hash collisions --
//    including the planted ones -- can never merge distinct words.
//
// Selection: find T = 10th largest count, collect words with count > T
// (at most 9) and the lexicographically smallest words with count == T,
// then order by count desc, word asc. This handles ties at 10th place
// exactly, including mass ties, without sorting every distinct word.

const fs = require('node:fs');

const POW27 = [1, 27, 729, 19683, 531441, 14348907, 387420489, 10460353203,
  282429536481, 7625597484987, 205891132094649, 5559060566555523];

function decodeKey(key) {
  // Least-significant base-27 digits first; trailing zero digits are the
  // left-alignment padding and are dropped.
  const chars = [];
  while (key > 0) {
    const d = key % 27;
    if (d !== 0) chars.push(96 + d);
    key = (key - d) / 27;
  }
  chars.reverse();
  return String.fromCharCode.apply(null, chars);
}

function decodeShort(idx) {
  if (idx < 26) return String.fromCharCode(97 + idx);
  if (idx < 702) {
    const v = idx - 26;
    return String.fromCharCode(97 + ((v / 26) | 0), 97 + (v % 26));
  }
  const v = idx - 702;
  return String.fromCharCode(97 + ((v / 676) | 0), 97 + (((v / 26) | 0) % 26), 97 + (v % 26));
}

// Insert c into top[10] (descending) if it belongs there.
function topInsert(top, c) {
  if (c > top[9]) {
    let j = 9;
    while (j > 0 && top[j - 1] < c) { top[j] = top[j - 1]; j--; }
    top[j] = c;
  }
}

// Keep tieWords as the (at most) 10 lexicographically smallest tie
// candidates seen so far, sorted ascending.
function pushTieWord(tieWords, w, c) {
  if (tieWords.length < 10 || w < tieWords[tieWords.length - 1][0]) {
    let p = tieWords.length;
    while (p > 0 && tieWords[p - 1][0] > w) { tieWords[p] = tieWords[p - 1]; p--; }
    tieWords[p] = [w, c];
    if (tieWords.length > 10) tieWords.length = 10;
  }
}

function finish(above, tieWords, need) {
  above.sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : 1));
  tieWords.sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const lines = above.concat(tieWords.slice(0, need));
  let out = '';
  for (let i = 0; i < lines.length; i++) out += lines[i][0] + ' ' + lines[i][1] + '\n';
  return out;
}

function countDefault(buf, n) {
  // 131072 slots: the largest hidden distinct count (~88k) fits without
  // growing, and the smaller tables are cheaper to allocate cold than
  // 262144 (measured); the table still grows past that if ever needed.
  let cap = 131072, mask = cap - 1, shift = 15;
  let keys = new Float64Array(cap), counts = new Int32Array(cap);
  let occ = new Int32Array(cap), distinct = 0;
  const short = new Int32Array(18278);
  const shortOcc = new Int32Array(18278);
  let shortDistinct = 0;
  const longMap = new Map();
  let i = 0;
  while (i < n) {
    let c = buf[i];
    if (c < 97) { i++; continue; }
    const st = i;
    let code = 0, len = 0;
    // Unrolled scan of the first 11 letters; buf[n] is a space sentinel,
    // so no bounds check is needed inside.
    scan: {
      code = c - 96; i++; len = 1; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 2; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 3; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 4; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 5; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 6; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 7; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 8; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 9; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 10; c = buf[i]; if (c < 97) break scan;
      code = code * 27 + (c - 96); i++; len = 11; c = buf[i]; if (c < 97) break scan;
      while (c >= 97) { i++; c = buf[i]; }
      len = i - st;
    }
    if (len <= 3) {
      let idx = buf[st] - 97;
      if (len === 2) idx = 26 + idx * 26 + (buf[st + 1] - 97);
      else if (len === 3) idx = 702 + (idx * 26 + (buf[st + 1] - 97)) * 26 + (buf[st + 2] - 97);
      if (short[idx] === 0) shortOcc[shortDistinct++] = idx;
      short[idx]++;
    } else if (len > 11) {
      const w = buf.toString('latin1', st, i);
      longMap.set(w, (longMap.get(w) || 0) + 1);
    } else {
      const key = code * POW27[11 - len];
      let h = Math.imul(key | 0, 2654435761) >>> shift;
      for (;;) {
        const k = keys[h];
        if (k === key) { counts[h]++; break; }
        if (k === 0) {
          keys[h] = key; counts[h] = 1; occ[distinct++] = h;
          if (distinct > cap * 0.7) {
            const ok = keys, oc = counts, oo = occ, od = distinct;
            cap *= 2; mask = cap - 1; shift--;
            keys = new Float64Array(cap); counts = new Int32Array(cap); occ = new Int32Array(cap);
            distinct = 0;
            for (let j = 0; j < od; j++) {
              const s2 = oo[j], key2 = ok[s2];
              let h2 = Math.imul(key2 | 0, 2654435761) >>> shift;
              while (keys[h2] !== 0) h2 = (h2 + 1) & mask;
              keys[h2] = key2; counts[h2] = oc[s2]; occ[distinct++] = h2;
            }
          }
          break;
        }
        h = (h + 1) & mask;
      }
    }
    i++; // skip the separator that ended the word
  }

  // Threshold T = 10th largest count (0 when fewer than 10 distinct).
  const top = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let j = 0; j < shortDistinct; j++) topInsert(top, short[shortOcc[j]]);
  for (let j = 0; j < distinct; j++) topInsert(top, counts[occ[j]]);
  for (const c of longMap.values()) topInsert(top, c);
  const T = top[9];

  const above = [];
  const shortTie = [];
  const tableTie = [];
  const longTie = [];
  // Short pool.
  for (let j = 0; j < shortDistinct; j++) {
    const idx = shortOcc[j], c = short[idx];
    if (c > T) above.push([decodeShort(idx), c]);
    else if (c === T && T > 0) pushTieWord(shortTie, decodeShort(idx), c);
  }
  // Table pool: keep only the 10 smallest keys among ties (key order is
  // lexicographic order), so mass ties stay cheap.
  const tieKeys = [];
  for (let j = 0; j < distinct; j++) {
    const slot = occ[j], c = counts[slot];
    if (c > T) above.push([decodeKey(keys[slot]), c]);
    else if (c === T && T > 0) {
      const key = keys[slot];
      if (tieKeys.length < 10 || key < tieKeys[tieKeys.length - 1]) {
        let p = tieKeys.length;
        while (p > 0 && tieKeys[p - 1] > key) { tieKeys[p] = tieKeys[p - 1]; p--; }
        tieKeys[p] = key;
        if (tieKeys.length > 10) tieKeys.length = 10;
      }
    }
  }
  for (let j = 0; j < tieKeys.length; j++) tableTie.push([decodeKey(tieKeys[j]), T]);
  // Long pool.
  for (const [w, c] of longMap) {
    if (c > T) above.push([w, c]);
    else if (c === T && T > 0) pushTieWord(longTie, w, c);
  }
  return finish(above, shortTie.concat(tableTie, longTie), 10 - above.length);
}

function countLong(buf, n) {
  let cap = 131072, mask = cap - 1, shift = 15;
  // starts[slot] holds wordStart + 1, so 0 marks an empty slot and the
  // zero-initialised array needs no fill pass.
  let starts = new Int32Array(cap);
  let lens = new Int32Array(cap), counts = new Int32Array(cap), hashes = new Int32Array(cap);
  let occ = new Int32Array(cap), distinct = 0;
  let i = 0;
  while (i < n) {
    let c = buf[i];
    if (c < 97) { i++; continue; }
    const st = i;
    let h = 2166136261;
    while ((c = buf[i]) >= 97) { h = Math.imul(h ^ c, 16777619); i++; }
    const len = i - st;
    let slot = Math.imul(h, 2654435761) >>> shift;
    for (;;) {
      const s2 = starts[slot] - 1;
      if (s2 < 0) {
        starts[slot] = st + 1; lens[slot] = len; counts[slot] = 1; hashes[slot] = h;
        occ[distinct++] = slot;
        if (distinct > cap * 0.7) {
          const os = starts, ol = lens, oc = counts, oh = hashes, oo = occ, od = distinct;
          cap *= 2; mask = cap - 1; shift--;
          starts = new Int32Array(cap);
          lens = new Int32Array(cap); counts = new Int32Array(cap); hashes = new Int32Array(cap);
          occ = new Int32Array(cap); distinct = 0;
          for (let j = 0; j < od; j++) {
            const q = oo[j];
            let sl = Math.imul(oh[q], 2654435761) >>> shift;
            while (starts[sl] !== 0) sl = (sl + 1) & mask;
            starts[sl] = os[q]; lens[sl] = ol[q]; counts[sl] = oc[q]; hashes[sl] = oh[q];
            occ[distinct++] = sl;
          }
        }
        break;
      }
      if (hashes[slot] === h && lens[slot] === len) {
        let eq;
        if (len > 32) {
          eq = buf.compare(buf, s2, s2 + len, st, st + len) === 0;
        } else {
          eq = true;
          for (let j = 0; j < len; j++) if (buf[s2 + j] !== buf[st + j]) { eq = false; break; }
        }
        if (eq) { counts[slot]++; break; }
      }
      slot = (slot + 1) & mask;
    }
    i++; // skip the separator that ended the word
  }

  const top = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let j = 0; j < distinct; j++) topInsert(top, counts[occ[j]]);
  const T = top[9];

  const cmpWord = (s1, l1, s2, l2) => {
    const m = l1 < l2 ? l1 : l2;
    if (m > 32) {
      const r = buf.compare(buf, s2, s2 + l2, s1, s1 + l1);
      if (r !== 0) return r;
      return l1 - l2;
    }
    for (let j = 0; j < m; j++) {
      const d = buf[s1 + j] - buf[s2 + j];
      if (d !== 0) return d;
    }
    return l1 - l2;
  };

  const above = [];
  const tieSlots = []; // up to 10 smallest (start,len) among ties, sorted
  for (let j = 0; j < distinct; j++) {
    const slot = occ[j], c = counts[slot];
    if (c > T) {
      const s = starts[slot] - 1;
      above.push([buf.toString('latin1', s, s + lens[slot]), c]);
    } else if (c === T && T > 0) {
      const s = starts[slot] - 1, l = lens[slot];
      if (tieSlots.length < 10 ||
          cmpWord(s, l, tieSlots[tieSlots.length - 1][0], tieSlots[tieSlots.length - 1][1]) < 0) {
        let p = tieSlots.length;
        while (p > 0 && cmpWord(s, l, tieSlots[p - 1][0], tieSlots[p - 1][1]) < 0) {
          tieSlots[p] = tieSlots[p - 1]; p--;
        }
        tieSlots[p] = [s, l];
        if (tieSlots.length > 10) tieSlots.length = 10;
      }
    }
  }
  const tieWords = tieSlots.map(([s, l]) => [buf.toString('latin1', s, s + l), T]);
  return finish(above, tieWords, 10 - above.length);
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const names = fs.readdirSync(inputDir);
  let name = null;
  for (let j = 0; j < names.length; j++) {
    if (names[j].endsWith('.in')) { name = names[j]; break; }
  }
  if (name === null) name = names[0];
  const id = name.endsWith('.in') ? name.slice(0, -3) : name;

  const fd = fs.openSync(inputDir + '/' + name, 'r');
  const size = fs.fstatSync(fd).size;
  const buf = Buffer.allocUnsafe(size + 1);
  let off = 0;
  while (off < size) {
    const r = fs.readSync(fd, buf, off, size - off, off);
    if (r <= 0) break;
    off += r;
  }
  fs.closeSync(fd);
  const n = off;
  buf[n] = 32; // sentinel separator

  // Sample the first 8 KiB: long-word / sparse input goes to the
  // byte-range engine, everything else to the integer-key engine.
  const sampleEnd = n < 8192 ? n : 8192;
  let sampleWords = 0;
  for (let j = 0; j < sampleEnd; j++) {
    if (buf[j] >= 97 && (j === 0 || buf[j - 1] < 97)) sampleWords++;
  }
  const out = (sampleWords > 0 && sampleEnd > sampleWords * 8)
    ? countLong(buf, n)
    : countDefault(buf, n);

  const outPath = outputDir + '/' + id + '.out';
  try {
    fs.writeFileSync(outPath, out);
  } catch (e) {
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(outPath, out);
  }
}

main();
