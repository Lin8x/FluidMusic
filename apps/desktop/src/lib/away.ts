// "Connect away from home": what the server's `/api/away` says and takes.
// The words of the guide come from the server too (guide/away.json), so every
// app and the command line show the same steps.
import type { TestRow } from './linking';

export type WayKind = 'cloudflare' | 'own' | 'vpn' | 'other' | 'domain';

export interface Way {
  kind: WayKind;
  name: string;
  url: string;
  gate: boolean;
  /** Null: only a test can tell. */
  working: boolean | null;
  problem: string | null;
}

export interface AwayJob {
  step: 'tunnel' | 'gate' | 'address' | 'connect';
  gate: boolean;
  done: boolean;
  problem: string | null;
}

export interface AwayState {
  ways: Way[];
  job: AwayJob | null;
  /** Why the easy setup can't run on this server, if it can't. */
  no_easy: string | null;
  container: boolean;
  home: string[];
}

export interface GuideStep {
  title: string;
  text: string;
  why?: string;
  open?: [string, string];
  copy?: [string, string][];
}

export interface Method {
  id: string;
  kind?: WayKind;
  name: string;
  tag?: string;
  line: string;
  warn?: string;
  need: string;
  time: string;
  steps?: GuideStep[];
  /** What its address looks like. */
  address?: string;
}

export interface Guide {
  token: { what: string; name: string }[];
  small: { what: string; name: string }[];
  links: Record<'account' | 'tokens' | 'tunnels' | 'setup' | 'small', string>;
  easy: GuideStep[];
  methods: Method[];
  trouble: [string, string][];
}

/** What stays at the provider after turning a way off. */
export interface AwayLeft {
  tunnel: string;
  address: string;
  gate: boolean;
}

export type AwayRows = TestRow[];

const ASKED = 'fm.awayAsked';
/** The first-time question is asked once on each device. */
export const awayAsked = () => localStorage.getItem(ASKED) === '1';
export const markAwayAsked = () => localStorage.setItem(ASKED, '1');
