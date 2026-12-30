// Prints docs/remote-access.md from guide/. Run through scripts/guide.sh.
import { readFileSync } from 'node:fs';

const g = JSON.parse(readFileSync('guide/away.json', 'utf8'));
const own = 'http://fluidmusic:8921';
const fill = (s) => s.replaceAll('{target}', own);
const steps = (list, one) => list.map((s, i) => `${i + 1}. ${one(s)}`).join('\n');
const code = (v) => (v.includes('\n') ? `\n\n   \`\`\`\n${v.replace(/^/gm, '   ')}\n   \`\`\`` : ` \`${v}\``);

const step = (s) =>
  [
    `**${s.title}.** ${s.text}${s.why ? ` ${s.why}` : ''}${s.open ? ` [${s.open[0]}](${s.open[1]}).` : ''}`,
    ...(s.copy ?? []).map(([k, v]) => `   - ${k}:${code(fill(v))}`),
  ].join('\n');

const parts = {
  compare: ['| | Time | Cost | Open ports at home | Who can see what |', '|---|---|---|---|---|', ...g.methods.map((m) => `| ${m.name} | ${m.time} | ${m.cost} | ${m.ports} | ${m.sees} |`)].join('\n'),
  easy: steps(g.easy, step),
  token: g.token.map((t) => `- ${t.what} (${t.name})`).join('\n'),
  methods: g.methods
    .filter((m) => m.id !== 'cloudflare')
    .map((m) => {
      const last = m.address && { title: 'Give FluidMusic the address', text: `Paste it in the app, or run \`fluidmusic-server away add ${m.kind} ${m.address}\`. It’s added once your server answers there.` };
      return [`## ${m.name}`, `${m.line} You need: ${m.need[0].toLowerCase()}${m.need.slice(1)}.`, m.warn && `**${m.warn}**`, m.steps && steps([...m.steps, last], step)].filter(Boolean).join('\n\n');
    })
    .join('\n\n'),
  trouble: g.trouble.map(([q, a]) => `- **${q}:** ${a}`).join('\n'),
};
const text = readFileSync('guide/remote-access.md', 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => parts[k]);
console.log('<!-- Generated from guide/ by scripts/guide.sh. Edit the files there, not this one. -->\n');
console.log(text.trimEnd());
