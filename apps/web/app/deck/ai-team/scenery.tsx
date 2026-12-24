/**
 * What makes each business's stage its own place (24 Dec 2026): the pattern its
 * floor is laid in, and what stands behind it. Line drawings made by arithmetic,
 * so there is nothing to download, and every one is the same on every visit.
 *
 * Decoration only: hidden from screen readers, and no figure is read from it.
 */

const f = (n: number) => n.toFixed(1);
const rad = (degrees: number) => (degrees * Math.PI) / 180;
/** A steady number from 0 to 1 for item `i`, so "random" sizes never change between visits. */
const pick = (i: number, salt = 1) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

// ------------------------------------------------------------------ the floors
// Drawn on 800 by 800 about (400, 400). The agents stand on the ring at 312.

const C = 400;
/** Where the agents' ring falls on a floor drawing, of its half-width. */
export const RING = 312 / C;
const at = (r: number, a: number): [number, number] => [C + r * Math.cos(rad(a)), C + r * Math.sin(rad(a))];
const point = (r: number, a: number) => at(r, a).map(f).join(" ");

/** Short strokes across a ring, every `step` degrees. */
const ticks = (from: number, to: number, step: number, skip: (i: number) => boolean = () => false) =>
  range(Math.round(360 / step)).filter((i) => !skip(i)).map((i) => `M${point(from, i * step)}L${point(to, i * step)}`).join("");

/** A closed curve that swings in and out `waves` times, as banknotes and seals are engraved. */
const wave = (r: number, swing: number, waves: number) =>
  `${range(361).map((a) => `${a ? "L" : "M"}${point(r + swing * Math.cos(rad(a * waves)), a)}`).join("")}Z`;

/** A star that joins every `skip`th of `points` places round a ring. */
const star = (r: number, points: number, skip: number, turn = 0) =>
  range(points).map((i) => `M${point(r, turn + (360 / points) * i)}L${point(r, turn + (360 / points) * (i + skip))}`).join("");

/** One plot of land between two rings and two angles. */
const plot = (inner: number, outer: number, from: number, to: number) =>
  `M${point(inner, from)}L${point(outer, from)}A${outer} ${outer} 0 0 1 ${point(outer, to)}L${point(inner, to)}A${inner} ${inner} 0 0 0 ${point(inner, from)}Z`;

/** Juris Prime: the engraved rosette of a seal, because it proves a paper is true. */
function Seal() {
  return (
    <>
      <defs>
        <path id="ait-seal-in" d={wave(168, 78, 7)} />
        <path id="ait-seal-out" d={wave(352, 20, 30)} />
      </defs>
      <g className="thin">
        {range(9).map((i) => (
          <use key={i} href="#ait-seal-in" transform={`rotate(${f((i * 360) / 63)} ${C} ${C})`} />
        ))}
        {range(6).map((i) => (
          <use key={`o${i}`} href="#ait-seal-out" transform={`rotate(${i * 2} ${C} ${C})`} />
        ))}
      </g>
      <circle cx={C} cy={C} r="262" />
      <circle cx={C} cy={C} r="386" />
      <path d={ticks(262, 272, 3)} />
    </>
  );
}

/** Juris Prime Legal: a coin's milled edge, beads and laurel. */
function Coin() {
  const leaves = range(17).flatMap((i) => [100 + i * 9.4, 80 - i * 9.4].map((a, side) => ({ a, side })));
  return (
    <>
      <path d={ticks(372, 392, 2)} className="thin" />
      <circle cx={C} cy={C} r="394" />
      <circle cx={C} cy={C} r="368" />
      {range(90).map((i) => (
        <circle key={i} cx={f(at(346, i * 4)[0])} cy={f(at(346, i * 4)[1])} r="3.4" className="fill" />
      ))}
      <circle cx={C} cy={C} r="268" />
      {leaves.map(({ a, side }, i) =>
        [-1, 1].map((out) => {
          const [x, y] = at(214 + out * 15, a);
          return <ellipse key={`${i}${out}`} cx={f(x)} cy={f(y)} rx="17" ry="6" transform={`rotate(${f(a + (side ? -90 : 90) + out * (side ? 34 : -34))} ${f(x)} ${f(y)})`} />;
        })
      )}
      <path d={`M${point(214, 98)}A214 214 0 0 1 ${point(214, 252)}M${point(214, 82)}A214 214 0 0 0 ${point(214, -72)}`} />
    </>
  );
}

/** SFS: a community's plot plan, ring roads and lots. */
function PlotPlan() {
  const rings: [number, number, number][] = [[96, 138, 14], [150, 196, 22], [214, 262, 30], [336, 386, 46]];
  return (
    <>
      {rings.map(([inner, outer, lots], ring) =>
        range(lots).map((i) => {
          const step = 360 / lots;
          // Every few lots a road runs out to the next ring.
          if (i % (ring + 4) === 0) return null;
          const lit = pick(i, ring + 3) > 0.72;
          return <path key={`${ring}.${i}`} d={plot(inner, outer, i * step + 0.7, (i + 1) * step - 0.7)} className={lit ? "lot" : "thin"} />;
        })
      )}
      <circle cx={C} cy={C} r="304" className="dashed" />
      <circle cx={C} cy={C} r="394" />
      <circle cx={C} cy={C} r="60" />
    </>
  );
}

/** Zipicka: a barcode run round in a ring, and the arrows of a sorting belt. */
function Barcode() {
  const bars: string[] = [];
  let a = 0;
  for (let i = 0; a < 359; i++) {
    const wide = 0.55 + Math.floor(pick(i, 5) * 4) * 0.62;
    if (a + wide > 359.4) break;
    bars.push(plot(336, i % 11 === 0 ? 396 : 386, a, a + wide));
    a += wide + 0.8 + Math.floor(pick(i, 9) * 3) * 0.6;
  }
  return (
    <>
      <path d={bars.join("")} className="solid" />
      <circle cx={C} cy={C} r="268" />
      <circle cx={C} cy={C} r="196" />
      {range(24).map((i) => (
        <path key={i} d={`M${point(214, i * 15)}L${point(232, i * 15 + 4.4)}L${point(250, i * 15)}`} />
      ))}
      <circle cx={C} cy={C} r="150" className="dashed" />
    </>
  );
}

/** ABR: the star tiling of a courthouse floor. */
function StarFloor() {
  return (
    <>
      <path d={star(386, 16, 7) + star(262, 16, 6, 11.25)} className="thin" />
      <path d={star(386, 16, 5)} />
      {range(16).map((i) => {
        const [x, y] = at(350, i * 22.5 + 11.25);
        return <path key={i} d={[0, 45].map((t) => `${range(4).map((k) => `${k ? "L" : "M"}${f(x + 17 * Math.cos(rad(k * 90 + t)))} ${f(y + 17 * Math.sin(rad(k * 90 + t)))}`).join("")}Z`).join("")} />;
      })}
      <circle cx={C} cy={C} r="392" />
      <circle cx={C} cy={C} r="150" />
      <path d={star(150, 8, 3)} />
    </>
  );
}

function PlainFloor() {
  return (
    <>
      {[120, 190, 262, 340, 390].map((r) => (
        <circle key={r} cx={C} cy={C} r={r} className={r === 340 ? "dashed" : undefined} />
      ))}
      <path d={ticks(376, 390, 3)} className="thin" />
    </>
  );
}

const FLOORS: Record<string, () => JSX.Element> = {
  "juris-prime": Seal,
  "juris-prime-legal": Coin,
  "sfs-international": PlotPlan,
  zipicka: Barcode,
  abr: StarFloor,
};

export function Floor({ slug }: { slug: string }) {
  const Pattern = FLOORS[slug] ?? PlainFloor;
  return (
    <svg className="ait-floor-art" viewBox="0 0 800 800" aria-hidden="true">
      <Pattern />
    </svg>
  );
}

// ---------------------------------------------------------------- what stands behind
// Drawn on 760 by 300, standing on y = 300. The logo hangs in front of the middle.

const box = (x: number, y: number, w: number, h: number) => `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z`;
/** A plain tower with its rows of windows. */
function Tower({ x, w, h, cap = 0 }: { x: number; w: number; h: number; cap?: number }) {
  const columns = Math.max(1, Math.round(w / 8));
  return (
    <>
      <path d={`M${x} 300V${300 - h}${cap ? `l${w / 2} ${-cap}l${w / 2} ${cap}` : `h${w}`}V300`} />
      <path className="windows" d={range(columns).map((i) => `M${f(x + ((i + 0.5) * w) / columns)} ${300 - h + 8}V296`).join("")} />
    </>
  );
}

/** Dubai, for the property business. */
function Skyline() {
  const twist = range(23).map((i) => {
    const t = i / 22;
    const lean = 9 * Math.sin(t * 1.9);
    return `M${f(142 + lean)} ${f(300 - t * 158)}h${f(26 - 5 * Math.sin(t * 3.1))}`;
  });
  return (
    <>
      <Tower x={36} w={20} h={96} />
      <Tower x={62} w={24} h={128} />
      <Tower x={92} w={18} h={84} />
      <Tower x={114} w={20} h={110} cap={12} />
      <path d={twist.join("")} />
      <Tower x={184} w={18} h={92} />
      {/* Emirates Towers */}
      <path d="M208 300V168l20-32v164M234 300V190l18-28v138" />
      <path className="windows" d="M216 172v124M222 160v136M241 190v106M247 180v116" />
      {/* Burj Khalifa */}
      <path d="M268 300V206h6v-46h5v-44h5V78h4V48h3V22l2-20 2 20v34h3v30h4v42h5v46h6v40h6v76" />
      <path className="windows" d="M279 206v92M286 124v174M293 60v238M300 92v206M308 178v120" />
      {/* The low town the logo hangs over */}
      <path d="M326 300v-24h20v24M346 300v-36h16v36M362 300v-18l12-10 12 10v18M386 300v-30h22v30M408 300v-42h15v42M423 300v-22h20v22" />
      {/* Dubai Frame */}
      <path d={box(456, 196, 54, 104) + box(464, 205, 38, 95)} />
      <Tower x={520} w={20} h={134} />
      <Tower x={546} w={24} h={104} cap={18} />
      {/* Burj Al Arab */}
      <path d="M588 300V126M588 150c44 16 66 78 64 150M588 172c30 14 46 72 46 128M588 214h40M588 246h57M588 276h63M578 178h14" />
      <Tower x={664} w={18} h={88} />
      {/* Museum of the Future */}
      <g transform="rotate(-13 712 268)">
        <ellipse cx="712" cy="264" rx="30" ry="23" />
        <ellipse cx="715" cy="263" rx="13" ry="14" />
      </g>
    </>
  );
}

/** A certificate with its seal, for the attestation business. */
function Certificate({ x, y, turn, size = 1 }: { x: number; y: number; turn: number; size?: number }) {
  const edge = `${range(48).map((i) => `${i ? "L" : "M"}${f(78 + (i % 2 ? 13 : 15.5) * Math.cos(rad(i * 7.5)))} ${f(112 + (i % 2 ? 13 : 15.5) * Math.sin(rad(i * 7.5)))}`).join("")}Z`;
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`}>
      <path className="sheet" d={box(0, 0, 104, 140)} />
      <path d={box(6, 6, 92, 128)} className="thin" />
      <path d="M30 22h44M22 30h60" />
      <path className="thin" d="M16 46h72M16 55h72M16 64h72M16 73h64M16 82h70M16 91h40" />
      <path className="seal" d={edge} />
      <path d="m72 112 4.4 4.6 8-9" />
      <path d="M16 118c6-9 9-9 9-2s5-8 9-6 3 6 9 1" />
    </g>
  );
}
function Certificates() {
  return (
    <>
      <Certificate x={40} y={150} turn={-9} size={0.86} />
      <Certificate x={122} y={92} turn={-5} size={0.98} />
      <Certificate x={222} y={42} turn={-3} />
      <Certificate x={434} y={42} turn={3} />
      <Certificate x={536} y={86} turn={5} size={0.98} />
      <Certificate x={632} y={136} turn={9} size={0.86} />
    </>
  );
}

/** A wall of law books between two columns, for the law firm. */
function LawBooks() {
  const shelf = (base: number, from: number, to: number, salt: number) => {
    const books: JSX.Element[] = [];
    let x = from;
    for (let i = 0; x < to - 10; i++) {
      const w = Math.min(12 + Math.floor(pick(i, salt) * 4) * 4, to - x);
      const h = 72 + Math.floor(pick(i, salt + 1) * 4) * 7;
      const top = base - h;
      books.push(
        <g key={`${salt}.${i}`}>
          <path d={box(x, top, w, h)} className={pick(i, salt + 2) > 0.8 ? "sheet" : undefined} />
          <path className="thin" d={`M${f(x)} ${top + 10}h${w}M${f(x)} ${top + 14}h${w}M${f(x)} ${base - 14}h${w}M${f(x)} ${base - 10}h${w}`} />
          {w > 14 ? <path d={box(x + 4, top + 24, w - 8, 15)} /> : null}
        </g>
      );
      x += w + 1.5;
    }
    return books;
  };
  const column = (x: number) => (
    <g key={x}>
      <path d={`${box(x, 288, 52, 12)}${box(x + 4, 280, 44, 8)}${box(x + 9, 46, 34, 234)}${box(x + 4, 36, 44, 10)}${box(x, 26, 52, 10)}`} />
      <path className="thin" d={range(5).map((i) => `M${x + 14 + i * 6} 50V276`).join("")} />
    </g>
  );
  return (
    <>
      {column(24)}
      {column(684)}
      {shelf(192, 90, 670, 3)}
      {shelf(300, 90, 670, 7)}
      <path d="M84 192h592M84 197h592M84 88h592M84 83h592" />
    </>
  );
}

/** Parcels on their way, for the online shop. */
function Parcel({ x, y, a, h }: { x: number; y: number; a: number; h: number }) {
  // Seen from a corner: (x, y) is the nearest bottom corner.
  const dx = a * 0.866;
  const dy = a * 0.5;
  return (
    <g transform={`translate(${x} ${y})`}>
      <path className="sheet" d={`M0 0L${f(-dx)} ${f(-dy)}V${f(-dy - h)}L0 ${-h}Z`} />
      <path d={`M0 0L${f(dx)} ${f(-dy)}V${f(-dy - h)}L0 ${-h}Z`} />
      <path d={`M0 ${-h}L${f(dx)} ${f(-dy - h)}L0 ${f(-2 * dy - h)}L${f(-dx)} ${f(-dy - h)}Z`} />
      <path className="thin" d={`M${f(-dx * 0.42)} ${f(-dy * 0.42 - h)}L${f(dx * 0.58)} ${f(-dy * 1.42 - h)}M${f(-dx * 0.58)} ${f(-dy * 0.58 - h)}L${f(dx * 0.42)} ${f(-dy * 1.58 - h)}M${f(-dx * 0.42)} ${f(-dy * 0.42 - h)}v${f(h * 0.34)}M${f(-dx * 0.58)} ${f(-dy * 0.58 - h)}v${f(h * 0.34)}`} />
      <path className="thin" d={`M${f(dx * 0.3)} ${f(-dy * 0.3 - h * 0.42)}l${f(dx * 0.42)} ${f(-dy * 0.42)}M${f(dx * 0.3)} ${f(-dy * 0.3 - h * 0.3)}l${f(dx * 0.42)} ${f(-dy * 0.42)}M${f(dx * 0.3)} ${f(-dy * 0.3 - h * 0.18)}l${f(dx * 0.24)} ${f(-dy * 0.24)}`} />
    </g>
  );
}
function Parcels() {
  const stack: [number, number, number, number][] = [
    [72, 296, 52, 50], [160, 298, 58, 62], [120, 226, 48, 44], [246, 296, 50, 74], [208, 196, 40, 38], [262, 186, 34, 34],
    [516, 296, 52, 70], [604, 298, 60, 56], [556, 200, 44, 46], [692, 296, 50, 48], [650, 214, 46, 50], [606, 138, 36, 34],
  ];
  return (
    <>
      {stack.map(([x, y, a, h]) => (
        <Parcel key={`${x}.${y}`} x={x} y={y} a={a} h={h} />
      ))}
      <path d="M20 299h720" />
    </>
  );
}

/** The arches of a courthouse, for the advocates. */
function Colonnade() {
  const bay = 80;
  return (
    <>
      {range(9).map((i) => {
        const x = 20 + i * bay;
        const mid = x + bay / 2;
        return (
          <g key={i}>
            <path d={`${box(x + 2, 286, 20, 6)}${box(x + 5, 152, 14, 134)}${box(x + 1, 142, 22, 10)}`} />
            <path className="thin" d={`M${x + 9} 154V284M${x + 12} 154V284M${x + 15} 154V284`} />
            <path d={`M${x + 20} 142Q${x + 22} 96 ${mid + 12} 78Q${x + bay + 2} 96 ${x + bay + 4} 142`} />
            <path className="thin" d={`M${x + 27} 142Q${x + 28} 104 ${mid + 12} 88Q${x + bay - 4} 104 ${x + bay - 3} 142`} />
            <path d={`${star8(mid + 12, 52)}`} />
          </g>
        );
      })}
      <path d="M8 70h744M8 34h744M8 28h744M0 292h760M-8 299h776" />
    </>
  );
}
/** Two crossed squares: the small star between the arches. */
const star8 = (x: number, y: number) =>
  [0, 45].map((t) => `${range(4).map((k) => `${k ? "L" : "M"}${f(x + 10 * Math.cos(rad(k * 90 + t)))} ${f(y + 10 * Math.sin(rad(k * 90 + t)))}`).join("")}Z`).join("");

const BACKDROPS: Record<string, () => JSX.Element> = {
  "juris-prime": Certificates,
  "juris-prime-legal": LawBooks,
  "sfs-international": Skyline,
  zipicka: Parcels,
  abr: Colonnade,
};

/** What stands behind the stage; nothing for a business that has none drawn yet. */
export function Backdrop({ slug }: { slug: string }) {
  const Scene = BACKDROPS[slug];
  if (!Scene) return null;
  return (
    <svg className="ait-backdrop-art" viewBox="0 0 760 300" aria-hidden="true">
      <Scene />
    </svg>
  );
}
