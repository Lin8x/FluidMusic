// From the model's many classes to the nine kinds of instrument the visuals
// draw, and which of them are playing now. Same as the Android app's
// data/Instruments.kt.
import { FIRST_CLASS } from './model';

export const FAMILIES = ['drums', 'bass', 'guitar', 'keys', 'synth', 'strings', 'winds', 'bells', 'voice'] as const;
export type Family = (typeof FAMILIES)[number];
/** How present each kind is, 0..1. */
export type Mix = Record<Family, number>;

/**
 * The AudioSet classes that point to each kind, with how sure the model
 * usually is of them in music (log-odds, the upper quarter over 60 songs).
 * In a full mix every class scores low, so each is judged against its own usual.
 */
const EVIDENCE: Record<Family, [cls: number, usual: number][]> = {
  // Percussion, drum kit, drum machine, drum, bass drum, snare, hi-hat.
  drums: [[156, -4.7], [157, -5.5], [158, -6.7], [159, -5.6], [163, -6.4], [160, -6.8], [167, -7.7]],
  // Bass guitar, double bass.
  bass: [[137, -6.1], [189, -7.8]],
  // Plucked strings, guitars, strumming, banjo, mandolin, ukulele; rock, metal and punk.
  guitar: [[134, -4.9], [135, -5], [136, -6.1], [138, -6.1], [139, -7], [141, -5.9], [142, -9.4], [144, -8.1], [146, -6.7], [214, -5.4], [215, -6.7], [216, -6.4]],
  // Keyboard, piano, electric piano, organ.
  keys: [[147, -5], [148, -5.7], [149, -6], [150, -7.2]],
  // Synthesizer, sampler; electronic, techno, house and dance music.
  synth: [[153, -5.3], [154, -5.5], [234, -5], [236, -6], [235, -6.1], [240, -6.3], [267, -5.8]],
  // Bowed strings, violin, cello, orchestra, string section.
  strings: [[184, -6.1], [186, -6.4], [188, -7.8], [179, -6.2], [185, -10.1]],
  // Brass, trumpet, woodwind, flute, saxophone, clarinet, harmonica, accordion.
  winds: [[180, -7], [182, -7.7], [190, -6.1], [191, -6.9], [192, -7], [193, -8.5], [203, -7.7], [204, -7.8]],
  // Mallets, xylophone, glockenspiel, vibraphone, bell, chime.
  bells: [[174, -6.4], [175, -6.7], [176, -6.6], [177, -8.5], [195, -5.3], [200, -7.9]],
  // Singing, choir, rapping, vocal music.
  voice: [[24, -4.6], [25, -7.3], [31, -6.6], [250, -8.8]],
};

/** How many kinds are drawn at once; more than this turns to noise. */
export const MOST = 4;

const mixOf = (f: (k: Family) => number): Mix => Object.fromEntries(FAMILIES.map((k) => [k, f(k)])) as Mix;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** Adds up listens (one a second or so) into which instruments are playing. */
export class Ear {
  private avg = new Float64Array(0);
  private heard = 0;

  /** Takes the model's answer for one moment. Later moments slowly replace earlier ones. */
  add(scores: ArrayLike<number>): void {
    if (this.avg.length !== scores.length) this.avg = new Float64Array(scores.length);
    const k = 1 / Math.min(++this.heard, 6);
    for (let i = 0; i < scores.length; i++) {
      const s = Math.min(1 - 1e-6, Math.max(1e-6, scores[i]));
      this.avg[i] += (Math.log(s / (1 - s)) - this.avg[i]) * k;
    }
  }

  /** What's playing, or null before two listens (one can catch a pause or an odd moment). */
  mix(): Mix | null {
    if (this.heard < 2) return null;
    const score = mixOf((k) => {
      const [a, b] = EVIDENCE[k].map(([c, usual]) => this.avg[c - FIRST_CLASS] - usual).sort((x, y) => y - x);
      return (a + b) / 2;
    });
    const order = [...FAMILIES].sort((a, b) => score[b] - score[a]);
    const top = score[order[0]];
    return mixOf((k) => {
      const at = order.indexOf(k);
      if (at >= MOST) return 0;
      // Present when it stands out from its usual, and isn't far behind the clearest one.
      const v = clamp((score[k] + 1.2) / 1.8) * clamp((score[k] - top + 2.6) / 1.8);
      return at === 0 ? Math.max(0.7, v) : v < 0.25 ? 0 : v;
    });
  }
}

const GENRES: [words: string[], mix: Partial<Mix>][] = [
  [['piano'], { keys: 1 }],
  [['classical', 'orchestra', 'score', 'soundtrack', 'opera'], { strings: 1, winds: 0.6, keys: 0.5 }],
  [['ambient', 'new age', 'drone', 'meditation', 'sleep'], { strings: 0.8, bells: 0.6, synth: 0.4 }],
  [['lo-fi', 'lofi', 'chill'], { keys: 0.9, drums: 0.6, bass: 0.5 }],
  [['jazz', 'swing', 'big band', 'ska'], { winds: 0.9, keys: 0.7, drums: 0.5, bass: 0.6 }],
  [['metal', 'rock', 'punk', 'grunge', 'hardcore', 'emo', 'indie', 'alternative', 'blues'], { guitar: 1, drums: 0.9, bass: 0.5, voice: 0.4 }],
  [['folk', 'acoustic', 'singer', 'country', 'bluegrass', 'bossa', 'flamenco'], { guitar: 1, voice: 0.7 }],
  [['house', 'techno', 'trance', 'edm', 'electro', 'dance', 'dubstep', 'drum and bass', 'drum & bass', 'dnb', 'synth', 'chiptune', 'garage', 'phonk'], { synth: 1, drums: 1, bass: 0.7 }],
  [['hip hop', 'hip-hop', 'rap', 'trap', 'grime', 'drill', 'reggaeton'], { voice: 0.9, drums: 0.9, bass: 0.9 }],
  [['soul', 'r&b', 'rnb', 'funk', 'disco', 'gospel', 'reggae'], { bass: 0.9, voice: 0.8, drums: 0.7, keys: 0.4 }],
  [['pop', 'choir', 'vocal', 'a cappella'], { voice: 0.9, synth: 0.6, drums: 0.7 }],
];

/** The instruments a genre usually has, for before the song has been heard (or when it can't be). */
export function genreMix(genre: string | null | undefined): Mix {
  const g = genre?.toLowerCase() ?? '';
  const hit = GENRES.find(([words]) => words.some((w) => g.includes(w)))?.[1] ?? { strings: 0.7, drums: 0.6, voice: 0.4 };
  return mixOf((k) => hit[k] ?? 0);
}
