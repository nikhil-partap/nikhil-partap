// Renders GitHub stats and top-language cards as SVG, using only the workflow's own GITHUB_TOKEN.
// Replaces hosted stat services that break under rate limits.
import { mkdirSync, writeFileSync } from 'node:fs';

const LOGIN = process.env.STATS_USER || 'nikhil-partap';
const TOKEN = process.env.GITHUB_TOKEN;
const OUT = process.env.STATS_OUT || 'dist';
if (!TOKEN) throw new Error('GITHUB_TOKEN is required');

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-stats' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

const { user } = await gql(
  `query($login: String!) {
    user(login: $login) {
      createdAt
      publicRepos: repositories(ownerAffiliations: OWNER, privacy: PUBLIC) { totalCount }
      repositories(ownerAffiliations: OWNER, isFork: false, first: 100, orderBy: { field: PUSHED_AT, direction: DESC }) {
        totalCount
        nodes {
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
        }
      }
    }
  }`,
  { login: LOGIN },
);

// Contributions, one calendar year at a time, from account creation to today.
const now = new Date();
const days = [];
let totalContributions = 0;
let commitsThisYear = 0;
let contributionsThisYear = 0;
for (let y = new Date(user.createdAt).getUTCFullYear(); y <= now.getUTCFullYear(); y++) {
  const from = new Date(Date.UTC(y, 0, 1)).toISOString();
  const to = (y === now.getUTCFullYear() ? now : new Date(Date.UTC(y, 11, 31, 23, 59, 59))).toISOString();
  const { user: u } = await gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions
          restrictedContributionsCount
          contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
        }
      }
    }`,
    { login: LOGIN, from, to },
  );
  const c = u.contributionsCollection;
  totalContributions += c.contributionCalendar.totalContributions;
  if (y === now.getUTCFullYear()) {
    commitsThisYear = c.totalCommitContributions + c.restrictedContributionsCount;
    contributionsThisYear = c.contributionCalendar.totalContributions;
  }
  for (const w of c.contributionCalendar.weeks) for (const d of w.contributionDays) days.push(d);
}

const today = now.toISOString().slice(0, 10);
const seen = new Map(days.filter((d) => d.date <= today).map((d) => [d.date, d.contributionCount]));
const sorted = [...seen.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
let longest = 0;
let run = 0;
for (const [, n] of sorted) {
  run = n > 0 ? run + 1 : 0;
  longest = Math.max(longest, run);
}
// A streak is still alive if today has nothing yet but yesterday did.
let current = 0;
let i = sorted.length - 1;
if (i >= 0 && sorted[i][1] === 0) i--;
for (; i >= 0 && sorted[i][1] > 0; i--) current++;

const langs = new Map();
for (const r of user.repositories.nodes) {
  for (const e of r.languages.edges) {
    const l = langs.get(e.node.name) || { size: 0, color: e.node.color || '#8b949e' };
    l.size += e.size;
    langs.set(e.node.name, l);
  }
}
const langTotal = [...langs.values()].reduce((s, l) => s + l.size, 0) || 1;
const top = [...langs.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 6);

const FONT = `font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"`;
const esc = (v) => String(v).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const fmt = (n) => n.toLocaleString('en-US');
const text = (x, y, size, fill, v, extra = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${esc(v)}</text>`;

function banner() {
  const recent = sorted.slice(-364).map(([, n]) => n);
  const weeks = Array.from({ length: 52 }, (_, w) => recent.slice(w * 7, w * 7 + 7).reduce((a, b) => a + b, 0));
  const max = Math.max(...weeks, 1);
  const [cx, cy, k] = [890, 262, 0.44];
  const at = (r, a, h) => `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * k * Math.sin(a) - h).toFixed(1)}`;
  const oval = (r, attrs) => `<ellipse cx="${cx}" cy="${cy}" rx="${r}" ry="${(r * k).toFixed(1)}" ${attrs}/>`;
  const blades = weeks
    .map((n, w) => ({ n, w, a: (2 * Math.PI * w) / 52 - Math.PI / 2 }))
    .sort((p, q) => Math.sin(p.a) - Math.sin(q.a))
    .map(({ n, w, a }) => {
      const h = 12 + 128 * Math.sqrt(n / max);
      return `<g class="b" style="animation-delay:${(w * 0.03).toFixed(2)}s"><path d="M${at(140, a, h)} L${at(222, a, h)} L${at(222, a, 0)} L${at(140, a, 0)}Z" fill="#0a1a33" stroke="#44688f"/><path d="M${at(140, a, h)} L${at(222, a, h)}" stroke="${n ? '#d7e8fb' : '#4d6a8c'}" stroke-width="3" stroke-linecap="round"/>${n ? `<path class="l" style="animation-delay:${((6 * w) / 52 - 6).toFixed(2)}s" d="M${at(222, a, h - 5)} L${at(222, a, h * 0.35)}" stroke="#5fe3f5" stroke-width="3.6" stroke-linecap="round"/>` : ''}</g>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" ${FONT}>
<defs><radialGradient id="g" cx=".74" cy=".5" r=".8"><stop offset="0" stop-color="#0d3a6b"/><stop offset=".55" stop-color="#08183a"/><stop offset="1" stop-color="#040914"/></radialGradient></defs>
<style>.b{animation:in .5s both}.l{opacity:.35;animation:lit 6s linear infinite}.t{animation:go 9s linear infinite}
@keyframes in{from{opacity:0;transform:translateY(-26px)}}@keyframes lit{0%,100%{opacity:1}14%,90%{opacity:.35}}@keyframes go{to{stroke-dashoffset:-100}}
@media (prefers-reduced-motion:reduce){.b,.l,.t{animation:none}}</style>
<rect width="1200" height="420" rx="18" fill="url(#g)"/>
${text(64, 122, 25, '#9db8d8', 'Nikhil Pratap Singh, software engineer')}
${text(61, 206, 68, '#f2f8ff', 'I build software', 'font-weight="800" letter-spacing="-2"')}
${text(61, 280, 68, '#f2f8ff', 'end to end.', 'font-weight="800" letter-spacing="-2"')}
${text(64, 336, 24, '#b9cde6', 'Web apps, voice calls, APIs')}
${text(64, 368, 24, '#b9cde6', 'and the servers they run on.')}
${[118, 84, 50].map((r) => oval(r, 'fill="#0a1526" stroke="#7f9fc6" stroke-opacity=".6"')).join('')}
${oval(256, 'class="t" fill="none" stroke="#5fe3f5" stroke-width="2.4" stroke-linecap="round" pathLength="100" stroke-dasharray="9 16"')}
${blades}
</svg>`;
}

const card = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 270" ${FONT}><rect x="1" y="1" width="678" height="268" rx="16" fill="#08142b" stroke="#1d3a63" stroke-width="2"/>${body}</svg>`;
const plate = (x, y, w, h, on) => `<path d="M${x} ${y} l14 -9 h${w} l-14 9z" fill="#d7e8fb"/><path d="M${x + w} ${y} l14 -9 v${h} l-14 9z" fill="#12294b"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${on ? '#5fe3f5' : '#1c3d69'}"/>`;
const PROJECTS = [
  ['tasks', 'AI task system', ['A task board I also run by voice', 'note, phone call or MCP.'], 'Node.js, PostgreSQL, MCP', plate(520, 84, 48, 44, 1) + plate(584, 84, 48, 44) + plate(520, 148, 48, 44) + plate(584, 148, 48, 44)],
  ['classpilot', 'Class Pilot', ['Attendance, AI quizzes,', 'assignments and grades.'], '3rd place, IIT Jodhpur, 2026', plate(512, 130, 40, 66) + plate(554, 92, 40, 104) + plate(596, 152, 40, 44, 1)],
  ['raktdoot', 'RaktDoot', ['Ranks nearby blood banks,', 'then phones opted-in donors.'], 'Top 8 of 600+ teams, 2026', '<path d="M578 66 C604 106 622 128 622 154 A44 44 0 0 1 534 154 C534 128 552 106 578 66Z" fill="#1c3d69" stroke="#d7e8fb" stroke-width="3"/><path d="M506 156 h42 l12 -26 l18 50 l14 -24 h58" fill="none" stroke="#5fe3f5" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>'],
  ['trustnest', 'TrustNest', ['Safe rentals for students,', 'built in a team of four.'], '4th place, Think2Build 2026', '<path d="M516 130 L578 76 L640 130" fill="none" stroke="#d7e8fb" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/><path d="M532 130 L578 90 L624 130 V196 H532Z" fill="#1c3d69"/><rect x="564" y="148" width="28" height="48" fill="#5fe3f5"/>'],
  ['hunter', 'Hunter Level System', ['A habit tracker with AI quests', 'and ranks.'], 'Next.js, TypeScript, Prisma', [0, 1, 2, 3].map((n) => plate(508 + n * 33, 168 - n * 28, 24, 28 + n * 28, n === 3)).join('')],
  ['javarest', 'Java REST server', ['HTTP, REST layer and JDBC,', 'with no framework.'], 'Java 21, JDBC, MySQL', [0, 1, 2].map((n) => plate(514, 86 + n * 42, 112, 28, n === 1)).join('')],
];
const project = ([, name, lines, foot, art]) =>
  card(text(34, 68, 34, '#f2f8ff', name, 'font-weight="700"') + lines.map((l, n) => text(34, 116 + n * 34, 25, '#b9cde6', l)).join('') + text(34, 228, 24, '#5fe3f5', foot) + art);

const activity = card(
  text(34, 60, 28, '#f2f8ff', 'Activity', 'font-weight="700"') +
    [
      [fmt(totalContributions), 'contributions'],
      [fmt(contributionsThisYear), `in ${now.getUTCFullYear()}`],
      [fmt(user.publicRepos.totalCount + Number(process.env.PRIVATE_REPOS || 0)), 'repositories'],
      [`${longest} days`, 'longest streak'],
    ].map(([v, l], n) => text(34 + (n % 2) * 320, 124 + (n >> 1) * 84, 38, '#f2f8ff', v, 'font-weight="700"') + text(34 + (n % 2) * 320, 154 + (n >> 1) * 84, 23, '#9db8d8', l)).join(''),
);

const SHADES = ['#5fe3f5', '#2f9fe0', '#2b6cc4', '#d7e8fb', '#7f9fc6', '#3c5a80'];
const shown = top.reduce((sum, [, l]) => sum + l.size, 0) || 1;
let x = 34;
const languages = card(
  text(34, 60, 28, '#f2f8ff', 'Languages in my public code', 'font-weight="700"') +
    '<clipPath id="c"><rect x="34" y="86" width="612" height="16" rx="8"/></clipPath><g clip-path="url(#c)">' +
    top.map(([, l], n) => { const w = (l.size / shown) * 612; x += w; return `<rect x="${(x - w).toFixed(1)}" y="86" width="${(w + 0.5).toFixed(1)}" height="16" fill="${SHADES[n]}"/>`; }).join('') +
    '</g>' +
    top.map(([name, l], n) => { const [lx, ly] = [34 + (n % 2) * 320, 148 + (n >> 1) * 40]; return `<circle cx="${lx + 8}" cy="${ly - 8}" r="8" fill="${SHADES[n]}"/>` + text(lx + 28, ly, 24, '#d7e8fb', name) + text(lx + 286, ly, 24, '#9db8d8', `${((l.size / langTotal) * 100).toFixed(0)}%`, 'text-anchor="end"'); }).join(''),
);

mkdirSync(OUT, { recursive: true });
const files = { ring: banner(), activity, languages, ...Object.fromEntries(PROJECTS.map((p) => [p[0], project(p)])) };
for (const [name, svg] of Object.entries(files)) writeFileSync(`${OUT}/${name}.svg`, svg);
console.log(Object.keys(files).join(', '));
