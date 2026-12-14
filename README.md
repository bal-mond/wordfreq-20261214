# Fastest Top-10 Word Frequency Sprint in Node

[![make.fun](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/c/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/bal-mond/wordfreq-20261214/rank.svg)](https://make.fun/c/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/bal-mond/wordfreq-20261214/reward.svg)](https://make.fun/c/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard)

Entry for the make.fun bounty "Fastest Top-10 Word Frequency Sprint in Node":
read the text in `/input/<id>.in`, write the ten most frequent words with
their counts to `/output/<id>.out` (count descending, ties in ascending
lexicographic byte order), as fast as possible.

## How it works

`main.ts` (plain JavaScript, Node standard library only) reads the whole
input once into a `Buffer` with a trailing-space sentinel, then counts in a
single byte scan. No string is allocated per word occurrence on the main
path, and there is no `split`/regex.

Two counting engines are chosen by sampling the first 8 KiB (average bytes
per word):

- **Default (prose-like / short words).** Words of up to 3 letters go to
  direct count arrays (26 + 676 + 17,576 slots). Words of 4–11 letters are
  encoded exactly as a base-27 integer key (digits 1–26, left-aligned to
  11 digits; the key is below 27^11 < 2^53, so it is exact in a double,
  and numeric key order is exactly lexicographic byte order). Keys are
  counted in a custom open-addressing hash table (`Float64Array` keys,
  `Int32Array` counts, linear probing, grows at 70% load). The first
  11 letters are scanned with an unrolled loop. Words longer than
  11 letters fall back to a `Map`.
- **Long-word input.** A byte-range hash table: each word is FNV-1a hashed
  while scanning and stored as a `(start, length)` range into the input
  buffer. Hash hits are verified by comparing the actual bytes (native
  `Buffer.compare` for long words), so hash collisions can never merge
  distinct words.

Selection finds `T`, the 10th largest count, collects the words with
count above `T` (at most nine) plus the lexicographically smallest words
tied at `T` (kept as a bounded smallest-10 set per pool, so mass ties at
10th place stay cheap and exact), and emits them ordered by count
descending, then word ascending. Fewer than ten distinct words are all
emitted; empty input produces empty output.

Input/output directories come from `MAKEFUN_INPUT_DIR` /
`MAKEFUN_OUTPUT_DIR` when set, falling back to `/input` and `/output`.
