// Tells apart the artists in a song's artist tag, for the browser library.
// The same rules as the server's core/src/credits.rs, where they're explained:
// "feat.", ";", " / " and commas separate artists, except in names known to
// have a comma; "&", "+" and "x" only when one of the names is an artist you
// have on their own.

const ONE_ARTIST = new Set([
  'blood, sweat & tears', 'bob marley & the wailers', 'crosby, stills & nash', 'crosby, stills, nash & young',
  'dave dee, dozy, beaky, mick & tich', 'derek & the dominos', 'earth, wind & fire', 'emerson, lake & palmer',
  'florence + the machine', 'hootie & the blowfish', 'invisible, inc.', 'iron & wine', 'kc & the sunshine band',
  'lambert, hendricks & ross', 'medeski, martin & wood', 'mumford & sons', 'now, now', 'oh, sleeper',
  'peter, bjorn & john', 'peter, paul & mary', 'portugal, the man', 'simon & garfunkel', 'sly & the family stone',
  'the good, the bad & the queen', 'the mamas & the papas', 'tyler, the creator', 'up, bustle & out',
]);
const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|inc\.?|ltd\.?|llc)$/i;
const BACKING = /^(sons|friends|co\.?|company|orchestra|band|family|crew)$/i;
const BACKING_START = /^(the|his|her|their) /i;
const STRONG = / [([](?:feat\.?|ft\.?|featuring) | \(with | (?:feat\.?|ft\.?|featuring|vs\.?) |;| \/ /gi;

const isOne = (name: string) => ONE_ARTIST.has(name.toLowerCase().replace(/, (?:and|&) | and /g, ' & '));

/** Cuts and trims; null when a cut would leave an empty name. */
function cut(s: string, by: RegExp): string[] | null {
  const parts = s.split(by).map((x) => x.trim());
  return parts.every(Boolean) ? parts : null;
}

function strong(raw: string): string[] {
  const parts = cut(raw, STRONG);
  if (!parts || parts.length === 1) return [raw];
  // "(feat. B)": the bracket isn't part of B's name.
  const open = /[([](?=(?:feat|ft|with))/i.exec(raw)?.[0];
  if (!open) return parts;
  const close = open === '(' ? ')' : ']';
  return parts.map((p, i) => (i > 0 && p.endsWith(close) ? p.slice(0, -1).trim() || p : p));
}

function weak(name: string, known: Set<string>): string[] {
  const parts = cut(name, / [&+x×] /i);
  if (!parts || parts.length === 1 || isOne(name)) return [name];
  const has = (p: string) => known.has(p.toLowerCase());
  const ok = parts.some(has) && parts.slice(1).every((p) => has(p) || !(BACKING.test(p) || BACKING_START.test(p)));
  return ok ? parts : [name];
}

function commas(name: string, known: Set<string>): string[] {
  if (isOne(name)) return [name];
  const bits = name.split(/(?<!\d),|,(?!\d)/);
  if (bits.length === 1) return weak(name, known);
  const parts: string[] = [];
  for (let i = 0; i < bits.length; ) {
    let j = bits.length - 1;
    while (j > i && !isOne(bits.slice(i, j + 1).join(',').trim())) j--;
    while (j + 1 < bits.length && SUFFIX.test(bits[j + 1].trim())) j++;
    parts.push(bits.slice(i, j + 1).join(',').trim());
    i = j + 1;
  }
  if (parts.length === 1) return weak(name, known);
  if (!parts.every(Boolean)) return [name];
  // The end of a list: "A, B & C", "A, B and C", "A, B, and C".
  const last = parts.pop()!.replace(/^(?:&|and) /i, '').trim();
  const halves = isOne(last) ? null : cut(last, / (?:&|and) /i);
  const end = halves?.length === 2 && !BACKING.test(halves[1]) ? halves : [last];
  return [...parts.flatMap((p) => weak(p, known)), ...end];
}

/** The artists in an artist tag, in order, each once. */
export function splitCredit(raw: string, known: Set<string> = new Set()): string[] {
  if (isOne(raw)) return [raw];
  return [...new Set(strong(raw).flatMap((p) => commas(p, known)))];
}

/** Artists credited on their own somewhere (lower case), for splitCredit. */
export function knownArtists(credits: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const c of credits) for (const n of splitCredit(c)) out.add(n.toLowerCase());
  return out;
}
