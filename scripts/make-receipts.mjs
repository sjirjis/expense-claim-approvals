// Draws the sample receipts (original artwork, made-up shops). Run: node scripts/make-receipts.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('../public/receipts/', import.meta.url));
const INK = '#2b2233';
const icons = {
  market: `<g fill="none" stroke="${INK}" stroke-width="3" stroke-linejoin="round"><path d="M138 52h44l-5 30h-34z"/><path d="M146 52c0-22 28-22 28 0"/></g>`,
  hotel: `<g fill="none" stroke="${INK}" stroke-width="3" stroke-linejoin="round"><path d="M132 82V46l28-18 28 18v36z"/><path d="M152 82V64h16v18M145 52h8M167 52h8"/></g>`,
  train: `<g fill="none" stroke="${INK}" stroke-width="3" stroke-linejoin="round"><rect x="138" y="28" width="44" height="46" rx="12"/><path d="M138 52h44M146 74l-8 10M174 74l8 10"/></g><circle cx="150" cy="63" r="3"/><circle cx="170" cy="63" r="3"/>`,
  parking: `<g fill="none" stroke="${INK}" stroke-width="3"><rect x="136" y="30" width="48" height="50" rx="8"/><path d="M151 68V42h11a8 8 0 010 16h-11"/></g>`,
  taxi: `<g fill="none" stroke="${INK}" stroke-width="3" stroke-linejoin="round"><path d="M128 70V58l12-4 8-16h24l8 16 12 4v12z"/><path d="M152 38v-8h16v8"/></g><circle cx="144" cy="73" r="7"/><circle cx="176" cy="73" r="7"/>`,
  lunch: `<g fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"><circle cx="160" cy="57" r="20"/><path d="M126 34v46M120 34v12a6 6 0 0012 0V34M194 80V34c-9 8-9 22 0 26"/></g>`,
};
const receipts = {
  market: ['OAKROW MARKET', [['Pillar candles x12', '96.00'], ['Ribbon, 6 rolls', '41.50'], ['Glass votives x24', '33.60'], ['Tax', '15.15']], '186.25'],
  hotel: ['THE LANTERN HOUSE', [['Room, night 1', '279.00'], ['Room, night 2', '279.00'], ['Parking', '24.00'], ['Tax', '60.00']], '642.00'],
  train: ['VALLEY LINE RAIL', [['Adult return', '52.00'], ['Seat booking', '5.00']], '57.00'],
  parking: ['CEDAR ST PARKING', [['Entry 08:12', ''], ['Exit 18:40', ''], ['Day rate', '24.00']], '24.00'],
  taxi: ['BLUEBIRD CABS', [['Fare 9.6 mi', '33.40'], ['Tip', '5.00']], '38.40'],
  lunch: ['THE COPPER SPOON', [['Tasting plates x2', '58.00'], ['Drinks', '14.50'], ['Tax and tip', '14.00']], '86.50'],
};
for (const [id, [shop, lines, total]] of Object.entries(receipts)) {
  const rows = lines.map(([a, b], i) => `<text x="44" y="${168 + i * 30}">${a}</text><text x="276" y="${168 + i * 30}" text-anchor="end">${b}</text>`).join('');
  const end = 168 + lines.length * 30;
  const zig = Array.from({ length: 14 }, () => 'l-10 12l-10-12').join('');
  writeFileSync(out + id + '.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 420" font-family="Courier New, monospace" font-size="15" fill="${INK}">
<title>Sample receipt: ${shop}, total $${total}</title>
<path d="M20 12H300V396${zig}z" fill="#fffdf6" stroke="#cfc6b4"/>
${icons[id]}
<text x="160" y="112" text-anchor="middle" font-size="19" font-weight="bold">${shop}</text>
<text x="160" y="132" text-anchor="middle" font-size="12">made-up business - sample receipt</text>
<path d="M44 144H276M44 ${end - 8}H276" stroke="${INK}" stroke-dasharray="4 4"/>
${rows}
<text x="44" y="${end + 22}" font-size="20" font-weight="bold">TOTAL</text><text x="276" y="${end + 22}" text-anchor="end" font-size="20" font-weight="bold">$${total}</text>
<text x="160" y="${end + 58}" text-anchor="middle" font-size="12">thank you</text>
</svg>
`);
}
console.log('Receipts drawn.');
