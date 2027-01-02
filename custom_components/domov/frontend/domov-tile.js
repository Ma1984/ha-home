/**
 * Domov – tiles for the whole house.
 *
 * Every purpose has its own card (custom:domov-climate, custom:domov-device, custom:domov-button …, see CARDS), so that each offers only settings
 * that make sense together. All of them are painted by one class and therefore look the same. A card gets its entities in its own settings, there is
 * nothing to prepare elsewhere: ranges of the day, trends and times come from the history of Home Assistant.
 *
 * Only what is common (sizes, limits, allowed users) comes from /config/domov.yaml through the "domov/settings" websocket subscription.
 *
 *   type: custom:domov-climate
 *   temperature: sensor.bedroom_temperature
 *   humidity: sensor.bedroom_humidity
 */

const VERSION = '1.7.0';
const BAD = ['unknown', 'unavailable', undefined, null, ''];
const DAY = 86400000;
const NBSP = '&nbsp;';
const CACHE_KEY = 'domov-settings';

// ---------------------------------------------------------------------------------------------------------------- settings

const DEFAULTS = {
  tiles: {
    value_size: 22, unit_size: 16, name_size: 14, strip_size: 12, icon_size: 24, padding: 14, strip_height: 28,
    neutral_strip: 6, warning_strip: 35, warning_background: 18,
  },
  limits: { temperature_drop: 1, cold_below: 19, warm_above: 26, dry_below: 40, humid_above: 65, corner_humid_above: 90, idle_power: 20, idle_seconds: 75, pollution_level: 3, battery_low: 20, battery_empty: 10, filter_low: 25 },
  // What a colour does: none, strip (and the icon) or the whole tile. Any other colour is like a strip.
  colors: { grey: 'none', green: 'strip', orange: 'strip', red: 'tile', blue: 'tile', amber: 'tile' },
  // Air: the highest value of the grades 1 to 4, anything above is 5.
  air: { voc_ppb: [65, 220, 660, 2200], voc_ug: [300, 1000, 3000, 10000], pm25: [10, 20, 25, 50], pm10: [20, 40, 50, 100], co2: [800, 1000, 1400, 2000], aqi: [50, 100, 150, 200], colors: ['green', 'green', 'orange', 'red', 'red'] },
  graphs: { temperature: { color: '#ff9800', range: [19, 23] }, humidity: { color: '#2196f3', range: [55, 75] }, air: { color: '#26a69a' } },
  access: { users: [], message: 'Tohle může jen správce.' },
  sources: {},
  network: {},
  programs: {},
};

const merge = (base, extra) => {
  const out = { ...base };
  for (const [key, value] of Object.entries(extra || {})) {
    const both = value && typeof value === 'object' && !Array.isArray(value) && out[key] && typeof out[key] === 'object' && !Array.isArray(out[key]);
    out[key] = both ? merge(out[key], value) : value ?? out[key];
  }
  return out;
};

const store = {
  data: merge(DEFAULTS, {}),
  tiles: new Set(),
  loaded: false,
  connection: null,

  init() {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        this.data = merge(DEFAULTS, JSON.parse(cached));
        this.loaded = true;
      }
    } catch (_) { /* storage is only a convenience for the first paint */ }
  },

  connect(hass) {
    this.hass = hass;
    if (this.connection === hass.connection) {
      return;
    }
    this.connection = hass.connection;
    hass.connection.subscribeMessage((settings) => {
      this.data = merge(DEFAULTS, settings);
      this.loaded = true;
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(settings));
      } catch (_) { /* see above */ }
      this.tiles.forEach((tile) => tile.refresh(true));
    }, { type: 'domov/settings' }).catch((err) => console.error('domov: settings are not available', err));
  },

};
store.init();
setInterval(() => store.tiles.forEach((tile) => tile.refresh(true)), 60000);

// ----------------------------------------------------------------------------------------------------------------- helpers

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const upperFirst = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);
const number = (value, digits = 0, min = 0) => {
  const n = value === null || value === '' ? NaN : Number(value);
  return !isFinite(n) ? '?' : n.toLocaleString('cs-CZ', { maximumFractionDigits: digits, minimumFractionDigits: min }).replace('-', '−');
};
const clock = (date) => date.toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });
const midnight = (date) => new Date(date).setHours(0, 0, 0, 0);
const daysAgo = (date) => Math.round((midnight(new Date()) - midnight(date)) / DAY);
const dayName = (date) => ({ 0: 'dnes', 1: 'včera', '-1': 'zítra' }[daysAgo(date)] || `${date.getDate()}.${date.getMonth() + 1}.`);
const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n < 5 ? few : many}`;
const mix = (color, percent, base = 'transparent') => `color-mix(in srgb, var(--${color}-color) ${percent}%, ${base})`;
const parseDate = (value) => new Date(typeof value === 'string' ? value.replace(' ', 'T') : value);

const ago = (value) => {
  const hours = Math.round((Date.now() - parseDate(value)) / 36e5);
  return isNaN(hours) ? '?' : hours < 1 ? 'Před chvílí' : hours < 48 ? `Před ${hours} ${hours === 1 ? 'hodinou' : 'hodinami'}` : `Před ${Math.round(hours / 24)} dny`;
};
/** How long something runs: "30 h", "10 dní". */
const running = (hours) => (isNaN(hours) ? '?' : hours < 48 ? `${Math.floor(hours)} h` : `${Math.floor(hours / 24)} ${Math.floor(hours / 24) < 5 ? 'dny' : 'dní'}`);
const numbers = (value) => String(value).match(/\d+(?:[.,]\d+)?/g) || [];
const parts = (value) => String(value).split(' · ');

/** Formats usable after "|" in a text: {sensor.x|1}, {sensor.x|when} … More of them can follow one another: {sensor.x|last|lower}. */
const FORMATS = {
  auto: (v) => number(v, Math.abs(v) >= 100 ? 0 : 1),
  power: (v) => (isNaN(parseFloat(v)) ? '?' : v < 1000 ? `${number(v)} W` : `${number(v / 1000, 1, 1)} kW`),
  num1: (v) => numbers(v)[0]?.replace('.', ',') ?? '?',
  num2: (v) => numbers(v)[1]?.replace('.', ',') ?? '?',
  part1: (v) => parts(v)[0],
  last: (v) => parts(v).at(-1),
  days: (v) => {
    const [, d, h] = /(\d+)d\s+(\d+)h/.exec(v) || [];
    return d === undefined ? v : running(d * 24 + Number(h));
  },
  since: ago,
  day: (v) => (isNaN(parseDate(v)) ? '?' : upperFirst(dayName(parseDate(v)))),
  time: (v) => (isNaN(parseDate(v)) ? '?' : clock(parseDate(v))),
  when: (v) => (isNaN(parseDate(v)) ? '?' : `${upperFirst(dayName(parseDate(v)))} ${clock(parseDate(v))}`),
  date: (v) => (isNaN(parseDate(v)) ? '?' : `${parseDate(v).getDate()}.${parseDate(v).getMonth() + 1}. ${clock(parseDate(v))}`),
  ago: (v) => {
    const d = daysAgo(parseDate(v));
    return isNaN(d) ? '?' : d <= 0 ? 'Dnes' : d === 1 ? 'Včera' : `Před ${d} dny`;
  },
  uptime: (v) => running((Date.now() - parseDate(v)) / 36e5),
  first: (v) => (BAD.includes(v) ? '?' : upperFirst(String(v))),
  lower: (v) => (BAD.includes(v) ? '?' : String(v).toLowerCase()),
};

/** Gives access to states and remembers which entities a tile reads, so that it repaints only when one of them changes. */
class Reader {
  constructor() {
    this.used = new Map();
    this.all = false;
    this.states = new Proxy({}, {
      get: (_, id) => this.get(id),
      has: (_, id) => id in this.hass.states,
      ownKeys: () => {
        this.all = true;
        return Reflect.ownKeys(this.hass.states);
      },
      getOwnPropertyDescriptor: (_, id) => (id in this.hass.states ? { value: this.hass.states[id], enumerable: true, configurable: true } : undefined),
    });
  }

  get(id) {
    if (typeof id !== 'string') {
      return undefined;
    }
    const state = this.hass.states[id];
    this.used.set(id, state);
    return state;
  }

  state(id) { return this.get(id)?.state; }

  is(id, value) { return this.state(id) === value; }

  num(id) {
    const value = this.state(id);
    return BAD.includes(value) ? NaN : Number(value);
  }

  attr(id, name) { return this.get(id)?.attributes?.[name]; }

  changed(hass) {
    if (this.all && this.hass.states !== hass.states) {
      return true;
    }
    for (const [id, state] of this.used) {
      if (hass.states[id] !== state) {
        return true;
      }
    }
    return false;
  }
}

/** Evaluates everything a tile can have in its configuration: texts with {placeholders}, maps by state, colour rules, JS. */
class Evaluator {
  constructor(config, reader, element) {
    this.config = config;
    this.reader = reader;
    this.element = element;
  }

  get entity() { return this.reader.get(this.config.entity); }

  js(code, extra = {}) {
    if (!Evaluator.cache.has(code)) {
      Evaluator.cache.set(code, new Function('entity', 'states', 'hass', 'variables', code.replace(/^\s*\[\[\[/, '').replace(/\]\]\]\s*$/, '')));
    }
    try {
      return Evaluator.cache.get(code).call(this.element, this.entity, this.reader.states, this.reader.hass, extra);
    } catch (err) {
      console.warn('domov-tile: error in template', this.config.name || this.config.entity, err);
      return undefined;
    }
  }

  isJs(value) { return typeof value === 'string' && value.trimStart().startsWith('[[['); }

  /** "sensor.x" → state, "sensor.x.attribute" → attribute, "" → state of the tile entity, ".attribute" → its attribute. */
  raw(path) {
    if (path === '') {
      return this.reader.state(this.config.entity);
    }
    if (path.startsWith('.')) {
      return this.nested(this.config.entity, path.slice(1).split('.'));
    }
    const [domain, id, ...attribute] = path.split('.');
    return attribute.length ? this.nested(`${domain}.${id}`, attribute) : this.reader.state(`${domain}.${id}`);
  }

  nested(entity, path) {
    return path.reduce((value, key) => value?.[key], this.reader.get(entity)?.attributes);
  }

  /** Sensors and numbers joined by " + ", " - ", " * " or " / ", without brackets. Anything unknown makes the result unknown. */
  calculate(text) {
    const value = (item) => (/^-?[\d.]+$/.test(item) ? Number(item) : ((v) => (BAD.includes(v) ? NaN : parseFloat(v)))(this.raw(item)));
    const [first, ...rest] = String(text).trim().split(/\s+([-+*/])\s+/);
    const sum = [value(first)];
    for (let i = 0; i < rest.length; i += 2) {
      const n = value(rest[i + 1]);
      if (rest[i] === '*' || rest[i] === '/') {
        sum.push(rest[i] === '*' ? sum.pop() * n : sum.pop() / n);
      } else {
        sum.push(rest[i] === '-' ? -n : n);
      }
    }
    const total = sum.reduce((a, b) => a + b, 0);
    return isFinite(total) ? total : NaN;
  }

  /** State, attribute or a calculation. */
  read(path) {
    return / [-+*/] /.test(path) ? this.calculate(path) : this.raw(path);
  }

  placeholder(token) {
    const [path, ...formats] = token.split('|').map((part) => part.trim());
    if (path.includes(' – ')) {
      const [from, to] = path.split(' – ').map((item) => this.placeholder([item, ...formats].join('|')));
      return from === to ? from : from === '?' || to === '?' ? '?' : `${from} – ${to}`;
    }
    let value = this.read(path);
    if (BAD.includes(value) || Number.isNaN(value)) {
      return '?';
    }
    for (const format of formats) {
      if (/^\d(\.\d)?$/.test(format)) {
        const [max, min] = format.split('.').map(Number);
        value = number(parseFloat(String(value).replace(',', '.')), max, min || 0);
      } else if (/^plus\d+$/.test(format)) {
        const date = parseDate(value);
        value = isNaN(date) ? '?' : new Date(date.getTime() + format.slice(4) * 60000);
      } else {
        value = FORMATS[format] ? FORMATS[format](value) : '?';
      }
    }
    return escapeHtml(value);
  }

  /** The first item of a list whose conditions hold; a plain text at the end is the default. */
  choose(list) {
    return list.find((item) => item === null || typeof item !== 'object' || this.holds(item));
  }

  /** Text, map by state or [[[ JS ]]] → HTML. */
  text(value, extra) {
    if (value === undefined || value === null) {
      return value;
    }
    if (Array.isArray(value)) {
      const rule = this.choose(value);
      return this.text(rule && typeof rule === 'object' ? rule.text ?? rule.icon : rule ?? '', extra);
    }
    if (typeof value === 'object') {
      return this.text(this.pick(value), extra);
    }
    if (this.isJs(value)) {
      return this.js(value, extra);
    }
    const fill = (text) => text.replace(/\{([^{}]*)\}/g, (_, token) => this.placeholder(token));
    // A part in square brackets is left out when a value inside is not known.
    return fill(String(value).replace(/\[([^[\]]*\{[^[\]]*)\]/g, (_, part) => (/\{([^{}]*)\}/g.test(part) && [...part.matchAll(/\{([^{}]*)\}/g)].some(([, token]) => this.placeholder(token) === '?') ? '' : part)));
  }

  pick(map) {
    const state = String(this.reader.state(this.config.entity));
    return map[state] ?? map.default ?? '?';
  }

  /** Conditions written right in the item, together with the ones under "if" (one, or a list that has to hold whole). */
  holds(rule) {
    return this.matches(rule) && [].concat(rule.if ?? []).every((condition) => this.holds(condition));
  }

  matches(rule) {
    if (Array.isArray(rule.entity)) {
      return rule.entity.some((entity) => this.matches({ ...rule, entity }));
    }
    const value = this.read(rule.entity || '');
    const text = String(value);
    const among = (list, test) => [].concat(list).map(String).some(test);
    if (rule.state !== undefined && !among(rule.state, (item) => item === text)) {
      return false;
    }
    if (rule.not !== undefined && among(rule.not, (item) => item === text)) {
      return false;
    }
    if (rule.starts !== undefined && !among(rule.starts, (item) => text.startsWith(item))) {
      return false;
    }
    if (rule.contains !== undefined && !among(rule.contains, (item) => text.includes(item))) {
      return false;
    }
    if (rule.known !== undefined && rule.known === (BAD.includes(value) || Number.isNaN(value))) {
      return false;
    }
    const n = BAD.includes(value) ? NaN : parseFloat(value);
    if (rule.above !== undefined && !(n > this.calculate(rule.above))) {
      return false;
    }
    if (rule.below !== undefined && !(n < this.calculate(rule.below))) {
      return false;
    }
    if (rule.older_than_days !== undefined && !((Date.now() - parseDate(value)) / DAY > rule.older_than_days)) {
      return false;
    }
    return true;
  }

  /** Colour name, map by state, list of rules or JS. In a list the first matching rule wins, a plain name at the end is the default. */
  color(value, extra, fallback = 'grey') {
    if (Array.isArray(value)) {
      const rule = this.choose(value);
      // The default says that everything is fine, which is not known without a value.
      const unknown = this.config.entity && BAD.includes(this.reader.state(this.config.entity));
      return typeof rule === 'string' ? (unknown ? fallback : rule) : rule?.color ?? fallback;
    }
    if (value && typeof value === 'object') {
      return value[String(this.reader.state(this.config.entity))] ?? value.default ?? 'grey';
    }
    return this.isJs(value) ? this.js(value, extra) : value?.includes('{') ? this.text(value).replace('?', fallback) : value;
  }

  /** Number, entity, { entity, max } or JS → percent. */
  bar(value) {
    if (value === undefined || value === null) {
      return null;
    }
    if (typeof value === 'object') {
      const max = typeof value.max === 'number' ? value.max : parseFloat(this.raw(value.max || ''));
      return (100 * parseFloat(this.raw(value.entity || ''))) / max;
    }
    if (typeof value === 'number') {
      return value;
    }
    return this.isJs(value) ? this.js(value) : parseFloat(this.raw(value === 'state' ? '' : value));
  }

  /** An action can be a list: the first one whose "if" holds is used. */
  tap(action) {
    if (!Array.isArray(action)) {
      return action;
    }
    const { if: _, ...chosen } = action.find((item) => [].concat(item.if ?? []).every((condition) => this.holds(condition))) || { action: 'none' };
    return chosen;
  }

  /** Resolves JS anywhere inside an action. */
  action(action) {
    if (Array.isArray(action)) {
      return action.map((item) => this.action(item));
    }
    if (action && typeof action === 'object') {
      return Object.fromEntries(Object.entries(action).map(([key, value]) => [key, this.action(value)]));
    }
    return this.isJs(action) ? this.js(action) : action;
  }
}
Evaluator.cache = new Map();

const perform = (service, target, data) => ({ action: 'perform-action', perform_action: service, ...(target ? { target: { entity_id: target } } : {}), ...(data ? { data } : {}) });
const more = (entity) => ({ action: 'more-info', ...(entity ? { entity } : {}) });
const go = (path) => ({ action: 'navigate', navigation_path: path });

// ----------------------------------------------------------------------------------------------------------------- history

const MINUTE = 60000;
const FRESH = 5 * MINUTE;

/** What cards need from the past. They ask while they are painted; what is missing is loaded for all of them at once and then they are painted again. */
const past = {
  rows: new Map(),
  moves: new Map(),
  queue: { rows: new Set(), moves: new Set() },
  planned: null,

  /** Five-minute averages, lowest and highest values since midnight, at least for the last hour. */
  statistics(id) {
    const known = this.rows.get(id);
    if (id && !(known && Date.now() - known.at < FRESH)) {
      this.ask('rows', id);
      this.rows.set(id, { at: Date.now(), rows: known?.rows || [] });
    }
    return known?.rows || [];
  },

  /** When something was turned on (opened) and off (closed) for the last time. */
  times(state) {
    if (!state) {
      return {};
    }
    const known = this.moves.get(state.entity_id);
    if (known?.key !== state.last_changed) {
      this.ask('moves', state.entity_id);
      this.moves.set(state.entity_id, { key: state.last_changed, times: known?.times || {} });
    }
    return known?.times || {};
  },

  ask(kind, id) {
    if (store.hass?.callWS) {
      this.queue[kind].add(id);
      this.planned ??= setTimeout(() => this.load(), 50);
    }
  },

  async load() {
    const [rows, moves] = [[...this.queue.rows], [...this.queue.moves]];
    this.planned = null;
    this.queue = { rows: new Set(), moves: new Set() };
    const quiet = (promise) => promise.catch((err) => { console.warn('domov: history is not available', err); return {}; });
    const since = Math.min(midnight(new Date()), Date.now() - 75 * MINUTE);
    const [statistics, history] = await Promise.all([
      rows.length ? quiet(store.hass.callWS({ type: 'recorder/statistics_during_period', start_time: new Date(since).toISOString(), statistic_ids: rows, period: '5minute', types: ['min', 'max', 'mean'] })) : {},
      moves.length ? quiet(store.hass.callWS({ type: 'history/history_during_period', start_time: new Date(Date.now() - 10 * DAY).toISOString(), entity_ids: moves, minimal_response: true, no_attributes: true })) : {},
    ]);
    rows.forEach((id) => { this.rows.get(id).rows = statistics[id] || []; });
    moves.forEach((id) => { this.moves.get(id).times = moveTimes(history[id] || []); });
    store.tiles.forEach((tile) => tile.refresh(true));
  },
};

/** Closed for less than a minute means that the sensor only twitched and the window is still open. "lost" is when it stopped responding, a restart does not change it. */
const moveTimes = (states) => {
  let times = {};
  let before;
  for (const { s, lc, lu } of states) {
    const when = (lc ?? lu) * 1000;
    times = { ...times, lost: BAD.includes(s) ? times.lost ?? when : undefined };
    if (s === 'on' && before === 'off') {
      times = when - times.off < MINUTE ? { ...times, off: undefined } : { ...times, on: when };
    } else if (s === 'off' && before === 'on') {
      times = { ...times, off: when };
    }
    before = ['on', 'off'].includes(s) ? s : before;
  }
  return times;
};

/** "od 7:05", "od 26.12."; the history goes ten days back. */
const lostSince = (when) => (!when ? 'Nedostupné' : Date.now() - when > 10 * DAY - 10 * MINUTE ? 'přes 10 dní' : `od ${daysAgo(new Date(when)) ? dayName(new Date(when)).replace('včera', 'včerejška') : clock(new Date(when))}`);

/** "20,4 – 21,1" of today, the present value included. */
const today = (r, id, digits) => {
  const start = midnight(new Date());
  const rows = past.statistics(id).filter((row) => row.start >= start && row.min != null);
  const values = [...rows.flatMap((row) => [row.min, row.max]), r.num(id)].filter((value) => !isNaN(value));
  const [low, high] = [number(Math.min(...values), digits, digits), number(Math.max(...values), digits, digits)];
  return rows.length ? (low === high ? low : `${low} – ${high}`) : '';
};
const means = (id) => {
  const rows = past.statistics(id).filter((row) => row.mean != null);
  return rows.length && Date.now() - rows.at(-1).start < 20 * MINUTE ? rows.map((row) => row.mean) : [];
};
/** Change over a number of five-minute averages. */
const change = (id, steps) => {
  const list = means(id);
  return list.length > steps ? list.at(-1) - list.at(-1 - steps) : 0;
};
/** Change of humidity in % per hour, or 0 when it hardly moves. */
const trend = (id) => {
  const perHour = change(id, 2) * 6;
  return Math.abs(perHour) >= 0.6 ? perHour : 0;
};
const trendText = (perHour) => {
  const size = Math.abs(perHour);
  const word = perHour > 0 ? 'stoupá' : 'klesá';
  const how = size >= 12 ? `Prudce ${word}${perHour < 0 ? ' – větrá se' : ''}` : size >= 3 ? upperFirst(word) : `Mírně ${word}`;
  return `${how} · ${perHour > 0 ? '+' : '−'}${Math.max(1, Math.round(size))} %/h`;
};

// ----------------------------------------------------------------------------------------------------------------- climate

/** The only rule for colours, the same for every tile: "none", "strip" (with the icon) or the whole "tile". */
const look = (color) => (color ? store.data.colors[color] || 'strip' : 'none');
const HOUSE_ROW = { layout: 'row', room: true };
const deviceClass = (r, id) => r.attr(id, 'device_class');
const isOpen = (r, ids) => (ids || []).find((id) => r.is(id, 'on'));
const openText = (r, id) => (deviceClass(r, id) === 'door' ? 'Dveře otevřené' : 'Okno otevřené');

/** A grade of the air has the same colour everywhere, 0 is unknown. */
const gradeColor = (level) => (level ? store.data.air.colors[level - 1] : 'grey');
/** What a sensor of pollution measures and which limits in the settings it has. */
const POLLUTIONS = [
  { what: 'VOC', classes: ['volatile_organic_compounds_parts'], limits: 'voc_ppb' }, { what: 'VOC', classes: ['volatile_organic_compounds'], limits: 'voc_ug' },
  { what: 'Prach', classes: ['pm25', 'pm1'], limits: 'pm25' }, { what: 'Prach', classes: ['pm10'], limits: 'pm10' }, { what: 'CO₂', classes: ['carbon_dioxide'], limits: 'co2' },
];
/** Grade 1 to 5 of a value, 0 is unknown. */
const grade = (value, limits) => (isNaN(value) ? 0 : 1 + store.data.air[limits].filter((limit) => value > limit).length);
const POLLUTION_WORDS = ['?', 'Výborná', 'Dobrá', 'Zhoršená', 'Špatná', 'Velmi špatná'];
const POLLUTION_CLASSES = POLLUTIONS.flatMap(({ classes }) => classes);
/** How clean the air is, from the sensor alone: VOC, dust or CO₂. */
const pollution = (r, id) => {
  if (!id) {
    return null;
  }
  const value = r.num(id);
  const { what, limits } = POLLUTIONS.find(({ classes }) => classes.includes(deviceClass(r, id))) || POLLUTIONS[0];
  const level = grade(value, limits);
  return { level, what, word: level ? POLLUTION_WORDS[level] : 'Nedostupné', color: gradeColor(level), text: level ? `${what} ${number(value)} ${r.attr(id, 'unit_of_measurement') || ''}`.trim() : '' };
};

/** Grams of water in a cubic metre of air. */
const water = (t, h) => (6.112 * Math.exp((17.67 * t) / (t + 243.5)) * h * 2.1674) / (273.15 + t);
/** Humidity at the coldest place of the outer wall, where mould starts. It has the outdoor temperature + 70 % of the difference, a usual estimate. */
const cornerHumidity = (t, h, outdoor) => {
  const corner = outdoor + (t - outdoor) * 0.7;
  return h * Math.exp((17.62 * t) / (243.12 + t) - (17.62 * corner) / (243.12 + corner));
};
const damp = new Set();
/** Too humid? In the room, or in its coldest corner. Airing helps only when there is less water outside. Where people cook or have a shower, only the lowest humidity of the last hour counts. */
const dampness = (r, { temperature, humidity, steam }, limits) => {
  const outdoor = r.get(store.data.sources.weather)?.attributes || {};
  const known = outdoor.temperature != null && outdoor.humidity != null;
  const t = r.num(temperature);
  let h = r.num(humidity);
  if (steam) {
    h = Math.min(h, ...past.statistics(humidity).filter((row) => row.min != null && Date.now() - row.start < 65 * MINUTE).map((row) => row.min));
  }
  // The warning ends 3 % lower than it starts, so that it does not blink.
  const room = !steam && h >= limits.humid_above - (damp.has(humidity) ? 3 : 0);
  const wet = room || (known && !isNaN(t) && cornerHumidity(t, h, outdoor.temperature) >= limits.corner_humid_above);
  damp[wet ? 'add' : 'delete'](humidity);
  return { wet, air: !known || isNaN(t) || water(t, h) - water(outdoor.temperature, outdoor.humidity) > 1 };
};

/** 0 fine, ±1 slightly, ±2 too cold or too warm; by the season when domov.yaml has "comfort". */
const comfort = (r, t, limits) => {
  const { comfort: seasons, sources } = store.data;
  const heating = !sources.heating_season || r.is(sources.heating_season, 'on');
  const [tooCold, cold, warm, tooWarm] = (seasons && (heating ? seasons.heating : seasons.rest || seasons.heating)) || [-99, limits.cold_below, limits.warm_above, 99];
  return t < tooCold ? -2 : t < cold ? -1 : t > tooWarm ? 2 : t > warm ? 1 : 0;
};

/** Zone, else the town from the phone (attribute "Locality" of its geocoded location). */
const placeOf = (r, { entity: person, place }) => {
  const zone = r.state(person);
  const town = place && r.attr(place, 'Locality');
  if (town && ['not_home', 'unknown', 'unavailable'].includes(zone)) {
    return town;
  }
  const where = r.state(town || !place ? person : place);
  return PLACES[where] || where || '?';
};
const PLACES = { home: 'Doma', not_home: 'Pryč', unknown: '?', unavailable: '?' };
const CONDITION_NAMES = {
  'clear-night': 'Jasno', cloudy: 'Zataženo', exceptional: 'Výstraha', fog: 'Mlha', hail: 'Kroupy', lightning: 'Bouřka', 'lightning-rainy': 'Bouřka s deštěm', partlycloudy: 'Polojasno',
  pouring: 'Liják', rainy: 'Déšť', snowy: 'Sníh', 'snowy-rainy': 'Déšť se sněhem', sunny: 'Slunečno', windy: 'Větrno', 'windy-variant': 'Větrno',
};
const isTv = (r, id) => deviceClass(r, id) === 'tv';

const AIR_WORDS = { excellent: 'Výborný', good: 'Dobrý', fair: 'Ucházející', moderate: 'Průměrný', inferior: 'Horší', poor: 'Špatný' };
const FAN_MODES = { auto: 'Auto', sleep: 'Noční', night: 'Noční', silent: 'Tichý', quiet: 'Tichý', turbo: 'Turbo', eco: 'Eko', manual: 'Ruční', 'natural wind': 'Přírodní', 'straight wind': 'Přímý' };

/** "Ložnice - Lampička" is "Lampička" on the page of the room. */
const shortName = (hass, id) => {
  const entry = hass?.entities?.[id];
  const device = hass?.devices?.[entry?.device_id];
  const full = hass?.states[id]?.attributes.friendly_name || device?.name_by_user || device?.name || '';
  return full.split(/ [-–] /).pop().trim();
};

/** Entities of one kind from the device that an entity belongs to. */
const deviceEntities = (hass, id, domain) => {
  const device = hass?.entities?.[id]?.device_id;
  return device ? Object.values(hass.entities).filter((entry) => entry.device_id === device && entry.entity_id.startsWith(`${domain}.`)).map((entry) => entry.entity_id) : [];
};
const deviceSensors = (hass, id) => deviceEntities(hass, id, 'sensor');

/** Value of a card with limits: the number, its text with the unit and the colour. The limits may watch another entity than the one shown. */
const measure = (r, c) => {
  const parse = (value) => (BAD.includes(value) ? NaN : parseFloat(value));
  const value = parse(c.attribute ? r.attr(c.entity, c.attribute) : r.state(c.entity));
  const watched = c.limit_entity ? r.num(c.limit_entity) : value;
  const limited = ['orange_above', 'red_above', 'orange_below', 'red_below'].some((key) => c[key] !== undefined);
  const unit = escapeHtml(c.unit ?? (c.attribute ? '' : r.attr(c.entity, 'unit_of_measurement')) ?? '');
  return {
    value, text: isNaN(value) ? '?' : `${c.digits === undefined ? FORMATS.auto(value) : number(value, c.digits, c.digits)}${unit ? ` ${unit}` : ''}`,
    color: !limited || isNaN(watched) ? 'grey' : watched > c.red_above || watched < c.red_below ? 'red' : watched > c.orange_above || watched < c.orange_below ? 'orange' : 'grey',
  };
};

/** Name and icon of an appliance with a program, when the card does not say them. */
const APPLIANCES = [[/susi[cč]k|dryer/i, 'Sušička', 'mdi:tumble-dryer', 'Prádlo čeká'], [/pra[cč]k|wash(er|ing)/i, 'Pračka', 'mdi:washing-machine', 'Prádlo čeká'], [/my[cč]k|dish/i, 'Myčka', 'mdi:dishwasher', 'Hotová']];

// ------------------------------------------------------------------------------------------------------------------- views
//
// A view returns the parts of a tile it knows. Anything written in the dashboard has priority over it.
// Dashboards do not name views: they use one of the few KINDS below, which choose the view from the entity and from "show".

const VIEWS = {
  /** General tile: name, icon, value, strip. */
  tile: () => ({}),

  /** One number, orange or red behind its limits. */
  number: ({ r, c }) => {
    const { text, color } = measure(r, c);
    return { value: text, color, own_unit: true };
  },

  /** How full something is. Without "max" the entity already is in percent. */
  fill: ({ r, c }) => {
    const { value, text, color } = measure(r, c);
    const max = c.max === undefined ? 100 : typeof c.max === 'number' ? c.max : r.num(c.max);
    return { value: text, color, own_unit: true, bar: (100 * value) / max };
  },

  light: ({ r, c }) => {
    const light = r.get(c.entity);
    const on = light?.state === 'on';
    const brightness = light?.attributes.brightness;
    const percent = on && brightness ? Math.max(1, Math.round(brightness / 2.55)) : null;
    const words = { on: 'svítí', off: 'zhasnuto' };
    const word = words[light?.state] || 'nedostupné';
    const modes = light?.attributes.supported_color_modes || [];
    const dimmable = c.entity.startsWith('light.') && modes.some((mode) => mode !== 'onoff');
    return {
      value: percent ? `${percent} %` : NBSP,
      label: c.place ? `${c.place} · ${word}` : upperFirst(word),
      color: on ? 'amber' : 'grey', bar: percent,
      icon_tap_action: { action: 'toggle' }, big_icon: true,
      slider: on && dimmable && c.slider !== false ? { value: percent || 0, min: 1, max: 100, color: 'amber', set: (value) => ['light', 'turn_on', { brightness_pct: value }, { entity_id: c.entity }] } : null,
    };
  },

  /** Window or door. */
  opening: ({ r, c }) => {
    const state = r.get(c.entity);
    const open = state?.state === 'on';
    const door = c.door ?? deviceClass(r, c.entity) === 'door';
    const known = ['on', 'off'].includes(state?.state);
    const { on: from, off: to } = known ? past.times(state) : {};
    let label = known ? NBSP : 'Čidlo neodpovídá';
    if (from) {
      const day = dayName(new Date(from));
      const minutes = Math.max(1, Math.round((to - from) / MINUTE));
      const length = minutes < 60 ? plural(minutes, 'minutu', 'minuty', 'minut')
        : minutes < 2880 ? plural(Math.round(minutes / 60), 'hodinu', 'hodiny', 'hodin') : plural(Math.round(minutes / 1440), 'den', 'dny', 'dní');
      label = open ? `Od ${daysAgo(new Date(from)) ? `${day} ` : ''}${clock(new Date(from))}` : to > from ? `${upperFirst(day)} otevřené ${length}` : `Naposledy ${day} ${clock(new Date(from))}`;
    }
    return {
      name: door ? 'Dveře' : 'Okno', icon: door ? (open ? 'mdi:door-open' : 'mdi:door-closed') : open ? 'mdi:window-open-variant' : 'mdi:window-closed-variant',
      value: !known ? 'Nedostupné' : open ? 'Otevřené' : 'Zavřené', label, color: open ? 'orange' : 'grey', big_icon: true, icon_tap_action: more(),
    };
  },

  temperature: ({ r, c, limits }) => {
    const t = r.num(c.temperature);
    const status = comfort(r, t, limits);
    const level = Math.abs(status);
    const hour = change(c.temperature, 12);
    const dropping = hour <= -limits.temperature_drop;
    const range = today(r, c.temperature, 1);
    return {
      entity: c.temperature, name: 'Teplota', icon: 'mdi:thermometer',
      value: isNaN(t) ? '?' : t.toFixed(1).replace('.', ','), unit: isNaN(t) ? '' : '°C',
      color: level > 1 ? 'red' : level === 1 || dropping ? 'orange' : 'grey',
      label: dropping ? `Rychle klesá: −${number(-hour, 1, 1)} °C/h` : level > 0 ? `${level > 1 ? 'Moc' : 'Mírně'} ${status < 0 ? 'chladno' : 'teplo'}` : range ? `Dnes ${range} °C` : NBSP,
    };
  },

  humidity: ({ r, c, limits }) => {
    const { wet, air } = dampness(r, c, limits);
    const open = isOpen(r, c.opening);
    const bad = wet && !(open && air);
    const h = r.num(c.humidity);
    const moving = trend(c.humidity);
    const range = today(r, c.humidity, 0);
    return {
      entity: c.humidity, name: 'Vlhkost', icon: 'mdi:water-percent', value: isNaN(h) ? '?' : `${Math.round(h)} %`, color: bad ? 'orange' : 'grey',
      label: bad ? `${air ? 'Vyvětrej' : 'Odvlhči'}: vlhko` : open ? 'Větrá se' : h < limits.dry_below ? 'Suchý vzduch' : moving ? trendText(moving) : range ? `Dnes ${range} %` : NBSP,
    };
  },

  /** Temperature, humidity and air together with the most important warning. */
  climate: ({ r, c, limits }) => {
    const [t, h] = [r.num(c.temperature), r.num(c.humidity)];
    const { wet, air } = c.humidity ? dampness(r, c, limits) : {};
    const moving = c.humidity ? trend(c.humidity) : 0;
    const dirt = pollution(r, c.pollution);
    const bad = dirt?.level >= limits.pollution_level;
    const open = isOpen(r, c.opening);
    let warning = '';
    if (open) {
      warning = openText(r, open);
    } else if (wet && air) {
      warning = `Vyvětrej: vlhko${bad ? ` + ${dirt.what === 'Prach' ? 'prach' : dirt.what}` : ''}`;
    } else if (bad && dirt.what !== 'Prach') {
      warning = `Vyvětrej: ${dirt.what}`;
    } else if (wet) {
      warning = 'Odvlhči: vlhko';
    } else if (bad) {
      warning = 'Prach ve vzduchu';
    }
    const range = today(r, c.temperature, 1);
    return {
      entity: c.temperature, name: 'Klima', icon: 'mdi:thermometer',
      value: isNaN(t) ? '?' : t.toFixed(1).replace('.', ','), unit: '°C', side: `${moving ? `<small>${moving > 0 ? '↗' : '↘'}</small>` : ''}${!c.humidity ? '' : isNaN(h) ? '?' : `${Math.round(h)} %`}`,
      label: warning || (range ? `Dnes ${range} °C` : NBSP), color: !warning ? 'grey' : bad && !open ? dirt.color : 'orange', badge: dirt?.level ? { number: dirt.level, color: dirt.color } : null,
    };
  },

  /** Air quality in words, the strip has the measured value. */
  air: ({ r, c, limits }) => {
    const { level, word, color, text, what } = pollution(r, c.pollution);
    return { entity: c.pollution, name: 'Kvalita vzduchu', icon: 'mdi:air-filter', value: word, color, badge: level ? { number: level, color } : null, label: !text ? NBSP : level >= limits.pollution_level && what !== 'Prach' ? `Vyvětrej: ${what} ${number(r.num(c.pollution))}` : text };
  },

  /** What is going on in a room, from the devices chosen in the card. */
  room: ({ r, c }) => {
    // A socket is a light, unless it is among the appliances.
    const appliances = c.appliances || [];
    const ids = [...(c.entities || []), ...appliances];
    const of = (...domains) => ids.filter((id) => domains.includes(id.split('.')[0]));
    const name = (id) => shortName(r.hass, id);
    const appliance = (id) => appliances.includes(id);
    const lights = of('light', 'switch').filter((id) => !appliance(id) && r.is(id, 'on'));
    const leak = of('binary_sensor').find((id) => deviceClass(r, id) === 'moisture' && r.is(id, 'on'));
    const open = of('binary_sensor').find((id) => deviceClass(r, id) !== 'moisture' && r.is(id, 'on'));
    const going = [
      ...(leak ? [['ÚNIK VODY', 'red']] : []), ...(open ? [[openText(r, open), 'orange']] : []),
      ...(lights.length ? [[lights.length === 1 ? `${name(lights[0]) || 'Světlo'} svítí` : `Svítí ${plural(lights.length, 'světlo', 'světla', 'světel')}`, 'amber']] : []),
      ...of('switch').filter((id) => appliance(id) && r.is(id, 'on')).map((id) => [`${name(id)} zapnutý`, 'blue']),
      ...of('fan').filter((id) => r.is(id, 'on')).map((id) => [`${name(id)} běží`, 'blue']),
      ...of('media_player').filter((id) => r.is(id, 'playing') || (isTv(r, id) && r.is(id, 'on'))).map((id) => [isTv(r, id) ? 'TV zapnutá' : `${name(id)} hraje`, 'blue']),
    ];
    return { layout: 'row', icon: 'mdi:home-outline', room: true, label: going.map(([text]) => escapeHtml(text)).join(' · ') || (ids.length ? 'Nic neběží' : ''), color: going[0]?.[1] || 'grey', tap_action: { action: 'none' } };
  },

  /** The whole house in one low tile. */
  house_lights: ({ r, c }) => {
    const on = c.entities.filter((id) => r.is(id, 'on')).length;
    return { ...HOUSE_ROW, name: 'Světla', icon: 'mdi:lamps-outline', label: on ? plural(on, 'rozsvícené', 'rozsvícená', 'rozsvícených') : 'Vše zhasnuto', color: on ? 'amber' : 'grey' };
  },

  house_dehumidifiers: ({ r, c }) => {
    const on = c.entities.filter((id) => r.is(id, 'on')).length;
    return { ...HOUSE_ROW, name: 'Odvlhčovače', icon: 'mdi:water-percent', label: on ? plural(on, 'zapnutý', 'zapnuté', 'zapnutých') : 'Vše vypnuté', color: on ? 'blue' : 'grey' };
  },

  house_media: ({ r, c }) => {
    const on = c.entities.filter((id) => r.is(id, 'playing') || (isTv(r, id) && r.is(id, 'on'))).map((id) => (isTv(r, id) ? 'TV' : shortName(r.hass, id) || 'přehrávač'));
    return { ...HOUSE_ROW, name: 'TV a hudba', icon: 'mdi:multimedia', color: on.length ? 'blue' : 'grey',
      label: !on.length ? 'Nic nehraje' : on.length > 2 ? `Hraje ${plural(on.length, 'zařízení', 'zařízení', 'zařízení')}` : on[0] === 'TV' && on.length === 1 ? 'TV zapnutá' : `Hraje ${escapeHtml(on.join(' a '))}` };
  },

  /** Lowest and highest temperature and humidity at home; the colour says that some room needs attention. Sensors of one device belong together. */
  house_temperature: ({ r, c, limits }) => {
    const of = (...classes) => c.entities.filter((id) => classes.includes(deviceClass(r, id)));
    const device = (id) => r.hass.entities?.[id]?.device_id;
    const range = (ids, digits) => {
      const values = ids.map((id) => r.num(id)).filter((value) => !isNaN(value));
      const [low, high] = [number(Math.min(...values), digits, digits), number(Math.max(...values), digits, digits)];
      return !values.length ? '' : low === high ? low : `${low} – ${high}`;
    };
    const [t, h] = [of('temperature'), of('humidity')];
    const level = Math.max(0, ...t.map((id) => Math.abs(comfort(r, r.num(id), limits))));
    const wet = h.some((humidity) => dampness(r, { humidity, temperature: t.find((id) => device(id) && device(id) === device(humidity)), steam: (c.steam || []).includes(humidity) }, limits).wet);
    const dirt = Math.max(0, ...of(...POLLUTION_CLASSES).map((id) => pollution(r, id).level));
    return { name: 'Doma', icon: 'mdi:home-thermometer-outline', value: range(t, 1) ? `<span style="white-space: nowrap">${range(t, 1)}°</span>` : '?', label: range(h, 0) ? `Vlhkost ${range(h, 0)} %` : NBSP,
      color: level > 1 ? 'red' : dirt >= limits.pollution_level ? gradeColor(dirt) : wet ? 'orange' : 'grey' };
  },

  weather: ({ r, s, c, limits }) => {
    const weather = r.get(c.entity);
    const source = c.air_quality || s.sources.outdoor_air;
    const level = grade(r.num(source), 'aqi');
    const warn = level >= limits.pollution_level;
    const icons = { partlycloudy: 'weather-partly-cloudy', 'clear-night': 'weather-night', exceptional: 'alert-circle-outline' };
    const { temperature: t, humidity: h } = weather?.attributes || {};
    return {
      name: 'Venku', icon: `mdi:${icons[weather?.state] || `weather-${weather?.state}`}`, value: t == null ? '?' : Math.round(t), unit: '°C',
      side: h == null ? '' : `${Math.round(h)} %`, label: !source ? CONDITION_NAMES[weather?.state] || NBSP : !level ? 'Bez údajů' : warn ? 'Znečištěný vzduch' : 'Čistý vzduch',
      color: warn ? gradeColor(level) : 'grey', badge: level ? { number: level, color: gradeColor(level) } : null,
      icon_color: { sunny: 'amber', partlycloudy: 'amber', 'clear-night': 'indigo', cloudy: 'blue-grey', fog: 'blue-grey' }[weather?.state] || 'blue',
    };
  },

  /** Socket with a countdown (dehumidifier, laundry drying). The tile only shows a timer of Home Assistant and starts it, turning on and off is up to an automation. */
  socket: ({ r, c, limits }) => {
    const device = r.get(c.entity);
    const on = device?.state === 'on';
    const power = r.get(c.power);
    const id = timerOf(c);
    const timer = r.get(id);
    const old = (state) => Date.now() - new Date(state.last_changed) > limits.idle_seconds * 1000;
    const end = on && timer?.state === 'active' ? new Date(timer.attributes.finishes_at) : null;
    const [hours, minutes] = String(timer?.attributes.duration || '').split(':').map(Number);
    const length = hours * 60 + minutes;
    const idle = on && power && Number(power.state) < limits.idle_power && old(device) && old(power);
    let value = 'Offline';
    if (device?.state === 'off') {
      value = 'Vypnutý';
    } else if (idle) {
      value = r.is(c.connected, 'on') && c.empty_water !== false ? 'Vylij vodu' : 'Neběží';
    } else if (on && !end) {
      value = 'Zapnutý';
    } else if (on) {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      const two = (n) => String(n).padStart(2, '0');
      value = `${left >= 3600 ? `${Math.floor(left / 3600)}:${two(Math.floor((left % 3600) / 60))}` : Math.floor(left / 60)}:${two(left % 60)}`;
    }
    let label = NBSP;
    if (on) {
      label = idle ? (r.is(c.connected, 'off') ? 'Zapnutý, ale nebere proud' : 'Zapnutý, ale neběží') : end ? `Běží do ${clock(end)}` : 'Běží bez časovače';
    } else {
      const last = past.times(device).off;
      if (last) {
        label = `Naposledy ${dayName(new Date(last))} do ${clock(new Date(last))}`;
      }
    }
    return {
      icon: null, value, label, color: idle ? 'orange' : on ? 'blue' : 'grey',
      bar: end && !idle ? (100 * (end - Date.now())) / (length * MINUTE) : null, refresh: on ? 1 : 0,
      tap_action: { action: 'none' },
      controls: [
        ...(timer ? c.minutes || [60, 120] : []).map(Number).map((m) => ({ name: `${m} min`, wide: true, active: !!end && length === m, tap_action: perform('timer.start', id, { duration: m * 60 }) })),
        { icon: 'mdi:power', active: on, tap_action: perform('switch.toggle', c.entity) },
      ],
    };
  },

  /** Tumble dryer, washing machine or dishwasher. */
  appliance: ({ r, s, c }) => {
    const device = r.get(c.entity);
    const state = device?.state;
    const phase = r.state(c.phase);
    const planned = new Date(r.state(c.end));
    const end = planned > Date.now() ? planned : new Date(NaN);
    const start = new Date(device?.last_changed);
    const [, name, picture, waiting] = APPLIANCES.find(([pattern]) => pattern.test(`${c.entity} ${device?.attributes.friendly_name || ''}`))
      || [null, escapeHtml(device?.attributes.friendly_name || c.entity), 'mdi:washing-machine', 'Hotovo'];
    const running = ['running', 'run', 'on'].includes(state) && phase !== 'anticrease';
    const done = ['end_of_cycle', 'finished'].includes(state) || (state === 'running' && phase === 'anticrease');
    const last = parseDate(r.state(c.last) || '');
    const day = isNaN(last) ? '' : { 0: '', 1: 'včera ' }[daysAgo(last)] ?? `${last.getDate()}.${last.getMonth() + 1}. `;
    const program = s.programs[r.state(c.program)];
    let value = { paused: 'Pozastaveno', delayed_start: 'Odložený start', delayedstart: 'Odložený start', ready_to_start: 'Připravena', ready: 'Připravena', idle: 'Nečinná', off: 'Vypnutá', inactive: 'Nečinná', alarm: 'Porucha' }[state] || 'Nedostupné';
    if (done) {
      value = 'Hotovo';
    } else if (running) {
      const minutes = Math.max(0, Math.round((end - Date.now()) / 60000));
      value = isNaN(minutes) ? 'Běží' : `${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ''}${minutes % 60} min`;
    }
    return {
      name: running ? `${{ dry: 'Suší se', cool: 'Chladí se' }[phase] || 'Běží'}${program ? ` · ${program}` : ''}` : c.name ?? name, icon: picture, own_name: true, value,
      label: running ? `Od ${clock(start)}` : isNaN(last) ? NBSP : done ? `${waiting} od ${day}${clock(last)}` : `Naposledy ${day || 'dnes '}${clock(last)}`,
      label_right: running && !isNaN(end) ? `Konec ${clock(end)}` : '',
      color: running ? 'blue' : done || state === 'paused' ? 'orange' : state === 'alarm' ? 'red' : 'grey',
      bar: running && end > start ? (100 * (Date.now() - start)) / (end - start) : null, refresh: 30,
    };
  },

  /** Binary sensor: water leak, otherwise a window or a door. */
  contact: (tile) => VIEWS[tile.r.attr(tile.c.entity, 'device_class') === 'moisture' ? 'leak' : 'opening'](tile),

  /** Water sensor; "automation" remembers the last alarm. */
  leak: ({ r, c }) => {
    const state = r.state(c.entity);
    const wet = state === 'on';
    const last = r.attr(c.automation, 'last_triggered');
    let label = 'Vodu zatím nehlásil';
    if (!['on', 'off'].includes(state)) {
      label = 'Senzor neodpovídá';
    } else if (last) {
      const d = new Date(last);
      label = `${wet ? 'Od' : 'Naposledy'} ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear() === new Date().getFullYear() ? ` ${clock(d)}` : d.getFullYear()}`;
    }
    return { name: 'Únik vody', icon: 'mdi:water-alert', value: BAD.includes(state) ? 'Nedostupné' : wet ? 'TEČE VODA' : 'Sucho', label, color: wet ? 'red' : 'blue', big_icon: true, icon_tap_action: more() };
  },

  /** Fan or air purifier: modes and speeds as buttons, quality of the air, dust and filter from the sensors of the same device. */
  fan: ({ r, c, limits }) => {
    const fan = r.get(c.entity);
    const a = fan?.attributes || {};
    const on = fan?.state === 'on';
    const dead = !['on', 'off'].includes(fan?.state);
    const near = deviceSensors(r.hass, c.entity);
    const dust = near.find((id) => r.attr(id, 'device_class') === 'pm25');
    const filter = near.find((id) => /filt(r|er)/.test(id) && r.attr(id, 'unit_of_measurement') === '%');
    const quality = near.map((id) => AIR_WORDS[r.state(id)]).find(Boolean);
    const purifier = dust || filter || quality;
    const modes = (a.preset_modes || []).slice(0, 3);
    // eslint-disable-next-line no-bitwise
    const speeds = (a.supported_features & 1) ? (Math.round(100 / (a.percentage_step || 1)) === 2 ? [['Nízký', 50], ['Vysoký', 100]] : [['Nízký', 33], ['Střední', 66], ['Vysoký', 100]]) : [];
    const manual = on && !modes.includes(a.preset_mode) && a.percentage > 0;
    const nearest = manual ? speeds.reduce((best, speed) => (Math.abs(speed[1] - a.percentage) < Math.abs(best[1] - a.percentage) ? speed : best), speeds[0] || ['', 0]) : null;
    const word = modes.includes(a.preset_mode) ? escapeHtml(FAN_MODES[a.preset_mode.toLowerCase()] || a.preset_mode) : nearest?.[0] || 'Zapnuto';
    const facts = [
      ...(dust && !isNaN(r.num(dust)) ? [`<div>PM2.5: ${number(r.num(dust))} µg/m³</div>`] : []),
      ...(filter && !isNaN(r.num(filter)) ? [`<div style="${r.num(filter) < limits.filter_low ? 'color: var(--orange-color)' : ''}">Filtr ${number(r.num(filter))} %</div>`] : []),
    ];
    return {
      // The corner has room either for the icon or for the numbers.
      icon: facts.length ? null : purifier ? 'mdi:air-purifier' : 'mdi:fan', color: 'grey', corner: facts.join(''),
      value: dead ? (purifier ? 'Nedostupná' : 'Nedostupný') : !on ? (purifier ? 'Vypnutá' : 'Vypnutý') : quality ? `${quality} vzduch` : word,
      buttons: dead ? [] : [
        ...modes.map((mode) => ({ name: escapeHtml(FAN_MODES[mode.toLowerCase()] || mode), active: on && a.preset_mode === mode, tap_action: perform('fan.set_preset_mode', c.entity, { preset_mode: mode }) })),
        ...speeds.map(([name, percentage]) => ({ name, active: nearest?.[1] === percentage, tap_action: perform('fan.set_percentage', c.entity, { percentage }) })),
        // eslint-disable-next-line no-bitwise
        ...((a.supported_features & 2) ? [{ icon: 'mdi:arrow-left-right', title: 'Otáčení', active: on && a.oscillating === true, tap_action: perform('fan.oscillate', c.entity, { oscillating: !a.oscillating }) }] : []),
        { icon: 'mdi:power', title: on ? 'Vypnout' : 'Zapnout', active: on, tap_action: perform('fan.toggle', c.entity) },
      ],
    };
  },

  mower: ({ r, c }) => {
    const state = r.state(c.entity);
    const near = deviceSensors(r.hass, c.entity);
    const battery = r.num(near.find((id) => r.attr(id, 'device_class') === 'battery'));
    const lost = deviceEntities(r.hass, c.entity, 'binary_sensor').some((id) => deviceClass(r, id) === 'connectivity' && r.is(id, 'off'));
    const working = ['mowing', 'returning'].includes(state);
    return {
      icon: 'mdi:robot-mower-outline', value: { docked: 'V doku', mowing: 'Seká', paused: 'Pozastavená', returning: 'Vrací se do doku', error: 'Porucha' }[state] || 'Nedostupná',
      label: isNaN(battery) ? NBSP : `Baterie ${number(battery)} %${lost ? ' · offline' : ''}`, bar: isNaN(battery) ? null : battery, color: state === 'error' ? 'red' : state === 'paused' ? 'orange' : working ? 'blue' : 'grey',
    };
  },

  /** Thermostat: what is measured and what is set. The flame says whether it heats right now, a wide tile says it also in words. */
  thermostat: ({ r, c }) => {
    const device = r.get(c.entity);
    const { current_temperature: now, temperature: wanted, hvac_action: action } = device?.attributes || {};
    const heating = ['heating', 'preheating'].includes(action);
    const known = !BAD.includes(device?.state);
    const wide = (c.grid_options?.columns ?? c.columns ?? 12) >= 12 && action;
    return {
      icon: heating ? 'mdi:fire' : action ? 'mdi:fire-off' : 'mdi:thermostat', value: now == null ? '?' : number(now, 1, 1), unit: now == null ? '' : '°C', color: known ? 'grey' : 'orange', icon_color: heating ? 'orange' : undefined,
      label: !known ? 'Nejde se připojit' : device.state === 'off' ? 'Vypnutý' : wanted == null ? NBSP : `Nastaveno ${number(wanted, 1)} °C${wide ? (heating ? ' · právě se topí' : ' · teď se netopí') : ''}`,
    };
  },

  /** On/off switch of a house mode, label explains what it does. */
  mode: ({ r, c }) => {
    const on = r.is(c.entity, 'on');
    return { value: on ? 'Zapnuto' : 'Vypnuto', color: on ? 'blue' : 'grey', tap_action: { action: 'toggle' } };
  },

  /** Low tile with an icon and a name that does something. "lock: true" lets only the admin and access.users press it. */
  button: ({ r, c }) => {
    const [domain] = (c.entity || '').split('.');
    const action = { switch: { action: 'toggle' }, input_boolean: { action: 'toggle' }, button: perform('button.press', c.entity), input_button: perform('input_button.press', c.entity), scene: perform('scene.turn_on', c.entity), script: perform('script.turn_on', c.entity) }[domain];
    const on = ['switch', 'input_boolean'].includes(domain) && r.is(c.entity, 'on');
    return { layout: 'row', tap_action: action, ...(c.lock ? { circle: on ? 'orange' : 'grey', restricted: true, lock: true } : {}) };
  },

  person: ({ r, s, c }) => ({
    layout: 'people',
    people: (c.people || []).map((p) => ({ entity: p.entity, name: p.name, picture: r.attr(p.entity, 'entity_picture'), home: r.is(p.entity, 'home'),
      place: placeOf(r, p).replace(new RegExp(c.shorten || '^$'), '$1') || '?' })),
  }),

  /** Picture of an image or camera entity. With the sensor "camera_visits" it is a visit from Frigate; "index" 0 is the latest one. */
  visit: ({ r, s, c }) => {
    const source = c.source || s.sources.camera_visits;
    if (!source) {
      const state = r.get(c.entity);
      const taken = parseDate(state?.state);
      return { layout: 'photo', image: state?.attributes.entity_picture,
        label: c.entity.startsWith('image.') && !isNaN(taken) ? `${upperFirst(dayName(taken))} ${clock(taken)}` : escapeHtml(state?.attributes.friendly_name || c.entity) };
    }
    const visit = (r.attr(source, 'navstevy') || [])[c.index || 0];
    if (!visit) {
      return { layout: 'photo', label: 'Zatím nikdo' };
    }
    const [from, to] = [new Date(visit.od * 1000), new Date(visit.do * 1000)];
    return { layout: 'photo', ...(c.entity ? {} : { tap_action: { action: 'photo' } }), image: `/api/frigate/notifications/${visit.id}/snapshot.jpg?bbox=0`,
      // A few seconds around, so that the person walks in and out.
      video: visit.kamera && { camera: encodeURIComponent(visit.kamera), from: Math.floor(visit.od) - 3, to: Math.ceil(visit.do) + 4 },
      label: `${upperFirst(dayName(from))} ${clock(from)}${clock(from) === clock(to) ? '' : ` – ${clock(to)}`}` };
  },

  /** Several levels side by side, e.g. ink in a printer. */
  levels: ({ r, c }) => ({
    layout: 'levels',
    levels: c.levels.map((color) => ({ ...color, value: r.num(color.entity) })),
  }),

  /** One device in the network: a device tracker of any router, or the "…_uzel" sensor of AsusRouter that knows also the signal. */
  network_device: ({ r, s, c }) => {
    const network = s.network;
    const node = r.get(c.entity);
    const plain = c.entity.startsWith('device_tracker.');
    const base = c.entity.replace(/_uzel$/, '');
    const connection = r.state(`${base}_pripojeni`) || '';
    const signal = parseFloat(r.state(`${base}_signal`));
    const tracker = plain ? c.entity : trackerOf(r.hass, c.entity);
    const info = tracker ? r.get(tracker)?.attributes || {} : {};
    const unnamed = !!info.ip && (r.attr(network.unnamed, 'bez_jmena') || []).some(({ ip }) => ip === info.ip);
    let name = (node?.attributes.friendly_name || c.entity).replace(/ Uzel$/, '');
    for (const [pattern, replacement] of network.rename || []) {
      name = name.replace(new RegExp(pattern, 'i'), replacement);
    }
    const original = (node?.attributes.friendly_name || '').toLowerCase();
    const icon = (network.icons || []).find(([pattern]) => new RegExp(pattern).test(original));
    const wifi = plain ? (node?.state === 'home' ? 'Připojeno' : node?.state === 'not_home' ? 'Nepřipojeno' : '?') : connection === 'wired' ? 'Kabel' : { wireless_2g: '2,4 GHz', wireless_5g: '5 GHz', wireless_6g: '6 GHz' }[connection.slice(0, 11)] || '?';
    const renamed = name !== (node?.attributes.friendly_name || c.entity).replace(/ Uzel$/, '');
    const [first, ...rest] = (renamed ? upperFirst(name) : name).split(' - ');
    return {
      layout: 'device', name: escapeHtml(first), subtitle: escapeHtml(rest.join(' ').replace(/-/g, ' ')), icon: icon ? icon[1] : 'mdi:devices', color: unnamed ? 'orange' : 'grey',
      lines: [`${wifi}${connection === 'wired' || isNaN(signal) ? '' : ` · ${String(Math.round(signal)).replace('-', '−')} dBm`}`, info.ip || 'Bez IP', info.mac ? info.mac.toUpperCase() : 'Bez MAC'],
    };
  },

  /** Devices that nobody named yet and new ones. The entity has them in the attributes "bez_jmena" and "nova", the script saves the name or confirms the new ones. */
  unknown_devices: ({ r, c }) => {
    const known = !BAD.includes(r.state(c.entity) ?? 'unknown');
    const named = (tracker) => r.hass.devices?.[r.hass.entities?.[tracker]?.device_id]?.name_by_user;
    const unnamed = (r.attr(c.entity, 'bez_jmena') || []).filter(({ tracker }) => !named(tracker));
    const fresh = r.attr(c.entity, 'nova') || [];
    const all = unnamed.length + fresh.length;
    return {
      name: 'Neznámá zařízení', icon: 'mdi:lan-pending', value: !known ? '?' : all || 'Žádná', color: all ? 'orange' : 'grey', strip: 'warning',
      label: fresh.length ? `Nová: ${escapeHtml(fresh.join(', '))}` : all ? 'Dej mu jméno a přestane upozorňovat' : NBSP,
      controls: fresh.length && !unnamed.length ? [{ name: 'Známe', wide: true, tap_action: perform(c.script, undefined, { potvrdit: true }) }] : [], tap_action: { action: 'none' },
      tall: true, naming: unnamed.length ? unnamed.map(({ jmeno, mac, ip }) => ({ id: `${jmeno} · ${mac.slice(-5)}`, text: `${jmeno.includes(':') ? 'Zařízení' : jmeno} · ${ip || mac.slice(-5)}` })) : null,
    };
  },

  /** Wi-Fi point: number of clients. "optional: true" means that a switched off point is not a fault. */
  wifi_point: ({ r, c }) => {
    const clients = r.num(c.clients);
    const online = r.is(c.entity, 'on') || clients > 0;
    const via = c.key ? r.attr(c.link, 'body')?.[c.key]?.pres : '';
    return {
      icon: 'mdi:access-point', value: online ? (isNaN(clients) ? '?' : clients) : c.optional ? 'Vypnutý' : 'Offline', unit: online ? 'zařízení' : '',
      color: online ? 'grey' : r.is(c.entity, 'off') && !c.optional ? 'orange' : 'grey', label: via ? `Přes ${escapeHtml(via)}` : NBSP, warning: 'Bod neodpovídá', strip: 'filled',
    };
  },

  /** Which Wi-Fi point this one is connected through; "pages" in domov.yaml say what to open. */
  link: ({ r, s, c }) => {
    const point = r.attr(c.link, 'body')?.[c.key];
    return { name: 'Připojený přes', icon: 'mdi:access-point-network', value: escapeHtml(point?.pres ?? '?'),
      label: [escapeHtml(point?.pasmo ?? ''), point?.dbm ? `signál ${number(point.dbm)} dBm` : ''].filter(Boolean).join(' · ') || NBSP, tap_action: go(s.network.pages?.[point?.pres] || s.network.pages?.default || '#') };
  },

  /** Entities in rows: batteries, devices that do not respond. "offline_names" in domov.yaml says a place and a name instead of the ones in Home Assistant. */
  list: ({ r, s, c, limits }) => ({
    layout: 'list', tap_action: { action: 'none' },
    rows: [].concat(c.entities || []).map((item) => {
      const id = item.entity || item;
      const entry = r.hass.entities?.[id];
      const device = r.hass.devices?.[entry?.device_id];
      const full = device?.name_by_user || device?.name || r.attr(id, 'friendly_name') || id;
      const [first, ...rest] = full.split(' - ');
      const area = r.hass.areas?.[entry?.area_id || device?.area_id]?.name;
      const [place, name] = s.offline_names?.[id] || (rest.length ? [first, rest.join(' ')] : [area || '', full]);
      const value = r.num(id);
      const lost = BAD.includes(r.state(id));
      const battery = deviceClass(r, id) === 'battery';
      const icons = { light: 'lightbulb-off-outline', fan: 'fan-off', switch: 'power-plug-off-outline', media_player: 'speaker-off', camera: 'cctv-off', sensor: 'battery-unknown' };
      const level = Math.round(value / 10) * 10;
      return {
        entity: id, name: name.replace(/ baterie$/i, ''),
        // "Dětský pokoj Modrý" in the area "Modrý" is only "Modrý".
        place: area && place.endsWith(area) ? area : place,
        icon: lost ? `mdi:${icons[domainOf(id)] || 'lan-disconnect'}` : battery ? `mdi:battery${level > 90 ? '' : level < 10 ? '-outline' : `-${level}`}` : r.attr(id, 'icon') || 'mdi:eye',
        value: lost ? lostSince(past.times(r.get(id)).lost) : isNaN(value) ? r.state(id) : `${number(value)} ${r.attr(id, 'unit_of_measurement') || ''}`.trim(),
        color: lost ? 'orange' : !battery ? 'grey' : value < limits.battery_empty ? 'red' : value < limits.battery_low ? 'orange' : 'grey',
      };
    }),
  }),

  media: ({ r, c }) => {
    const player = r.get(c.entity);
    const a = player?.attributes || {};
    const playing = player?.state === 'playing';
    const length = a.media_duration || 0;
    let position = a.media_position || 0;
    if (playing && a.media_position_updated_at) {
      position += (Date.now() - new Date(a.media_position_updated_at)) / 1000;
    }
    position = Math.max(0, Math.min(position, length));
    const time = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    const artist = a.media_artist || '';
    let album = a.media_album_name || '';
    if (artist && album.startsWith(`${artist} - `)) {
      album = album.slice(artist.length + 3);
    }
    const volume = Math.round((a.volume_level || 0) * 100);
    return {
      layout: 'media', name: `${playing ? 'Teď hraje' : 'Pozastaveno'} – ${c.place || a.friendly_name}`, icon: 'mdi:music', value: escapeHtml(a.media_title || 'Neznámá skladba'), wrap: true,
      label: [artist, album].filter(Boolean).map(escapeHtml).join(' · ') || NBSP, label_right: length ? `${time(position)} / ${time(length)}` : '',
      color: playing ? 'blue' : 'grey', progress: length ? (position / length) * 100 : null, refresh: playing ? 5 : 0,
      volume_row: c.volume ? {
        slider: { value: volume, min: 0, max: 100, color: 'blue', text: `${volume} %`, set: (value) => ['media_player', 'volume_set', { volume_level: value / 100 }, { entity_id: c.entity }] },
        before: [{ icon: 'mdi:minus', tap_action: perform('media_player.volume_down', c.entity) }], after: [{ icon: 'mdi:plus', tap_action: perform('media_player.volume_up', c.entity) }],
      } : null,
      buttons: [
        { icon: 'mdi:skip-previous', tap_action: perform('media_player.media_previous_track', c.entity) },
        { icon: playing ? 'mdi:pause' : 'mdi:play', tap_action: perform('media_player.media_play_pause', c.entity) },
        { icon: 'mdi:stop', tap_action: perform('media_player.media_stop', c.entity) },
        { icon: 'mdi:skip-next', tap_action: perform('media_player.media_next_track', c.entity) },
      ],
    };
  },

  /** Television: what is on, channels, sources and volume. It is lower when the television is off. */
  tv: ({ r, c }) => {
    const device = r.get(c.entity);
    const { source, volume_level: volume = 0, is_volume_muted: muted = false } = device?.attributes || {};
    const on = ['on', 'playing', 'paused', 'idle', 'buffering'].includes(device?.state);
    const live = on && !!c.channels && /^live tv$/i.test(source || '');
    // "12 · ČT1 HD T2" is "ČT1".
    const channel = live ? parts(r.state(c.channels) || '').slice(1).join(' · ').replace(/( HD)? T2$/, '') : '';
    const level = Math.round(volume * 100);
    const max = c.max ?? 100;
    const set = (value) => ({ volume_level: Math.max(0, Math.min(max, value)) / 100 });
    const choose = (item) => (item.script || c.script ? perform(item.script || c.script, undefined, { zdroj: item.source }) : perform('media_player.select_source', c.entity, { source: item.source }));
    return {
      icon: null, name: 'Televize', value: on ? escapeHtml(channel || source || 'Zapnutá') : { unavailable: 'Nedostupná', unknown: '?' }[device?.state] || 'Vypnutá',
      color: on ? 'blue' : 'grey', tap_action: live ? more(c.channels) : more(), height: on ? 3 : 2,
      controls: [
        ...(live ? [{ icon: 'mdi:chevron-left', title: 'Předchozí kanál', tap_action: perform('input_select.select_previous', c.channels) }, { icon: 'mdi:chevron-right', title: 'Další kanál', tap_action: perform('input_select.select_next', c.channels) }] : []),
        { icon: 'mdi:power', active: on, tap_action: perform('media_player.toggle', c.entity) },
      ],
      volume_row: on ? {
        slider: { value: level, min: 0, max, color: 'blue', text: `${level}`, set: (value) => ['media_player', 'volume_set', { volume_level: value / 100 }, { entity_id: c.entity }] },
        before: [{ icon: 'mdi:minus', tap_action: perform('media_player.volume_set', c.entity, set(level - 1)) }],
        after: [{ icon: 'mdi:plus', tap_action: perform('media_player.volume_set', c.entity, set(level + 1)) },
          { icon: muted ? 'mdi:volume-off' : 'mdi:volume-high', title: 'Ztlumit', active: muted, tap_action: perform('media_player.volume_mute', c.entity, { is_volume_muted: !muted }) }],
      } : null,
      buttons: (c.sources || []).map((item) => ({ name: escapeHtml(item.name || item.source), active: on && source === item.source, tap_action: choose(item) })),
    };
  },

  /** Volume of a media player or of a number entity. */
  volume: ({ r, c }) => {
    const isNumber = !c.entity.startsWith('media_player.');
    const [domain] = c.entity.split('.');
    const value = isNumber ? r.num(c.entity) : r.attr(c.entity, 'volume_level') * 100;
    const [min, max, step] = [c.min ?? (isNumber ? r.attr(c.entity, 'min') : 0) ?? 0, c.max ?? (isNumber ? r.attr(c.entity, 'max') : 100) ?? 100, c.step ?? 2];
    const set = (v) => (isNumber ? [domain, 'set_value', { value: v }, { entity_id: c.entity }] : ['media_player', 'volume_set', { volume_level: v / 100 }, { entity_id: c.entity }]);
    const jump = (delta) => (isNumber ? perform(`${domain}.set_value`, c.entity, { value: Math.max(min, Math.min(max, value + delta)) }) : perform(`media_player.volume_${delta > 0 ? 'up' : 'down'}`, c.entity));
    return { layout: 'media', name: `Hlasitost – ${c.place || ''}`, value: isNaN(value) ? '?' : `${Math.round(value)} %`,
      inline_slider: { value: isNaN(value) ? 0 : value, min, max, color: 'blue', set },
      buttons: [{ icon: 'mdi:minus', tap_action: jump(-step) }, { icon: 'mdi:plus', tap_action: jump(step) }] };
  },
};

// ------------------------------------------------------------------------------------------------------------------- kinds

const CLIMATE_SHOWS = {
  all: { view: 'climate', needs: 'temperature', label: 'Všechno v jedné dlaždici' }, temperature: { view: 'temperature', needs: 'temperature', label: 'Jen teplota' },
  humidity: { view: 'humidity', needs: 'humidity', label: 'Jen vlhkost' }, air: { view: 'air', needs: 'pollution', label: 'Jen kvalita vzduchu' },
};
const HOUSE_SHOWS = {
  temperature: { view: 'house_temperature', label: 'Teplota a vlhkost doma' }, lights: { view: 'house_lights', label: 'Kolik světel svítí' }, media: { view: 'house_media', label: 'Co hraje' },
  dehumidifiers: { view: 'house_dehumidifiers', label: 'Kolik odvlhčovačů běží' },
};
const oneOf = (value, options) => {
  if (!(value in options)) {
    throw new Error(`Neumí ukázat „${value}“. Možnosti: ${Object.keys(options).join(', ')}.`);
  }
  return options[value];
};

/** Kind → name of the view. It must not depend on states: Home Assistant asks for the size of a tile before it has any. */
const KINDS = {
  tile: () => 'tile',
  number: () => 'number',
  fill: (c) => (c.levels ? 'levels' : 'fill'),
  climate: (c) => oneOf(c.show ?? 'all', CLIMATE_SHOWS).view,
  room: () => 'room',
  graph: () => 'graph',
  house: (c) => oneOf(c.show ?? 'temperature', HOUSE_SHOWS).view,
  device: (c) => ({ light: 'light', switch: 'light', input_boolean: 'mode', weather: 'weather', binary_sensor: 'contact', fan: 'fan', lawn_mower: 'mower', climate: 'thermostat' }[domainOf(c.entity || '')] || 'tile'),
  list: () => 'list',
  socket: () => 'socket',
  appliance: () => 'appliance',
  button: () => 'button',
  media: (c) => oneOf(c.show ?? (c.entity?.startsWith('media_player.') ? 'player' : 'volume'), { player: 'media', volume: 'volume' }),
  tv: () => 'tv',
  network: () => 'network_device',
  // Without the point itself the card says what the point is connected through.
  wifi: (c) => (c.entity ? 'wifi_point' : 'link'),
  unknown: () => 'unknown_devices',
  person: () => 'person',
  visit: () => 'visit',
};

/** Device trackers by their device. */
const trackers = new WeakMap();
const trackerOf = (hass, entityId) => {
  if (!hass.entities) {
    return undefined;
  }
  if (!trackers.has(hass.entities)) {
    const map = {};
    for (const [id, entry] of Object.entries(hass.entities)) {
      if (id.startsWith('device_tracker.') && entry.device_id && hass.states[id] && !map[entry.device_id]) {
        map[entry.device_id] = id;
      }
    }
    trackers.set(hass.entities, map);
  }
  return trackers.get(hass.entities)[hass.entities[entityId]?.device_id];
};

// -------------------------------------------------------------------------------------------------------------------- tile

/** Icons for entities without their own. */
const ICONS = { light: 'mdi:lightbulb', switch: 'mdi:power-socket-eu', input_boolean: 'mdi:toggle-switch-outline', script: 'mdi:play', button: 'mdi:gesture-tap', scene: 'mdi:palette', fan: 'mdi:fan', climate: 'mdi:thermostat' };

const SIZES = { room: [6, 1], house_lights: [6, 1], house_media: [6, 1], house_dehumidifiers: [6, 1], fan: [12, 2], mower: [12, 2], thermostat: [12, 2], socket: [12, 2], tv: [12, 'auto'], appliance: [12, 2], media: [12, 3], volume: [12, 2], levels: [12, 3], fill: [6, 2], number: [6, 2], button: [12, 1], link: [12, 2], visit: [6, 'auto'], network_device: [6, 'auto'], list: [12, 'auto'], unknown_devices: [12, 'auto'] };

const css = `
  :host { display: block; height: 100%; }
  ha-card { position: relative; height: 100%; box-sizing: border-box; overflow: hidden; display: flex; flex-direction: column; cursor: pointer; padding: 10px 0 0;
    -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; transition: background-color .2s; }
  ha-card.idle { cursor: default; }
  ha-card:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .head { display: flex; align-items: center; justify-content: space-between; min-height: 24px; padding: 0 var(--pad); gap: 6px; }
  .name { font-size: var(--name-size); font-weight: 500; line-height: 20px; color: var(--primary-text-color); min-width: 0; }
  ha-card:not(.device) > .head > .name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head ha-icon { --mdc-icon-size: var(--icon-size); width: var(--icon-size); height: var(--icon-size); flex: none; display: flex; }
  .icon-button { margin: -8px; padding: 8px; flex: none; }
  .body { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 var(--pad); gap: 8px; }
  .value { font-size: var(--value-size); font-weight: 500; line-height: 1.2; min-width: 0; color: var(--primary-text-color); }
  .body.two .value { white-space: nowrap; }
  .body.pair .side { font-size: var(--value-size); }
  .half { position: absolute; inset: 0 0 0 50%; }
  .value.wrap { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .unit, .side { font-size: var(--unit-size); font-weight: 500; }
  .side { white-space: nowrap; align-self: center; line-height: 1.2; }
  .side small { font-size: 14px; color: var(--secondary-text-color); margin-right: 3px; }
  .strip { position: relative; box-sizing: border-box; min-height: var(--strip-height); padding: 6px var(--pad); font-size: var(--strip-size); line-height: 16px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .strip ha-icon { --mdc-icon-size: 20px; display: flex; margin: -4px 0; }
  .strip.over { pointer-events: none; z-index: 1; }
  .lock { --mdc-icon-size: 16px !important; color: var(--secondary-text-color); }
  .slider { position: relative; overflow: hidden; touch-action: pan-y; cursor: pointer; }
  .slider .fill { position: absolute; inset: 0 auto 0 0; }
  .slider .text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-weight: 600; font-size: 14px; pointer-events: none; }
  .strip-slider { position: absolute; left: 0; right: 0; bottom: 0; height: var(--strip-height); }
  .big-slider { flex: 1; height: 42px; border-radius: 12px; background: ${mix('primary-text', 8)}; min-width: 0; }
  .buttons { display: flex; gap: 1px; margin-top: auto; }
  .buttons button { flex: 1 1 0; height: 28px; border-radius: 0; font-size: 12px; min-width: 0; }
  button { border: 0; margin: 0; padding: 0; font: inherit; font-weight: 500; cursor: pointer; display: flex; align-items: center; justify-content: center; color: var(--primary-text-color);
    background: ${mix('primary-text', 8)}; -webkit-tap-highlight-color: transparent; }
  button:active { filter: brightness(1.25); }
  button.on { background: var(--blue-color); color: #fff; }
  button ha-icon { --mdc-icon-size: 20px; display: flex; }
  .controls { display: flex; gap: 8px; align-items: center; }
  .controls button { width: 44px; height: 44px; border-radius: 12px; font-size: 14px; white-space: nowrap; }
  .controls button.wide { width: 62px; }
  .naming { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 14px 12px; cursor: default; }
  ha-card.tall { min-height: 120px; }
  .naming select, .naming input { flex: 1 1 100%; box-sizing: border-box; min-width: 0; height: 44px; padding: 0 12px; border: 0; border-radius: 12px; background: var(--secondary-background-color); color: var(--primary-text-color); font: 16px var(--ha-font-family-body, inherit); }
  .naming button { flex: 1; height: 44px; border: 0; border-radius: 12px; background: color-mix(in srgb, var(--primary-text-color) 10%, transparent); color: var(--primary-text-color); font: 500 14px var(--ha-font-family-body, inherit); cursor: pointer; }
  .naming button:disabled { opacity: 0.5; }
  .controls button.round { border-radius: 50%; }
  .controls button ha-icon { --mdc-icon-size: 22px; }
  .with-controls { position: absolute; right: var(--pad); top: 10px; bottom: var(--strip-height); display: flex; align-items: center; }
  .round ha-icon { --mdc-icon-size: 22px; display: flex; }
  .volume { display: flex; align-items: center; gap: 8px; padding: 7px var(--pad); }
  .progress { height: 4px; }
  .progress div { height: 100%; background: var(--blue-color); }
  .meta { display: flex; justify-content: space-between; gap: 8px; padding: 0 var(--pad); height: 26px; font-size: 12px; line-height: 16px; color: var(--secondary-text-color); white-space: nowrap; }
  .meta span:first-child { overflow: hidden; text-overflow: ellipsis; }
  .corner { position: absolute; right: var(--pad); top: 10px; text-align: right; font-size: 12px; line-height: 24px; color: var(--secondary-text-color); }
  ha-card.row { flex-direction: row; align-items: center; gap: 12px; padding: 0 var(--pad); min-height: 56px; }
  ha-card.row .grow { flex: 1; min-width: 0; }
  ha-card.row > ha-icon { --mdc-icon-size: 24px; display: flex; flex: none; }
  ha-card.row .sub { font-size: 12px; line-height: 16px; color: var(--primary-text-color); }
  ha-card.row.room { gap: 16px; padding-left: 16px; }
  ha-card.row.room .name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  ha-card.row.room .sub { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  ha-card.row.room .sub { letter-spacing: .4px; }
  ha-card.row.service { gap: 10px; padding: 0 var(--pad) 0 10px; }
  ha-card.row .circle { width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; flex: none; }
  ha-card.row .circle ha-icon { --mdc-icon-size: 24px; display: flex; }
  .people { flex: 1; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 1px; margin-top: -10px; }
  .people > div { display: flex; flex-direction: column; align-items: center; }
  .people .face { flex: 1; display: flex; align-items: center; }
  .people img { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; }
  .people .away { filter: grayscale(1) opacity(.6); }
  .people .place { box-sizing: border-box; width: 100%; height: 28px; padding: 6px 4px; font-size: 12px; line-height: 16px; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--secondary-text-color); background: ${mix('primary-text', 6)}; }
  .photo { aspect-ratio: 16 / 9; display: flex; align-items: center; justify-content: center; margin-top: -10px; color: var(--secondary-text-color); }
  .photo img { display: block; width: 100%; height: 100%; object-fit: contain; }
  ha-card.device { height: 120px; padding-bottom: 10px; }
  ha-card.device .head { align-items: flex-start; }
  ha-card.device .name { font-size: 15px; font-weight: 600; line-height: 18px; }
  ha-card.device .name div { font-size: 13px; font-weight: 400; color: var(--secondary-text-color); }
  .lines { margin-top: auto; padding: 0 var(--pad); font-size: 11px; line-height: 15px; color: var(--secondary-text-color); white-space: nowrap; }
  .lines div:first-child { font-size: 13px; line-height: 18px; color: var(--primary-text-color); }
  ha-card.list { height: auto; padding: 6px 0; }
  .item { display: flex; align-items: center; gap: 14px; min-height: 48px; padding: 0 var(--pad); cursor: pointer; }
  .item ha-icon { --mdc-icon-size: var(--icon-size); display: flex; flex: none; }
  .item > div { flex: 1; min-width: 0; font-size: var(--name-size); font-weight: 500; line-height: 18px; }
  .item > div > div { font-size: 12px; font-weight: 400; line-height: 15px; color: var(--secondary-text-color); }
  .item div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .item span { font-size: var(--name-size); white-space: nowrap; }
  .levels { flex: 1; display: flex; align-items: flex-end; gap: 10px; padding: 0 var(--pad) 10px; }
  .levels > div { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 12px; color: var(--secondary-text-color); }
  .levels b { font-size: 18px; font-weight: 500; color: var(--primary-text-color); }
  .levels .tank { width: 100%; height: 64px; border-radius: 8px; background: var(--divider-color); display: flex; align-items: flex-end; overflow: hidden; }
  .levels .tank div { width: 100%; }
  .error { padding: 0 var(--pad) 10px; font-size: 13px; color: var(--error-color); }
  .hint { position: absolute; inset: auto 0 0 0; z-index: 2; padding: 3px 8px; font-size: 11px; line-height: 14px; color: #fff; background: var(--error-color); }
`;

const icon = (name, color, extra = '') => (name ? `<ha-icon icon="${escapeHtml(name)}" style="${color ? `color: ${color}` : ''}" ${extra}></ha-icon>` : '');
const button = (b, index, group) => `<button type="button" data-group="${group}" data-index="${index}" class="${b.active ? 'on' : ''} ${b.wide ? 'wide' : ''} ${b.icon === 'mdi:power' ? 'round' : ''}" aria-label="${escapeHtml(b.name || b.title || b.icon || '')}">${b.icon && !b.name ? icon(b.icon) : escapeHtml(b.name || '')}</button>`;

class DomovTile extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.reader = new Reader();
  }

  setConfig(config) {
    const { card } = this.constructor;
    this.checked = new Check(card, config);
    // The editor saves one chosen entity as a text.
    this.config = { ...config, kind: card.kind, ...Object.fromEntries(['opening', 'entities', 'steam'].filter((key) => typeof config[key] === 'string').map((key) => [key, [config[key]]])) };
    this.view = KINDS[card.kind](this.config);
    this.html = null;
    this.refresh(true);
  }

  set hass(hass) {
    const previous = this.reader.hass;
    store.connect(hass);
    if (!previous || this.reader.changed(hass) || previous.user !== hass.user || previous.entities !== hass.entities || previous.areas !== hass.areas) {
      this.reader.hass = hass;
      this.refresh(true);
    } else {
      this.reader.hass = hass;
    }
    if (this.embedded) {
      this.embedded.forEach((card) => { card.hass = hass; });
    }
  }

  get hass() { return this.reader.hass; }

  /** Set by Home Assistant while the dashboard is being edited. */
  set preview(value) {
    this.editing = value;
    this.refresh();
  }

  get preview() { return this.editing; }

  connectedCallback() {
    store.tiles.add(this);
    this.refresh(true);
  }

  disconnectedCallback() {
    store.tiles.delete(this);
    clearInterval(this.timer);
    this.timer = null;
    this.seconds = 0;
  }

  /** Size on the 12-column grid. Home Assistant asks before the tile gets any state, so it depends only on the view. */
  size() {
    const { columns, rows, volume } = this.config;
    const [defaultColumns, defaultRows] = SIZES[this.view] || [6, 2];
    return { columns: columns || defaultColumns, rows: rows || (this.view === 'media' && volume ? 4 : defaultRows) };
  }

  getCardSize() {
    const { rows } = this.size();
    return rows === 'auto' ? 3 : rows;
  }

  getGridOptions() {
    return { ...this.size(), min_columns: 3 };
  }

  /** Puts together what the view knows and the configuration of this tile. */
  build() {
    const c = this.config;
    const s = store.data;
    const r = this.reader;
    const notice = (name, label, color = 'red') => ({ buttons: [], controls: [], tap_action: { action: 'none' }, evaluator: new Evaluator(c, r, this), name: escapeHtml(name), color,
      ...(this.size().rows === 1 ? { layout: 'row', label } : label ? { value: '?', label } : {}) });
    const needed = this.checked.needed();
    if (needed) {
      return notice(this.title || this.constructor.card.name, needed);
    }
    const base = VIEWS[this.view]({ c: c.place === undefined ? c : { ...c, place: new Evaluator(c, r, this).text(c.place) }, s, r, limits: s.limits });
    const entity = c.entity || base.entity;
    const e = new Evaluator({ ...c, entity }, r, this);
    if (entity) {
      r.get(entity);
    }
    const model = { ...base, entity };
    model.side_entity = c.side_entity;
    if (c.side_label !== undefined) {
      model.label_right = e.text(c.side_label);
    }
    for (const key of ['name', 'unit', 'side', 'side_name']) {
      if (c[key] !== undefined && !base[`own_${key}`]) {
        model[key] = e.text(c[key]);
      }
    }
    if (c.icon !== undefined) {
      model.icon = e.text(c.icon);
    }
    if (model.name === undefined && entity && model.layout !== 'media') {
      model.name = escapeHtml(r.attr(entity, 'friendly_name') || entity);
    }
    if (model.icon === undefined && entity && model.layout !== 'media' && !c.controls && !c.buttons) {
      model.icon = r.attr(entity, 'icon') || ICONS[entity.split('.')[0]] || 'mdi:eye';
    }
    if (c.color !== undefined) {
      model.color = e.color(c.color);
    }
    const extra = { color: model.color };
    if (c.value !== undefined) {
      model.value = e.text(c.value, extra);
    } else if (model.value === undefined && entity) {
      model.value = e.text(this.view === 'tile' ? '{}' : '');
    }
    if (typeof model.value === 'string' && model.value.startsWith('?')) {
      model.value = '?';
      model.unit = '';
    }
    model.strip = c.strip || model.strip;
    model.warning_text = c.warning !== undefined ? e.text(c.warning, extra) : model.warning;
    if (c.label !== undefined) {
      model.label = e.text(c.label, extra);
    }
    if (c.bar !== undefined) {
      model.bar = e.bar(c.bar);
    }
    model.restricted = c.restricted ?? model.restricted;
    model.lock = c.lock ?? model.lock;
    const list = (buttons) => buttons.map((b) => ({ ...b, name: b.name && e.text(b.name), icon: e.text(b.icon), tap_action: e.tap(b.tap_action),
      active: b.active === undefined ? false : typeof b.active === 'object' ? e.holds({ if: b.active }) : e.isJs(b.active) ? !!e.js(b.active) : b.active })).filter((b) => b.show === undefined || e.holds({ if: b.show }));
    model.buttons = list(c.buttons || model.buttons || []);
    model.controls = list(c.controls || model.controls || []);
    model.tap_action = e.tap(c.tap_action) || model.tap_action || (entity ? more() : { action: 'none' });
    if (c.confirm) {
      model.tap_action = { ...model.tap_action, confirmation: { text: c.confirm } };
    }
    model.icon_tap_action = e.tap(c.icon_tap_action) || model.icon_tap_action;
    model.evaluator = e;
    if (entity && !r.get(entity) && r.hass.config?.state === 'RUNNING') {
      Object.assign(model, { value: '?', unit: '', side: '', label: `Entita ${escapeHtml(entity)} neexistuje`, warning_text: undefined, strip: undefined, tap_action: { action: 'none' } });
    }
    return model;
  }

  /** Name written in the configuration, if it is a plain one. */
  get title() { return typeof this.config.name === 'string' ? this.config.name : ''; }

  /** What does not fit, shown only while editing the dashboard. */
  hint() {
    const hass = this.reader.hass;
    if (!this.editing || !hass.states) {
      return '';
    }
    const lost = [...this.checked.entities].filter((id) => !hass.states[id]);
    const actions = [...this.checked.actions].filter((id) => hass.services && !hass.services[id.split('.')[0]]?.[id.split('.')[1]]);
    const all = [...this.checked.notes, ...(lost.length ? [`Neexistuje: ${lost.join(', ')}`] : []), ...(actions.length ? [`Neznámá akce: ${actions.join(', ')}`] : [])];
    return all.length ? `<div class="hint">${escapeHtml(all.join(' · '))}</div>` : '';
  }

  refresh() {
    if (!this.config || !this.reader.hass || !this.isConnected) {
      return;
    }
    this.reader.used.clear();
    let html;
    this.reader.all = false;
    try {
      this.model = this.build();
      html = this.render(this.model).replace(/<\/ha-card>$/, `${this.hint()}</ha-card>`);
    } catch (err) {
      console.error('domov-tile', this.config, err);
      this.model = { buttons: [], controls: [], tap_action: { action: 'none' } };
      html = `<ha-card class="idle"><div class="head"><div class="name">${escapeHtml(this.config.name || this.config.entity || 'Dlaždice')}</div></div><div class="error">${escapeHtml(err.message)}</div></ha-card>`;
    }
    const seconds = this.config.refresh || this.model.refresh || 0;
    if (seconds !== this.seconds) {
      clearInterval(this.timer);
      this.seconds = seconds;
      this.timer = seconds ? setInterval(() => this.refresh(), seconds * 1000) : null;
    }
    // A half written name must not be lost when something else changes.
    if (html !== this.html && !this.dragging && !this.shadowRoot.querySelector('.naming input')?.value) {
      this.html = html;
      this.shadowRoot.innerHTML = `<style>${css}</style>${html}`;
      this.bind();
    }
  }

  // ------------------------------------------------------------------------------------------------------------- painting

  render(m) {
    const t = store.data.tiles;
    const size = `--pad:${t.padding}px;--value-size:${t.value_size}px;--unit-size:${t.unit_size}px;--name-size:${t.name_size}px;--strip-size:${t.strip_size}px;--icon-size:${t.icon_size}px;--strip-height:${t.strip_height}px;`;
    const coloured = look(m.color) !== 'none';
    // A low tile of a room shows its colour only in the icon, a device in the network has no strip that could show it.
    const tinted = !m.room && (look(m.color) === 'tile' || (m.layout === 'device' && coloured));
    const background = tinted ? `background-color:${mix(m.color, t.warning_background, 'var(--card-background-color)')};` : '';
    const iconColor = m.icon_color || coloured ? `var(--${m.icon_color || m.color}-color)` : 'var(--secondary-text-color)';
    const clickable = m.tap_action?.action !== 'none';
    const height = m.height ? `min-height:${m.height * 64 - 8}px;` : '';
    const open = (cls) => `<ha-card class="${cls} ${clickable ? '' : 'idle'}" style="${size}${height}${background}" ${clickable ? 'tabindex="0" role="button"' : ''}>`;
    const locked = m.lock ? icon(this.allowed() ? 'mdi:lock-open-variant-outline' : 'mdi:lock', '', 'class="lock"') : '';

    if (m.layout === 'row') {
      const mark = m.circle ? `<div class="circle" style="background:${mix(m.circle, 20)}">${icon(m.icon, `var(--${m.circle}-color)`)}</div>` : icon(m.icon, m.room && !coloured ? 'var(--grey-color)' : iconColor);
      const right = m.side !== undefined ? `<span class="strip" style="padding:0;color:var(--secondary-text-color)">${m.side}</span>` : '';
      return `${open(m.circle ? 'row service' : m.room ? 'row room' : 'row')}${mark}<div class="grow"><div class="name">${m.name ?? ''}</div>${m.label ? `<div class="sub">${m.label}</div>` : ''}</div>${right}${locked}</ha-card>`;
    }
    if (m.layout === 'people') {
      return `${open('idle')}<div class="people">${m.people.map((p, i) => `<div data-person="${i}"><div class="face">${p.picture ? `<img class="${p.home ? '' : 'away'}" src="${escapeHtml(p.picture)}" alt="${escapeHtml(p.name)}">` : icon('mdi:account', '')}</div><div class="place">${escapeHtml(p.place)}</div></div>`).join('')}</div></ha-card>`;
    }
    if (m.layout === 'photo') {
      return `${open('photo-card')}<div class="photo">${m.image ? `<img src="${escapeHtml(m.image)}" alt="" loading="lazy">` : icon('mdi:account-off-outline', '')}</div>${this.strip(m, t)}</ha-card>`;
    }
    if (m.layout === 'device') {
      return `<ha-card class="device" tabindex="0" role="button" style="${size}${background}"><div class="head"><div class="name">${m.name}${m.subtitle ? `<div>${m.subtitle}</div>` : ''}</div>${icon(m.icon, iconColor)}</div><div class="lines">${m.lines.map((l) => `<div>${escapeHtml(l)}</div>`).join('')}</div></ha-card>`;
    }
    const head = m.side_name ? `<div class="head"><div class="name">${m.name ?? ''}</div><div class="name">${m.side_name}</div></div>` : `<div class="head"><div class="name">${m.name ?? ''}</div>${m.icon && !m.controls.length ? (m.icon_tap_action ? `<div class="icon-button" data-icon>${icon(m.icon, iconColor)}</div>` : icon(m.icon, iconColor)) : ''}</div>`;
    const unit = m.unit ? `<span class="unit"> ${m.unit}</span>` : '';
    const inline = m.inline_slider ? this.slider(m.inline_slider, 'inline', 'big-slider') : '';
    const side = m.side ? `<div class="side">${m.side}${m.side_name ? unit : ''}</div>` : '';
    const body = `<div class="body${side ? ' two' : ''}${m.side_name ? ' pair' : ''}"><div class="value ${m.wrap ? 'wrap' : ''}">${m.value ?? ''}${unit}</div>${side}${inline}</div>`;
    if (m.layout === 'list') {
      return `${open('list')}${m.rows.map((row, i) => `<div class="item" data-row="${i}" role="button" tabindex="0">${icon(row.icon, `var(--${look(row.color) === 'none' ? 'secondary-text' : row.color}-color)`)}<div>${escapeHtml(row.name)}<div>${escapeHtml(row.place)}</div></div><span>${escapeHtml(row.value)}</span></div>`).join('')}</ha-card>`;
    }
    if (m.layout === 'levels') {
      return `${open('')}${head}<div class="levels">${m.levels.map((i) => `<div><b>${isNaN(i.value) ? '?' : `${Math.round(i.value)} %`}</b><div class="tank"><div style="height:${isNaN(i.value) ? 0 : Math.max(0, Math.min(100, i.value))}%;background:${escapeHtml(i.color)}"></div></div>${escapeHtml(i.name)}</div>`).join('')}</div></ha-card>`;
    }
    const corner = m.corner ? `<div class="corner">${m.corner}</div>` : '';
    const row = m.volume_row ? `<div class="volume"><div class="controls">${m.volume_row.before.map((b, i) => button(b, i, 'before')).join('')}</div>${this.slider(m.volume_row.slider, 'volume', 'big-slider')}<div class="controls">${m.volume_row.after.map((b, i) => button(b, i, 'after')).join('')}</div></div>` : '';
    const buttons = m.buttons.length ? `<div class="buttons">${m.buttons.map((b, i) => button(b, i, 'buttons')).join('')}</div>` : '';
    if (m.layout === 'media' || buttons || row) {
      const meta = m.label !== undefined && m.layout === 'media' && !m.inline_slider ? `<div class="meta"><span>${m.label}</span><span>${m.label_right || ''}</span></div>` : '';
      const progress = m.progress != null ? `<div class="progress" style="background:${mix('primary-text', 8)}"><div style="width:${m.progress}%"></div></div>` : '';
      const controls = m.controls.length ? `<div class="with-controls" style="bottom:${row ? 86 : 28}px"><div class="controls">${m.controls.map((b, i) => button(b, i, 'controls')).join('')}</div></div>` : '';
      return `${open('')}${head}${body}${meta}${corner}${controls}${row}${progress}${buttons}</ha-card>`;
    }
    const controls = m.controls.length ? `<div class="with-controls"><div class="controls">${m.controls.map((b, i) => button(b, i, 'controls')).join('')}</div></div>` : '';
    if (m.naming) {
      const options = m.naming.map(({ id, text }) => `<option value="${escapeHtml(id)}">${escapeHtml(text)}</option>`).join('');
      return `${open('tall')}${head}${body}<div class="naming"><select aria-label="Které zařízení">${options}</select><input type="text" maxlength="40" placeholder="Jméno, třeba Anna - telefon" aria-label="Jméno"><button type="button" data-save>Uložit</button></div>${this.strip(m, t)}</ha-card>`;
    }
    return `${open(m.tall ? 'tall' : '')}${head}${body}${controls}${m.slider ? this.slider(m.slider, 'strip', 'strip-slider') : ''}${this.strip(m, t, locked)}${m.side_entity ? '<div class="half" data-side role="button" tabindex="0"></div>' : ''}</ha-card>`;
  }

  strip(m, t, locked = '') {
    const coloured = look(m.color) !== 'none';
    let label = m.label;
    if (coloured && m.warning_text !== undefined) {
      label = m.warning_text;
    }
    if (m.strip === 'none' || (m.strip === 'warning' && !coloured)) {
      return `<div class="strip">${NBSP}${locked}</div>`;
    }
    const empty = label === undefined || label === '' || label === NBSP;
    if (m.strip === 'filled' && empty) {
      return `<div class="strip">${NBSP}</div>`;
    }
    const color = coloured ? m.color : 'primary-text';
    const base = coloured ? t.warning_strip : t.neutral_strip;
    let background = mix(color, base);
    if (m.slider) {
      background = 'transparent';
    } else if (m.bar !== null && m.bar !== undefined && !isNaN(m.bar)) {
      const width = Math.max(2, Math.min(100, m.bar));
      background = `linear-gradient(to right, ${mix(color, base + 14)} ${width}%, ${mix(color, coloured ? t.warning_background : t.neutral_strip)} ${width}%)`;
    }
    const badge = m.badge ? icon(`mdi:numeric-${m.badge.number}-circle`, `var(--${m.badge.color}-color)`) : '';
    return `<div class="strip ${m.slider ? 'over' : ''}" style="background:${background};color:var(--${coloured ? 'primary' : 'secondary'}-text-color)"><span>${empty ? NBSP : label}</span>${m.label_right ? `<span>${m.label_right}</span>` : ''}${badge}${locked}</div>`;
  }

  slider(s, id, cls) {
    const percent = ((s.value - s.min) / (s.max - s.min)) * 100;
    const strip = cls === 'strip-slider';
    return `<div class="slider ${cls}" data-slider="${id}" role="slider" aria-valuenow="${Math.round(s.value)}" aria-valuemin="${s.min}" aria-valuemax="${s.max}" style="${strip ? `background:${mix(s.color, 21)}` : ''}"><div class="fill" style="width:${percent}%;background:${strip ? mix(s.color, 55) : `var(--${s.color}-color)`}"></div>${s.text ? `<div class="text">${escapeHtml(s.text)}</div>` : ''}</div>`;
  }

  // -------------------------------------------------------------------------------------------------------------- actions

  /** restricted: true = admin and users from domov.yaml, restricted: admin = only admin. */
  allowed() {
    const user = this.reader.hass.user;
    return !!user && (user.is_admin || (this.model?.restricted !== 'admin' && store.data.access.users.includes(user.id)));
  }

  run(action, restricted) {
    if (restricted && !this.allowed()) {
      this.dispatchEvent(new CustomEvent('hass-notification', { detail: { message: this.config.restricted_message || store.data.access.message }, bubbles: true, composed: true }));
      return;
    }
    if (action?.action === 'photo') {
      this.showPhoto(this.model.image, this.model.video);
      return;
    }
    const resolved = this.model.evaluator.action(action);
    if (resolved && resolved.action !== 'none') {
      this.dispatchEvent(new CustomEvent('hass-action', { detail: { config: { entity: this.model.entity, tap_action: resolved }, action: 'tap' }, bubbles: true, composed: true }));
    }
  }

  /** The picture or the recording over the page, a tap beside it or Esc closes it. Without a recording (Frigate deletes old ones) the picture stays. */
  async showPhoto(image, video) {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'padding:0;border:0;max-width:100vw;max-height:100vh;background:#000;overflow:visible;box-shadow:0 0 0 100vmax rgba(0,0,0,.8);';
    const big = 'display:block;max-width:100vw;max-height:85vh;';
    const picture = document.createElement('img');
    picture.src = image;
    picture.style.cssText = big;
    const note = document.createElement('div');
    note.style.cssText = 'padding:12px;text-align:center;color:#fff;font:16px var(--ha-font-family-body, inherit);';
    note.textContent = video ? 'Načítám video…' : 'Zavřít';
    dialog.append(picture, note);
    dialog.addEventListener('click', (event) => event.target.tagName !== 'VIDEO' && dialog.close());
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    if (!video) {
      return;
    }
    const failed = () => {
      dialog.querySelector('video')?.replaceWith(picture);
      note.textContent = 'Video už není k dispozici · Zavřít';
    };
    try {
      const sign = async (path) => (await this.hass.callWS({ type: 'auth/sign_path', path: `/api/frigate/${path}`, expires: 3600 })).path;
      const range = `${video.camera}/start/${video.from}/end/${video.to}`;
      const player = document.createElement('video');
      Object.assign(player, { controls: true, autoplay: true, muted: true, playsInline: true, poster: image });
      player.style.cssText = `${big}width:100vw;background:#000;`;
      // iPhone plays only the stream, other browsers the file.
      const sources = [['application/vnd.apple.mpegurl', await sign(`vod/${range}/index.m3u8`)], ['video/mp4', await sign(`recording/${range}`)]].map(([type, src]) => Object.assign(document.createElement('source'), { type, src }));
      sources[1].addEventListener('error', failed);
      player.append(...sources);
      picture.replaceWith(player);
      note.textContent = 'Zavřít';
    } catch (err) {
      console.error('domov: video', err);
      failed();
    }
  }

  bind() {
    const root = this.shadowRoot;
    const card = root.querySelector('ha-card');
    const m = this.model;
    const on = (selector, handler) => root.querySelectorAll(selector).forEach((node) => node.addEventListener('click', (event) => {
      event.stopPropagation();
      handler(node);
    }));
    card.addEventListener('click', () => this.run(this.model.tap_action, this.model.restricted));
    card.addEventListener('keydown', (event) => {
      if (event.target === card && ['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        this.run(this.model.tap_action, this.model.restricted);
      }
    });
    on('[data-side]', () => this.run(more(this.model.side_entity)));
    on('[data-icon]', () => this.run(this.model.icon_tap_action, this.model.restricted));
    on('[data-row]', (node) => this.run(more(this.model.rows[node.dataset.row].entity)));
    on('[data-person]', (node) => this.run(more(this.model.people[node.dataset.person].entity)));
    on('[data-save]', () => this.saveName());
    on('.naming', () => {});
    on('button:not([data-save])', (node) => {
      const { group, index } = node.dataset;
      const source = ['before', 'after'].includes(group) ? this.model.volume_row[group] : this.model[group];
      this.run(source[index].tap_action);
    });
    root.querySelectorAll('[data-slider]').forEach((node) => this.bindSlider(node, { strip: m.slider, inline: m.inline_slider, volume: m.volume_row?.slider }[node.dataset.slider]));
  }

  /** Hands the name over to the script. Only a script may do it, renaming a device needs an administrator. */
  async saveName() {
    const [device, input, save] = ['select', 'input', 'button'].map((tag) => this.shadowRoot.querySelector(`.naming ${tag}`));
    const toast = (message) => this.dispatchEvent(new CustomEvent('hass-notification', { detail: { message }, bubbles: true, composed: true }));
    const name = input.value.trim();
    if (name.length < 2) {
      toast('Nejdřív napiš jméno');
      input.focus();
      return;
    }
    save.disabled = true;
    try {
      const [domain, service] = this.config.script.split('.');
      const answer = await this.reader.hass.callService(domain, service, { jmeno: name, zarizeni: device.value }, undefined, true, true);
      toast(answer?.response?.zprava || 'Chvilku počkej, ukládá se předchozí jméno');
      input.value = answer?.response?.ok ? '' : input.value;
    } finally {
      save.disabled = false;
      this.refresh();
    }
  }

  /** Horizontal drag changes the value, vertical movement scrolls the page (touch-action: pan-y). */
  bindSlider(node, slider) {
    const fill = node.querySelector('.fill');
    const text = node.querySelector('.text');
    let value = slider.value;
    const move = (event) => {
      const box = node.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
      value = Math.round(slider.min + ratio * (slider.max - slider.min));
      fill.style.width = `${ratio * 100}%`;
      if (text) {
        text.textContent = slider.text.includes('%') ? `${value} %` : value;
      }
    };
    node.addEventListener('click', (event) => event.stopPropagation());
    node.addEventListener('pointerdown', (event) => {
      this.dragging = true;
      this.start = value;
      node.setPointerCapture(event.pointerId);
      move(event);
    });
    node.addEventListener('pointermove', (event) => this.dragging && move(event));
    node.addEventListener('pointerup', () => {
      if (!this.dragging) {
        return;
      }
      const [domain, service, data, target] = slider.set(value);
      this.reader.hass.callService(domain, service, data, target);
      setTimeout(() => {
        this.dragging = false;
        this.html = null;
        this.refresh();
      }, 1000);
    });
    node.addEventListener('pointercancel', () => {
      this.dragging = false;
      this.html = null;
      this.refresh();
    });
  }
}

// ------------------------------------------------------------------------------------------------------------------- cards
//
// One card for one purpose. "fields" are the settings it has beside COMMON; a setting that belongs to another card is an error with an explanation.

const COMMON = ['name', 'icon', 'label', 'warning', 'color', 'tap_action', 'icon_tap_action', 'refresh', 'columns', 'rows'];
const select = (name, options, extra = {}) => ({ name, selector: { select: { mode: 'dropdown', options: Object.entries(options).map(([value, label]) => ({ value, label })) } }, ...extra });
const text = (name) => ({ name, selector: { text: {} } });
const entity = (name, domain) => ({ name, selector: { entity: domain ? { filter: { domain } } : {} } });
const flag = (name, extra = {}) => ({ name, selector: { boolean: {} }, ...extra });
const pair = (...schema) => ({ type: 'grid', name: '', schema });
const more_settings = (title, ...schema) => ({ type: 'expandable', name: '', title, flatten: true, schema });
const NAMING = pair(text('name'), { name: 'icon', selector: { icon: {} } });
const TAP = { name: 'tap_action', selector: { ui_action: {} } };
const only = (field, ...value) => ({ visible: { field, operator: 'in', value } });
const domainOf = (id) => id.split('.')[0];
const many = (name, ...domains) => ({ name, selector: { entity: { multiple: true, ...(domains.length ? { filter: { domain: domains } } : {}) } } });
const measuring = (name, ...classes) => ({ name, selector: { entity: { filter: { domain: 'sensor', device_class: classes } } } });
/** The other sensors of the same device, so that choosing a thermometer is enough. */
const climateOf = (hass, id) => {
  const near = [id, ...deviceSensors(hass, id)];
  const of = (...classes) => near.find((item) => classes.includes(hass.states[item]?.attributes.device_class));
  return Object.fromEntries(Object.entries({ temperature: of('temperature'), humidity: of('humidity'), pollution: of(...POLLUTION_CLASSES) }).filter(([, value]) => value));
};
const MEASURED = ['temperature', 'humidity', ...POLLUTION_CLASSES];

/** Timer of a socket: switch.dryer has timer.dryer, when the card does not say otherwise. */
const timerOf = (c) => c.timer || `timer.${String(c.entity).split('.')[1]}`;

const LIMIT_FIELDS = ['orange_above', 'red_above', 'orange_below', 'red_below'];
const limit = (name) => ({ name, selector: { number: { mode: 'box', step: 'any' } } });
const limits = () => [pair(limit('orange_above'), limit('red_above')), pair(limit('orange_below'), limit('red_below'))];
const attribute = () => ({ name: 'attribute', selector: { attribute: {} }, context: { filter_entity: 'entity' } });
const DIGITS = { name: 'digits', selector: { number: { mode: 'box', min: 0, max: 3 } } };
const COLOR_NAMES = { grey: 'Šedá – klid', green: 'Zelená – dobré', orange: 'Oranžová – podívej se', red: 'Červená – špatné', blue: 'Modrá – běží', amber: 'Žlutá – svítí' };
const COLOR = { name: 'color', selector: { select: { mode: 'dropdown', options: Object.entries(COLOR_NAMES).map(([value, label]) => ({ value, label })) } } };
const STRIP = select('strip', { always: 'Vždy', warning: 'Jen při upozornění', none: 'Nikdy' });

const GRAPH = {
  kind: 'graph', name: 'Graf', description: 'Hladký graf za poslední den.', fields: ['entity', 'hours'],
  form: () => [entity('entity', 'sensor'), text('name'), { name: 'hours', selector: { number: { min: 1, max: 168, mode: 'box' } } }],
  stub: (hass, all) => ({ entity: all.find((id) => hass.states[id]?.attributes.device_class === 'temperature') }),
  get base() { return DomovGraph; },
};

const CARDS = {
  'domov-climate': {
    kind: 'climate', name: 'Teplota, vlhkost a vzduch', description: 'Teplota, vlhkost a kvalita vzduchu v místnosti s radou, kdy vyvětrat.', fields: ['temperature', 'humidity', 'pollution', 'opening', 'show', 'steam'],
    form: () => [measuring('temperature', 'temperature'), measuring('humidity', 'humidity'), measuring('pollution', ...POLLUTION_CLASSES), many('opening', 'binary_sensor'), NAMING,
      select('show', Object.fromEntries(Object.entries(CLIMATE_SHOWS).map(([key, show]) => [key, show.label]))), flag('steam'), TAP],
    stub: (hass, all) => climateOf(hass, all.find((id) => id.startsWith('sensor.') && hass.states[id]?.attributes.device_class === 'temperature') || ''),
    suggest: (hass, id) => {
      const found = climateOf(hass, id);
      return MEASURED.includes(hass.states[id]?.attributes.device_class) && found.temperature ? [{ config: found }] : null;
    },
  },
  'domov-room': {
    kind: 'room', name: 'Místnost', description: 'Co se v místnosti právě děje: světla, okna, odvlhčovač, čistička, televize. Klepnutí otevře její stránku.', fields: ['entities', 'appliances'],
    form: () => [NAMING, many('entities', 'light', 'switch', 'binary_sensor', 'fan', 'media_player'), many('appliances', 'switch'), TAP],
    stub: (hass, all) => ({ name: 'Místnost', icon: 'mdi:sofa', entities: all.filter((id) => id.startsWith('light.')).slice(0, 2) }),
  },
  'domov-graph': GRAPH,
  'domov-house': {
    kind: 'house', name: 'Celý dům', description: 'Teplota doma, kolik světel svítí, co hraje nebo kolik odvlhčovačů běží.', fields: ['show', 'entities', 'steam'],
    form: () => [select('show', Object.fromEntries(Object.entries(HOUSE_SHOWS).map(([key, show]) => [key, show.label]))), many('entities'), NAMING, TAP],
    stub: (hass, all) => ({ show: 'lights', entities: all.filter((id) => id.startsWith('light.')).slice(0, 5) }),
  },
  'domov-device': {
    kind: 'device', name: 'Zařízení', description: 'Světlo, okno, dveře, únik vody, čistička, ventilátor, termostat, sekačka, režim domu nebo počasí. Stačí vybrat zařízení, vzhled se pozná sám.',
    fields: ['entity', 'place', 'slider', 'door', 'air_quality'],
    form: () => [entity('entity', ['light', 'switch', 'binary_sensor', 'fan', 'climate', 'lawn_mower', 'input_boolean', 'weather']), NAMING, text('place'), TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('light.')) || all.find((id) => id.startsWith('switch.')) }),
    suggest: (hass, id) => {
      const known = ['light', 'switch', 'weather', 'input_boolean', 'fan', 'climate', 'lawn_mower'].includes(domainOf(id)) || (domainOf(id) === 'binary_sensor' && ['moisture', 'door', 'window', 'opening'].includes(hass.states[id]?.attributes.device_class));
      return known ? [{ config: { entity: id } }] : null;
    },
  },
  'domov-list': {
    kind: 'list', name: 'Seznam zařízení', description: 'Zařízení pod sebou se stavem, třeba baterie nebo nedostupná zařízení. Hodí se do karty auto-entities, která je vybere a seřadí sama.', fields: ['entities'],
    form: () => [many('entities')],
    stub: (hass, all) => ({ entities: all.filter((id) => hass.states[id]?.attributes.device_class === 'battery').slice(0, 5) }),
  },
  'domov-socket': {
    kind: 'socket', name: 'Zásuvka s odpočtem', description: 'Odvlhčovač, sušák nebo jiný spotřebič v zásuvce, který se má po čase vypnout. Odpočet drží časovač v Home Assistantu.',
    fields: ['entity', 'timer', 'minutes', 'power', 'connected', 'empty_water'],
    form: () => [entity('entity', 'switch'), entity('timer', 'timer'), NAMING, { name: 'minutes', selector: { select: { multiple: true, custom_value: true, options: ['30', '60', '120', '180'] } } },
      measuring('power', 'power'), entity('connected', 'binary_sensor'), flag('empty_water')],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('switch.') && hass.states[timerOf({ entity: id })]) || all.find((id) => id.startsWith('switch.')), minutes: [60, 120] }),
    suggest: (hass, id) => (domainOf(id) === 'switch' && hass.states[timerOf({ entity: id })] ? [{ config: { entity: id, minutes: [60, 120] } }] : null),
  },
  'domov-appliance': {
    kind: 'appliance', name: 'Sušička', description: 'Sušička, pračka nebo myčka: co dělá, kdy skončí a kdy naposledy doběhla.',
    fields: ['entity', 'phase', 'end', 'program', 'last'],
    form: () => [entity('entity', ['sensor', 'binary_sensor', 'switch']), NAMING, entity('phase', ['sensor', 'select']), entity('end', ['sensor', 'input_datetime']), entity('program', ['sensor', 'select', 'input_select']), entity('last', ['sensor', 'input_datetime']), TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('sensor.') && APPLIANCES.some(([pattern]) => pattern.test(id))) || '' }),
  },
  'domov-button': {
    kind: 'button', name: 'Tlačítko', description: 'Spustí skript nebo akci, umí se zeptat a jde zamknout.', fields: ['entity', 'confirm', 'lock', 'restricted', 'restricted_message', 'side'],
    form: () => [entity('entity', BUTTON_DOMAINS), NAMING, text('confirm'), flag('lock'), TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('script.')) }),
    suggest: (hass, id) => (['script', 'button', 'input_button', 'scene'].includes(domainOf(id)) ? [{ config: { entity: id } }] : null),
  },
  'domov-media': {
    kind: 'media', name: 'Přehrávač', description: 'Co hraje a ovládání, nebo jen hlasitost.', fields: ['entity', 'show', 'place', 'volume', 'min', 'max', 'step', 'value'],
    form: () => [entity('entity', ['media_player', 'number', 'input_number']), select('show', { player: 'Přehrávač', volume: 'Jen hlasitost' }), text('place'),
      flag('volume', { visible: { field: 'show', operator: 'not_eq', value: 'volume' } }), { name: 'max', selector: { number: { mode: 'box' } }, ...only('show', 'volume') }, TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('media_player.')), volume: true }),
    suggest: (hass, id) => (domainOf(id) === 'media_player' ? [{ label: 'Přehrávač', config: { entity: id, volume: true } }, { label: 'Jen hlasitost', config: { entity: id, show: 'volume' } }] : null),
  },
  'domov-tv': {
    kind: 'tv', name: 'Televize', description: 'Co běží, přepínání kanálů, tlačítka zdrojů a hlasitost. Vypnutá televize má dlaždici nižší.',
    fields: ['entity', 'sources', 'script', 'channels', 'max'],
    form: () => [entity('entity', 'media_player'), NAMING, { name: 'sources', selector: { object: { multiple: true, label_field: 'name', description_field: 'source', fields: {
      name: { label: 'Nápis na tlačítku', required: true, selector: { text: {} } }, source: { label: 'Zdroj přesně podle televize', required: true, selector: { text: {} } },
      script: { label: 'Vlastní skript jen pro tenhle zdroj', selector: { entity: { filter: { domain: 'script' } } } } } } } },
    entity('script', 'script'), entity('channels', 'input_select'), { name: 'max', selector: { number: { mode: 'box', min: 1, max: 100 } } }],
    stub: (hass, all) => {
      const id = all.find((item) => item.startsWith('media_player.') && hass.states[item]?.attributes.device_class === 'tv') || all.find((item) => item.startsWith('media_player.'));
      return { entity: id, sources: (hass.states[id]?.attributes.source_list || []).slice(0, 4).map((source) => ({ name: source, source })) };
    },
    suggest: (hass, id) => (domainOf(id) === 'media_player' && hass.states[id]?.attributes.device_class === 'tv' ? [{ config: { entity: id, sources: (hass.states[id].attributes.source_list || []).slice(0, 4).map((source) => ({ name: source, source })) } }] : null),
  },
  'domov-network': {
    kind: 'network', name: 'Zařízení v síti', description: 'Telefon, počítač nebo jiné zařízení připojené k routeru.', fields: ['entity'],
    form: () => [entity('entity', ['device_tracker', 'sensor']), NAMING, TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.endsWith('_uzel')) || all.find((id) => id.startsWith('device_tracker.')) }),
    suggest: (hass, id) => (NETWORK_ENTITY.test(id) ? [{ config: { entity: id } }] : null),
  },
  'domov-wifi': {
    kind: 'wifi', name: 'Wi-Fi bod', description: 'Kolik zařízení je na bodu a přes co je připojený. Bez vybraného bodu ukáže jen to připojení.', fields: ['entity', 'clients', 'optional', 'link', 'key'],
    form: () => [entity('entity', 'binary_sensor'), entity('clients', 'sensor'), NAMING, flag('optional'), entity('link', 'sensor'), text('key'), TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('binary_sensor.') && hass.states[id]?.attributes.device_class === 'connectivity') }),
  },
  'domov-unknown': {
    kind: 'unknown', name: 'Neznámá zařízení', description: 'Nová zařízení v síti a políčko, kde jim dáš jméno.', fields: ['entity', 'script'],
    form: () => [entity('entity', 'sensor'), entity('script', 'script'), NAMING],
    stub: (hass, all) => ({ entity: all.find((id) => hass.states[id]?.attributes.bez_jmena) || '' }),
  },
  'domov-people': {
    kind: 'person', name: 'Kdo je doma', description: 'Fotky lidí a kde právě jsou.', fields: ['people', 'shorten'],
    form: () => [{ name: 'people', selector: { object: { multiple: true, label_field: 'name', fields: {
      entity: { label: 'Osoba', required: true, selector: { entity: { filter: { domain: 'person' } } } }, name: { label: 'Jméno', selector: { text: {} } }, place: { label: 'Kde je (osoba nebo senzor)', selector: { entity: {} } } } } } }],
    stub: (hass) => ({ people: Object.keys(hass.states).filter((id) => id.startsWith('person.')).slice(0, 2).map((id) => ({ entity: id, name: hass.states[id].attributes.friendly_name, place: id })) }),
  },
  'domov-camera': {
    kind: 'visit', name: 'Snímek z kamery', description: 'Poslední snímek kamery nebo obrázek. Umí i návštěvy z Frigate.', fields: ['entity', 'source', 'index'],
    form: () => [entity('entity', ['image', 'camera']), ...(store.data.sources.camera_visits ? [{ name: 'index', selector: { number: { min: 0, max: 100, step: 1, mode: 'box' } } }] : []), TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('image.')) || all.find((id) => id.startsWith('camera.')), index: 0 }),
  },
  'domov-number': {
    kind: 'number', name: 'Číslo s mezemi', description: 'Teplota, cena, počet… Za hranicí, kterou zadáš, zoranžoví nebo zčervená.',
    fields: ['entity', 'attribute', 'unit', 'digits', ...LIMIT_FIELDS, 'limit_entity', 'strip'],
    form: () => [entity('entity'), NAMING, text('label'), ...limits(), more_settings('Podrobnosti', attribute(), pair(text('unit'), DIGITS), entity('limit_entity', 'sensor'), STRIP, TAP)],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('sensor.') && hass.states[id]?.attributes.unit_of_measurement) }),
    suggest: (hass, id) => {
      const { unit_of_measurement: unit, device_class: kind } = hass.states[id]?.attributes || {};
      return domainOf(id) === 'sensor' && unit && unit !== '%' && !MEASURED.includes(kind) ? [{ config: { entity: id } }] : null;
    },
  },
  'domov-fill': {
    kind: 'fill', name: 'Zaplnění', description: 'Disk, paměť, baterie nebo filtr s pruhem podle zaplnění. Umí i víc sloupců vedle sebe, třeba inkoust.',
    fields: ['entity', 'attribute', 'unit', 'digits', 'max', 'value', ...LIMIT_FIELDS, 'limit_entity', 'strip', 'levels'],
    form: () => [entity('entity'), NAMING, text('label'), ...limits(), more_settings('Podrobnosti', attribute(), pair(text('unit'), DIGITS), { name: 'max', selector: { number: { mode: 'box' } } }, text('value'), STRIP, TAP),
      { name: 'levels', selector: { object: { multiple: true, label_field: 'name', description_field: 'entity', fields: {
        entity: { label: 'Senzor s procenty', required: true, selector: { entity: { filter: { domain: 'sensor' } } } }, name: { label: 'Popisek', required: true, selector: { text: {} } }, color: { label: 'Barva, třeba #00acc1', required: true, selector: { text: {} } } } } } }],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('sensor.') && hass.states[id]?.attributes.unit_of_measurement === '%') }),
    suggest: (hass, id) => {
      const { unit_of_measurement: unit, device_class: kind } = hass.states[id]?.attributes || {};
      return domainOf(id) === 'sensor' && unit === '%' && !MEASURED.includes(kind) ? [{ config: { entity: id } }] : null;
    },
  },
  'domov-tile': {
    kind: 'tile', name: 'Obecná dlaždice', description: 'Hodnota libovolné entity s vlastním textem, barvou a pruhem. Pro všechno, co nemá svou kartu.',
    fields: ['entity', 'value', 'unit', 'side', 'side_name', 'side_label', 'side_entity', 'strip', 'bar', 'buttons', 'controls', 'confirm', 'lock', 'restricted', 'restricted_message'],
    form: () => [entity('entity'), NAMING, pair(text('value'), text('unit')), text('label'), STRIP,
      COLOR, more_settings('Druhá hodnota vpravo', pair(text('side_name'), text('side')), pair(text('side_label'), entity('side_entity'))),
      { name: 'bar', selector: { object: { label_field: 'entity', description_field: 'max', fields: {
        entity: { label: 'Entita', required: true, selector: { entity: {} } }, max: { label: 'Plný stav: číslo nebo entita, prázdné = procenta', selector: { text: {} } } } } } }, TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('sensor.')) || 'sun.sun' }),
    suggest: (hass, id) => (domainOf(id) === 'sensor' && !hass.states[id]?.attributes.unit_of_measurement ? [{ config: { entity: id, value: '{}' } }] : null),
  },
};

const LABELS = {
  temperature: 'Teplota', humidity: 'Vlhkost', pollution: 'Znečištění vzduchu', opening: 'Okna a dveře', steam: 'Vaří se tu nebo sprchuje', entities: 'Zařízení', minutes: 'Tlačítka s minutami', connected: 'Spotřebič je připojený', empty_water: 'Má nádobu na vodu', show: 'Co ukázat', entity: 'Entita', name: 'Název', icon: 'Ikona', place: 'Místo', value: 'Hodnota', unit: 'Jednotka (malá)', label: 'Text v pruhu', color: 'Barva', bar: 'Naplnění pruhu', strip: 'Pruh',
  side: 'Druhá hodnota', side_name: 'Název druhé hodnoty', side_label: 'Text v pruhu vpravo', side_entity: 'Po klepnutí vpravo otevřít', tap_action: 'Po klepnutí', confirm: 'Zeptat se před provedením', lock: 'Jen pro správce a vybrané', volume: 'Přidat hlasitost', max: 'Nejvíc', power: 'Senzor příkonu',
  phase: 'Fáze cyklu', end: 'Konec', program: 'Program', last: 'Naposledy skončila', clients: 'Počet zařízení', optional: 'Smí být vypnutý', script: 'Skript', link: 'Senzor s propojením bodů',
  timer: 'Časovač', appliances: 'Spotřebiče v zásuvkách', sources: 'Tlačítka zdrojů', channels: 'Seznam kanálů', attribute: 'Atribut místo stavu', digits: 'Desetinná místa', levels: 'Víc sloupců',
  orange_above: 'Oranžová nad', red_above: 'Červená nad', orange_below: 'Oranžová pod', red_below: 'Červená pod', limit_entity: 'Meze hlídají jinou entitu', hours: 'Kolik hodin', key: 'Klíč bodu v senzoru', people: 'Lidé', index: 'Kolikátá návštěva',
};
const HELP = {
  pollution: 'Senzor VOC, prachu nebo CO₂. Co měří, se pozná samo.', opening: 'Když je otevřeno, dlaždice to napíše.', steam: 'Počítá se nejnižší vlhkost za hodinu, aby pára nehlásila vlhko.', value: 'Třeba {} pro stav, {sensor.x|1} pro číslo na jedno desetinné místo.', label: 'Stejný zápis jako u hodnoty.', color: 'Co která barva podbarví, je v domov.yaml.',
  confirm: 'Text otázky. Prázdné = neptat se.', timer: 'Prázdné = stejný název jako zásuvka.', appliances: 'Zásuvky, které nejsou světlo: odvlhčovač, sušák…', script: 'U televize přepne zdroj, u sítě uloží jméno.',
  channels: 'Položky „12 · ČT1“. Šipky přepínají kanál.', max: 'U hlasitosti nejvyšší hodnota, u zaplnění plný stav (prázdné = procenta).', levels: 'Místo jednoho pruhu, třeba barvy v tiskárně.',
};
// ------------------------------------------------------------------------------------------------------------------ checks
//
// Everything written in a card is checked when the card is created, so that a typo is an error with an explanation and not a tile that silently shows
// something else. What only looks strange (an entity that does not exist, a setting without effect) is a note visible while editing the dashboard.

const ALL_FIELDS = new Set(Object.values(CARDS).flatMap((card) => card.fields));
/** Settings of Home Assistant itself and of card-mod. */
const FOREIGN = ['type', 'grid_options', 'layout_options', 'view_layout', 'visibility', 'card_mod', 'disabled', 'title'];
const TESTS = ['state', 'not', 'above', 'below', 'starts', 'contains', 'known', 'older_than_days'];
const CONDITION = ['entity', ...TESTS, 'if'];
const ACTIONS = ['more-info', 'toggle', 'navigate', 'url', 'perform-action', 'call-service', 'assist', 'fire-dom-event', 'none'];
const COLORS = ['red', 'orange', 'amber', 'yellow', 'green', 'blue', 'grey', 'pink', 'purple', 'deep-purple', 'indigo', 'light-blue', 'cyan', 'teal', 'light-green', 'lime', 'deep-orange', 'brown', 'light-grey',
  'dark-grey', 'blue-grey', 'black', 'white', 'primary', 'accent', 'disabled', 'primary-text', 'secondary-text', 'error', 'warning', 'success', 'info'];
const ENTITY = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/;
const OPERAND = /^(-?\d+(\.\d+)?|(\.[^.{}|]+)+|[a-z][a-z0-9_]*\.[a-z0-9_]+(\.[^.{}|]+)*)$/;
const ICON = /^[a-z][a-z0-9_-]*:[a-z0-9_-]+$/;
/** Settings that work only in some views; elsewhere they have no effect. */
const USED_BY = {
  slider: ['light'], door: ['contact'], air_quality: ['weather'], volume: ['media'], min: ['volume'], step: ['volume'], place: ['light', 'media', 'volume'],
  clients: ['wifi_point'], optional: ['wifi_point'],
};

/** The most similar word, if there is any close enough to be a typo. Swapped neighbouring letters count as one mistake. */
const similar = (word, options) => {
  const distance = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    d[0] = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i += 1) {
      for (let j = 1; j <= b.length; j += 1) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[a.length][b.length];
  };
  const text = String(word).toLowerCase();
  const [best] = options.map(String).map((option) => [distance(text, option), option]).sort(([a], [b]) => a - b);
  return best && best[0] <= Math.max(1, Math.floor(text.length / 3)) ? best[1] : undefined;
};
const unknownWord = (word, options, all = options) => {
  const near = similar(word, options);
  return `neznám „${word}“${near ? `, nemá to být „${near}“?` : `. Možnosti: ${all.join(', ')}.`}`;
};
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isEmpty = (value) => value === undefined || value === null || value === '';

class Check {
  constructor(card, original) {
    this.card = card;
    // The editor keeps emptied fields as empty texts.
    this.config = Object.fromEntries(Object.entries(original).filter(([, value]) => !isEmpty(value)));
    this.notes = [];
    this.entities = new Set();
    this.actions = new Set();
    this.names();
    for (const [key, value] of Object.entries(this.config)) {
      FIELDS[key]?.(this, value, LABELS[key] ? `${LABELS[key]} (${key})` : key);
    }
    this.together();
  }

  fail(where, message) {
    throw new Error(`${this.card.name}: ${where ? `${where}: ` : ''}${message}`);
  }

  /** Settings of other cards and typos. */
  names() {
    const own = [...this.card.fields, ...COMMON].filter((key) => key !== 'kind');
    for (const key of Object.keys(this.config)) {
      if (own.includes(key) || FOREIGN.includes(key)) {
        continue;
      }
      if (ALL_FIELDS.has(key)) {
        const others = Object.values(CARDS).filter((card) => card.fields.includes(key)).map((card) => card.name);
        this.fail('', `nastavení „${key}“ sem nepatří, má ho karta ${others.join(', ')}.`);
      }
      const near = similar(key, own);
      if (near) {
        this.fail('', `neznám nastavení „${key}“, nemá to být „${near}“?`);
      }
      this.notes.push(`Nastavení „${key}“ nic nedělá`);
    }
  }

  /** Settings that are right one by one but not together. */
  together() {
    const c = this.config;
    const domain = domainOf(c.entity || '');
    const { kind } = this.card;
    if (kind === 'button' && c.entity && !c.tap_action && !BUTTON_DOMAINS.includes(domain)) {
      this.fail(LABELS.entity, `${c.entity} nejde spustit. Vyber ${BUTTON_DOMAINS.join(', ')}, nebo nastav ${LABELS.tap_action.toLowerCase()} (tap_action).`);
    }
    if (kind === 'media' && c.entity) {
      const allowed = KINDS.media(c) === 'media' ? ['media_player'] : ['media_player', 'number', 'input_number'];
      if (!allowed.includes(domain)) {
        this.fail(LABELS.entity, `čekám ${allowed.join(', ')}, tady je ${c.entity}`);
      }
    }
    if (c.min !== undefined && c.max !== undefined && c.min >= c.max) {
      this.fail('max', `musí být víc než min (${c.min})`);
    }
    if (kind === 'network' && c.entity && !NETWORK_ENTITY.test(c.entity)) {
      this.fail(LABELS.entity, `zařízení v síti je device_tracker.… nebo sensor.…_uzel, tady je ${c.entity}`);
    }
    if (kind === 'socket' && c.entity) {
      this.entities.add(timerOf(c));
    }
    if (kind === 'wifi' && c.link && !c.key) {
      this.fail(LABELS.key, 'chybí, podle něj se bod najde v senzoru');
    }
    for (const [near, far, sign] of [['orange_above', 'red_above', 1], ['orange_below', 'red_below', -1]]) {
      if (c[near] !== undefined && c[far] !== undefined && sign * (c[far] - c[near]) <= 0) {
        this.fail(LABELS[far], `musí být ${sign > 0 ? 'víc' : 'méně'} než oranžová (${c[near]})`);
      }
    }
    const view = KINDS[kind](c);
    const idle = Object.keys(c).filter((key) => USED_BY[key] && c[key] !== false && !USED_BY[key].includes(view) && this.card.fields.includes(key));
    if (idle.length) {
      this.notes.push(`Tady nic nedělá: ${idle.map((key) => LABELS[key] || key).join(', ')}`);
    }
  }

  /** What has to be filled in before the card can show anything. */
  needed() {
    const c = this.config;
    switch (this.card.kind) {
      case 'climate': {
        const { needs } = CLIMATE_SHOWS[c.show ?? 'all'];
        return c[needs] ? '' : `Vyber: ${LABELS[needs].toLowerCase()}`;
      }
      case 'room': case 'list': return '';
      case 'house': return c.entities?.length ? '' : 'Vyber zařízení';
      case 'person': return c.people?.length ? '' : 'Přidej lidi';
      case 'button': return c.entity || c.tap_action ? '' : 'Vyber entitu nebo akci';
      case 'visit': return c.entity || c.source || store.data.sources.camera_visits ? '' : 'Vyber entitu';
      case 'wifi': return c.entity || c.link ? '' : 'Vyber Wi-Fi bod';
      case 'fill': return c.entity || c.levels ? '' : 'Vyber entitu';
      case 'tile': return ['entity', 'name', 'value'].some((key) => c[key] !== undefined) ? '' : 'Vyber entitu';
      default: return c.entity ? '' : 'Vyber entitu';
    }
  }

  // ---- parts

  known(value, options, where) {
    if (!options.includes(value)) {
      this.fail(where, unknownWord(value, options));
    }
  }

  keys(value, options, where) {
    if (!isObject(value)) {
      this.fail(where, `čekám položky ${options.join(', ')}`);
    }
    const wrong = Object.keys(value).find((key) => !options.includes(key));
    if (wrong) {
      this.fail(where, unknownWord(wrong, options));
    }
  }

  yesNo(value, where) {
    if (typeof value !== 'boolean') {
      this.fail(where, `čekám true nebo false, ne „${value}“`);
    }
  }

  number(value, where, min, max, whole = false) {
    if (typeof value !== 'number' || !isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))) {
      this.fail(where, `čekám ${whole ? 'celé ' : ''}číslo${max < 1e5 ? ` ${min} až ${max}` : min > 0 ? ' větší než 0' : ' (bez uvozovek)'}, ne „${value}“`);
    }
  }

  list(value, where) {
    if (!Array.isArray(value) || !value.length) {
      this.fail(where, 'čekám seznam (každá položka začíná pomlčkou)');
    }
    return value;
  }

  entity(value, where, ...domains) {
    if (isEmpty(value)) {
      this.fail(where, 'chybí entita');
    }
    if (typeof value !== 'string' || !ENTITY.test(value)) {
      this.fail(where, `„${value}“ není entita, správně je třeba ${domains[0] || 'sensor'}.nazev`);
    }
    if (domains.length && !domains.includes(domainOf(value))) {
      this.fail(where, `čekám ${domains.map((domain) => `${domain}.…`).join(' nebo ')}, ne ${value}`);
    }
    this.entities.add(value);
  }

  /** Entity, attribute, number or a calculation. */
  path(value, where) {
    for (const part of String(value).trim().split(/\s+[-+*/]\s+/)) {
      if (part === '' || part.startsWith('.')) {
        if (this.card.kind === 'tile' && !this.config.entity) {
          this.fail(where, `„{${value}}“ ukazuje na entitu dlaždice, ale ta není vybraná`);
        }
        if (part === '' && String(value).trim() !== '') {
          this.fail(where, `ve výpočtu „${value}“ něco chybí`);
        }
      }
      if (part !== '' && !OPERAND.test(part)) {
        this.fail(where, `„${part}“ není entita, atribut ani číslo. Správně je třeba sensor.teplota; kolem znamének + - * / musí být mezery a závorky výpočet neumí.`);
      }
      const [domain, id] = part.split('.');
      if (/^[a-z]/.test(part)) {
        this.entities.add(`${domain}.${id}`);
      }
    }
  }

  script(value, where) {
    try {
      return new Function('entity', 'states', 'hass', 'variables', value.replace(/^\s*\[\[\[/, '').replace(/\]\]\]\s*$/, ''));
    } catch (err) {
      return this.fail(where, `chyba v JavaScriptu: ${err.message}`);
    }
  }

  /** Text with {placeholders}. */
  text(value, where) {
    if (typeof value === 'number') {
      return;
    }
    if (typeof value !== 'string') {
      this.fail(where, `čekám text, ne „${value}“`);
    }
    if (value.trimStart().startsWith('[[[')) {
      this.script(value, where);
      return;
    }
    if (/\{\{|\{%/.test(value)) {
      this.fail(where, 'šablony HA ({{ … }}) tady nefungují. Stav entity je {sensor.teplota}, na cokoli složitějšího je lepší pomocník v HA.');
    }
    const tokens = [...value.matchAll(/\{([^{}]*)\}/g)].map(([, token]) => token);
    if (/[{}]/.test(value.replace(/\{[^{}]*\}/g, ''))) {
      this.fail(where, `v „${value}“ nesedí složené závorky`);
    }
    for (const token of tokens) {
      const [path, ...formats] = token.split('|').map((part) => part.trim());
      path.split(' – ').forEach((item) => this.path(item, where));
      formats.forEach((format, i) => {
        const [most, least = 0] = format.split('.').map(Number);
        const digits = /^\d(\.\d)?$/.test(format);
        const later = /^plus\d+$/.test(format);
        if (digits ? least > most : !later && !FORMATS[format]) {
          this.fail(where, digits ? `„${format}“: první číslo je nejvyšší a druhé nejnižší počet desetinných míst` : `formát ${unknownWord(format, Object.keys(FORMATS), ['0', '1', '2', ...Object.keys(FORMATS), 'plus30'])}`);
        }
        if (later && i === formats.length - 1) {
          this.fail(where, `za „${format}“ patří ještě time, when nebo date`);
        }
      });
    }
  }

  /** One value, values by state, or a list of rules. "results" are the names under which a rule has its result. */
  choice(value, where, results, leaf) {
    if (Array.isArray(value)) {
      this.list(value, where).forEach((item, i) => {
        const at = `${where}, ${i + 1}. položka`;
        const last = i === value.length - 1;
        if (!isObject(item)) {
          if (!last) {
            this.fail(at, `„${item}“ je bez podmínky, platí vždy, a proto musí být poslední`);
          }
          leaf(item, at);
          return;
        }
        this.keys(item, [...CONDITION, ...results], at);
        const result = results.find((key) => item[key] !== undefined);
        if (!result) {
          this.fail(at, `chybí „${results[0]}“, tedy co se má ukázat`);
        }
        if (!last && !CONDITION.some((key) => item[key] !== undefined)) {
          this.fail(at, 'je bez podmínky, platí vždy, a proto musí být poslední');
        }
        if (CONDITION.some((key) => item[key] !== undefined)) {
          this.condition(item, at);
        }
        leaf(item[result], at);
      });
    } else if (isObject(value)) {
      if ([...CONDITION, ...results].some((key) => key in value)) {
        this.fail(where, 'pravidlo patří do seznamu, dej před něj pomlčku');
      }
      if (this.card.kind === 'tile' && !this.config.entity) {
        this.fail(where, 'hodnoty podle stavu potřebují vybranou entitu');
      }
      Object.entries(value).forEach(([state, item]) => leaf(item, `${where}, stav „${state}“`));
    } else {
      leaf(value, where);
    }
  }

  content(value, where) {
    this.choice(value, where, ['text'], (item, at) => (item && typeof item === 'object' ? this.content(item, at) : isEmpty(item) || this.text(item, at)));
  }

  icon(value, where) {
    this.choice(value, where, ['icon', 'text'], (item, at) => {
      if (isEmpty(item)) {
        return;
      }
      if (typeof item === 'string' && item.includes('{')) {
        this.text(item, at);
      } else if (typeof item !== 'string' || (!ICON.test(item) && !item.trimStart().startsWith('[[['))) {
        this.fail(at, `„${item}“ není ikona, správně je třeba mdi:lamp`);
      }
    });
  }

  color(value, where) {
    this.choice(value, where, ['color'], (item, at) => {
      if (typeof item === 'string' && /^\s*\[\[\[/.test(item)) {
        this.script(item, at);
      } else if (item === value && typeof item === 'string' && item.includes('{')) {
        this.text(item, at);
      } else if (!COLORS.includes(item)) {
        this.fail(at, `barvu ${unknownWord(item, COLORS, COLORS.slice(0, 9))}`);
      }
    });
  }

  condition(rule, where) {
    if (rule.entity !== undefined) {
      [].concat(rule.entity).forEach((path) => (typeof path === 'string' ? this.path(path, where) : this.fail(where, `„${path}“ není entita`)));
      if (!TESTS.some((key) => rule[key] !== undefined)) {
        this.fail(where, `u entity ${rule.entity} chybí podmínka (${TESTS.join(', ')})`);
      }
    } else if (TESTS.some((key) => rule[key] !== undefined)) {
      this.path('', where);
    }
    for (const key of ['state', 'not', 'starts', 'contains']) {
      if (rule[key] !== undefined && [].concat(rule[key]).some((item) => item === null || typeof item === 'object')) {
        this.fail(where, `„${key}“ čeká text nebo seznam textů`);
      }
    }
    for (const key of ['above', 'below']) {
      if (rule[key] !== undefined && typeof rule[key] !== 'number') {
        if (typeof rule[key] !== 'string') {
          this.fail(where, `„${key}“ čeká číslo nebo entitu`);
        }
        this.path(rule[key], `${where}, ${key}`);
      }
    }
    if (Number(rule.above) >= Number(rule.below)) {
      this.fail(where, `nic není zároveň nad ${rule.above} a pod ${rule.below}`);
    }
    if (rule.state !== undefined && rule.not !== undefined && [].concat(rule.state).every((item) => [].concat(rule.not).map(String).includes(String(item)))) {
      this.fail(where, '„state“ a „not“ se vylučují, nikdy to nebude platit');
    }
    if (rule.known !== undefined) {
      this.yesNo(rule.known, `${where}, known`);
    }
    if (rule.older_than_days !== undefined) {
      this.number(rule.older_than_days, `${where}, older_than_days`, 0, 36500);
    }
    this.conditions(rule.if, `${where}, if`);
  }

  /** Content of "if": one condition or a list of them. */
  conditions(value, where) {
    [].concat(value ?? []).forEach((item) => {
      this.keys(item, CONDITION, where);
      if (!Object.keys(item).length) {
        this.fail(where, 'podmínka je prázdná');
      }
      this.condition(item, where);
    });
  }

  action(value, where) {
    if (Array.isArray(value)) {
      this.list(value, where).forEach((item, i) => {
        const at = `${where}, ${i + 1}. položka`;
        if (!isObject(item)) {
          this.fail(at, 'čekám položky if a action');
        }
        if (item.if === undefined && i < value.length - 1) {
          this.fail(at, 'je bez „if“, platí vždy, a proto musí být poslední');
        }
        this.conditions(item.if, at);
        this.action(Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'if')), at);
      });
      return;
    }
    if (!isObject(value)) {
      this.fail(where, `čekám položku action, třeba „action: more-info“, ne „${value}“`);
    }
    if (typeof value.action === 'string' && value.action.trimStart().startsWith('[[[')) {
      return;
    }
    if (value.action === undefined) {
      this.fail(where, 'chybí „action“');
    }
    this.known(value.action, ACTIONS, where);
    const service = value.perform_action ?? value.service;
    const plain = (text) => typeof text === 'string' && !text.trimStart().startsWith('[[[');
    if (['perform-action', 'call-service'].includes(value.action)) {
      if (isEmpty(service) || (plain(service) && !ENTITY.test(service))) {
        this.fail(where, isEmpty(service) ? 'vyber, která akce se má provést (perform_action)' : `„${service}“ není akce, správně je třeba light.turn_on`);
      }
      if (plain(service)) {
        this.actions.add(service);
      }
      [].concat(value.target?.entity_id ?? []).filter(plain).forEach((id) => this.entity(id, `${where}, target`));
    }
    if (value.action === 'navigate' && isEmpty(value.navigation_path)) {
      this.fail(where, 'vyber stránku (navigation_path)');
    }
    if (value.action === 'url' && isEmpty(value.url_path)) {
      this.fail(where, 'chybí adresa (url_path)');
    }
    if (value.action === 'toggle' && !this.config.entity && !value.entity && this.card.kind === 'tile') {
      this.fail(where, 'není co přepínat, vyber entitu');
    }
    if (plain(value.entity)) {
      this.entity(value.entity, where);
    }
  }

  button(value, where) {
    this.keys(value, ['name', 'icon', 'title', 'tap_action', 'active', 'show', 'wide'], where);
    if (isEmpty(value.name) && isEmpty(value.icon)) {
      this.fail(where, 'tlačítko potřebuje name nebo icon');
    }
    if (value.tap_action === undefined) {
      this.fail(where, 'tlačítko nic nedělá, chybí tap_action');
    }
    this.action(value.tap_action, `${where}, tap_action`);
    isEmpty(value.name) || this.content(value.name, `${where}, name`);
    isEmpty(value.icon) || this.icon(value.icon, `${where}, icon`);
    this.test(value.active, `${where}, active`);
    if (typeof value.show === 'object') {
      this.conditions(value.show, `${where}, show`);
    }
  }

  /** true/false, or conditions. */
  test(value, where) {
    if (value && typeof value === 'object') {
      this.conditions(value, where);
    } else if (value !== undefined && !(typeof value === 'string' && value.trimStart().startsWith('[[['))) {
      this.yesNo(value, where);
    }
  }
}

const BUTTON_DOMAINS = ['script', 'button', 'input_button', 'scene', 'switch', 'input_boolean'];
const NETWORK_ENTITY = /^(device_tracker\..+|sensor\..+_uzel)$/;
const contentField = (check, value, where) => check.content(value, where);
const entityField = (...domains) => (check, value, where) => check.entity(value, where, ...domains);
const entitiesField = (...domains) => (check, value, where) => [].concat(value).forEach((item, i) => check.entity(item?.entity ?? item, `${where}, ${i + 1}.`, ...domains));
const numberField = (...range) => (check, value, where) => check.number(value, where, ...range);
const optionField = (...options) => (check, value, where) => check.known(value, options, where);
const yesNoField = (check, value, where) => check.yesNo(value, where);
const buttonsField = (check, value, where) => check.list(value, where).forEach((item, i) => check.button(item, `${where}, ${i + 1}. tlačítko`));
const wordField = (check, value, where) => (typeof value === 'string' ? undefined : check.fail(where, `čekám text, ne „${value}“`));

/** What each setting may contain. */
const FIELDS = {
  name: contentField, label: contentField, warning: contentField, value: contentField, unit: contentField, side: contentField, side_name: contentField, side_label: contentField, side_entity: entityField(), place: contentField,
  icon: (check, value, where) => check.icon(value, where), color: (check, value, where) => check.color(value, where),
  tap_action: (check, value, where) => check.action(value, where), icon_tap_action: (check, value, where) => check.action(value, where),
  hours: numberField(1, 168, true), refresh: numberField(1, 3600), columns: numberField(1, 48, true), rows: (check, value, where) => value === 'auto' || check.number(value, where, 1, 30, true),
  entity: (check, value, where) => check.entity(value, where, ...({ visit: ['image', 'camera'], socket: ['switch'], tv: ['media_player'], appliance: ['sensor', 'binary_sensor', 'switch'] }[check.card.kind] || [])),
  timer: entityField('timer'), appliances: entitiesField('switch'), channels: entityField('input_select'), limit_entity: entityField(), attribute: (check, value, where) => wordField(check, value, where), digits: numberField(0, 3, true),
  orange_above: numberField(-1e9, 1e9), red_above: numberField(-1e9, 1e9), orange_below: numberField(-1e9, 1e9), red_below: numberField(-1e9, 1e9),
  sources: (check, value, where) => (Array.isArray(value) && !value.length ? [] : check.list(value, where)).forEach((item, i) => {
    const at = `${where}, ${i + 1}. tlačítko`;
    check.keys(item, ['name', 'source', 'script'], at);
    isEmpty(item.source) ? check.fail(at, 'chybí „source“, název zdroje podle televize') : wordField(check, item.source, at);
    isEmpty(item.script) || check.entity(item.script, at, 'script');
  }),
  temperature: entityField('sensor', 'input_number', 'number'), humidity: entityField('sensor', 'input_number', 'number'), pollution: entityField('sensor'), opening: entitiesField('binary_sensor', 'input_boolean'), entities: entitiesField(),
  steam: (check, value, where) => (check.card.kind === 'climate' ? yesNoField : entitiesField('sensor'))(check, value, where),
  key: wordField, confirm: wordField, restricted_message: wordField,
  show: (check, value, where) => {
    const options = { climate: Object.keys(CLIMATE_SHOWS), house: Object.keys(HOUSE_SHOWS), media: ['player', 'volume'] }[check.card.kind];
    [].concat(value).forEach((item) => check.known(item, options, where));
    KINDS[check.card.kind](check.config);
  },
  strip: optionField('always', 'warning', 'none', 'filled'), restricted: optionField(true, false, 'admin'),
  slider: yesNoField, empty_water: yesNoField, door: yesNoField, optional: yesNoField, lock: yesNoField, volume: yesNoField,
  power: entityField('sensor'), connected: entityField('binary_sensor'), phase: entityField('sensor', 'select'),
  end: entityField('sensor', 'input_datetime'), program: entityField('sensor', 'select', 'input_select'), last: entityField('sensor', 'input_datetime'), air_quality: entityField('sensor'),
  clients: entityField('sensor'), script: entityField('script'), link: entityField('sensor'), source: entityField('sensor'),
  minutes: (check, value, where) => check.list(value, where).forEach((item) => check.number(Number(item), where, 1, 1440, true)),
  min: numberField(-1e6, 1e6), max: (check, value, where) => (check.card.kind === 'fill' && typeof value === 'string' ? check.entity(value, where) : check.number(value, where, -1e12, 1e12)), step: numberField(0.01, 1e6), index: numberField(0, 100, true),
  bar: (check, value, where) => {
    if (typeof value === 'number') {
      check.number(value, where, 0, 100);
    } else if (isObject(value)) {
      check.keys(value, ['entity', 'max'], where);
      check.path(value.entity ?? '', where);
      if (value.max === undefined) {
        check.fail(where, 'chybí „max“, z čeho se mají počítat procenta');
      }
      typeof value.max === 'number' ? check.number(value.max, `${where}, max`, 0.001, 1e12) : check.path(value.max, `${where}, max`);
    } else if (typeof value === 'string' && value.trimStart().startsWith('[[[')) {
      check.script(value, where);
    } else if (typeof value === 'string') {
      check.path(value === 'state' ? '' : value, where);
    } else {
      check.fail(where, 'čekám „state“, entitu, číslo 0 až 100, nebo {entity, max}');
    }
  },
  levels: (check, value, where) => check.list(value, where).forEach((level) => {
    check.keys(level, ['entity', 'name', 'color'], where);
    check.entity(level.entity, where);
    if (isEmpty(level.name) || typeof level.color !== 'string') {
      check.fail(where, 'každý sloupec potřebuje entity, name a color');
    }
  }),
  buttons: buttonsField, controls: buttonsField,
  people: (check, value, where) => (Array.isArray(value) ? value : check.fail(where, 'čekám seznam (každá položka začíná pomlčkou)')).forEach((person) => {
    check.keys(person, ['entity', 'name', 'place'], where);
    check.entity(person.entity, where, 'person', 'device_tracker');
    person.place === undefined || check.entity(person.place, `${where}, place`);
  }),
  shorten: (check, value, where) => {
    try {
      return new RegExp(value);
    } catch (_) {
      return check.fail(where, `„${value}“ není platný regulární výraz`);
    }
  },
};

// ------------------------------------------------------------------------------------------------------------------ editor
//
// The form of a card. A text, icon or colour that depends on a state is a list of rules in YAML; here it is the usual field ("otherwise") and
// a list of rules that can be added, sorted and edited. What the form cannot show (more conditions at once) stays a small YAML box.

const TEST_NAMES = { state: 'je', not: 'není', above: 'je víc než', below: 'je míň než', starts: 'začíná na', contains: 'obsahuje', known: 'má hodnotu', unknown: 'nemá hodnotu', older_than_days: 'je starší než (dní)' };
const testKey = (name) => Object.keys(TEST_NAMES).find((key) => TEST_NAMES[key] === name) || 'state';
const colorKey = (name) => Object.keys(COLOR_NAMES).find((key) => COLOR_NAMES[key] === name) || name;
const NUMERIC_TESTS = ['above', 'below', 'older_than_days'];
const CONTENTS = ['name', 'value', 'unit', 'label', 'color', 'icon', 'place', 'warning', 'side_name', 'side', 'side_label'];
const resultKey = (field) => (['icon', 'color'].includes(field) ? field : 'text');

/** YAML → { base, rules } for the form, null when the form cannot show it. */
const splitRules = (value, field) => {
  const words = (item) => item === undefined || (typeof item === 'string' && (field !== 'color' || !!COLOR_NAMES[item]));
  const shown = (item) => (field === 'color' ? COLOR_NAMES[item] : item);
  if (words(value)) {
    return { base: value, rules: [] };
  }
  if (isObject(value)) {
    const { default: base, ...map } = value;
    return words(base) && Object.values(map).every(words) ? { base, rules: Object.entries(map).map(([than, result]) => ({ test: TEST_NAMES.state, than, result: shown(result) })) } : null;
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const list = [...value];
  const base = typeof list.at(-1) === 'string' ? list.pop() : undefined;
  if (!words(base)) {
    return null;
  }
  const rules = list.map((rule) => {
    const { entity: id, text: words_, icon: icon_, color: color_, ...tests } = isObject(rule) ? rule : {};
    const [[test, than] = [], ...more] = Object.entries(tests);
    const result = { text: words_, icon: icon_ ?? words_, color: color_ }[resultKey(field)];
    const items = [].concat(than).map(String);
    if (more.length || !TEST_NAMES[test] || !['undefined', 'string'].includes(typeof id) || result === undefined || !words(result) || (!NUMERIC_TESTS.includes(test) && items.some((item) => item.includes(',')))) {
      return null;
    }
    return { ...(id ? { entity: id } : {}), ...(test === 'known' ? { test: TEST_NAMES[than ? 'known' : 'unknown'] } : { test: TEST_NAMES[test], than: items.join(', ') }), result: shown(result) };
  });
  return rules.includes(null) ? null : { base, rules };
};

/** The form → YAML. */
const joinRules = ({ base, rules }, field) => {
  const list = rules.map(({ entity: id, test: name, than = '', result = '' }) => {
    const test = testKey(name);
    const items = String(than).split(',').map((item) => item.trim());
    const n = String(than).trim().replace(',', '.');
    const value = NUMERIC_TESTS.includes(test) ? (n === '' || isNaN(n) ? than : Number(n)) : items.length > 1 ? items : items[0];
    return { ...(id ? { entity: id } : {}), ...(['known', 'unknown'].includes(test) ? { known: test === 'known' } : { [test]: value }), [resultKey(field)]: field === 'color' ? colorKey(result) : result };
  });
  return !list.length ? base : base === undefined ? list : [...list, base];
};

const splitBar = (value, config) => (typeof value === 'string' && !value.includes('[[[') ? { entity: value === 'state' ? config.entity : value } : isObject(value) ? { ...value, ...(value.max === undefined ? {} : { max: String(value.max) }) } : null);
const joinBar = (bar) => (!bar?.entity ? undefined : !bar.max ? bar.entity : { entity: bar.entity, max: isNaN(bar.max) ? bar.max : Number(bar.max) });

const fieldNames = (schema) => schema.flatMap((field) => (field.schema ? fieldNames(field.schema) : [field.name]));
const YAML_BOX = (name) => ({ name, selector: { object: {} } });
const plainField = (name) => (name === 'icon' ? { name, selector: { icon: {} } } : name === 'color' ? COLOR : text(name));
const ruleList = (name) => ({ name: `${name}_rules`, selector: { object: { multiple: true, fields: {
  result: { label: LABELS[name], selector: name === 'color' ? { select: { mode: 'dropdown', options: Object.values(COLOR_NAMES) } } : plainField(name).selector },
  test: { label: 'Když hodnota', required: true, selector: { select: { mode: 'dropdown', options: Object.values(TEST_NAMES) } } },
  than: { label: 'S čím porovnat (víc možností odděl čárkou)', selector: { text: {} } },
  entity: { label: 'Čí hodnota: entita, atribut nebo výpočet (prázdné = entita dlaždice)', selector: { entity: {} } },
} } } });

class DomovEditor extends HTMLElement {
  static schema(card, config) {
    const split = Object.fromEntries(CONTENTS.map((name) => [name, splitRules(config[name], name)]));
    const fix = (field) => {
      const { name } = field;
      const yaml = split[name] === null || (name === 'tap_action' && Array.isArray(config[name])) || (name === 'bar' && config.bar !== undefined && !splitBar(config.bar, config));
      return field.schema ? { ...field, schema: field.schema.map(fix) } : yaml ? YAML_BOX(name) : field;
    };
    const form = card.form();
    const shown = fieldNames(form);
    const others = CONTENTS.filter((name) => !shown.includes(name) && config[name] !== undefined).map((name) => fix(plainField(name)));
    const ruled = CONTENTS.filter((name) => split[name] && (split[name].rules.length || (card.kind === 'tile' && ['value', 'label', 'icon', 'color'].includes(name))));
    return [...form.map(fix), ...others, ...(ruled.length ? [more_settings('Podle stavu: jiný text, barva, ikona', ...ruled.map(ruleList))] : [])];
  }

  static toForm(config) {
    const data = { ...config };
    for (const name of CONTENTS) {
      const split = splitRules(config[name], name);
      if (split) {
        Object.assign(data, { [name]: split.base, [`${name}_rules`]: split.rules });
      }
    }
    data.bar = splitBar(config.bar, config) || config.bar;
    return data;
  }

  /** Only what really changed is written again, the rest stays as it was in YAML. */
  static fromForm(config, data) {
    const before = DomovEditor.toForm(config);
    const same = (...keys) => keys.every((key) => JSON.stringify(before[key]) === JSON.stringify(data[key]));
    const result = { ...data };
    for (const name of CONTENTS) {
      if (splitRules(config[name], name)) {
        result[name] = same(name, `${name}_rules`) ? config[name] : joinRules({ base: data[name], rules: data[`${name}_rules`] || [] }, name);
      }
      delete result[`${name}_rules`];
    }
    result.bar = same('bar') ? config.bar : isObject(data.bar) ? joinBar(data.bar) : data.bar;
    return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined));
  }

  set hass(hass) {
    this.states = hass;
    if (this.form) {
      this.form.hass = hass;
    }
  }

  setConfig(config) {
    this.config = config;
    if (!this.form) {
      this.form = document.createElement('ha-form');
      this.form.computeLabel = ({ name, title }) => title || (name.endsWith('_rules') ? LABELS[name.slice(0, -6)] : LABELS[name]) || name;
      this.form.computeHelper = ({ name }) => HELP[name];
      this.form.addEventListener('value-changed', (event) => {
        event.stopPropagation();
        this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: DomovEditor.fromForm(this.config, event.detail.value) }, bubbles: true, composed: true }));
      });
      this.append(this.form);
    }
    Object.assign(this.form, { hass: this.states, schema: DomovEditor.schema(this.card, config), data: DomovEditor.toForm(config) });
  }
}
customElements.get('domov-editor') || customElements.define('domov-editor', DomovEditor);

/** Home Assistant loads its form only when some editor needs it. */
const loadForm = async () => {
  if (!customElements.get('ha-form')) {
    await (await window.loadCardHelpers()).createCardElement({ type: 'tile', entity: 'sun.sun' });
    await (await customElements.whenDefined('hui-tile-card')).getConfigElement();
  }
};

const register = (type, card) => {
  if (customElements.get(type)) {
    return;
  }
  customElements.define(type, class extends (card.base || DomovTile) {
    static card = card;

    static getStubConfig(hass, unused = [], all = []) {
      return card.stub(hass, [...unused, ...all, ...Object.keys(hass.states)]);
    }

    static async getConfigElement() {
      await loadForm();
      return Object.assign(document.createElement('domov-editor'), { card });
    }
  });
  (window.customCards ??= []).push({
    type, name: `Domov – ${card.name}`, description: card.description, preview: true, documentationURL: 'https://github.com/Ma1984/ha-home#karty',
    getEntitySuggestion: (hass, id) => {
      const found = card.suggest?.(hass, id);
      return found ? found.map(({ label, config }) => ({ ...(label ? { label } : {}), config: { type: `custom:${type}`, ...config } })) : null;
    },
  });
};

/** Name of the device that an entity belongs to. */
const deviceName = (hass, id) => {
  const device = hass?.devices?.[hass.entities?.[id]?.device_id];
  return device?.name_by_user || device?.name || hass?.states[id]?.attributes.friendly_name || id;
};
// ------------------------------------------------------------------------------------------------------------------- graph

/** Smooth graph of the last day. It is drawn by apexcharts-card when it is installed, otherwise by the history graph of Home Assistant. */
/** Air starts at zero and reaches at least the end of the second grade, so that clean air stays at the bottom. */
const graphStyle = (kind) => {
  const { graphs, air } = store.data;
  const dirt = POLLUTIONS.find(({ classes }) => classes.includes(kind));
  return dirt ? { title: 'Kvalita vzduchu', range: [0, air[dirt.limits][1]], ...graphs.air } : { temperature: { title: 'Teplota', digits: 1, ...graphs.temperature }, humidity: { title: 'Vlhkost', ...graphs.humidity } }[kind] || {};
};
const graphConfig = (hass, { entity: id, name, hours = 24 }) => {
  const { device_class: kind, friendly_name: full = id } = hass.states[id]?.attributes || {};
  const { title = full, color = '#2196f3', range, digits = 0 } = graphStyle(kind);
  const heading = `${name || title} – posledních ${plural(hours, 'hodina', 'hodiny', 'hodin')}`;
  if (!customElements.get('apexcharts-card')) {
    return { type: 'history-graph', title: heading, hours_to_show: hours, entities: [{ entity: id, name: name || title }] };
  }
  return {
    type: 'custom:apexcharts-card', graph_span: `${hours}h`, chart_type: 'line', header: { show: true, title: heading, show_states: false }, yaxis: [{ ...(range ? { min: `~${range[0]}`, max: `~${range[1]}` } : {}), decimals: digits }],
    series: [{ entity: id, name: name || title, color, stroke_width: 2, curve: 'smooth', group_by: { func: 'avg', duration: `${Math.max(5, hours * 1.25)}min`, fill: 'last' } }],
    apex_config: {
      chart: { height: 180, zoom: { enabled: false }, toolbar: { show: false } }, legend: { show: false }, grid: { borderColor: 'rgba(127,127,127,0.15)', strokeDashArray: 3 }, fill: { opacity: 1 },
      tooltip: { x: { format: 'd. M. HH:mm' } }, xaxis: { labels: { format: 'HH:mm' } }, yaxis: { tickAmount: 4, forceNiceScale: false, decimalsInFloat: digits, labels: { show: true } },
    },
  };
};

const hasApexcharts = () => [...document.scripts].some(({ src }) => src.includes('apexcharts-card'));

class DomovGraph extends HTMLElement {
  setConfig(config) {
    this.checked = new Check(CARDS['domov-graph'], config);
    this.config = config;
    this.inner = null;
    this.draw();
  }

  connectedCallback() { store.tiles.add(this); }

  disconnectedCallback() { store.tiles.delete(this); }

  set hass(hass) {
    this.current = hass;
    store.connect(hass);
    if (this.inner) {
      this.inner.hass = hass;
    } else {
      this.draw();
    }
  }

  async draw() {
    const { config, current } = this;
    if (!config?.entity || !current || this.drawn === config) {
      return;
    }
    this.drawn = config;
    const helpers = await window.loadCardHelpers();
    // The other card may load a moment later than this one.
    await Promise.race([customElements.whenDefined('apexcharts-card'), new Promise((resolve) => { setTimeout(resolve, hasApexcharts() ? 5000 : 0); })]);
    if (this.config !== config) {
      return;
    }
    this.create = helpers.createCardElement;
    this.refresh();
  }

  /** Builds the graph, later only when the settings have changed its look. */
  refresh() {
    const look = this.create && graphConfig(this.current, this.config);
    if (!look || (this.inner && this.look === JSON.stringify(look))) {
      return;
    }
    this.look = JSON.stringify(look);
    this.inner = this.create(look);
    this.inner.hass = this.current;
    this.replaceChildren(this.inner);
  }

  getCardSize() { return 4; }

  getGridOptions() { return { columns: 12, rows: 'auto', min_columns: 6 }; }
}

Object.entries(CARDS).forEach(([type, card]) => register(type, card));
window.domov = { version: VERSION, cards: Object.keys(CARDS), store, past };
console.info(`domov ${VERSION}`);
