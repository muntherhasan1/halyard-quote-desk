/**
 * Halyard Freight quote desk: the email reader.
 *
 * Reads a pasted quote-request email and pulls out pickup, delivery, weight and
 * pickup date using hand-written rules. No AI model and no network calls.
 * The same file runs in the browser (public/app.js) and in the Node tests.
 *
 * Each field comes back as { value, source, notes }. A null value means the
 * email doesn't say, and the page shows it as Missing.
 */

export const FIELDS = [
  { key: 'pickup', label: 'Pickup' },
  { key: 'delivery', label: 'Delivery' },
  { key: 'weight', label: 'Weight' },
  { key: 'pickupDate', label: 'Pickup date' },
];

// ---------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------

const STATE_CODES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  // Canadian provinces (cross-border loads)
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick',
  NL: 'Newfoundland', NS: 'Nova Scotia', ON: 'Ontario', PE: 'Prince Edward Island',
  QC: 'Quebec', SK: 'Saskatchewan',
};
const STATE_NAMES = Object.fromEntries(
  Object.entries(STATE_CODES).map(([code, name]) => [name.toLowerCase(), code]),
);
// Codes that are also everyday English words; they need extra evidence.
const WORDY_CODES = new Set(['IN', 'OR', 'ME', 'OK', 'OH', 'HI', 'ON']);

const words = (s) => new Set(s.trim().split(/\s+/));

// Words that end a place name when reading forward ("Dallas, TX on Monday").
const END_WORDS = words(`
  to going goes go headed heading head deliver delivers delivering delivered delivery deliveries
  drop drops dropping dropoff unload unloading into on by for with weighing weighs weight wt
  approx approximately around about roughly ready pickup pick picks picking pu p/u asap next this
  tomorrow today tonight tmrw and but please pls plz thanks thank thx need needs needed we i it
  its is are was will can could would should has have had at in near via if when then so also
  plus or you u me us them him her the a an our your their my his now
  lbs lb pounds pound kg kgs kilos tons tonnes pallets pallet plts plt skids skid pcs pieces load
  loads loaded loading truckload truck trucks trailer van dry reefer flatbed ftl ltl shipment ship
  ships shipping shipped eta appt appointment window between from dock door noon morning
  afternoon evening night am pm earliest latest asap
  monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri
  january february march april june july august september october november december
  jan feb mar apr jun jul aug sep sept oct nov dec`);

// Extra filler that can't be part of a place name when reading backward
// ("can u quote chicago il -> denver").
const BACK_STOP = new Set([...END_WORDS, ...words(`
  hi hey hello team all quote quotes quoting quoted rate rates rfq price pricing priced lane lanes
  request requesting req spot run runs move moves moving of out get got re fw fwd subject
  looking another one freight haul hauling trip leg backhaul headhaul new-load`)]);

const LEADING_FILLER = words('the our their my your a an in at from located is');
const GENERIC_PLACE = words(`facility plant warehouse dc location site yard shipper shippers
  customer customers client clients consignee receiver place building office mill store terminal`);
const UNIT_WORDS = words(`suite ste unit bldg building apt # no box hangar gate lot space floor fl rm
  room hwy highway route rt us sr fm cr`);
const KEEP_UPPER = words('dc llc usa us ups po n s e w ne nw se sw');

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const bare = (w) => (w || '').replace(/^[("'[]+/, '').replace(/[,.:;!?)"'\]]+$/, '');
const lower = (w) => bare(w).toLowerCase();
const isZip = (w) => /^\d{5}(?:-\d{4})?$/.test(bare(w));
const isPostalA = (w) => /^[A-Za-z]\d[A-Za-z]$/.test(bare(w));
const isPostalB = (w) => /^\d[A-Za-z]\d$/.test(bare(w));
const isPostalFull = (w) => /^[A-Za-z]\d[A-Za-z]\d[A-Za-z]\d$/.test(bare(w));
const fmtNum = (n, digits = 0) =>
  Number(n).toLocaleString('en-US', { maximumFractionDigits: digits });

function snippet(text, start, end) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  let from = Math.max(lineStart, start - 30);
  if (from > lineStart) {
    const space = text.indexOf(' ', from);
    if (space !== -1 && space < start) from = space + 1;
  }
  const lineEnd = text.indexOf('\n', start);
  const to = Math.min(end, lineEnd === -1 ? text.length : lineEnd);
  let s = text.slice(from, to).replace(/\s+/g, ' ').trim();
  if (s.length > 90) s = `${s.slice(0, 87)}…`;
  return (from > lineStart ? '…' : '') + s;
}

function prepare(raw) {
  let t = String(raw ?? '');
  t = t.replace(/\r\n?/g, '\n');
  t = t.replace(/[   \t\f\v]/g, ' ');
  t = t.replace(/[‘’′]/g, "'").replace(/[“”″]/g, '"');
  t = t.replace(/[–—−]/g, '-');
  t = t.replace(/[→⟶⇒➔➜➡⮕]/g, ' -> ');
  t = t.replace(/^[ ]*(?:>[ ]?)+/gm, ''); // quoted-reply markers
  t = t.replace(/[ ]*(?:-{1,2}>|={1,2}>)[ ]*/g, ' -> ');
  t = t.replace(/ +> +/g, ' -> ');
  t = t.replace(
    /\b(St|Ste|Ft|Mt|Pt|Ave|Blvd|Rd|Dr|Pkwy|Hwy|Ln|Ct|Inc|Corp|Co|Ltd|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun|approx|apx|est|wt|appt|No|N|S|E|W)\.(?=[ ,]|$)/gim,
    '$1',
  );
  t = t.replace(/\bD\.\s?C\.?(?=[\s,]|$)/g, 'DC');
  t = t.replace(/ {2,}/g, ' ');
  return t;
}

function isShouty(text) {
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length < 20) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper / letters.length > 0.75;
}

function titleCase(s) {
  return s.replace(/[A-Za-z0-9']+/g, (w) => {
    const l = w.toLowerCase();
    if (/^\d+(st|nd|rd|th)$/.test(l)) return l;
    if (KEEP_UPPER.has(l)) return l.toUpperCase();
    return l.charAt(0).toUpperCase() + l.slice(1);
  });
}

function fixCase(prefix) {
  const letters = prefix.replace(/[^A-Za-z]/g, '');
  if (!letters) return prefix;
  if (letters === letters.toLowerCase()) return titleCase(prefix);
  if (letters === letters.toUpperCase() && /[A-Za-z]{4,}/.test(prefix)) return titleCase(prefix);
  return prefix;
}

function formatLocation(prefixWords, state, zip) {
  let prefix = prefixWords
    .join(' ')
    .replace(/\s+,/g, ',')
    .replace(/,(?=\S)/g, ', ')
    .replace(/[,\s]+$/, '')
    .trim();
  prefix = fixCase(prefix);
  let out = prefix;
  if (state) out = out ? `${out}, ${state}` : state;
  if (zip) out = out ? `${out} ${zip}` : zip;
  return out;
}

// ---------------------------------------------------------------------------
// Reading a place name
// ---------------------------------------------------------------------------

function stateAt(ws, i, hasPrefix, shouty) {
  if (hasPrefix) {
    for (let n = 3; n >= 1; n--) {
      if (i + n > ws.length) continue;
      if (n > 1 && ws.slice(i, i + n - 1).some((w) => /,$/.test(w))) continue;
      const phrase = ws.slice(i, i + n).map(lower).join(' ');
      if (STATE_NAMES[phrase]) return { code: STATE_NAMES[phrase], n };
    }
  }
  const b = bare(ws[i]);
  if (!/^[A-Za-z]{2}$/.test(b)) return null;
  const code = b.toUpperCase();
  if (!STATE_CODES[code]) return null;
  const next = ws[i + 1];
  const looseOk = () =>
    hasPrefix &&
    (/,$/.test(ws[i]) || !next || isZip(next) || isPostalA(next) || isPostalFull(next) ||
      END_WORDS.has(lower(next)) ||
      /^\d+(?:[/,.]\d+)*$/.test(bare(next))); // "augusta ga 12/2", "augusta ga 20000 pounds"
  if (b !== code) return looseOk() ? { code, n: 1 } : null; // written lowercase
  if (shouty && WORDY_CODES.has(code)) return looseOk() ? { code, n: 1 } : null;
  if (code === 'NE' && next && !END_WORDS.has(lower(next)) && !isZip(next) &&
      /^(?:\d+(?:st|nd|rd|th)|[A-Za-z]+)$/i.test(bare(next))) {
    return null; // "NE 5th St" is a direction, not Nebraska
  }
  return { code, n: 1 };
}

const HARD_STOP_RE = /\n|[;!?()[\]{}|<>"]|\.(?=\s|$)|\s-\s|->|\s\/\s|\s@\s|\s\+\s|\$/;

/** Reads a place name that starts at the beginning of `s`. */
function readForward(s, ctx, depth = 0) {
  const stop = s.search(HARD_STOP_RE);
  const seg = stop === -1 ? s : s.slice(0, stop);
  const toks = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(seg))) toks.push({ w: m[0], end: m.index + m[0].length });
  const ws = toks.map((t) => t.w);

  let i = 0;
  while (i < ws.length && LEADING_FILLER.has(lower(ws[i]))) i++;

  const parts = [];
  let state = null;
  let zip = null;
  let end = 0;
  let extra = null;

  for (; i < ws.length; i++) {
    const raw = ws[i];
    const b = bare(raw);
    const l = b.toLowerCase();
    if (!b) break;
    if (zip) break;

    // ZIP / postal code
    if (isZip(raw)) {
      const street = !parts.length && !state && ws[i + 1] && /^[A-Za-z]/.test(ws[i + 1]) &&
        !END_WORDS.has(lower(ws[i + 1]));
      if (!street) { zip = b; end = toks[i].end; continue; }
    }
    if (isPostalFull(raw)) { zip = b.toUpperCase().replace(/^(...)/, '$1 '); end = toks[i].end; continue; }
    if (isPostalA(raw) && ws[i + 1] && isPostalB(ws[i + 1]) && (state || parts.length)) {
      zip = `${b} ${bare(ws[i + 1])}`.toUpperCase();
      end = toks[i + 1].end;
      i++;
      continue;
    }
    if (state) break; // only a ZIP may follow the state

    const st = stateAt(ws, i, parts.length > 0, ctx.shouty);
    if (st) { state = st.code; end = toks[i + st.n - 1].end; i += st.n - 1; continue; }

    if ((l === 'in' || l === 'at' || l === 'near') && parts.length && depth < 2) {
      const sub = readForward(s.slice(toks[i].end), ctx, depth + 1);
      if (sub && sub.strict) { extra = sub; end = toks[i].end + sub.end; }
      break;
    }
    if (END_WORDS.has(l)) break;

    if (/^[#\d]/.test(b)) {
      const prev = parts.length ? lower(parts[parts.length - 1]) : '';
      const streetNo = parts.length === 0 && /^\d+[A-Za-z]?(?:-\d+)?$/.test(b);
      const unitNo = UNIT_WORDS.has(prev) && /^#?\d+[A-Za-z]?$/.test(b);
      const ordinal = /^\d+(st|nd|rd|th)$/i.test(b);
      if (streetNo || unitNo || ordinal) { parts.push(raw); end = toks[i].end; continue; }
      break;
    }
    if (/^[A-Za-z]{1,3}-\d+$/.test(b)) { parts.push(raw); end = toks[i].end; continue; } // I-35
    if (!/^[A-Za-z][A-Za-z'&.#-]*$/.test(b)) break;
    parts.push(raw);
    end = toks[i].end;
    if (parts.length >= 12) break;
  }

  let prefix = parts;
  if (extra && prefix.every((w) => GENERIC_PLACE.has(lower(w)))) prefix = [];
  const strict = !!(state || zip || (extra && extra.strict));
  if (!prefix.length && !state && !zip) return extra ? { ...extra, end } : null;
  if (!strict) {
    if (prefix.length > 4) return null;
    if (prefix.some((w) => /\d/.test(w))) return null;
    if (prefix.every((w) => GENERIC_PLACE.has(lower(w)))) return null;
  }
  let text = formatLocation(prefix, state, zip);
  if (extra) text = `${text}, ${extra.text}`;
  return { text, strict, end };
}

/** Reads a place name that ends at the end of `before` (same line). */
function readBackward(before, ctx) {
  let cut = -1;
  for (const ch of ['\n', ':', ';', '!', '?', '(', ')', '[', ']', '|', '"', '<', '>']) {
    cut = Math.max(cut, before.lastIndexOf(ch));
  }
  const sentence = before.search(/\.\s[^.]*$/);
  if (sentence !== -1) cut = Math.max(cut, sentence + 1);
  const dash = before.lastIndexOf(' - ');
  if (dash !== -1) cut = Math.max(cut, dash + 2);
  const clauseStart = cut + 1;
  const clause = before.slice(clauseStart);

  const toks = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(clause))) toks.push({ w: m[0], start: clauseStart + m.index });
  const ws = toks.map((t) => t.w);
  let i = ws.length - 1;
  if (i < 0) return null;

  const cityWord = (w) => !!w && /^[A-Za-z][A-Za-z'&.-]*$/.test(bare(w)) && !BACK_STOP.has(lower(w));
  let zip = null;
  let state = null;
  const city = [];

  if (isZip(ws[i])) { zip = bare(ws[i]); i--; }
  else if (isPostalFull(ws[i])) { zip = bare(ws[i]).toUpperCase().replace(/^(...)/, '$1 '); i--; }
  else if (i >= 1 && isPostalB(ws[i]) && isPostalA(ws[i - 1])) {
    zip = `${bare(ws[i - 1])} ${bare(ws[i])}`.toUpperCase();
    i -= 2;
  }

  if (i >= 0) {
    for (let n = 3; n >= 1 && !state; n--) {
      const s = i - n + 1;
      if (s < 1) continue;
      if (n > 1 && ws.slice(s, i).some((w) => /,$/.test(w))) continue;
      const phrase = ws.slice(s, i + 1).map(lower).join(' ');
      if (STATE_NAMES[phrase] && cityWord(ws[s - 1])) { state = STATE_NAMES[phrase]; i = s - 1; }
    }
    if (!state) {
      const b = bare(ws[i]);
      if (/^[A-Za-z]{2}$/.test(b) && STATE_CODES[b.toUpperCase()]) {
        const code = b.toUpperCase();
        const wordy = b !== code || (ctx.shouty && WORDY_CODES.has(code));
        if (!wordy || cityWord(ws[i - 1])) { state = code; i--; }
      }
    }
  }

  const maxCity = state || zip ? 4 : 3;
  let start = toks.length ? toks[Math.max(i + 1, 0)]?.start ?? before.length : before.length;
  while (i >= 0 && city.length < maxCity) {
    const raw = ws[i];
    if (!cityWord(raw)) break;
    if (city.length > 0 && /,$/.test(raw)) break;
    city.unshift(raw.replace(/,$/, ''));
    start = toks[i].start;
    i--;
  }
  if (!city.length && !state && !zip) return null;
  if (!state && !zip && !city.length) return null;
  if (state || zip) start = Math.min(start, toks[i + 1]?.start ?? start);
  return { text: formatLocation(city, state, zip), strict: !!(state || zip), start };
}

// ---------------------------------------------------------------------------
// Pickup and delivery
// ---------------------------------------------------------------------------

const PICKUP_LABEL = String.raw`pick\s*-?\s*up(?:\s+(?:location|address|addr|city|site|facility|point|info|from|at))?|p\/u|pu|origin(?:\s+(?:city|address|location|zip))?|orig|shipper(?:\s+(?:address|location|city|info))?|ship(?:ping)?\s+from|load(?:ing)?\s+(?:at|from|location|address|point|site)|collection(?:\s+(?:address|point))?`;
const DELIVERY_LABEL = String.raw`deliver(?:y)?(?:\s+(?:location|address|addr|city|site|facility|point|info|to|at))?|del|dest(?:ination)?(?:\s+(?:city|address|location|zip))?|consignee(?:\s+(?:address|location|city|info))?|receiver(?:\s+(?:address|location|city|info))?|ship(?:ping)?\s+to|drop(?:\s*-?\s*off)?(?:\s+(?:location|address|at|city))?|final\s+(?:destination|stop)|unload(?:ing)?\s+(?:at|location|address)`;
const WEAK_PICKUP = 'from|o';
const WEAK_DELIVERY = 'to|d';
const LANE_LABEL = 'lane|route';
const OTHER_LABELS = String.raw`(?:pick\s*-?\s*up|pu|ship|ready|load|delivery|del|drop)\s*(?:date|day|time|window|appt|appointment|hours|#|no|number)|date|dates|weight|wt|gross\s+weight|total\s+weight|equipment|equip|trailer|truck|mode|commodity|product|pieces|pcs|pallets|plts|qty|quantity|count|rate|target\s+rate|budget|notes?|comments?|ref|reference|po|po\s*#|load\s*#|temp|temperature|dims|dimensions|hazmat|contact|phone|tel|cell|email|hours|appt|appointment|time|miles|value|instructions|special\s+instructions|accessorials|bol|customer|ready|avail(?:able)?|ship\s+date|subject`;

const ALL_LOC_LABELS = `${PICKUP_LABEL}|${DELIVERY_LABEL}|${LANE_LABEL}|${WEAK_PICKUP}|${WEAK_DELIVERY}`;
const LABEL_RE = new RegExp(String.raw`(^|[\s,;|/(\[])(${ALL_LOC_LABELS})\s*[:=]`, 'gim');
const LABEL_DASH_RE = new RegExp(
  String.raw`^[ ]*(?:[-*•]\s*|\d+[.)]\s*)?(${PICKUP_LABEL}|${DELIVERY_LABEL}|${LANE_LABEL})[ ]+-[ ]+`, 'gim');
const LABEL_SPACE_RE = new RegExp(
  String.raw`(^|[/|;][ ]*)[ ]*(?:[-*•][ ]*)?(${PICKUP_LABEL}|${DELIVERY_LABEL})[ ]+(?=\S)`, 'gim');
const ANY_LABEL_RE = new RegExp(String.raw`(?:^|[\s,;|/])(?:${OTHER_LABELS}|${ALL_LOC_LABELS})\s*[:=]`, 'i');
const IS_PICKUP_LABEL = new RegExp(`^(?:${PICKUP_LABEL})$`, 'i');
const IS_DELIVERY_LABEL = new RegExp(`^(?:${DELIVERY_LABEL})$`, 'i');
const IS_WEAK_PICKUP = new RegExp(`^(?:${WEAK_PICKUP})$`, 'i');
const IS_WEAK_DELIVERY = new RegExp(`^(?:${WEAK_DELIVERY})$`, 'i');
const IS_LANE = new RegExp(`^(?:${LANE_LABEL})$`, 'i');

const EMPTY_VALUE_RE = /^(?:tbd|tba|n\/?a|na|unknown|none|not sure|\?+|-+|same\b.*|see (?:below|above|attached).*)$/i;
const VALUE_CUT_RE = new RegExp(
  String.raw`\(|\s(?:on|by)\s+(?=\d|today|tomorrow|tonight|next|this|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\s(?:ready|asap|for|weighing|weighs|@)\s|\s(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|today|tomorrow|tonight)\b|\s\d[\d,.]*\s*k?\s*(?:lbs?|#|pounds|kgs?|tons?)\b|\s(?:${'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec'})[a-z]*\s+\d{1,2}\b`,
  'i');

function cleanLabeledValue(v) {
  let value = v.replace(/\s+/g, ' ').trim();
  const cut = value.search(VALUE_CUT_RE);
  if (cut !== -1) value = value.slice(0, cut);
  value = value.replace(/[\s,;:.-]+$/, '').replace(/^[\s,;:.-]+/, '').trim();
  if (!value || EMPTY_VALUE_RE.test(value)) return '';
  if (!/[A-Za-z]/.test(value) && !/^\d{5}$/.test(value)) return '';
  return value;
}

function normalizeLabeled(value, ctx) {
  const r = readForward(value, ctx);
  if (r && r.end >= value.replace(/[\s,.]+$/, '').length) return r;
  return { text: fixCase(value), strict: !!(r && r.strict), partial: true };
}

function collectLocations(work, ctx, subjectLines) {
  const cands = [];
  const add = (field, text, tier, index, srcStart, srcEnd) => {
    if (!text) return;
    cands.push({ field, text, tier, index, source: snippet(work, srcStart, srcEnd) });
  };

  // Tier 1: labeled lines ("Pickup: ...", "Dest - ...", "Lane: A -> B")
  const handleValue = (labelText, valueStart, lineEnd, labelStart, allowNextLines) => {
    const lt = labelText.replace(/\s+/g, ' ').trim();
    const weakP = IS_WEAK_PICKUP.test(lt);
    const weakD = IS_WEAK_DELIVERY.test(lt);
    const lane = IS_LANE.test(lt);
    const field = IS_PICKUP_LABEL.test(lt) || weakP ? 'pickup'
      : IS_DELIVERY_LABEL.test(lt) || weakD ? 'delivery' : lane ? 'lane' : null;
    if (!field) return;
    let rest = work.slice(valueStart, lineEnd);
    const next = rest.search(ANY_LABEL_RE);
    if (next !== -1) rest = rest.slice(0, next);
    let value = rest.trim();
    let srcEnd = valueStart + rest.length;
    if (!value && allowNextLines) {
      const collected = [];
      let pos = lineEnd + 1;
      while (pos < work.length && collected.length < 4) {
        let e = work.indexOf('\n', pos);
        if (e === -1) e = work.length;
        const line = work.slice(pos, e).trim();
        if (!line || /^[A-Za-z][A-Za-z #/&-]{0,30}\s*[:=]/.test(line)) break;
        collected.push(line.replace(/[,;]+$/, ''));
        srcEnd = e;
        pos = e + 1;
      }
      value = collected.join(', ');
    }
    if (field === 'lane') {
      const pieces = value.split(/\s*(?:->|\s-\s|\sto\s|\s\/\s)\s*/i).map(cleanLabeledValue);
      if (pieces.length === 2 && pieces[0] && pieces[1]) {
        add('pickup', normalizeLabeled(pieces[0], ctx).text, 1, labelStart, labelStart, srcEnd);
        add('delivery', normalizeLabeled(pieces[1], ctx).text, 1, labelStart, labelStart, srcEnd);
      }
      return;
    }
    value = cleanLabeledValue(value);
    if (!value) return;
    const r = normalizeLabeled(value, ctx);
    if ((weakP || weakD) && (!r.strict || r.partial)) return;
    add(field, r.text, 1, labelStart, labelStart, srcEnd);
  };

  const lineEndAt = (i) => { const e = work.indexOf('\n', i); return e === -1 ? work.length : e; };
  let m;
  LABEL_RE.lastIndex = 0;
  while ((m = LABEL_RE.exec(work))) {
    const labelStart = m.index + m[1].length;
    const valueStart = m.index + m[0].length;
    handleValue(m[2], valueStart, lineEndAt(valueStart), labelStart, true);
  }
  LABEL_DASH_RE.lastIndex = 0;
  while ((m = LABEL_DASH_RE.exec(work))) {
    const valueStart = m.index + m[0].length;
    handleValue(m[1], valueStart, lineEndAt(valueStart), m.index, false);
  }
  LABEL_SPACE_RE.lastIndex = 0;
  while ((m = LABEL_SPACE_RE.exec(work))) {
    const lt = m[2].replace(/\s+/g, ' ');
    const field = IS_PICKUP_LABEL.test(lt) ? 'pickup' : 'delivery';
    const valueStart = m.index + m[0].length;
    const r = readForward(work.slice(valueStart), ctx);
    if (r && r.strict) add(field, r.text, 1, m.index + m[1].length, m.index + m[1].length, valueStart + r.end);
  }

  // Tier 2: lanes written as pairs ("from A to B", "A -> B", "Dallas, TX to Atlanta, GA")
  const CONT_RE = /^\s*,?\s*(?:and\s+)?(?:(?:then\s+)?(?:going|headed|heading|delivering|shipping|moving|traveling|travelling)\s+)?(?:to|into|->)\s+/i;
  const tryContinuation = (afterIdx, pickupText, pickupStart) => {
    const cm = CONT_RE.exec(work.slice(afterIdx));
    if (!cm) return false;
    const rStart = afterIdx + cm[0].length;
    const right = readForward(work.slice(rStart), ctx);
    if (!right) return false;
    add('pickup', pickupText, 2, pickupStart, pickupStart, rStart + right.end);
    add('delivery', right.text, 2, pickupStart, pickupStart, rStart + right.end);
    return true;
  };

  const lineStartAt = (i) => work.lastIndexOf('\n', i - 1) + 1;
  const pairAt = (connStart, connEnd, needStrictLeft, needStrictBoth, relaxedCaps) => {
    const ls = lineStartAt(connStart);
    const left = readBackward(work.slice(ls, connStart), ctx);
    const right = readForward(work.slice(connEnd), ctx);
    if (!left || !right) return;
    if (needStrictBoth && !(left.strict && right.strict)) return;
    if (needStrictLeft && !left.strict) {
      if (!relaxedCaps) return;
      if (!/^[A-Z]/.test(left.text) || !/^[A-Z]/.test(work.slice(connEnd).trim())) return;
    }
    const start = ls + left.start;
    add('pickup', left.text, 2, start, start, connEnd + right.end);
    add('delivery', right.text, 2, start, start, connEnd + right.end);
  };

  const FROM_RE = /\bfrom\s+/gi;
  while ((m = FROM_RE.exec(work))) {
    const s = m.index + m[0].length;
    const left = readForward(work.slice(s), ctx);
    if (!left) continue;
    if (!tryContinuation(s + left.end, left.text, m.index) && left.strict) {
      add('pickup', left.text, 3, m.index, m.index, s + left.end);
    }
  }
  // Reversed lanes: "to 75201 from 43215", "to Tulsa, OK from Dallas, TX".
  // Both sides must be full places (state or ZIP), so "to the dock from 8am" never counts.
  const TO_FROM_RE = /\bto\s+/gi;
  while ((m = TO_FROM_RE.exec(work))) {
    const s = m.index + m[0].length;
    const dest = readForward(work.slice(s), ctx);
    if (!dest || !dest.strict) continue;
    const fm = /^\s*,?\s*from\s+/i.exec(work.slice(s + dest.end));
    if (!fm) continue;
    const oStart = s + dest.end + fm[0].length;
    const origin = readForward(work.slice(oStart), ctx);
    if (!origin || !origin.strict) continue;
    add('delivery', dest.text, 2, m.index, m.index, oStart + origin.end);
    add('pickup', origin.text, 2, m.index, m.index, oStart + origin.end);
  }
  const ARROW_RE = /\s*->\s*/g;
  while ((m = ARROW_RE.exec(work))) pairAt(m.index, m.index + m[0].length, false, false, false);
  const TO_RE = /\s(?:to|thru)\s+/gi;
  while ((m = TO_RE.exec(work))) {
    const ls = lineStartAt(m.index);
    const lineEnd = lineEndAt(m.index);
    const lineText = work.slice(ls, lineEnd);
    const shortLine = lineText.trim().split(/\s+/).length <= 6;
    const relaxed = subjectLines.has(ls) || shortLine;
    pairAt(m.index, m.index + m[0].length, true, false, relaxed);
  }
  const DASH_RE = /\s-\s/g;
  while ((m = DASH_RE.exec(work))) pairAt(m.index, m.index + m[0].length, false, true, false);

  // Tier 3: phrases ("picking up in Dallas", "heading to Tulsa, OK", "out of Reno, NV")
  const HOP_WORD = String.raw`(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|today|tonight|tomorrow|tmrw|(?:mon|tues|wednes|thurs|fri|satur|sun)day)`;
  const DATE_HOP = String.raw`(?:\s+(?:on\s+)?${HOP_WORD}(?:,?\s+${HOP_WORD})?)?`;
  const PICKUP_CUE_RE = new RegExp(
    String.raw`\b(?:(?:pick(?:ing|s|ed)?\s*-?\s*up|pickup|p\/u|pu|load(?:ing|s|ed)?|collect(?:ing|s)?|originat(?:ing|es|e))${DATE_HOP}\s+(?:(?:is|will\s+be|would\s+be|located)\s+)?(?:in|at|from|out\s+of|near|@)|(?:ship(?:s|ping|ped)?|leav(?:ing|es)|depart(?:ing|s)?|coming|comes|mov(?:ing|es))${DATE_HOP}\s+(?:from|out\s+of)|(?:origin|pickup|pick\s*up|shipper|pu)\s+(?:is|will\s+be|=))\s+`,
    'gi');
  const DELIVERY_CUE_RE = new RegExp(
    String.raw`\b(?:(?:going|goes|headed|heading|bound|destined|deliver(?:ing|s|ed|y)?|drop(?:s|ped|ping)?(?:\s*-?\s*off)?|consigned|arriv(?:ing|es|e)|unload(?:ing|s)?|receiv(?:ing|er))${DATE_HOP}\s+(?:(?:is|will\s+be|would\s+be|located)\s+)?(?:off\s+)?(?:to|in|at|into|for|near|@)|(?:ship(?:s|ping|ped)?|mov(?:ing|es|e)|travel(?:l?ing|s)?|run(?:ning|s)?)${DATE_HOP}\s+(?:to|into)|(?:destination|dest|delivery|consignee|receiver)\s+(?:is|will\s+be|=))\s+`,
    'gi');
  while ((m = PICKUP_CUE_RE.exec(work))) {
    const s = m.index + m[0].length;
    const r = readForward(work.slice(s), ctx);
    if (!r) continue;
    if (!tryContinuation(s + r.end, r.text, m.index)) add('pickup', r.text, 3, m.index, m.index, s + r.end);
  }
  // Cues that only count when a full place (with state or ZIP) follows, because the same words
  // also come before times and things: "ready at 8am", "pick up time", "deliver Monday".
  const STRICT_CUES = [
    ['pickup', new RegExp(String.raw`\b(?:shipper|origin)\s+(?:is\s+)?(?:located\s+)?(?:in|at)\s+`, 'gi')],
    ['pickup', new RegExp(String.raw`\bready${DATE_HOP}\s+(?:at|in|from)\s+`, 'gi')],
    ['pickup', /\b(?:pick\s*-?\s*up|pickup|p\/u)[ ]+(?!(?:in|at|from|out|on|by|is|will|date|time)\b)/gi],
    ['delivery', /\b(?:deliver|drop(?:\s*-?\s*off)?)[ ]+(?!(?:to|in|at|on|by|is|will|date|time)\b)/gi],
  ];
  for (const [field, re] of STRICT_CUES) {
    re.lastIndex = 0;
    while ((m = re.exec(work))) {
      const s = m.index + m[0].length;
      const r = readForward(work.slice(s), ctx);
      if (r && r.strict) add(field, r.text, 3, m.index, m.index, s + r.end);
    }
  }

  const OUT_OF_RE = /\bout\s+of\s+/gi;
  while ((m = OUT_OF_RE.exec(work))) {
    const s = m.index + m[0].length;
    const r = readForward(work.slice(s), ctx);
    if (r && r.strict && !tryContinuation(s + r.end, r.text, m.index)) {
      add('pickup', r.text, 3, m.index, m.index, s + r.end);
    }
  }
  while ((m = DELIVERY_CUE_RE.exec(work))) {
    const s = m.index + m[0].length;
    const r = readForward(work.slice(s), ctx);
    if (r) add('delivery', r.text, 3, m.index, m.index, s + r.end);
  }

  return cands;
}

const sameish = (a, b) => {
  const na = a.toLowerCase().replace(/[^a-z0-9]/g, '');
  const nb = b.toLowerCase().replace(/[^a-z0-9]/g, '');
  return na.includes(nb) || nb.includes(na);
};

function pickLocation(cands, field) {
  const list = cands
    .filter((c) => c.field === field)
    .sort((a, b) => a.tier - b.tier || a.index - b.index);
  if (!list.length) return { value: null, source: '', notes: [] };
  const best = list[0];
  // Other places this email names for the same field (e.g. a second load).
  const others = [];
  for (const c of [...list].sort((a, b) => a.index - b.index)) {
    if (sameish(c.text, best.text)) continue;
    if (others.some((o) => sameish(o, c.text))) continue;
    others.push(c.text);
  }
  const notes = others.length ? [`The email also mentions ${others.join('; ')}.`] : [];
  return { value: best.text, source: best.source, notes };
}

// ---------------------------------------------------------------------------
// Pickup date
// ---------------------------------------------------------------------------

const MONTH_SRC = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const WEEKDAY_SRC = String.raw`(sunday|monday|tuesday|wednesday|thursday|friday|saturday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun)`;
const MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const monthNum = (s) => MON_SHORT.findIndex((x) => x.toLowerCase() === s.slice(0, 3).toLowerCase()) + 1;
const weekdayNum = (s) => WD_SHORT.findIndex((x) => x.toLowerCase() === s.slice(0, 3).toLowerCase());

const dayNum = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
const fromDayNum = (n) => {
  const dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
};
const validYMD = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && fromDayNum(dayNum(y, m, d)).d === d;
const dow = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const fmtDate = ({ y, m, d }) => `${WD_SHORT[dow(y, m, d)]}, ${MON_SHORT[m - 1]} ${d}, ${y}`;
const fmtShort = ({ y, m, d }) => `${WD_SHORT[dow(y, m, d)]}, ${MON_SHORT[m - 1]} ${d}`;
const isoDate = ({ y, m, d }) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const YEAR_SRC = String.raw`(20[2-9]\d)\b(?!\s*(?:lbs?|#|pounds|kgs?))`;

/** Finds explicit calendar dates ("12/3", "Dec 3rd", "2026-12-04", "3 Dec 2026"). */
function findExplicitDates(text) {
  const raw = [];
  const run = (re, fn) => { re.lastIndex = 0; let m; while ((m = re.exec(text))) { const r = fn(m); if (r) raw.push({ index: m.index, end: m.index + m[0].length, raw: m[0], ...r }); } };
  run(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g, (m) => ({ y: +m[1], m: +m[2], d: +m[3] }));
  run(/(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/-]|\.\d)/g, (m) => {
    const y = m[4].length === 2 ? 2000 + +m[4] : +m[4];
    return { y, m: +m[1], d: +m[3] };
  });
  run(/(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/]|\.\d)/g, (m) => {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 12);
    if (/^\s*(?:truck|load|trailer|pallet|skid|plt|day|hr|hour|mile|ton|of\b)/i.test(after)) return null;
    if (/\d\s$/.test(text.slice(Math.max(0, m.index - 2), m.index))) return null; // "1 1/2"
    return { y: null, m: +m[1], d: +m[2] };
  });
  run(new RegExp(String.raw`\b${MONTH_SRC}\s*(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s*${YEAR_SRC})?`, 'gi'),
    (m) => ({ y: m[3] ? +m[3] : null, m: monthNum(m[1]), d: +m[2] }));
  run(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?${MONTH_SRC}\b(?:,?\s*${YEAR_SRC})?`, 'gi'),
    (m) => ({ y: m[3] ? +m[3] : null, m: monthNum(m[2]), d: +m[1] }));

  raw.sort((a, b) => a.index - b.index || (b.end - b.index) - (a.end - a.index));
  const kept = [];
  for (const r of raw) {
    if (kept.some((k) => r.index < k.end && k.index < r.end)) continue;
    kept.push(r);
  }
  return kept;
}

function parseHeaderDate(value) {
  const found = findExplicitDates(value).find((x) => x.y && validYMD(x.y, x.m, x.d));
  return found ? { y: found.y, m: found.m, d: found.d } : null;
}

const PICKUP_KW = /\b(?:pick\s*-?\s*ups?|pickup|picking|picks|p\/u|pu|ship(?:s|ping|ped)?|ready|avail(?:able|ability)?|load(?:s|ing|ed)?|collect(?:ion|ing)?|tender(?:ed)?|leav(?:e|es|ing)|depart(?:s|ing|ure)?|orig(?:in)?)\b/gi;
const DELIVERY_KW = /\b(?:deliver(?:y|ies|s|ed|ing)?|del|drop(?:s|ping|ped)?(?:\s*-?\s*off)?|dest(?:ination)?|due|arriv(?:e|es|al|ing)|eta|consignee|receiv(?:e|er|ing)|unload(?:ing)?|there\s+by|must\s+be\s+there|needs?\s+(?:it\s+|to\s+be\s+)?there|no\s+later\s+than|nlt|dd)\b/gi;
const IGNORE_KW = /\b(?:quote|quotes|quoting|quoted|rate|rates|pricing|price|reply|respond|response|back\s+to\s+(?:me|us)|let\s+(?:me|us)\s+know|call\s+(?:me|us)|valid|expire[sd]?|invoice[ds]?|paid|dated|received|sent)\b/gi;

/** Decides whether a date in the email is about pickup, delivery, or something else. */
function classifyDate(text, start, end) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  let before = text.slice(Math.max(lineStart, start - 80), start);
  const cut = Math.max(before.lastIndexOf('. '), before.lastIndexOf('; '),
    before.lastIndexOf('! '), before.lastIndexOf('? '));
  if (cut !== -1) before = before.slice(cut + 2);
  let best = null;
  for (const [kind, re] of [['pickup', PICKUP_KW], ['delivery', DELIVERY_KW], ['ignore', IGNORE_KW]]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(before))) {
      const e = m.index + m[0].length;
      // "DEL: Atlanta GA" labels a place, so it says nothing about a date further along.
      const labelsSomethingElse = /^\s*[:=]\s*[A-Za-z]/.test(before.slice(e)) &&
        !/^\s*[:=]\s*(?:today|tomorrow|tonight|next|this|asap|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(before.slice(e));
      if (labelsSomethingElse) continue;
      if (!best || e > best.end) best = { kind, end: e };
    }
  }
  // "quote today" / "pricing asap" is about the reply; "quote ... on 12/15" or "quote for 12/9" is the load.
  if (best && best.kind === 'ignore' &&
      (/\bfor\b/i.test(before.slice(best.end)) || before.length - best.end > 12)) best = null;
  if (!best || best.kind === 'ignore') {
    const lineEnd = text.indexOf('\n', end);
    const after = text.slice(end, Math.min(lineEnd === -1 ? text.length : lineEnd, end + 25));
    const am = /^\s*[-,(]?\s*(pick\s*-?\s*up|pickup|pu|p\/u|ship|load|ready|deliver|delivery|del|drop|eta|arriv)/i.exec(after);
    if (am) return /^(deliver|delivery|del|drop|eta|arriv)/i.test(am[1]) ? 'delivery' : 'pickup';
  }
  if (!best) return /\b(?:by|before|no\s+later\s+than|nlt)\s*$/i.test(before) ? 'delivery' : 'neutral';
  return best.kind;
}

function findPickupDate(work, ref, refFromEmail, today) {
  const refN = dayNum(ref.y, ref.m, ref.d);
  const refLabel = refFromEmail ? `the email's date (${fmtShort(ref)})` : `today (${fmtShort(ref)})`;
  const mentions = [];

  for (const x of findExplicitDates(work)) {
    let { y } = x;
    const yearGiven = !!y;
    if (!y) {
      y = ref.y;
      if (validYMD(y, x.m, x.d) && dayNum(y, x.m, x.d) < refN - 30) y += 1;
    }
    if (!validYMD(y, x.m, x.d)) continue;
    mentions.push({ ...x, kind: 'date', date: { y, m: x.m, d: x.d }, yearGiven });
  }
  const explicit = [...mentions];

  // Weekday names: either part of an explicit date ("Monday Dec 7") or a relative day ("ready Friday")
  const WD_RE = new RegExp(String.raw`\b(?:(next|this|coming)\s+)?${WEEKDAY_SRC}\b`, 'gi');
  let m;
  while ((m = WD_RE.exec(work))) {
    const name = m[2];
    const start = m.index;
    const end = m.index + m[0].length;
    if (/^(sat|sun)$/i.test(name) && !m[1] && name[0] !== name[0].toUpperCase()) continue;
    const after = work.slice(end, end + 14);
    const beforeText = work.slice(Math.max(0, start - 10), start);
    if (new RegExp(String.raw`^\s*(?:-|to|thru|through)\s*${WEEKDAY_SRC}\b`, 'i').test(after)) continue;
    if (/(?:-|\bto|\bthru|\bthrough)\s*$/i.test(beforeText) && new RegExp(`${WEEKDAY_SRC}\\s*(?:-|to|thru|through)\\s*$`, 'i').test(work.slice(Math.max(0, start - 20), start))) continue;
    const wd = weekdayNum(name);
    const attached = explicit.find((x) =>
      (x.index >= end && /^[\s,]*$/.test(work.slice(end, x.index)) && x.index - end <= 3) ||
      (x.end <= start && /^[\s,(]*$/.test(work.slice(x.end, start)) && start - x.end <= 3));
    if (attached) {
      attached.weekdayGiven = wd;
      if (start < attached.index) attached.index = start;
      continue;
    }
    let delta = (wd - dow(ref.y, ref.m, ref.d) + 7) % 7;
    if (m[1] && m[1].toLowerCase() === 'next' && delta === 0) delta = 7;
    mentions.push({ index: start, end, raw: m[0], kind: 'relative', date: fromDayNum(refN + delta) });
  }

  const REL_RE = /\b(today|tonight|tomorrow|tomm?orr?ow|tmrw|tmw|2morrow)\b/gi;
  while ((m = REL_RE.exec(work))) {
    const plus = /^(today|tonight)$/i.test(m[1]) ? 0 : 1;
    mentions.push({ index: m.index, end: m.index + m[0].length, raw: m[0], kind: 'relative', date: fromDayNum(refN + plus) });
  }
  const ASAP_RE = /\b(asap|a\.s\.a\.p\.?|immediately|right away|ready now)(?!\w)/gi;
  while ((m = ASAP_RE.exec(work))) {
    mentions.push({ index: m.index, end: m.index + m[0].length, raw: m[0], kind: 'asap' });
  }
  const WEEK_RE = /\bnext\s+week\b/gi;
  while ((m = WEEK_RE.exec(work))) {
    mentions.push({ index: m.index, end: m.index + m[0].length, raw: m[0], kind: 'week' });
  }

  for (const x of mentions) {
    x.ctx = classifyDate(work, x.index, x.end);
    if (x.kind === 'asap' && /ready now/i.test(x.raw) && x.ctx === 'neutral') x.ctx = 'pickup';
  }
  mentions.sort((a, b) => a.index - b.index);

  const firstOf = (pred) => mentions.find(pred);
  const best =
    firstOf((x) => x.ctx === 'pickup') ||
    firstOf((x) => x.ctx === 'neutral' && (x.kind === 'date' || x.kind === 'relative')) ||
    firstOf((x) => x.ctx === 'neutral');
  if (!best) return { value: null, source: '', notes: [] };

  const notes = [];
  let value;
  let iso = null;
  if (best.kind === 'asap') {
    value = 'ASAP';
    notes.push('No calendar date given.');
  } else if (best.kind === 'week') {
    value = 'Next week';
    notes.push('No exact day given.');
  } else {
    value = fmtDate(best.date);
    iso = isoDate(best.date);
    if (best.kind === 'relative') {
      notes.push(`The email says "${best.raw.trim()}", counted from ${refLabel}.`);
    } else {
      if (!best.yearGiven && best.date.y !== ref.y) {
        notes.push(`No year in the email; assumed ${best.date.y}.`);
      }
      if (best.weekdayGiven != null && best.weekdayGiven !== dow(best.date.y, best.date.m, best.date.d)) {
        notes.push(`The email says ${WD_LONG[best.weekdayGiven]}, but ${MON_SHORT[best.date.m - 1]} ${best.date.d}, ${best.date.y} is a ${WD_LONG[dow(best.date.y, best.date.m, best.date.d)]}. Check with the customer.`);
      }
    }
    // Compared with the day the broker reads it, so an email that sat unread is caught too.
    const now = { y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() };
    if (dayNum(best.date.y, best.date.m, best.date.d) < dayNum(now.y, now.m, now.d)) {
      notes.push(`This date has already passed (today is ${fmtShort(now)}). Ask the customer for a new pickup date.`);
    }
  }
  const otherPickups = mentions.filter((x) => x !== best && x.ctx === 'pickup' && x.date &&
    (!best.date || dayNum(x.date.y, x.date.m, x.date.d) !== dayNum(best.date.y, best.date.m, best.date.d)));
  if (otherPickups.length) {
    notes.push(`The email also mentions ${otherPickups.map((x) => fmtShort(x.date)).join('; ')}.`);
  }
  return { value, iso, source: snippet(work, best.index, best.end), notes };
}

// ---------------------------------------------------------------------------
// Weight
// ---------------------------------------------------------------------------

const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)`;
const UNIT = String.raw`(lbs?|pounds?|#|kgs?|kilos?|kilograms?|metric\s+tons?|tonnes?|tons?|mt)`;
const COUNT_NOUN = String.raw`(?:pallets?|plts?|skids?|pcs?|pieces?|crates?|units?|totes?|drums?|boxes|bags|cartons?)`;
const toNum = (s) => Number(String(s).replace(/,/g, ''));

function unitInfo(unit) {
  const u = unit.toLowerCase().replace(/\s+/g, ' ');
  if (/^(lbs?|pounds?|#)$/.test(u)) return { name: 'lb', toLb: 1 };
  if (/^(kgs?|kilos?|kilograms?)$/.test(u)) return { name: 'kg', toLb: 2.20462 };
  if (/^(metric tons?|tonnes?|mt)$/.test(u)) return { name: 'tonnes', toLb: 2204.62 };
  return { name: 'tons', toLb: 2000 };
}

function describeWeight(a, b, unit) {
  // a, b: amounts in the given unit (b is the top of a range, or null)
  const u = unitInfo(unit);
  const lbA = Math.round(a * u.toLb);
  const lbB = b != null ? Math.round(b * u.toLb) : null;
  const lbText = lbB != null ? `${fmtNum(lbA)}–${fmtNum(lbB)} lb` : `${fmtNum(lbA)} lb`;
  if (u.name === 'lb') return { value: lbText, lbs: lbB ?? lbA };
  const amt = b != null ? `${fmtNum(a, 2)}–${fmtNum(b, 2)}` : fmtNum(a, 2);
  const approx = u.name === 'tons' ? '' : '≈';
  return { value: `${amt} ${u.name} (${approx}${lbText})`, lbs: lbB ?? lbA };
}

function findWeight(work) {
  const cands = [];
  const approxBefore = (idx) => /\b(?:approx(?:imately)?|about|around|roughly|abt|appx|apx|est(?:imated)?)\s*$|~\s*$/i
    .test(work.slice(Math.max(0, idx - 16), idx));
  const totalBefore = (idx) => /\b(?:total|gross|grand\s+total|all\s+in|altogether)\b[^\n.]{0,15}$/i
    .test(work.slice(Math.max(0, idx - 25), idx));

  const overlaps = (start) => cands.some((c) => c.index <= start && start < c.end);
  // "rate 10-15k", "$12k budget": money, not weight.
  const moneyBefore = (idx) => /(?:rate|budget|price|pay|paying|usd|insur\w*|value|miles|revenue|cost|\$)\W*\w*\W*$/i
    .test(work.slice(Math.max(0, idx - 25), idx));
  const MONEY_AFTER_RE = /^\s*(?:miles?|mi\b|units?|cases?|value|usd|dollars?|budget)/i;
  let m;

  // Ranges first, so a single end of "from 10k to 15k" or "between 10,000 and 15,000 lbs"
  // is never read as the whole weight. A unit or "k" must be there; "and" needs "between".
  const RANGE_RE = new RegExp(String.raw`(?<![\w.,$])(?:(from|between)\s+)?${NUM}\s*(k|thousand)?\s*${UNIT}?\s*(-|–|to|and)\s*${NUM}\s*(k|thousand)?\s*${UNIT}?(?![A-Za-z\d])`, 'gi');
  while ((m = RANGE_RE.exec(work))) {
    const [, lead, n1, k1, u1, joiner, n2, k2, u2] = m;
    if (!(k1 || k2 || u1 || u2)) continue;
    if (/^and$/i.test(joiner) && !/^between$/i.test(lead || '')) continue;
    if (u1 && u2 && unitInfo(u1).name !== unitInfo(u2).name) continue;
    if (!(u1 || u2) && (moneyBefore(m.index) || MONEY_AFTER_RE.test(work.slice(m.index + m[0].length)))) continue;
    let a = toNum(n1) * (k1 ? 1000 : 1);
    const b = toNum(n2) * (k2 ? 1000 : 1);
    if (k2 && !k1 && a < 1000) a *= 1000; // "10-15k"
    if (!a || !(b > a)) continue;
    const numStart = m.index + m[0].search(/\d/);
    cands.push({ index: numStart, end: m.index + m[0].length, a, b, unit: u1 || u2 || null, kind: 'range', k: !!(k1 || k2) });
  }

  const UNIT_RE = new RegExp(String.raw`(?<![\w.,$])${NUM}(?:\s*(?:-|to)\s*${NUM})?\s*(k|thousand)?\s*${UNIT}(?![A-Za-z])`, 'gi');
  while ((m = UNIT_RE.exec(work))) {
    if (overlaps(m.index)) continue;
    const mult = m[3] ? 1000 : 1;
    let a = toNum(m[1]);
    let b = m[2] ? toNum(m[2]) : null;
    if (b != null && mult === 1000 && a < 1000) a *= 1000;
    else a *= mult;
    if (b != null) b *= mult;
    if (!a) continue;
    cands.push({ index: m.index, end: m.index + m[0].length, a, b, unit: m[4], kind: 'unit' });
  }

  const LABEL_W_RE = new RegExp(String.raw`\b(?:weight|wt|weighs|weighing|gross(?:\s+weight)?|total\s+weight)\b\s*[:=-]?\s*(?:is\s+|of\s+)?(?:approx(?:imately)?|about|around|roughly|~|est(?:imated)?|apx|abt|appx)?[\s~]*${NUM}\s*(k|thousand)?(?![\d,.]|\s*(?:lbs?|pounds?|#|kgs?|kilos?|kilograms?|tons?|tonnes?|mt|%|ft|feet|in|'|"|pallets?|plts?|skids?|pcs?|pieces?)\b)`, 'gi');
  while ((m = LABEL_W_RE.exec(work))) {
    const numStart = m.index + m[0].search(/\d/);
    if (overlaps(numStart)) continue;
    const n = toNum(m[1]) * (m[2] ? 1000 : 1);
    if (!n) continue;
    cands.push({ index: numStart, end: m.index + m[0].length, a: n, b: null, unit: null, kind: 'label', k: !!m[2] });
  }

  const BARE_K_RE = /(?<![\w.,$])(\d{1,3}(?:\.\d+)?)\s*k\b(?!\s*(?:lbs?|pounds?|#|kgs?|kilos?|tons?|tonnes?|miles?|mi\b|units?|cases?|pcs?|pieces?|cartons?|bottles?|pallets?|skids?|loads?|value|usd|dollars?|budget))/gi;
  while ((m = BARE_K_RE.exec(work))) {
    if (overlaps(m.index)) continue;
    if (moneyBefore(m.index)) continue;
    cands.push({ index: m.index, end: m.index + m[0].length, a: toNum(m[1]) * 1000, b: null, unit: null, kind: 'bare' });
  }
  if (!cands.length) return { value: null, source: '', notes: [] };

  cands.sort((x, y) => x.index - y.index);
  const best = cands.find((c) => totalBefore(c.index)) || cands[0];
  const notes = [];
  let desc;
  if (best.unit) {
    desc = describeWeight(best.a, best.b, best.unit);
  } else if (best.a >= 100 || best.k || best.kind === 'bare') {
    desc = describeWeight(best.a, best.b, 'lb');
    notes.push('The email gives no unit; read as pounds.');
  } else {
    desc = { value: `${fmtNum(best.a, 2)} (no unit)`, lbs: null };
    notes.push('The email gives no unit. Check with the customer.');
  }

  // Per-pallet weights: "26 pallets @ 1,500 lbs each"
  const after = work.slice(best.end, best.end + 30);
  const beforeText = work.slice(Math.max(0, best.index - 40), best.index);
  const atMatch = new RegExp(String.raw`(\d{1,3}(?:,\d{3})+|\d+)\s*(?:x\s*)?${COUNT_NOUN}?\s*(?:x|×|@)\s*$`, 'i').exec(beforeText);
  const eachAfter = new RegExp(String.raw`^\s*(?:each|ea\b|apiece|per\s+(?:pallet|plt|skid|piece|pc|unit|crate|box|tote|drum|bag|carton)|\/\s*(?:pallet|plt|skid|pc|piece|unit))`, 'i').test(after);
  if ((atMatch || eachAfter) && best.b == null && desc.lbs) {
    let count = atMatch ? toNum(atMatch[1]) : null;
    if (!count) {
      const ls = work.lastIndexOf('\n', best.index) + 1;
      let le = work.indexOf('\n', best.end);
      if (le === -1) le = work.length;
      const cm = new RegExp(String.raw`(\d+)\s*${COUNT_NOUN}\b`, 'i').exec(work.slice(ls, le));
      if (cm) count = +cm[1];
    }
    if (count && count > 1) {
      const each = desc.value;
      desc = { value: `${fmtNum(desc.lbs * count)} lb`, lbs: desc.lbs * count };
      notes.unshift(`${count} × ${each} each.`);
    } else {
      desc = { value: `${desc.value} each`, lbs: null };
      notes.unshift("Weight is per piece; the email doesn't say how many.");
    }
  }
  if (approxBefore(best.index)) notes.push('The email says this is approximate.');
  return { value: desc.value, lbs: desc.lbs, source: snippet(work, best.index, best.end), notes };
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * True when a queued pickup date (as shown, e.g. "Wed, Nov 18, 2026", or typed with a year)
 * is before today. Values without a full date ("ASAP", "11/18") are never called passed.
 * @param {string|null} value
 * @param {Date} [today]
 */
export function pickupDatePassed(value, today = new Date()) {
  const date = value ? parseHeaderDate(value) : null;
  if (!date) return false;
  return dayNum(date.y, date.m, date.d) < dayNum(today.getFullYear(), today.getMonth() + 1, today.getDate());
}

/**
 * @param {string} rawText  the pasted email
 * @param {{ today?: Date }} [options]  `today` is used for words like "tomorrow"
 *   when the email has no Date:/Sent: header.
 */
export function parseQuoteEmail(rawText, options = {}) {
  const today = options.today instanceof Date ? options.today : new Date();
  const text = prepare(rawText);
  const ctx = { shouty: isShouty(text) };

  // Blank out e-mail header lines and "On ... wrote:" lines so they aren't read as load details.
  let work = text;
  let refDate = null;
  const subjectLines = new Set();
  const blank = (start, end) => { work = work.slice(0, start) + ' '.repeat(end - start) + work.slice(end); };
  let pos = 0;
  for (const line of text.split('\n')) {
    const start = pos;
    const end = pos + line.length;
    pos = end + 1;
    const t = line.trim();
    const hm = /^(from|to|cc|bcc|sent|date|reply-to)\s*:\s*(.*)$/i.exec(t);
    if (hm) {
      const key = hm[1].toLowerCase();
      const val = hm[2];
      const header = /@|</.test(val) || ['sent', 'cc', 'bcc', 'reply-to'].includes(key) ||
        (key === 'date' && /\d{1,2}:\d{2}/.test(val));
      if (header) {
        if ((key === 'sent' || key === 'date') && !refDate) refDate = parseHeaderDate(val);
        blank(start, end);
        continue;
      }
    }
    if (/^subject\s*:/i.test(t)) subjectLines.add(start);
    if (/\bwrote:\s*$/i.test(t) || /^on\s.{0,80}\d{1,2}:\d{2}/i.test(t) ||
        /^-{2,}\s*(?:original message|forwarded message)/i.test(t) || /^sent from my\b/i.test(t)) {
      blank(start, end);
    }
  }

  const ref = refDate || { y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() };
  const locations = collectLocations(work, ctx, subjectLines);

  return {
    pickup: pickLocation(locations, 'pickup'),
    delivery: pickLocation(locations, 'delivery'),
    weight: findWeight(work),
    pickupDate: findPickupDate(work, ref, !!refDate, today),
  };
}
