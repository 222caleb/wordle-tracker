const SUPABASE_URL = "https://shwwzovanprmfesgaerr.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNod3d6b3ZhbnBybWZlc2dhZXJyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwNjcwNDEsImV4cCI6MjA5MDY0MzA0MX0.Q3I-EkjE9B6gpikVnhNEyhdkxbjtYCIe7iFreueAV6o";

window.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let allScores = [];
let scoresChannel = null;
let isAdmin = false;
let historyFilter = 'ALL';

// ---------------------------------------------------------------------------
// SEASONS
// A season is an inclusive range of calendar months that may cross a new year.
// Months are compared as absolute keys (year*12 + month) so Dec→Jan is just +1.
// ---------------------------------------------------------------------------
const SEASONS = [
  { id: 1, name: 'SEASON 1', start: { year: 2026, month: 3  }, end: { year: 2026, month: 10 } }, // Apr–Nov 2026
  { id: 2, name: 'SEASON 2', start: { year: 2026, month: 11 }, end: { year: 2027, month: 4  } }, // Dec 2026–May 2027
];

function monthKey(year, month) { return year * 12 + month; }
function keyToYM(key) { return { year: Math.floor(key / 12), month: key % 12 }; }
function todayKey() { const n = new Date(); return monthKey(n.getFullYear(), n.getMonth()); }

function seasonStartKey(s) { return monthKey(s.start.year, s.start.month); }
function seasonEndKey(s)   { return monthKey(s.end.year,   s.end.month);   }

// Every month in a season, oldest first.
function seasonMonthKeys(s) {
  const out = [];
  for (let k = seasonStartKey(s); k <= seasonEndKey(s); k++) out.push(k);
  return out;
}

// A month only counts toward season points once it is fully in the past.
// This is what lets the FINAL month of a season award its point.
function isMonthComplete(key) { return key < todayKey(); }

function seasonForKey(key) {
  return SEASONS.find(s => key >= seasonStartKey(s) && key <= seasonEndKey(s)) || null;
}

function activeSeason() {
  return seasonForKey(todayKey()) || SEASONS[SEASONS.length - 1];
}

function getSeason(id) { return SEASONS.find(s => s.id === id) || activeSeason(); }

function seasonLabel(s) {
  const a = MONTHS[s.start.month], b = MONTHS[s.end.month];
  return s.start.year === s.end.year
    ? `${a}–${b} ${s.start.year}`
    : `${a} ${s.start.year}–${b} ${s.end.year}`;
}

// Scores belonging to a season.
function seasonScores(s, data) {
  const lo = seasonStartKey(s), hi = seasonEndKey(s);
  return data.filter(e => {
    const k = monthKey(e.year, e.month);
    return k >= lo && k <= hi;
  });
}

// ---------------------------------------------------------------------------
// PUZZLE DATES
// Wordle #0 = 2021-06-19, verified against this league's own data
// (#1930 = Oct 1 2026, #1961 = Nov 1 2026, #1997 = Dec 7 2026).
// ---------------------------------------------------------------------------
const WORDLE_EPOCH = Date.UTC(2021, 5, 19);

function puzzleDate(n) { return new Date(WORDLE_EPOCH + Number(n) * 86400000); }

function puzzleDateLabel(n) {
  const d = puzzleDate(n);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

// Today's puzzle number, derived from the local calendar date.
function todaysPuzzleNum() {
  const n = new Date();
  return Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - WORDLE_EPOCH) / 86400000);
}

// --- View state -------------------------------------------------------------
let currentSeasonId = activeSeason().id;
// Which month the leaderboard is showing, as an absolute key.
let currentMonthKey = (() => {
  const s = activeSeason();
  return Math.min(Math.max(todayKey(), seasonStartKey(s)), seasonEndKey(s));
})();

const PLAYERS = ['Jeff','Tristan','Nana','Daniel','Caleb'];

const PLAYER_COLORS = {
  Jeff:    '#e67e22',
  Tristan: '#9b59b6',
  Nana:    '#e74c3c',
  Daniel:  '#3498db',
  Caleb:   '#1abc9c',
};
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const FULL_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

// Hardcoded
const FAIL_GIFS = [
  'https://media3.giphy.com/media/v1.Y2lkPTc5MGI3NjExZWg2YTk3amgyMWVjbzdsb3ViZzB4eDE5dXQ2ajNpMnh1aDloYWQ0byZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/4bDXKRN2arfPy/giphy.gif',
  'https://media1.giphy.com/media/v1.Y2lkPTc5MGI3NjExNzFzZnJ1OGd3N2Rvd3VncjluMnJ4c3d1MXN1NDBjd2E3eWowZmI2eCZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/aRr0zGv8fp1Tuw9Ggr/giphy.gif',
  'https://media3.giphy.com/media/v1.Y2lkPTc5MGI3NjExNHQydDhmcTRhMHlhemcxdmsxY2k2NGY5MnZuaXp4Y3loazE0ejR3NSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/147x2yqFabHNok/giphy.gif',
  'https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExOG5qbXJha3NrM3Y3ZHY0Y2I2eDNhZGQ2YnhpbnpyZm9mdGN2MjM1dCZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/3SW86aYUvfqcaZ8G8P/giphy.gif',
];

const CLOSE_CALL_GIFS = [
  'https://media0.giphy.com/media/v1.Y2lkPTc5MGI3NjExeXdna2Z2bHVqazgxY3hmeWF0NzZndDdtaG01b2kzdGpjOWgzZnNydiZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/T8wFJIdigCEzvpjzJx/giphy.gif',
  'https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExNmxsMzZuajJkZTd2ZWV1ZXU0eTgxcmFtN3ZvMmplYzRteW5wbmo2YyZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/sagZGSVOFwywexuZMm/giphy.gif',
  'https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExdGdma2pqZW1wdWl6dmhvbm51M25kMmNhbHUxa3U0djg0cGtqNWVtbSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/bxOtA69x3IB20/giphy.gif',
];

function getFailGif() {
  return FAIL_GIFS[Math.floor(Math.random() * FAIL_GIFS.length)];
}

function getCloseCallGif() {
  return CLOSE_CALL_GIFS[Math.floor(Math.random() * CLOSE_CALL_GIFS.length)];
}

function getReaction(score) {
  if (score === 1 || score === 2) {
    return { text: 'KABLOOIE!!', cls: 'reaction-kablooie' };
  }
  if (score === 3) {
    return { text: '💥', cls: 'reaction-boom' };
  }
  if (score === 5 || score === '5') {
    return { gif: getCloseCallGif(), cls: 'reaction-close' };
  }
  if (score === 'X' || score === 6 || score === '6') {
    return { gif: getFailGif(), cls: 'reaction-rip' };
  }
  return null;
}
