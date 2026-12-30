/**
 * Domov – tiles for the whole house.
 *
 * Every purpose has its own card (custom:domov-room, custom:domov-device, custom:domov-button …, see CARDS), so that each offers only settings
 * that make sense together. All of them are painted by one class and therefore look the same.
 *
 * Everything shared (rooms, sizes, thresholds, allowed users) comes from /config/domov.yaml through the "domov/settings" websocket subscription.
 * The section "Domov – Pokoj" puts together the cards of a room from it; Home Assistant can turn it into an ordinary section.
 *
 *   type: custom:domov-room
 *   room: bedroom
 *   show: temperature
 */

const VERSION = '0.4.0';
const BAD = ['unknown', 'unavailable', undefined, null, ''];
const DAY = 86400000;
const NBSP = '&nbsp;';
const CACHE_KEY = 'domov-settings';

// ---------------------------------------------------------------------------------------------------------------- settings

const DEFAULTS = {
  tiles: {
    value_size: 26, unit_size: 18, name_size: 14, strip_size: 12, icon_size: 24, padding: 14, strip_height: 28,
    neutral_strip: 6, warning_strip: 35, warning_background: 18, warning_colors: ['orange', 'red', 'amber'],
  },
  limits: { temperature_drop: 1, cold_below: 21.5, dry_below: 40, idle_power: 20, idle_seconds: 75, voc_level: 3, filter_low: 25 },
  access: { users: [], message: 'Tohle může jen správce.' },
  sources: {},
  rooms: {},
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
  fresh: null,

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
    if (this.connection === hass.connection) {
      return;
    }
    this.connection = hass.connection;
    let arrived;
    this.fresh = new Promise((resolve) => { arrived = resolve; });
    hass.connection.subscribeMessage((settings) => {
      this.data = merge(DEFAULTS, settings);
      this.loaded = true;
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(settings));
      } catch (_) { /* see above */ }
      arrived();
      this.tiles.forEach((tile) => tile.refresh(true));
    }, { type: 'domov/settings' }).catch((err) => console.error('domov: settings are not available', err));
  },

  /** Current settings, not the ones remembered from the last visit. */
  async ready(hass) {
    this.connect(hass);
    await this.fresh;
    return this.data;
  },
};
store.init();
setInterval(() => store.tiles.forEach((tile) => tile.refresh(true)), 60000);

// ----------------------------------------------------------------------------------------------------------------- helpers

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const upperFirst = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);
const number = (value, digits = 0, min = 0) => {
  const n = value === null || value === '' ? NaN : Number(value);
  return isNaN(n) ? '?' : n.toLocaleString('cs-CZ', { maximumFractionDigits: digits, minimumFractionDigits: min }).replace('-', '−');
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
    return d === undefined ? v : `${Number(d) > 0 ? `${d} d ` : ''}${h} h`;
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
  uptime: (v) => {
    const hours = (Date.now() - parseDate(v)) / 36e5;
    return isNaN(hours) ? '?' : hours < 48 ? `${Math.floor(hours)} h` : `${Math.floor(hours / 24)} ${Math.floor(hours / 24) < 5 ? 'dny' : 'dní'}`;
  },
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
    return sum.reduce((a, b) => a + b, 0);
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

// ------------------------------------------------------------------------------------------------------------------- views
//
// A view returns the parts of a tile it knows. Anything written in the dashboard has priority over it.
// Dashboards do not name views: they use one of the few KINDS below, which choose the view from the entity and from "show".

const VIEWS = {
  /** General tile: name, icon, value, strip. */
  tile: () => ({}),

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
      color: on ? 'amber' : 'grey', tint: on, bar: percent,
      icon_tap_action: { action: 'toggle' }, big_icon: true,
      slider: on && dimmable && c.slider !== false ? { value: percent || 0, min: 1, max: 100, color: 'amber', set: (value) => ['light', 'turn_on', { brightness_pct: value }, { entity_id: c.entity }] } : null,
    };
  },

  /** Window or door. "memory" is the prefix of the input_datetime helpers <memory>_otevreno and <memory>_zavreno. */
  opening: ({ r, c, room }) => {
    const spec = { ...room?.opening, ...c };
    const state = r.state(spec.entity);
    const open = state === 'on';
    const door = spec.type_of === 'door' || room?.opening?.door;
    let label = NBSP;
    if (!['on', 'off'].includes(state)) {
      label = 'Čidlo neodpovídá';
    } else if (spec.memory) {
      const from = parseDate(r.state(`input_datetime.${spec.memory}_otevreno`) || '');
      const to = parseDate(r.state(`input_datetime.${spec.memory}_zavreno`) || '');
      if (!isNaN(from)) {
        const day = dayName(from);
        const minutes = Math.max(1, Math.round((to - from) / 60000));
        const length = minutes < 60 ? plural(minutes, 'minutu', 'minuty', 'minut')
          : minutes < 2880 ? plural(Math.round(minutes / 60), 'hodinu', 'hodiny', 'hodin') : plural(Math.round(minutes / 1440), 'den', 'dny', 'dní');
        label = open ? `Od ${daysAgo(from) ? `${day} ` : ''}${clock(from)}`
          : to > from ? `${upperFirst(day)} otevřené ${length}` : `Naposledy ${day} ${clock(from)}`;
      }
    }
    return {
      entity: spec.entity, name: door ? 'Balkonové dveře' : 'Okno',
      icon: door ? (open ? 'mdi:door-open' : 'mdi:door-closed') : open ? 'mdi:window-open-variant' : 'mdi:window-closed-variant',
      value: BAD.includes(state) ? 'Nedostupné' : open ? 'Otevřené' : 'Zavřené',
      label, color: open ? 'orange' : 'green', big_icon: true, icon_tap_action: more(),
    };
  },

  temperature: ({ r, s, room, key }) => {
    const today = r.get(s.sources.temperatures_today)?.attributes || {};
    const change = Number(today[`${room.today || key}_zmena`]);
    const level = Math.abs(parseInt(r.state(room.temperature_status), 10));
    const t = parseFloat(r.state(room.temperature));
    const range = today[room.today || key];
    const dropping = change <= -s.limits.temperature_drop;
    return {
      entity: room.temperature, name: 'Teplota', icon: 'mdi:thermometer',
      value: isNaN(t) ? '?' : t.toFixed(1).replace('.', ','), unit: isNaN(t) ? '' : '°C',
      color: level > 1 ? 'red' : level === 1 || dropping ? 'orange' : 'grey',
      label: dropping ? `Rychle klesá: −${Math.abs(change).toFixed(1).replace('.', ',')} °C/h`
        : level > 0 ? `${level > 1 ? 'Moc' : 'Mírně'} ${t < s.limits.cold_below ? 'chladno' : 'teplo'}` : range ? `Dnes ${range} °C` : NBSP,
    };
  },

  humidity: ({ r, s, room, key }) => {
    const risk = r.state(room.mold_risk) || '';
    const open = room.opening ? r.is(room.opening.entity, 'on') : false;
    const bad = risk.startsWith('Vysoká') && !(open && risk.includes('vyvětrej'));
    const h = parseFloat(r.state(room.humidity));
    const trend = r.state(room.humidity_trend) || 'Beze';
    const range = r.attr(s.sources.temperatures_today, `${room.today || key}_vlhkost`);
    return {
      entity: room.humidity, name: 'Vlhkost', icon: 'mdi:water-percent',
      value: isNaN(h) ? '?' : `${Math.round(h)} %`, color: bad ? 'orange' : 'grey',
      label: bad ? `${risk.includes('vyvětrej') ? 'Vyvětrej' : 'Odvlhči'}: vlhko` : open ? 'Větrá se' : h < s.limits.dry_below ? 'Suchý vzduch'
        : !/^(Beze|un)/.test(trend) ? escapeHtml(trend.replace('-', '−')) : range ? `Dnes ${range} %` : NBSP,
    };
  },

  /** Temperature and humidity of a room together with a warning. */
  climate: ({ r, s, room, key }) => {
    const t = parseFloat(r.state(room.temperature));
    const h = parseFloat(r.state(room.humidity));
    const trend = (r.state(room.humidity_trend) || '').toLowerCase();
    const arrow = trend.includes('stoupá') ? '↗' : trend.includes('klesá') ? '↘' : '';
    const risk = r.state(room.mold_risk) || '';
    const wet = risk.startsWith('Vysoká');
    const airing = wet && risk.includes('vyvětrej');
    const voc = room.air_quality ? r.get(room.air_quality)?.attributes || {} : {};
    const vocLevel = Number((voc.icon || '').replace(/[^0-9]/g, ''));
    const stale = room.air_quality && vocLevel >= s.limits.voc_level;
    const dust = room.dust && ['moderate', 'poor'].includes(r.state(room.dust));
    let warning = '';
    if (room.opening && r.is(room.opening.entity, 'on')) {
      warning = room.opening.door ? 'Balkon otevřený' : 'Okno otevřené';
    } else if (airing) {
      warning = `Vyvětrej: vlhko${stale ? ' + VOC' : dust ? ' + prach' : ''}`;
    } else if (stale) {
      warning = 'Vyvětrej: VOC';
    } else if (wet) {
      warning = room.air_quality ? 'Vlhko' : !room.opening && !risk.includes('odvlhčovač') ? 'Vyvětrej: vlhko' : 'Odvlhči: vlhko';
    } else if (dust) {
      warning = r.is(room.air_purifier, 'on') ? 'Prach, čistička běží' : 'Zapni čističku: prach';
    }
    const range = r.attr(s.sources.temperatures_today, room.today || key);
    const badge = room.air_quality ? { number: vocLevel, color: voc.color || 'grey' } : room.dust ? airBadge(r.state(room.dust)) : null;
    return {
      entity: room.temperature, name: room.name, icon: room.icon, plain_icon: true,
      value: isNaN(t) ? '?' : t.toFixed(1).replace('.', ','), unit: '°C', side: `${arrow ? `<small>${arrow}</small>` : ''}${isNaN(h) ? '?' : `${Math.round(h)} %`}`,
      label: warning || (range ? `Dnes ${range} °C` : NBSP), color: warning ? 'orange' : 'grey', badge: badge?.number ? badge : null,
      tap_action: room.climate_page ? go(room.climate_page) : more(),
    };
  },

  /** Air quality; the sensor carries the colour and a number in the icon. */
  air: ({ r, s, room }) => {
    const { color, icon } = r.get(room.air_quality)?.attributes || {};
    const state = r.state(room.air_quality);
    const voc = r.num(room.voc);
    return { entity: room.air_quality, name: 'Kvalita vzduchu', icon: 'mdi:air-filter', value: BAD.includes(state) ? 'Nedostupné' : escapeHtml(state), color,
      label: isNaN(voc) ? NBSP : `${Number((icon || '').replace(/[^0-9]/g, '')) >= s.limits.voc_level ? 'Vyvětrej: ' : ''}VOC ${Math.round(voc)} ppb` };
  },

  /** Room on the first page: what is going on there, tap opens its page. */
  room: ({ r, room }) => {
    const activity = r.state(room.activity);
    const text = (activity || '').toLowerCase();
    const color = activity?.includes('ÚNIK VODY') ? 'red' : BAD.includes(activity) || activity === 'Nic neběží' ? 'grey' : text.includes('otevřen') ? 'orange'
      : /svít|světl|lamp/.test(text) ? 'amber' : 'blue';
    return { layout: 'row', entity: room.activity, name: room.name, icon: room.icon, label: BAD.includes(activity) ? '?' : escapeHtml(activity), color, any_color: true, never_tint: true,
      tap_action: room.page ? go(room.page) : more() };
  },

  weather: ({ r, s, c }) => {
    const weather = r.get(c.entity);
    const air = r.get(c.air_quality || s.sources.outdoor_air)?.attributes || {};
    const warn = !!air.color && !['green', 'light-green'].includes(air.color);
    const icons = { partlycloudy: 'weather-partly-cloudy', 'clear-night': 'weather-night', exceptional: 'alert-circle-outline' };
    const { temperature: t, humidity: h } = weather?.attributes || {};
    const level = Number((air.icon_num || '').replace(/[^0-9]/g, ''));
    return {
      name: 'Venku', icon: `mdi:${icons[weather?.state] || `weather-${weather?.state}`}`, value: t == null ? '?' : Math.round(t), unit: '°C',
      side: h == null ? '' : `${Math.round(h)} %`, label: !air.color ? 'Bez údajů' : warn ? 'Znečištěný vzduch' : 'Čistý vzduch',
      color: warn ? 'orange' : 'grey', badge: level ? { number: level, color: air.color } : null,
      icon_color: { sunny: 'amber', partlycloudy: 'amber', 'clear-night': 'indigo', cloudy: 'blue-grey', fog: 'blue-grey' }[weather?.state] || 'blue', plain_icon: true,
    };
  },

  /** Socket with a timer (dehumidifier, laundry drying). */
  timer_switch: ({ r, s, c, room }) => {
    const d = { ...room?.dehumidifier, ...c };
    const id = d.entity;
    const device = r.get(id);
    const on = device?.state === 'on';
    const timer = r.get(d.timer);
    const power = r.get(d.power);
    const old = (state) => Date.now() - new Date(state.last_changed) > s.limits.idle_seconds * 1000;
    const end = on && timer?.state === 'active' && timer.attributes.finishes_at ? new Date(timer.attributes.finishes_at) : null;
    const idle = on && power && Number(power.state) < s.limits.idle_power && old(device) && old(power);
    let value = 'Offline';
    if (device?.state === 'off') {
      value = 'Vypnutý';
    } else if (idle) {
      value = r.is(d.connected, 'on') && d.empty_water !== false ? 'Vylij vodu' : 'Neběží';
    } else if (on && !end) {
      value = 'Zapnutý';
    } else if (on) {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      const two = (n) => String(n).padStart(2, '0');
      value = `${left >= 3600 ? `${Math.floor(left / 3600)}:${two(Math.floor((left % 3600) / 60))}` : Math.floor(left / 60)}:${two(left % 60)}`;
    }
    let label = NBSP;
    if (on) {
      label = idle ? (r.is(d.connected, 'off') ? 'Zapnutý, ale nebere proud' : 'Zapnutý, ale neběží') : end ? `Běží do ${clock(end)}` : 'Běží bez časovače';
    } else {
      const last = r.attr(d.automation, 'last_triggered');
      if (last) {
        label = `Naposledy ${dayName(new Date(last))} do ${clock(new Date(last))}`;
      }
    }
    const [hours, minutes, seconds] = String(timer?.attributes.duration || '0:0:0').split(':').map(Number);
    return {
      entity: id, name: d.name || 'Odvlhčovač', icon: null, value, label, color: idle ? 'orange' : on ? 'blue' : 'grey', tint: on && !idle, accent: ['orange', 'red', 'blue'],
      bar: end && !idle ? (100 * (end - Date.now())) / ((hours * 3600 + minutes * 60 + seconds) * 1000) : null, refresh: on ? 1 : 0,
      tap_action: { action: 'none' },
      controls: [
        ...(d.minutes || [60, 120]).map((m) => ({ name: `${m} min`, wide: true, active: !!end && hours * 60 + minutes === m, tap_action: perform('timer.start', d.timer, { duration: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00` }) })),
        { icon: 'mdi:power', active: on, tap_action: perform('switch.toggle', id) },
      ],
    };
  },

  dryer: ({ r, s, c }) => {
    const device = r.get(c.entity);
    const state = device?.state;
    const phase = r.state(c.phase);
    const planned = new Date(r.state(c.end));
    const end = planned > Date.now() ? planned : new Date(NaN);
    const start = new Date(device?.last_changed);
    const running = state === 'running' && phase !== 'anticrease';
    const done = state === 'end_of_cycle' || (state === 'running' && phase === 'anticrease');
    const last = parseDate(r.state(c.last) || '');
    const day = isNaN(last) ? '' : { 0: '', 1: 'včera ' }[daysAgo(last)] ?? `${last.getDate()}.${last.getMonth() + 1}. `;
    const program = s.programs[r.state(c.program)];
    let value = { paused: 'Pozastaveno', delayed_start: 'Odložený start', ready_to_start: 'Připravena', idle: 'Nečinná', off: 'Vypnutá', alarm: 'Porucha' }[state] || 'Nedostupné';
    if (done) {
      value = 'Hotovo';
    } else if (running) {
      const minutes = Math.max(0, Math.round((end - Date.now()) / 60000));
      value = isNaN(minutes) ? 'Běží' : `${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ''}${minutes % 60} min`;
    }
    return {
      name: running ? `${{ dry: 'Suší se', cool: 'Chladí se' }[phase] || 'Běží'}${program ? ` · ${program}` : ''}` : 'Sušička', icon: 'mdi:tumble-dryer', value,
      label: running ? `Od ${clock(start)}` : isNaN(last) ? NBSP : done ? `Prádlo čeká od ${day}${clock(last)}` : `Naposledy ${day || 'dnes '}${clock(last)}`,
      label_right: running && !isNaN(end) ? `Konec ${clock(end)}` : '',
      color: running ? 'blue' : done || state === 'paused' ? 'orange' : state === 'alarm' ? 'red' : 'grey', tint: running, accent: ['orange', 'red', 'blue'],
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

  /** On/off switch of a house mode, label explains what it does. */
  mode: ({ r, c }) => {
    const on = r.is(c.entity, 'on');
    return { value: on ? 'Zapnuto' : 'Vypnuto', round_icon: true, active: on, tap_action: { action: 'toggle' } };
  },

  /** Low tile with an icon and a name that does something. "lock: true" lets only the admin and access.users press it. */
  button: ({ r, c }) => {
    const [domain] = (c.entity || '').split('.');
    const action = { switch: { action: 'toggle' }, button: perform('button.press', c.entity), scene: perform('scene.turn_on', c.entity), script: perform('script.turn_on', c.entity) }[domain];
    const on = domain === 'switch' && r.is(c.entity, 'on');
    return { layout: 'row', tap_action: action, ...(c.lock ? { circle: on ? 'orange' : 'grey', restricted: true, lock: true } : {}) };
  },

  person: ({ r, s, c }) => ({
    layout: 'people',
    people: (c.people || []).map((p) => ({ entity: p.entity, name: p.name, picture: r.attr(p.entity, 'entity_picture'), home: r.is(p.entity, 'home'),
      place: (r.state(p.place) || '?').replace(new RegExp(c.shorten || '^$'), '$1') || '?' })),
  }),

  /** Visit seen by the camera; "index" 0 is the latest one. */
  visit: ({ r, s, c }) => {
    const visit = (r.attr(c.source || s.sources.camera_visits, 'navstevy') || [])[c.index || 0];
    if (!visit) {
      return { layout: 'photo', label: 'Zatím nikdo' };
    }
    const [from, to] = [new Date(visit.od * 1000), new Date(visit.do * 1000)];
    return { layout: 'photo', image: `/api/frigate/notifications/${visit.id}/snapshot.jpg?bbox=0`,
      label: `${upperFirst(dayName(from))} ${clock(from)}${clock(from) === clock(to) ? '' : ` – ${clock(to)}`}` };
  },

  /** General tile with columns, e.g. ink in a printer. */
  levels: ({ r, c }) => ({
    plain_icon: true, layout: 'levels',
    levels: c.levels.map((color) => ({ ...color, value: r.num(color.entity) })),
  }),

  /** One device from the router ("…_uzel" sensor of AsusRouter). */
  network_device: ({ r, s, c }) => {
    const network = s.network;
    const node = r.get(c.entity);
    const base = c.entity.replace(/_uzel$/, '');
    const connection = r.state(`${base}_pripojeni`) || '';
    const signal = parseFloat(r.state(`${base}_signal`));
    const tracker = trackerOf(r.hass, c.entity);
    const info = tracker ? r.get(tracker)?.attributes || {} : {};
    const unnamed = !!info.ip && (r.state(network.unnamed) || '').includes(`(${info.ip})`);
    let name = (node?.attributes.friendly_name || c.entity).replace(/ Uzel$/, '');
    for (const [pattern, replacement] of network.rename || []) {
      name = name.replace(new RegExp(pattern, 'i'), replacement);
    }
    const original = (node?.attributes.friendly_name || '').toLowerCase();
    const icon = (network.icons || []).find(([pattern]) => new RegExp(pattern).test(original));
    const wifi = connection === 'wired' ? 'Kabel' : { wireless_2g: '2,4 GHz', wireless_5g: '5 GHz', wireless_6g: '6 GHz' }[connection.slice(0, 11)] || '?';
    const renamed = name !== (node?.attributes.friendly_name || c.entity).replace(/ Uzel$/, '');
    const [first, ...rest] = (renamed ? upperFirst(name) : name).split(' - ');
    return {
      layout: 'device', name: escapeHtml(first), subtitle: escapeHtml(rest.join(' ').replace(/-/g, ' ')), icon: icon ? icon[1] : 'mdi:devices', color: unnamed ? 'orange' : 'grey',
      lines: [`${wifi}${connection === 'wired' || isNaN(signal) ? '' : ` · ${String(Math.round(signal)).replace('-', '−')} dBm`}`, info.ip || 'Bez IP', info.mac ? info.mac.toUpperCase() : 'Bez MAC'],
    };
  },

  /** Wi-Fi point: number of clients. "optional: true" means that a switched off point is not a fault. */
  wifi_point: ({ r, c }) => {
    const clients = r.num(c.clients);
    const online = r.is(c.entity, 'on') || clients > 0;
    const via = c.key ? r.attr(c.link, 'body')?.[c.key]?.pres : '';
    return {
      icon: 'mdi:access-point', value: online ? (isNaN(clients) ? '?' : clients) : c.optional ? 'Vypnutý' : 'Offline', unit: online ? 'zařízení' : '',
      color: online ? 'green' : r.is(c.entity, 'off') && !c.optional ? 'orange' : 'grey', label: via ? `Přes ${escapeHtml(via)}` : NBSP, warning: 'Bod neodpovídá', strip: 'filled',
    };
  },

  /** Which Wi-Fi point this one is connected through; "pages" in domov.yaml say what to open. */
  link: ({ r, s, c }) => {
    const point = r.attr(c.entity, 'body')?.[c.key];
    return { name: 'Připojený přes', icon: 'mdi:access-point-network', value: escapeHtml(point?.pres ?? '?'),
      label: point ? `${escapeHtml(point.pasmo)}${point.dbm ? ` · signál ${number(point.dbm)} dBm` : ''}` : NBSP, tap_action: go(s.network.pages?.[point?.pres] || s.network.pages?.default || '#') };
  },

  /** Entity that does not respond: room on top, device below. "offline_names" in domov.yaml overrides both. */
  offline: ({ r, s, c }) => {
    const entry = r.hass.entities?.[c.entity];
    const device = r.hass.devices?.[entry?.device_id];
    const full = device?.name_by_user || device?.name || r.attr(c.entity, 'friendly_name') || c.entity;
    const parts = full.split(' - ');
    const area = r.hass.areas?.[entry?.area_id || device?.area_id]?.name || 'Zařízení';
    const [place, name] = s.offline_names?.[c.entity] || (parts.length > 1 ? [parts[0], parts.slice(1).join(' ')] : [area, full]);
    const icons = { light: 'lightbulb-off-outline', fan: 'fan-off', switch: 'power-plug-off-outline', media_player: 'speaker-off', camera: 'cctv-off', sensor: 'battery-unknown' };
    return { layout: 'offline', name: escapeHtml(place.replace('Dětský pokoj ', '')), value: escapeHtml(name.replace(/ baterie$/i, '')),
      icon: `mdi:${icons[c.entity.split('.')[0]] || 'lan-disconnect'}`, color: 'orange' };
  },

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
      color: playing ? 'blue' : 'grey', tint: playing, accent: ['blue'], progress: length ? (position / length) * 100 : null, refresh: playing ? 5 : 0,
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

/** What a room can show: name of the view and the item of the room in domov.yaml that it needs. */
const ROOM_SHOWS = {
  activity: { view: 'room', needs: 'activity', label: 'Co se v pokoji děje' }, climate: { view: 'climate', needs: 'temperature', label: 'Teplota a vlhkost' },
  temperature: { view: 'temperature', needs: 'temperature', label: 'Teplota' }, humidity: { view: 'humidity', needs: 'humidity', label: 'Vlhkost' },
  opening: { view: 'opening', needs: 'opening', label: 'Okno nebo dveře' }, dehumidifier: { view: 'timer_switch', needs: 'dehumidifier', label: 'Odvlhčovač s časovačem' },
  air_quality: { view: 'air', needs: 'air_quality', label: 'Kvalita vzduchu' },
};
const roomShow = (c) => {
  const show = [].concat(c.show ?? 'activity');
  return show.length === 2 && show.includes('temperature') && show.includes('humidity') ? 'climate' : show.join(', ');
};
const oneOf = (value, options) => {
  if (!(value in options)) {
    throw new Error(`Neumí ukázat „${value}“. Možnosti: ${Object.keys(options).join(', ')}.`);
  }
  return options[value];
};

/** Kind → name of the view. It must not depend on states: Home Assistant asks for the size of a tile before it has any. */
const KINDS = {
  tile: (c) => (c.levels ? 'levels' : 'tile'),
  room: (c) => oneOf(roomShow(c), ROOM_SHOWS).view,
  device: (c) => {
    const [domain] = (c.entity || '').split('.');
    if (c.show !== undefined) {
      return oneOf(c.show, { offline: 'offline' });
    }
    return c.timer ? 'timer_switch' : c.phase ? 'dryer' : { light: 'light', switch: 'light', input_boolean: 'mode', weather: 'weather', binary_sensor: 'contact' }[domain] || 'tile';
  },
  button: () => 'button',
  media: (c) => oneOf(c.show ?? (c.entity?.startsWith('media_player.') ? 'player' : 'volume'), { player: 'media', volume: 'volume' }),
  network: (c) => oneOf(c.show ?? (c.clients ? 'point' : 'device'), { device: 'network_device', point: 'wifi_point', link: 'link' }),
  person: () => 'person',
  visit: () => 'visit',
};

/** "kind" of custom:domov-tile from versions 0.1 and 0.2, so that a dashboard written for them still works. */
const OLD_KINDS = {
  temperature: { kind: 'room', show: 'temperature' }, humidity: { kind: 'room', show: 'humidity' }, climate: { kind: 'room', show: 'climate' },
  light: { kind: 'device' }, weather: { kind: 'device' }, dryer: { kind: 'device' }, leak: { kind: 'device' }, mode: { kind: 'device' }, offline: { kind: 'device', show: 'offline' },
  action: { kind: 'button' }, service: { kind: 'button', lock: true }, volume: { kind: 'media', show: 'volume' }, network_device: { kind: 'network' }, wifi_point: { kind: 'network' },
};
const modernize = (original) => {
  // The editor saves a list also for one value.
  const config = Array.isArray(original.show) && original.show.length < 2 ? { ...original, show: original.show[0] } : original;
  if (config.kind === 'opening' || config.kind === 'timer_switch') {
    return { ...config, ...(config.room ? { kind: 'room', show: config.kind === 'opening' ? 'opening' : 'dehumidifier' } : { kind: 'device' }) };
  }
  if (config.kind === 'ink') {
    const { colors, ...rest } = config;
    return { name: 'Tiskárna – inkoust', icon: 'mdi:printer', ...rest, kind: 'tile', levels: colors || [] };
  }
  return OLD_KINDS[config.kind] ? { ...config, ...OLD_KINDS[config.kind] } : config;
};

/** Air purifier quality → number in a circle. */
const airBadge = (state) => ({ excellent: { number: 1, color: 'green' }, good: { number: 2, color: 'light-green' }, moderate: { number: 3, color: 'orange' }, poor: { number: 4, color: 'red' } }[state] || null);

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

const SIZES = { room: [6, 1], mode: [12, 2], timer_switch: [12, 2], dryer: [12, 2], media: [12, 3], volume: [12, 2], levels: [12, 3], button: [12, 1], air: [12, 2], link: [12, 2], visit: [6, 'auto'], network_device: [6, 'auto'], offline: [6, 'auto'] };

const css = `
  :host { display: block; height: 100%; }
  ha-card { position: relative; height: 100%; box-sizing: border-box; overflow: hidden; display: flex; flex-direction: column; cursor: pointer; padding: 10px 0 0;
    -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; transition: background-color .2s; }
  ha-card.idle { cursor: default; }
  ha-card:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .head { display: flex; align-items: center; justify-content: space-between; min-height: 24px; padding: 0 var(--pad); gap: 6px; }
  .name { font-size: var(--name-size); font-weight: 500; line-height: 20px; color: var(--primary-text-color); min-width: 0; }
  .head ha-icon { --mdc-icon-size: var(--icon-size); width: var(--icon-size); height: var(--icon-size); flex: none; display: flex; }
  .icon-button { margin: -8px; padding: 8px; flex: none; }
  .body { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 var(--pad); gap: 8px; }
  .value { font-size: var(--value-size); font-weight: 500; line-height: 1.2; min-width: 0; color: var(--primary-text-color); }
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
  .controls button.round { border-radius: 50%; }
  .controls button ha-icon { --mdc-icon-size: 22px; }
  .with-controls { position: absolute; right: var(--pad); top: 10px; bottom: var(--strip-height); display: flex; align-items: center; }
  .round { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 50%; }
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
  ha-card.offline { height: 88px; padding: 6px 0; }
  ha-card.offline .value { font-size: 22px; line-height: 1.1; }
  .levels { flex: 1; display: flex; align-items: flex-end; gap: 10px; padding: 0 var(--pad) 10px; }
  .levels > div { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 12px; color: var(--secondary-text-color); }
  .levels b { font-size: 18px; font-weight: 500; color: var(--primary-text-color); }
  .levels .tank { width: 100%; height: 64px; border-radius: 8px; background: var(--divider-color); display: flex; align-items: flex-end; overflow: hidden; }
  .levels .tank div { width: 100%; }
  .error { padding: 0 var(--pad) 10px; font-size: 13px; color: var(--error-color); }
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
    if (config.kind && !KINDS[modernize(config).kind]) {
      throw new Error(`Neznámý druh dlaždice "${config.kind}". Možnosti: ${Object.keys(KINDS).join(', ')}`);
    }
    const { card } = this.constructor;
    if (!config.kind) {
      checkFields(card, config);
    }
    this.config = card.kind === 'tile' ? modernize(config) : { ...config, kind: card.kind };
    this.view = KINDS[this.config.kind || 'tile'](this.config);
    this.html = null;
    this.refresh(true);
  }

  set hass(hass) {
    const previous = this.reader.hass;
    store.connect(hass);
    if (!previous || this.reader.changed(hass) || previous.user !== hass.user || previous.entities !== hass.entities) {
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

  /** Puts together the kind, the room from domov.yaml and the configuration of this tile. */
  build() {
    const c = this.config;
    const s = store.data;
    const r = this.reader;
    const room = c.room ? s.rooms[c.room] : undefined;
    if (c.room && !room) {
      // Until the settings arrive for the first time the tile stays empty instead of showing an error.
      return { buttons: [], controls: [], accent: s.tiles.warning_colors, tap_action: { action: 'none' }, evaluator: new Evaluator(c, r, this), name: store.loaded ? c.name || c.room : '',
        ...(store.loaded ? { value: '?', label: `Pokoj „${escapeHtml(c.room)}“ není v domov.yaml`, color: 'red' } : { color: 'grey' }) };
    }
    const lacks = c.kind === 'room' && !room?.[ROOM_SHOWS[roomShow(c)].needs] && ROOM_SHOWS[roomShow(c)].needs;
    if (lacks) {
      return { buttons: [], controls: [], accent: s.tiles.warning_colors, tap_action: { action: 'none' }, evaluator: new Evaluator(c, r, this), name: c.name || room?.name || '', value: '?', color: 'red',
        label: room ? `V domov.yaml chybí „${lacks}“` : 'Vyber pokoj' };
    }
    const base = VIEWS[this.view]({ c: c.place === undefined ? c : { ...c, place: new Evaluator(c, r, this).text(c.place) }, s, r, room, key: c.room });
    const entity = c.entity || base.entity;
    const e = new Evaluator({ ...c, entity }, r, this);
    if (entity) {
      r.get(entity);
    }
    const model = { ...base, entity };
    if (Array.isArray(c.corner)) {
      model.corner = c.corner.map((line) => `<div style="${line.color ? `color: var(--${e.color(line.color, {}, 'secondary-text')}-color)` : ''}">${e.text(line.text)}</div>`).join('');
    }
    for (const key of ['name', 'unit', 'side', ...(Array.isArray(c.corner) ? [] : ['corner'])]) {
      if (c[key] !== undefined) {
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
    if (c.icon_color !== undefined) {
      model.icon_color = e.color(c.icon_color, {}, null);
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
    model.accent = c.accent || model.accent || s.tiles.warning_colors;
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
    model.tint = c.tint === undefined ? model.tint : typeof c.tint === 'boolean' ? c.tint : e.isJs(c.tint) ? !!e.js(c.tint) : e.holds({ if: c.tint });
    if (c.volume_row) {
      const v = c.volume_row;
      const value = r.num(v.entity) || 0;
      const [domain] = v.entity.split('.');
      model.volume_row = {
        slider: { value, min: v.min ?? r.attr(v.entity, 'min') ?? 0, max: v.max ?? r.attr(v.entity, 'max') ?? 100, color: 'blue', text: `${Math.round(value)}`, set: (n) => [domain, 'set_value', { value: n }, { entity_id: v.entity }] },
        before: [{ icon: 'mdi:minus', tap_action: perform(`${domain}.decrement`, v.entity) }],
        after: [{ icon: 'mdi:plus', tap_action: perform(`${domain}.increment`, v.entity) }, ...list(v.buttons || [])],
      };
    }
    model.tap_action = e.tap(c.tap_action) || model.tap_action || (entity ? more() : { action: 'none' });
    if (c.confirm) {
      model.tap_action = { ...model.tap_action, confirmation: { text: c.confirm } };
    }
    model.icon_tap_action = c.icon_tap_action || model.icon_tap_action;
    model.evaluator = e;
    return model;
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
      html = this.render(this.model);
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
    if (html !== this.html && !this.dragging) {
      this.html = html;
      this.shadowRoot.innerHTML = `<style>${css}</style>${html}`;
      this.bind();
    }
  }

  // ------------------------------------------------------------------------------------------------------------- painting

  render(m) {
    const t = store.data.tiles;
    const size = `--pad:${t.padding}px;--value-size:${t.value_size}px;--unit-size:${t.unit_size}px;--name-size:${t.name_size}px;--strip-size:${t.strip_size}px;--icon-size:${t.icon_size}px;--strip-height:${t.strip_height}px;`;
    const accented = m.accent?.includes(m.color);
    const tinted = (m.color === 'red' && !m.never_tint) || (m.tint && accented);
    const background = tinted ? `background-color:${mix(m.color, t.warning_background, 'var(--card-background-color)')};` : '';
    const iconColor = m.icon_color ? `var(--${m.icon_color}-color)`
      : !m.plain_icon && (accented || ['orange', 'amber', 'red', 'deep-orange'].includes(m.color)) && m.color !== 'grey' ? `var(--${m.color}-color)` : 'var(--secondary-text-color)';
    const clickable = m.tap_action?.action !== 'none';
    const open = (cls) => `<ha-card class="${cls} ${clickable ? '' : 'idle'}" style="${size}${background}" ${clickable ? 'tabindex="0" role="button"' : ''}>`;
    const locked = m.lock ? icon(this.allowed() ? 'mdi:lock-open-variant-outline' : 'mdi:lock', '', 'class="lock"') : '';

    if (m.layout === 'row') {
      const mark = m.circle ? `<div class="circle" style="background:${mix(m.circle, 20)}">${icon(m.icon, `var(--${m.circle}-color)`)}</div>` : icon(m.icon, tinted || accented || (m.any_color && m.color !== 'grey') ? `var(--${m.color}-color)` : m.any_color ? 'var(--grey-color)' : 'var(--secondary-text-color)');
      const right = m.side !== undefined ? `<span class="strip" style="padding:0;color:var(--secondary-text-color)">${m.side}</span>` : '';
      return `${open(m.circle ? 'row service' : m.any_color ? 'row room' : 'row')}${mark}<div class="grow"><div class="name">${m.name ?? ''}</div>${m.label ? `<div class="sub">${m.label}</div>` : ''}</div>${right}${locked}</ha-card>`;
    }
    if (m.layout === 'people') {
      return `${open('idle')}<div class="people">${m.people.map((p, i) => `<div data-person="${i}"><div class="face">${p.picture ? `<img class="${p.home ? '' : 'away'}" src="${escapeHtml(p.picture)}" alt="${escapeHtml(p.name)}">` : icon('mdi:account', '')}</div><div class="place">${escapeHtml(p.place)}</div></div>`).join('')}</div></ha-card>`;
    }
    if (m.layout === 'photo') {
      return `${open('photo-card')}<div class="photo">${m.image ? `<img src="${escapeHtml(m.image)}" alt="" loading="lazy">` : icon('mdi:account-off-outline', '')}</div>${this.strip(m, t)}</ha-card>`;
    }
    const orangeTint = m.layout === 'device' && m.color === 'orange' ? `background-color:${mix('orange', t.warning_background, 'var(--card-background-color)')}` : '';
    if (m.layout === 'device') {
      return `<ha-card class="device" tabindex="0" role="button" style="${size}${orangeTint}"><div class="head"><div class="name">${m.name}${m.subtitle ? `<div>${m.subtitle}</div>` : ''}</div>${icon(m.icon, iconColor)}</div><div class="lines">${m.lines.map((l) => `<div>${escapeHtml(l)}</div>`).join('')}</div></ha-card>`;
    }
    const head = `<div class="head"><div class="name">${m.name ?? ''}</div>${m.icon && !m.round_icon && !m.controls.length ? (m.icon_tap_action ? `<div class="icon-button" data-icon>${icon(m.icon, iconColor)}</div>` : icon(m.icon, iconColor)) : ''}</div>`;
    const unit = m.unit ? `<span class="unit"> ${m.unit}</span>` : '';
    const inline = m.inline_slider ? this.slider(m.inline_slider, 'inline', 'big-slider') : '';
    const side = m.side ? `<div class="side">${m.side}</div>` : '';
    const body = `<div class="body"><div class="value ${m.wrap ? 'wrap' : ''}">${m.value ?? ''}${unit}</div>${side}${inline}</div>`;
    if (m.layout === 'offline') {
      return `${open('offline')}${head}${body}</ha-card>`;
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
    const round = m.round_icon ? `<div class="with-controls"><div class="round" style="background:${m.active ? 'var(--blue-color)' : mix('primary-text', 8)}">${icon(m.icon, m.active ? '#ffffff' : 'var(--secondary-text-color)')}</div></div>` : '';
    return `${open('')}${head}${body}${controls}${round}${m.slider ? this.slider(m.slider, 'strip', 'strip-slider') : ''}${this.strip(m, t, locked)}</ha-card>`;
  }

  strip(m, t, locked = '') {
    const warns = ['orange', 'red', 'blue'].includes(m.color);
    const accented = m.accent?.includes(m.color);
    let label = m.label;
    if (warns && m.warning_text !== undefined) {
      label = m.warning_text;
    }
    if (m.strip === 'none' || (m.strip === 'warning' && !warns)) {
      return `<div class="strip">${NBSP}${locked}</div>`;
    }
    const empty = label === undefined || label === '' || label === NBSP;
    if (m.strip === 'filled' && empty) {
      return `<div class="strip">${NBSP}</div>`;
    }
    const color = accented ? m.color : 'primary-text';
    const base = accented ? t.warning_strip : t.neutral_strip;
    let background = mix(color, base);
    if (m.slider) {
      background = 'transparent';
    } else if (m.bar !== null && m.bar !== undefined && !isNaN(m.bar)) {
      const width = Math.max(2, Math.min(100, m.bar));
      background = `linear-gradient(to right, ${mix(color, base + 14)} ${width}%, ${mix(color, accented ? t.warning_background : t.neutral_strip)} ${width}%)`;
    }
    const badge = m.badge ? icon(`mdi:numeric-${m.badge.number}-circle`, `var(--${m.badge.color}-color)`) : '';
    return `<div class="strip ${m.slider ? 'over' : ''}" style="background:${background};color:var(--${accented ? 'primary' : 'secondary'}-text-color)"><span>${empty ? NBSP : label}</span>${m.label_right ? `<span>${m.label_right}</span>` : ''}${badge}${locked}</div>`;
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
    const resolved = this.model.evaluator.action(action);
    if (resolved && resolved.action !== 'none') {
      this.dispatchEvent(new CustomEvent('hass-action', { detail: { config: { entity: this.model.entity, tap_action: resolved }, action: 'tap' }, bubbles: true, composed: true }));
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
    on('[data-icon]', () => this.run(this.model.icon_tap_action, this.model.restricted));
    on('[data-person]', (node) => this.run(more(this.model.people[node.dataset.person].entity)));
    on('button', (node) => {
      const { group, index } = node.dataset;
      const source = ['before', 'after'].includes(group) ? this.model.volume_row[group] : this.model[group];
      this.run(source[index].tap_action);
    });
    root.querySelectorAll('[data-slider]').forEach((node) => this.bindSlider(node, { strip: m.slider, inline: m.inline_slider, volume: m.volume_row?.slider }[node.dataset.slider]));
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
const roomOf = (id) => {
  for (const [key, room] of Object.entries(store.data.rooms)) {
    const show = { temperature: room.temperature, humidity: room.humidity, opening: room.opening?.entity, dehumidifier: room.dehumidifier?.entity, air_quality: room.air_quality, activity: room.activity };
    const found = Object.keys(show).find((item) => show[item] === id);
    if (found) {
      return { room: key, show: found };
    }
  }
  return null;
};

const CARDS = {
  'domov-room': {
    kind: 'room', name: 'Pokoj', description: 'Teplota, vlhkost, okno nebo odvlhčovač pokoje z domov.yaml', fields: ['room', 'show'],
    form: () => [select('room', Object.fromEntries(Object.entries(store.data.rooms).map(([key, room]) => [key, room.name]))),
      select('show', Object.fromEntries(Object.entries(ROOM_SHOWS).map(([key, show]) => [key, show.label]))), NAMING, TAP],
    stub: () => ({ room: Object.keys(store.data.rooms)[0], show: 'climate' }),
    suggest: (hass, id) => {
      const found = roomOf(id);
      return found && [found, ...(['temperature', 'humidity'].includes(found.show) ? [{ ...found, show: 'climate' }] : [])].map((config) => ({ label: ROOM_SHOWS[config.show].label, config }));
    },
  },
  'domov-device': {
    kind: 'device', name: 'Zařízení', description: 'Světlo, zásuvka, okno, únik vody, režim domu nebo počasí. Pozná se podle entity.',
    fields: ['entity', 'show', 'place', 'slider', 'timer', 'power', 'connected', 'automation', 'minutes', 'empty_water', 'memory', 'door', 'type_of', 'phase', 'end', 'program', 'last', 'air_quality', 'value', 'unit', 'bar', 'tint', 'accent'],
    form: () => [entity('entity', ['light', 'switch', 'binary_sensor', 'input_boolean', 'weather', 'sensor']), NAMING, text('place'), TAP,
      more_settings('Zásuvka s časovačem', entity('timer', 'timer'), entity('power', 'sensor'), entity('automation', 'automation')),
      more_settings('Sušička', entity('phase'), entity('end'), entity('program'), entity('last'))],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('light.')) || all.find((id) => id.startsWith('switch.')) }),
    suggest: (hass, id) => {
      const known = ['light', 'switch', 'weather', 'input_boolean'].includes(domainOf(id)) || (domainOf(id) === 'binary_sensor' && ['moisture', 'door', 'window', 'opening'].includes(hass.states[id]?.attributes.device_class));
      return known && !roomOf(id) ? [{ config: { entity: id } }] : null;
    },
  },
  'domov-button': {
    kind: 'button', name: 'Tlačítko', description: 'Spustí skript nebo akci, umí se zeptat a jde zamknout.', fields: ['entity', 'confirm', 'lock', 'restricted', 'restricted_message', 'side', 'accent', 'tint'],
    form: () => [entity('entity', ['script', 'button', 'scene', 'switch']), NAMING, text('confirm'), flag('lock'), TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('script.')) }),
    suggest: (hass, id) => (['script', 'button', 'scene'].includes(domainOf(id)) ? [{ config: { entity: id } }] : null),
  },
  'domov-media': {
    kind: 'media', name: 'Přehrávač', description: 'Co hraje a ovládání, nebo jen hlasitost.', fields: ['entity', 'show', 'place', 'volume', 'min', 'max', 'step', 'value'],
    form: () => [entity('entity', ['media_player', 'number', 'input_number']), select('show', { player: 'Přehrávač', volume: 'Jen hlasitost' }), text('place'),
      flag('volume', { visible: { field: 'show', operator: 'not_eq', value: 'volume' } }), { name: 'max', selector: { number: { mode: 'box' } }, ...only('show', 'volume') }, TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('media_player.')), volume: true }),
    suggest: (hass, id) => (domainOf(id) === 'media_player' ? [{ label: 'Přehrávač', config: { entity: id, volume: true } }, { label: 'Jen hlasitost', config: { entity: id, show: 'volume' } }] : null),
  },
  'domov-network': {
    kind: 'network', name: 'Síť', description: 'Zařízení z routeru, Wi-Fi bod nebo jeho připojení.', fields: ['entity', 'show', 'clients', 'link', 'key', 'optional'],
    form: () => [entity('entity'), select('show', { device: 'Zařízení v síti', point: 'Wi-Fi bod', link: 'Přes co je bod připojený' }), { ...NAMING, ...only('show', 'point', 'link') },
      { ...entity('clients', 'sensor'), ...only('show', 'point') }, flag('optional', only('show', 'point')), { ...entity('link', 'sensor'), ...only('show', 'point') }, { ...text('key'), ...only('show', 'point', 'link') }, TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.endsWith('_uzel')) || all[0], show: 'device' }),
    suggest: (hass, id) => (/^sensor\..*_uzel$/.test(id) ? [{ config: { entity: id, show: 'device' } }] : null),
  },
  'domov-people': {
    kind: 'person', name: 'Kdo je doma', description: 'Fotky lidí a kde právě jsou.', fields: ['people', 'shorten'],
    form: () => [{ name: 'people', selector: { object: {} } }],
    stub: (hass) => ({ people: Object.keys(hass.states).filter((id) => id.startsWith('person.')).slice(0, 2).map((id) => ({ entity: id, name: hass.states[id].attributes.friendly_name, place: id })) }),
  },
  'domov-camera': {
    kind: 'visit', name: 'Snímek z kamery', description: 'Kdo naposledy přišel. 0 je poslední návštěva, 1 předposlední…', fields: ['entity', 'source', 'index'],
    form: () => [{ name: 'index', selector: { number: { min: 0, max: 20, mode: 'box' } } }, entity('entity', 'image'), TAP],
    stub: () => ({ index: 0 }),
  },
  'domov-tile': {
    kind: 'tile', name: 'Obecná dlaždice', description: 'Hodnota libovolné entity s vlastním textem, barvou a pruhem.',
    fields: ['kind', 'entity', 'icon_color', 'value', 'unit', 'side', 'strip', 'accent', 'tint', 'bar', 'corner', 'levels', 'buttons', 'controls', 'volume_row', 'confirm', 'lock', 'restricted', 'restricted_message'],
    form: () => [entity('entity'), NAMING, pair(text('value'), text('unit')), text('label'), select('strip', { always: 'Vždy', warning: 'Jen při upozornění', none: 'Nikdy' }),
      { name: 'color', selector: { object: {} } }, { name: 'bar', selector: { object: {} } }, TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('sensor.')) || 'sun.sun' }),
    suggest: (hass, id) => {
      const state = hass.states[id];
      const { unit_of_measurement: unit } = state?.attributes || {};
      return domainOf(id) === 'sensor' && !roomOf(id) ? [{ config: { entity: id, value: isNaN(Number(state?.state)) ? '{}' : '{|1}', ...(unit ? { unit } : {}) } }] : null;
    },
  },
};

const LABELS = {
  room: 'Pokoj', show: 'Co ukázat', entity: 'Entita', name: 'Název', icon: 'Ikona', place: 'Místo', value: 'Hodnota', unit: 'Jednotka (malá)', label: 'Text v pruhu', color: 'Barva', bar: 'Naplnění pruhu', strip: 'Pruh',
  tap_action: 'Po klepnutí', confirm: 'Zeptat se před provedením', lock: 'Jen pro správce a vybrané', volume: 'Přidat hlasitost', max: 'Největší hlasitost', timer: 'Časovač', power: 'Senzor příkonu',
  automation: 'Automatizace, která zapíná', phase: 'Fáze cyklu', end: 'Konec', program: 'Program', last: 'Naposledy dosušila', clients: 'Počet zařízení', optional: 'Smí být vypnutý', link: 'Senzor s propojením bodů',
  key: 'Klíč bodu v senzoru', people: 'Lidé', index: 'Kolikátá návštěva',
};
const HELP = {
  room: 'Pokoje a jejich čidla jsou v domov.yaml.', value: 'Třeba {} pro stav, {sensor.x|1} pro číslo na jedno desetinné místo.', label: 'Stejný zápis jako u hodnoty.', color: 'Název barvy, nebo pravidla. První, které platí, vyhraje.',
  bar: 'Entita s procenty, nebo {entity, max}.', confirm: 'Text otázky. Prázdné = neptat se.', people: 'Seznam: entity, name, place.',
};
const ALL_FIELDS = new Set(Object.values(CARDS).flatMap((card) => card.fields));

/** Settings unknown to all cards belong to Home Assistant or to card-mod, those are not our business. */
function checkFields(card, config) {
  const wrong = Object.keys(config).filter((key) => ALL_FIELDS.has(key) && !COMMON.includes(key) && !card.fields.includes(key));
  if (wrong.length) {
    throw new Error(`${card.name}: nastavení „${wrong.join('“, „')}“ sem nepatří. Tahle karta zná: ${[...card.fields, ...COMMON].filter((key) => key !== 'kind').join(', ')}.`);
  }
}

const PLAIN = ['name', 'icon', 'value', 'unit', 'label', 'place'];
const register = (type, card) => {
  if (customElements.get(type)) {
    return;
  }
  customElements.define(type, class extends DomovTile {
    static card = card;

    static getStubConfig(hass, unused = [], all = []) {
      return card.stub(hass, [...unused, ...all, ...Object.keys(hass.states)]);
    }

    static getConfigForm() {
      return {
        schema: card.form(),
        computeLabel: (field) => field.title || LABELS[field.name] || field.name,
        computeHelper: (field) => HELP[field.name],
        assertConfig: (config) => {
          if (config.kind) {
            throw new Error('Starší zápis s „kind“, uprav ho v YAML.');
          }
          for (const key of PLAIN) {
            if (config[key] !== undefined && typeof config[key] !== 'string') {
              throw new Error(`Pole „${LABELS[key]}“ má víc možností podle stavu, uprav ho v YAML.`);
            }
          }
          if (Array.isArray(config.tap_action)) {
            throw new Error('Klepnutí má víc možností podle stavu, uprav ho v YAML.');
          }
        },
      };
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

// ------------------------------------------------------------------------------------------------------------------- pages

const heading = (title) => ({ type: 'heading', heading: title, heading_style: 'title' });
const graph = (title, name, sensor, color, [min, max], digits) => ({
  type: 'custom:apexcharts-card', graph_span: '24h', chart_type: 'line', header: { show: true, title, show_states: false }, yaxis: [{ min: `~${min}`, max: `~${max}`, decimals: digits }],
  series: [{ entity: sensor, name, color, stroke_width: 3, curve: 'smooth' }],
  apex_config: { chart: { height: 165 }, legend: { show: false }, xaxis: { labels: { format: 'HH:mm' } }, yaxis: { tickAmount: 4, forceNiceScale: false, decimalsInFloat: digits, labels: { show: true } } },
  grid_options: { columns: 12, rows: 'auto' },
});

const PAGES = {
  /** Sensors, lights, dehumidifier and then everything listed under "sections" of the room. */
  room: (key, room) => {
    const card = (show, extra) => ({ type: 'custom:domov-room', room: key, show, ...extra });
    const sensors = [
      ...(room.temperature ? [card('climate', { name: 'Teplota a vlhkost', icon: 'mdi:thermometer' })] : []),
      ...(room.opening ? [card('opening')] : []),
      ...(room.water ? [{ type: 'custom:domov-device', ...room.water }] : []),
    ];
    const lights = (room.lights || []).map((light) => ({ type: 'custom:domov-device', ...light }));
    return {
      max_columns: 3,
      sections: [
        ...(sensors.length ? [[heading('Senzory'), ...sensors]] : []),
        ...(lights.length ? [[heading('Světla'), ...lights]] : []),
        ...(room.dehumidifier ? [[card('dehumidifier')]] : []),
      ].map((cards) => ({ type: 'grid', cards })).concat((room.sections || []).map(({ title, cards, ...rest }) => ({ type: 'grid', ...rest, cards: [...(title ? [heading(title)] : []), ...cards] }))),
    };
  },

  /** Temperature and humidity with graphs. */
  climate: (key, room) => ({
    max_columns: 1,
    sections: [{ type: 'grid', cards: [
      ...['temperature', 'humidity', 'air_quality'].filter((show) => room[show]).map((show) => ({ type: 'custom:domov-room', room: key, show })),
      ...(room.temperature ? [graph('Teplota – posledních 24 hodin', 'Teplota', room.temperature, '#ff9800', [19, 23], 1)] : []),
      ...(room.humidity ? [graph('Vlhkost – posledních 24 hodin', 'Vlhkost', room.humidity, '#2196f3', [55, 75], 0)] : []),
    ] }],
  }),
};

/**
 * Page of a room made from domov.yaml. Title, path and theme stay in the dashboard, Home Assistant does not take a theme from a strategy:
 *
 *   title: Ložnice
 *   path: loznice
 *   theme: Domov
 *   strategy: { type: custom:domov-room, room: loznice }
 */
class RoomPage extends HTMLElement {
  /** What each page was built from. */
  static built = new Map();

  static async generate(config, hass) {
    const { rooms } = await store.ready(hass);
    const room = rooms[config.room];
    RoomPage.built.set(JSON.stringify(config), JSON.stringify(room));
    if (!room) {
      throw new Error(`Pokoj „${config.room}“ není v domov.yaml. Jsou tam: ${Object.keys(rooms).join(', ')}.`);
    }
    return { type: 'sections', cards: [], ...oneOf(config.page ?? 'room', PAGES)(config.room, room) };
  }

  /** A change of domov.yaml rebuilds the open page. */
  static shouldRegenerate(config) {
    const key = JSON.stringify(config);
    return RoomPage.built.has(key) && RoomPage.built.get(key) !== JSON.stringify(store.data.rooms[config.room]);
  }
}

/**
 * Automatic section with the cards of a room. It is offered in the editor under "+", its menu can convert it to an ordinary section,
 * and then every card in it has its own pencil.
 */
class RoomSection extends RoomPage {
  static async generate(config, hass) {
    const { sections } = await super.generate(config, hass);
    return { type: 'grid', cards: sections.flatMap((section) => section.cards) };
  }

  static async getStubConfig(hass) {
    const { rooms } = await store.ready(hass);
    return { type: 'custom:domov-room', room: Object.keys(rooms).find((key) => rooms[key].temperature) || Object.keys(rooms)[0] };
  }

  static getConfigElement() {
    return document.createElement('domov-section-editor');
  }
}

class SectionEditor extends HTMLElement {
  set hass(hass) {
    this.currentHass = hass;
    this.paint();
  }

  setConfig(config) {
    this.config = config;
    this.paint();
  }

  paint() {
    if (!this.config || !this.currentHass) {
      return;
    }
    if (!this.form) {
      this.form = document.createElement('ha-form');
      this.form.computeLabel = (field) => ({ room: 'Pokoj', page: 'Co ukázat' }[field.name]);
      this.form.addEventListener('value-changed', (event) => {
        event.stopPropagation();
        this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: { ...this.config, ...event.detail.value } }, bubbles: true, composed: true }));
      });
      this.append(this.form);
    }
    this.form.hass = this.currentHass;
    this.form.data = { page: 'room', ...this.config };
    this.form.schema = [CARDS['domov-room'].form()[0], select('page', { room: 'Senzory, světla a odvlhčovač', climate: 'Teplota a vlhkost s grafy' })];
  }
}

Object.entries(CARDS).forEach(([type, card]) => register(type, card));
if (!customElements.get('ll-strategy-section-domov-room')) {
  customElements.define('domov-section-editor', SectionEditor);
  customElements.define('ll-strategy-section-domov-room', RoomSection);
  (window.customStrategies ??= []).push({
    type: 'domov-room', strategyType: 'section', name: 'Domov – Pokoj', description: 'Senzory, světla a odvlhčovač pokoje z domov.yaml. Jde převést na běžnou sekci.',
    documentationURL: 'https://github.com/Ma1984/ha-home#nový-pokoj',
  });
}
if (!customElements.get('ll-strategy-view-domov-room')) {
  customElements.define('ll-strategy-view-domov-room', RoomPage);
  window.domov = { version: VERSION, cards: Object.keys(CARDS), pages: Object.keys(PAGES), store };
  console.info(`domov ${VERSION}`);
}
