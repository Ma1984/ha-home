/**
 * Domov – tiles for the whole house.
 *
 * Every purpose has its own card (custom:domov-room, custom:domov-device, custom:domov-button …, see CARDS), so that each offers only settings
 * that make sense together. All of them are painted by one class and therefore look the same.
 *
 * Everything shared (rooms, sizes, thresholds, allowed users) comes from /config/domov.yaml through the "domov/settings" websocket subscription.
 * A room that is not there is taken from the area of the same name in Home Assistant.
 * The section "Domov – Pokoj" puts together the cards of a room from it; Home Assistant can turn it into an ordinary section.
 *
 *   type: custom:domov-room
 *   room: bedroom
 *   show: temperature
 */

const VERSION = '0.11.0';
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
  limits: { temperature_drop: 1, cold_below: 19, warm_above: 26, dry_below: 40, humid_above: 65, idle_power: 20, idle_seconds: 75, pollution_level: 3 },
  access: { users: [], message: 'Tohle může jen správce.' },
  sources: {},
  rooms: {},
  network: {},
  programs: {},
  // Colour of the text about what is going on in a room, written as any other rules.
  activity_colors: [
    { contains: 'ÚNIK VODY', color: 'red' }, { state: 'Nic neběží', color: 'grey' }, { contains: ['Otevřen', 'otevřen'], color: 'orange' },
    { contains: ['Svít', 'svít', 'Světl', 'světl', 'Lamp', 'lamp'], color: 'amber' }, 'blue',
  ],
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
    this.hass = hass;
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

// ------------------------------------------------------------------------------------------------------------------- rooms

/** What Home Assistant knows about an area: its name, icon, chosen sensors, windows, the only water sensor and all devices that a page of a room can show. */
const areaRoom = (hass, id) => {
  const area = hass?.areas?.[id];
  if (!area) {
    return undefined;
  }
  // Every tile asks on every change, going through all entities is needed only when they change.
  const count = Object.keys(hass.states).length;
  if (areaRoom.entities !== hass.entities || areaRoom.devices !== hass.devices || areaRoom.areas !== hass.areas || areaRoom.count !== count) {
    Object.assign(areaRoom, { entities: hass.entities, devices: hass.devices, areas: hass.areas, count, rooms: {} });
  }
  return (areaRoom.rooms[id] ??= describeArea(hass, id, area));
};

const describeArea = (hass, id, area) => {
  const ids = Object.values(hass.entities || {}).filter((entry) => !entry.hidden && hass.states[entry.entity_id] && (!entry.entity_category || ['battery', 'connectivity'].includes(hass.states[entry.entity_id].attributes.device_class))
    && (entry.area_id || hass.devices?.[entry.device_id]?.area_id) === id).map((entry) => entry.entity_id);
  const only = (domain, ...classes) => {
    const found = ids.filter((item) => item.startsWith(`${domain}.`) && classes.includes(hass.states[item].attributes.device_class));
    // More of them would be a guess.
    return found.length === 1 ? found[0] : undefined;
  };
  const all = (domain) => {
    const found = ids.filter((item) => item.startsWith(`${domain}.`) && !hass.entities[item].entity_category);
    return found.length ? found : undefined;
  };
  const openings = ids.filter((item) => item.startsWith('binary_sensor.') && ['window', 'door', 'opening'].includes(hass.states[item].attributes.device_class))
    .map((entity) => ({ entity, ...(hass.states[entity].attributes.device_class === 'door' ? { door: true } : {}) }));
  const water = only('binary_sensor', 'moisture');
  // A Wi-Fi point says whether it is connected and how many devices use it.
  const wifi = ids.filter((item) => hass.states[item].attributes.device_class === 'connectivity').map((entity) => ({ entity, clients: deviceSensors(hass, entity).find((sensor) => WIFI_CLIENTS.test(sensor)) }))
    .filter((point) => point.clients);
  const batteries = ids.filter((item) => item.startsWith('sensor.') && hass.states[item].attributes.device_class === 'battery');
  return Object.fromEntries(Object.entries({
    name: area.name, icon: area.icon || 'mdi:home-outline', temperature: area.temperature_entity_id || only('sensor', 'temperature'), humidity: area.humidity_entity_id || only('sensor', 'humidity'), pollution: only('sensor', ...POLLUTION_CLASSES),
    openings: openings.length ? openings : undefined, water: water && { entity: water }, lights: all('light')?.map((entity) => ({ entity })),
    fans: all('fan'), thermostats: all('climate'), cameras: all('camera'), players: all('media_player'), wifi: wifi.length ? wifi : undefined, batteries: batteries.length ? batteries : undefined,
  }).filter(([, value]) => value));
};

/** Entities of an area by what they are; "hide" of a room leaves some of them out. */
const DEVICE_LISTS = ['fans', 'thermostats', 'cameras', 'players', 'batteries'];
const WIFI_CLIENTS = /(pripojena_zarizeni|connected_devices|connected_clients|_clients)$/;

/** A page of a room: the one in its settings, otherwise the one the integration keeps on the dashboard from the settings. */
const goRoom = (page, path, otherwise) => (page || store.data.dashboard ? go(page || `/${store.data.dashboard}/${path}`) : otherwise);

/** A room from domov.yaml applies as it is written there, "area" fills in what is missing. Other rooms are areas. */
const findRoom = (hass, key) => {
  const own = store.data.rooms[key];
  const found = areaRoom(hass, own ? own.area : key);
  const room = found || own ? { ...found, ...own } : undefined;
  if (!room) {
    return room;
  }
  for (const name of ['lights', 'openings']) {
    if (own?.[name] && found?.[name]) {
      // A component is added to what is in the area, for example a switch with a Christmas tree, or changes one of its lights.
      const written = own[name].map((item) => item.entity);
      room[name] = [...found[name].filter((item) => !written.includes(item.entity)), ...own[name]];
    }
  }
  if (!own?.hide) {
    return room;
  }
  for (const name of [...DEVICE_LISTS, 'lights', 'openings', 'sockets', 'wifi']) {
    const list = room[name]?.filter((item) => !own.hide.includes(item.entity || item));
    room[name] = list?.length ? list : undefined;
  }
  return room.water && own.hide.includes(room.water.entity) ? { ...room, water: undefined } : room;
};

/** One window or socket of a room: the named one, otherwise the first. Without a room it is looked for in all of them. */
const itemOf = (name, room, entity) => (room ? (entity && room[name]?.find((item) => item.entity === entity)) || room[name]?.[0]
  : entity && Object.values(store.data.rooms).flatMap((each) => each[name] || []).find((item) => item.entity === entity));

/** Rooms to choose from: the ones in domov.yaml and then areas that are not among them. */
const roomNames = (hass = store.hass) => {
  const own = Object.keys(store.data.rooms).map((key) => [key, findRoom(hass, key).name || key]);
  // A room without "area" is recognised by its name. Two areas may have the same name, so with "area" the name does not matter.
  const taken = new Set(Object.entries(store.data.rooms).flatMap(([key, room]) => (room.area ? [room.area] : [key, room.name])));
  return Object.fromEntries([...own, ...Object.entries(hass?.areas || {}).filter(([id, area]) => !taken.has(id) && !taken.has(area.name)).map(([id, area]) => [id, area.name])]);
};

/** The first open window or door of a room and what to say about it. */
const openItem = (r, room) => (room.openings || []).find((item) => r.is(item.entity, 'on'));
const openText = (item) => item.warning || (item.door ? 'Dveře otevřené' : 'Okno otevřené');

const HOUSE_ROW = { layout: 'row', any_color: true, never_tint: true };
const houseRooms = (hass) => Object.keys(roomNames(hass)).map((key) => [key, findRoom(hass, key)]);

/** What a sensor of pollution measures and the highest values of the first four of five levels. */
const POLLUTIONS = [
  { what: 'VOC', classes: ['volatile_organic_compounds_parts'], limits: [65, 220, 660, 2200] }, { what: 'VOC', classes: ['volatile_organic_compounds'], limits: [300, 1000, 3000, 10000] },
  { what: 'Prach', classes: ['pm25', 'pm1'], limits: [10, 20, 25, 50] }, { what: 'Prach', classes: ['pm10'], limits: [20, 40, 50, 100] }, { what: 'CO₂', classes: ['carbon_dioxide'], limits: [800, 1000, 1400, 2000] },
];
const POLLUTION_LEVELS = [['?', 'grey'], ['Výborná', 'green'], ['Dobrá', 'light-green'], ['Zhoršená', 'orange'], ['Špatná', 'red'], ['Velmi špatná', 'purple']];
const POLLUTION_CLASSES = POLLUTIONS.flatMap(({ classes }) => classes);
/** How clean the air is, from the sensor alone: VOC, dust or CO₂. */
const pollution = (r, room) => {
  if (!room.pollution) {
    return null;
  }
  const value = r.num(room.pollution);
  const { what, limits } = POLLUTIONS.find(({ classes }) => classes.includes(r.attr(room.pollution, 'device_class'))) || { what: 'VOC', limits: POLLUTIONS[0].limits };
  const level = isNaN(value) ? 0 : 1 + limits.filter((limit) => value > limit).length;
  const [word, color] = POLLUTION_LEVELS[level];
  return { level, what, word: level ? word : 'Nedostupné', color, text: level ? `${what} ${number(value)} ${r.attr(room.pollution, 'unit_of_measurement') || ''}`.trim() : '' };
};

/** Too humid? Either the sensor "mold_risk" says so (Vysoká – vyvětrej / odvlhči), or the limit does. */
const dampness = (r, room, limits) => {
  if (room.mold_risk) {
    const risk = r.state(room.mold_risk) || '';
    return { wet: risk.startsWith('Vysoká'), air: risk.includes('vyvětrej'), dryer: !!room.openings || risk.includes('odvlhčovač') };
  }
  return { wet: r.num(room.humidity) > limits.humid_above, air: !room.sockets, dryer: true };
};

const PLACES = { home: 'Doma', not_home: 'Pryč', unknown: '?', unavailable: '?' };
const CONDITION_NAMES = {
  'clear-night': 'Jasno', cloudy: 'Zataženo', exceptional: 'Výstraha', fog: 'Mlha', hail: 'Kroupy', lightning: 'Bouřka', 'lightning-rainy': 'Bouřka s deštěm', partlycloudy: 'Polojasno',
  pouring: 'Liják', rainy: 'Déšť', snowy: 'Sníh', 'snowy-rainy': 'Déšť se sněhem', sunny: 'Slunečno', windy: 'Větrno', 'windy-variant': 'Větrno',
};
const isTv = (r, id) => r.attr(id, 'device_class') === 'tv';

const AIR_WORDS = { excellent: 'Výborný', good: 'Dobrý', fair: 'Ucházející', moderate: 'Průměrný', inferior: 'Horší', poor: 'Špatný' };
const FAN_MODES = { auto: 'Auto', sleep: 'Noční', night: 'Noční', silent: 'Tichý', quiet: 'Tichý', turbo: 'Turbo', eco: 'Eko', manual: 'Ruční', 'natural wind': 'Přírodní', 'straight wind': 'Přímý' };

/** "Ložnice - Lampička" is "Lampička" on the page of the room. */
const shortName = (hass, id) => {
  const entry = hass?.entities?.[id];
  const device = hass?.devices?.[entry?.device_id];
  const full = hass?.states[id]?.attributes.friendly_name || device?.name_by_user || device?.name || '';
  return full.split(/ [-–] /).pop().trim();
};

/** Sensors of the device that an entity belongs to. */
const deviceSensors = (hass, id) => {
  const device = hass?.entities?.[id]?.device_id;
  return device ? Object.values(hass.entities).filter((entry) => entry.device_id === device && entry.entity_id.startsWith('sensor.')).map((entry) => entry.entity_id) : [];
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
    const item = itemOf('openings', room, c.entity);
    const spec = { ...item, ...c };
    const state = r.state(spec.entity);
    const open = state === 'on';
    const door = spec.type_of === 'door' || spec.door;
    let label = NBSP;
    // Domov remembers the times itself; "memory" is for those who have their own helpers.
    const time = (end) => parseDate((spec.memory ? r.state(`input_datetime.${spec.memory}_${end}`) : r.attr(spec.times, end)) || '');
    if (!['on', 'off'].includes(state)) {
      label = 'Čidlo neodpovídá';
    } else if (spec.memory || spec.times) {
      const [from, to] = [time('otevreno'), time('zavreno')];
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
      entity: spec.entity, name: item?.name || (door ? 'Dveře' : 'Okno'),
      icon: door ? (open ? 'mdi:door-open' : 'mdi:door-closed') : open ? 'mdi:window-open-variant' : 'mdi:window-closed-variant',
      value: BAD.includes(state) ? 'Nedostupné' : open ? 'Otevřené' : 'Zavřené',
      label, color: open ? 'orange' : 'green', big_icon: true, icon_tap_action: more(),
    };
  },

  temperature: ({ r, s, room, key, limits }) => {
    const today = r.get(s.sources.temperatures_today)?.attributes || {};
    const change = Number(today[`${room.today || key}_zmena`]);
    const t = parseFloat(r.state(room.temperature));
    // The sensor "temperature_status" (0 fine, ±1 slightly, ±2 too much) can take a schedule into account, limits are the simple way.
    const status = room.temperature_status ? parseInt(r.state(room.temperature_status), 10) : t < limits.cold_below ? -1 : t > limits.warm_above ? 1 : 0;
    const level = Math.abs(status);
    const range = today[room.today || key];
    const dropping = change <= -limits.temperature_drop;
    return {
      entity: room.temperature, name: 'Teplota', icon: 'mdi:thermometer',
      value: isNaN(t) ? '?' : t.toFixed(1).replace('.', ','), unit: isNaN(t) ? '' : '°C',
      color: level > 1 ? 'red' : level === 1 || dropping ? 'orange' : 'grey',
      label: dropping ? `Rychle klesá: −${Math.abs(change).toFixed(1).replace('.', ',')} °C/h`
        : level > 0 ? `${level > 1 ? 'Moc' : 'Mírně'} ${status < 0 || t < limits.cold_below ? 'chladno' : 'teplo'}` : range ? `Dnes ${range} °C` : NBSP,
    };
  },

  humidity: ({ r, s, room, key, limits }) => {
    const { wet, air } = dampness(r, room, limits);
    const open = !!openItem(r, room);
    const bad = wet && !(open && air);
    const h = parseFloat(r.state(room.humidity));
    const trend = r.state(room.humidity_trend) || 'Beze';
    const range = r.attr(s.sources.temperatures_today, `${room.today || key}_vlhkost`);
    return {
      entity: room.humidity, name: 'Vlhkost', icon: 'mdi:water-percent',
      value: isNaN(h) ? '?' : `${Math.round(h)} %`, color: bad ? 'orange' : 'grey',
      label: bad ? `${air ? 'Vyvětrej' : 'Odvlhči'}: vlhko` : open ? 'Větrá se' : h < limits.dry_below ? 'Suchý vzduch'
        : !/^(Beze|un)/.test(trend) ? escapeHtml(trend.replace('-', '−')) : range ? `Dnes ${range} %` : NBSP,
    };
  },

  /** Temperature and humidity of a room together with a warning. */
  climate: ({ r, s, room, key, limits }) => {
    const t = parseFloat(r.state(room.temperature));
    const h = parseFloat(r.state(room.humidity));
    const trend = (r.state(room.humidity_trend) || '').toLowerCase();
    const arrow = trend.includes('stoupá') ? '↗' : trend.includes('klesá') ? '↘' : '';
    const { wet, air, dryer } = dampness(r, room, limits);
    const airing = wet && air;
    const dirt = pollution(r, room);
    const bad = dirt?.level >= limits.pollution_level;
    let warning = '';
    if (openItem(r, room)) {
      warning = openText(openItem(r, room));
    } else if (airing) {
      warning = `Vyvětrej: vlhko${bad ? ` + ${dirt.what === 'Prach' ? 'prach' : dirt.what}` : ''}`;
    } else if (bad && dirt.what !== 'Prach') {
      warning = `Vyvětrej: ${dirt.what}`;
    } else if (wet) {
      warning = dryer ? 'Odvlhči: vlhko' : 'Vyvětrej: vlhko';
    } else if (bad) {
      const purifier = (room.fans || []).find((id) => deviceSensors(r.hass, id).some((sensor) => r.attr(sensor, 'device_class') === 'pm25'));
      warning = !purifier ? 'Prach ve vzduchu' : r.is(purifier, 'on') ? 'Prach, čistička běží' : 'Zapni čističku: prach';
    }
    const range = r.attr(s.sources.temperatures_today, room.today || key);
    return {
      entity: room.temperature, name: room.name, icon: room.icon, plain_icon: true,
      value: isNaN(t) ? '?' : t.toFixed(1).replace('.', ','), unit: '°C', side: `${arrow ? `<small>${arrow}</small>` : ''}${!room.humidity ? '' : isNaN(h) ? '?' : `${Math.round(h)} %`}`,
      label: warning || (range ? `Dnes ${range} °C` : NBSP), color: warning ? 'orange' : 'grey', badge: dirt?.level ? { number: dirt.level, color: dirt.color } : null,
      tap_action: goRoom(room.climate_page, `klima-${key}`, more()),
    };
  },

  /** Air quality in words, the strip has the measured value. */
  air: ({ r, room, limits }) => {
    const { level, word, color, text, what } = pollution(r, room);
    return { entity: room.pollution, name: 'Kvalita vzduchu', icon: 'mdi:air-filter', value: word, color, label: text ? `${level >= limits.pollution_level && what !== 'Prach' ? 'Vyvětrej: ' : ''}${text}` : NBSP };
  },

  /** Room on the first page: what is going on there, tap opens its page. Without the sensor "activity" it is put together from the window, lights and dehumidifier. */
  room: ({ r, s, c, room }) => {
    const base = { layout: 'row', name: room.name, icon: room.icon, any_color: true, never_tint: true };
    if (room.activity) {
      const activity = r.state(room.activity);
      const color = BAD.includes(activity) ? 'grey' : new Evaluator({ entity: room.activity }, r).color(s.activity_colors);
      return { ...base, entity: room.activity, label: BAD.includes(activity) ? '?' : escapeHtml(activity), color, tap_action: goRoom(room.page, c.room, more()) };
    }
    const lights = (room.lights || []).filter((light) => r.is(light.entity, 'on'));
    const names = lights.map((light) => light.name || shortName(r.hass, light.entity));
    const running = (list, states, word) => (list || []).filter((id) => states.includes(r.state(id))).map((id) => [`${shortName(r.hass, id) || ''} ${word}`.trim(), 'blue']);
    const going = [
      ...(room.water && r.is(room.water.entity, 'on') ? [['ÚNIK VODY', 'red']] : []),
      ...(openItem(r, room) ? [[openText(openItem(r, room)), 'orange']] : []),
      ...(lights.length ? [[lights.length === 1 ? (names[0] ? `${names[0]} svítí` : 'Svítí světlo') : `Svítí ${plural(lights.length, 'světlo', 'světla', 'světel')}`, 'amber']] : []),
      ...(room.sockets || []).filter((item) => r.is(item.entity, 'on')).map((item) => [`${item.name || 'Odvlhčovač'} zapnutý`, 'blue']),
      ...running(room.fans, ['on'], 'běží'),
      ...(room.players || []).filter((id) => r.is(id, 'playing') || (isTv(r, id) && r.is(id, 'on'))).map((id) => [isTv(r, id) ? 'TV zapnutá' : `${shortName(r.hass, id)} hraje`.trim(), 'blue']),
    ];
    const watched = room.openings || room.lights || room.sockets || room.water || room.fans || room.players;
    return { ...base, label: going.map(([text]) => escapeHtml(text)).join(' · ') || (watched ? 'Nic neběží' : ''), color: going[0]?.[1] || 'grey', tap_action: goRoom(room.page, c.room, { action: 'none' }) };
  },

  /** The whole house in one low tile, put together from the rooms. */
  house_lights: ({ r }) => {
    const on = houseRooms(r.hass).flatMap(([, room]) => room.lights || []).filter((light) => r.is(light.entity, 'on')).length;
    return { ...HOUSE_ROW, name: 'Světla', icon: 'mdi:lamps-outline', label: on ? plural(on, 'rozsvícené', 'rozsvícená', 'rozsvícených') : 'Vše zhasnuto', color: on ? 'amber' : 'grey' };
  },

  house_dehumidifiers: ({ r }) => {
    const on = houseRooms(r.hass).flatMap(([, room]) => room.sockets || []).filter((item) => item.empty_water !== false && r.is(item.entity, 'on')).length;
    return { ...HOUSE_ROW, name: 'Odvlhčovače', icon: 'mdi:water-percent', label: on ? plural(on, 'zapnutý', 'zapnuté', 'zapnutých') : 'Vše vypnuté', color: on ? 'blue' : 'grey' };
  },

  house_media: ({ r }) => {
    const players = houseRooms(r.hass).flatMap(([, room]) => room.players || []);
    const on = players.filter((id) => r.is(id, 'playing') || (isTv(r, id) && r.is(id, 'on'))).map((id) => (isTv(r, id) ? 'TV' : shortName(r.hass, id) || 'přehrávač'));
    return { ...HOUSE_ROW, name: 'TV a hudba', icon: 'mdi:multimedia', color: on.length ? 'blue' : 'grey',
      label: !on.length ? 'Nic nehraje' : on.length > 2 ? `Hraje ${plural(on.length, 'zařízení', 'zařízení', 'zařízení')}` : on[0] === 'TV' && on.length === 1 ? 'TV zapnutá' : `Hraje ${escapeHtml(on.join(' a '))}` };
  },

  /** Lowest and highest temperature and humidity at home; the colour says that some room needs attention. */
  house_temperature: ({ r, s }) => {
    const rooms = houseRooms(r.hass).map(([, room]) => room).filter((room) => room.temperature);
    const values = (name) => rooms.map((room) => r.num(room[name])).filter((value) => !isNaN(value));
    const range = (list, digits) => {
      const [low, high] = [number(Math.min(...list), digits, digits), number(Math.max(...list), digits, digits)];
      return low === high ? low : `${low} – ${high}`;
    };
    const [t, h] = [values('temperature'), values('humidity')];
    const level = Math.max(0, ...rooms.map((room) => Math.abs(parseInt(r.state(room.temperature_status), 10)) || 0));
    const wet = rooms.some((room) => room.humidity && dampness(r, room, { ...s.limits, ...room.limits }).wet);
    const stale = rooms.some((room) => pollution(r, room)?.level >= s.limits.pollution_level);
    return { name: 'Doma', icon: 'mdi:home-thermometer-outline', value: t.length ? `<span style="font-size: .84em; white-space: nowrap">${range(t, 1)}°</span>` : '?', label: h.length ? `Vlhkost ${range(h, 0)} %` : NBSP,
      color: level > 1 ? 'red' : wet || stale ? 'orange' : 'grey' };
  },

  weather: ({ r, s, c }) => {
    const weather = r.get(c.entity);
    const source = c.air_quality || s.sources.outdoor_air;
    const air = r.get(source)?.attributes || {};
    const warn = !!air.color && !['green', 'light-green'].includes(air.color);
    const icons = { partlycloudy: 'weather-partly-cloudy', 'clear-night': 'weather-night', exceptional: 'alert-circle-outline' };
    const { temperature: t, humidity: h } = weather?.attributes || {};
    const level = Number((air.icon_num || '').replace(/[^0-9]/g, ''));
    return {
      name: 'Venku', icon: `mdi:${icons[weather?.state] || `weather-${weather?.state}`}`, value: t == null ? '?' : Math.round(t), unit: '°C',
      side: h == null ? '' : `${Math.round(h)} %`, label: !source ? CONDITION_NAMES[weather?.state] || NBSP : !air.color ? 'Bez údajů' : warn ? 'Znečištěný vzduch' : 'Čistý vzduch',
      color: warn ? 'orange' : 'grey', badge: level ? { number: level, color: air.color } : null,
      icon_color: { sunny: 'amber', partlycloudy: 'amber', 'clear-night': 'indigo', cloudy: 'blue-grey', fog: 'blue-grey' }[weather?.state] || 'blue', plain_icon: true,
    };
  },

  /** Socket with a timer (dehumidifier, laundry drying). */
  timer_switch: ({ r, c, room, limits }) => {
    const item = itemOf('sockets', room, c.entity);
    const d = { ...item, ...c };
    const id = d.entity;
    const device = r.get(id);
    const on = device?.state === 'on';
    const timer = r.get(d.timer);
    // Without a timer of the user the integration turns the socket off, its sensor says when.
    const own = d.timer ? undefined : r.get(item?.end);
    const power = r.get(d.power);
    const old = (state) => Date.now() - new Date(state.last_changed) > limits.idle_seconds * 1000;
    const until = own ? own.state : timer?.state === 'active' ? timer.attributes.finishes_at : null;
    const end = on && until && !isNaN(new Date(until)) ? new Date(until) : null;
    const idle = on && power && Number(power.state) < limits.idle_power && old(device) && old(power);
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
      const last = own?.attributes.naposledy || r.attr(d.automation, 'last_triggered');
      if (last) {
        label = `Naposledy ${dayName(new Date(last))} do ${clock(new Date(last))}`;
      }
    }
    const [hours, minutes, seconds] = own ? [0, own.attributes.minut || 0, 0] : String(timer?.attributes.duration || '0:0:0').split(':').map(Number);
    const run = (m) => (d.timer ? perform('timer.start', d.timer, { duration: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00` }) : perform('domov.turn_on_for', id, { minutes: m }));
    return {
      entity: id, name: item ? item.name || 'Odvlhčovač' : undefined, icon: null, value, label, color: idle ? 'orange' : on ? 'blue' : 'grey', tint: on && !idle, accent: ['orange', 'red', 'blue'],
      bar: end && !idle ? (100 * (end - Date.now())) / ((hours * 3600 + minutes * 60 + seconds) * 1000) : null, refresh: on ? 1 : 0,
      tap_action: { action: 'none' },
      controls: [
        ...(d.timer || own ? d.minutes || [60, 120] : []).map((m) => ({ name: `${m} min`, wide: true, active: !!end && hours * 60 + minutes === m, tap_action: run(m) })),
        { icon: 'mdi:power', active: on, tap_action: perform('switch.toggle', id) },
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

  /** Fan or air purifier: modes and speeds as buttons, quality of the air, dust and filter from the sensors of the same device. */
  fan: ({ r, c }) => {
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
      ...(filter && !isNaN(r.num(filter)) ? [`<div style="${r.num(filter) < 25 ? 'color: var(--orange-color)' : ''}">Filtr ${number(r.num(filter))} %</div>`] : []),
    ];
    return {
      // The corner has room either for the icon or for the numbers.
      icon: facts.length ? null : purifier ? 'mdi:air-purifier' : 'mdi:fan', color: 'grey', corner: facts.join(''),
      value: dead ? (purifier ? 'Nedostupná' : 'Nedostupný') : !on ? (purifier ? 'Vypnutá' : 'Vypnutý') : quality ? `${quality} vzduch` : word,
      buttons: dead ? [] : [
        ...modes.map((mode) => ({ name: escapeHtml(FAN_MODES[mode.toLowerCase()] || mode), active: on && a.preset_mode === mode, tap_action: perform('fan.set_preset_mode', c.entity, { preset_mode: mode }) })),
        ...speeds.map(([name, percentage]) => ({ name, active: nearest?.[1] === percentage, tap_action: perform('fan.set_percentage', c.entity, { percentage }) })),
        { icon: 'mdi:power', title: on ? 'Vypnout' : 'Zapnout', tap_action: perform('fan.toggle', c.entity) },
      ],
    };
  },

  mower: ({ r, c }) => {
    const state = r.state(c.entity);
    const near = deviceSensors(r.hass, c.entity);
    const battery = r.num(near.find((id) => r.attr(id, 'device_class') === 'battery'));
    const working = ['mowing', 'returning'].includes(state);
    return {
      icon: 'mdi:robot-mower-outline', value: { docked: 'V doku', mowing: 'Seká', paused: 'Pozastavená', returning: 'Vrací se do doku', error: 'Porucha' }[state] || 'Nedostupná',
      label: isNaN(battery) ? NBSP : `Baterie ${number(battery)} %`, bar: isNaN(battery) ? null : battery, color: state === 'error' ? 'red' : state === 'paused' ? 'orange' : working ? 'blue' : 'grey', tint: working, accent: ['orange', 'red', 'blue'],
    };
  },

  /** Thermostat: what is measured, what is set and buttons to change it. The flame means that it heats right now. */
  thermostat: ({ r, c }) => {
    const device = r.get(c.entity);
    const { current_temperature: now, temperature: wanted, hvac_action: action, target_temp_step: step = 0.5, min_temp: min = 5, max_temp: max = 35 } = device?.attributes || {};
    const heating = action === 'heating';
    const known = !BAD.includes(device?.state);
    const move = (delta) => perform('climate.set_temperature', c.entity, { temperature: Math.min(max, Math.max(min, wanted + delta)) });
    return {
      icon: heating ? 'mdi:fire' : 'mdi:thermostat', value: now == null ? '?' : number(now, 1, 1), unit: now == null ? '' : '°C', color: 'grey', icon_color: heating ? 'orange' : undefined,
      label: !known ? 'Nedostupný' : device.state === 'off' ? 'Vypnutý' : wanted == null ? NBSP : `${heating ? 'Topí na' : 'Nastaveno'} ${number(wanted, 1, 1)} °C`,
      controls: known && wanted != null ? [{ icon: 'mdi:minus', tap_action: move(-step) }, { icon: 'mdi:plus', tap_action: move(step) }] : [],
    };
  },

  /** On/off switch of a house mode, label explains what it does. */
  mode: ({ r, c }) => {
    const on = r.is(c.entity, 'on');
    return { value: on ? 'Zapnuto' : 'Vypnuto', round_icon: true, active: on, tap_action: { action: 'toggle' } };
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
      place: (PLACES[r.state(p.place || p.entity)] || r.state(p.place || p.entity) || '?').replace(new RegExp(c.shorten || '^$'), '$1') || '?' })),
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
    return { layout: 'photo', image: `/api/frigate/notifications/${visit.id}/snapshot.jpg?bbox=0`,
      label: `${upperFirst(dayName(from))} ${clock(from)}${clock(from) === clock(to) ? '' : ` – ${clock(to)}`}` };
  },

  /** General tile with columns, e.g. ink in a printer. */
  levels: ({ r, c }) => ({
    plain_icon: true, layout: 'levels',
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
    const unnamed = !!info.ip && (r.state(network.unnamed) || '').includes(`(${info.ip})`);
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
    const area = r.hass.areas?.[entry?.area_id || device?.area_id]?.name;
    const [place, name] = s.offline_names?.[c.entity] || (parts.length > 1 ? [parts[0], parts.slice(1).join(' ')] : [area || 'Zařízení', full]);
    const icons = { light: 'lightbulb-off-outline', fan: 'fan-off', switch: 'power-plug-off-outline', media_player: 'speaker-off', camera: 'cctv-off', sensor: 'battery-unknown' };
    // "Dětský pokoj Modrý" in the area "Modrý" is only "Modrý".
    const short = area && place.endsWith(area) ? area : place;
    return { layout: 'offline', name: escapeHtml(short), value: escapeHtml(name.replace(/ baterie$/i, '')),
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
  activity: { view: 'room', needs: 'name', label: 'Co se v pokoji děje' }, climate: { view: 'climate', needs: 'temperature', label: 'Teplota a vlhkost' },
  temperature: { view: 'temperature', needs: 'temperature', label: 'Teplota' }, humidity: { view: 'humidity', needs: 'humidity', label: 'Vlhkost' },
  opening: { view: 'opening', needs: 'openings', label: 'Okno nebo dveře' }, dehumidifier: { view: 'timer_switch', needs: 'sockets', label: 'Odvlhčovač s časovačem' },
  air_quality: { view: 'air', needs: 'pollution', label: 'Kvalita vzduchu' },
};
const HOUSE_SHOWS = {
  temperature: { view: 'house_temperature', label: 'Teplota a vlhkost doma' }, lights: { view: 'house_lights', label: 'Kolik světel svítí' }, media: { view: 'house_media', label: 'Co hraje' },
  dehumidifiers: { view: 'house_dehumidifiers', label: 'Kolik odvlhčovačů běží' },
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
  house: (c) => oneOf(c.show ?? 'temperature', HOUSE_SHOWS).view,
  device: (c) => {
    const [domain] = (c.entity || '').split('.');
    if (c.show !== undefined) {
      return oneOf(c.show, { offline: 'offline' });
    }
    return c.timer || itemOf('sockets', null, c.entity) ? 'timer_switch' : c.phase || c.end || c.program ? 'appliance' : { light: 'light', switch: 'light', input_boolean: 'mode', weather: 'weather', binary_sensor: 'contact', fan: 'fan', lawn_mower: 'mower', climate: 'thermostat' }[domain] || 'tile';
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

const SIZES = { room: [6, 1], house_lights: [6, 1], house_media: [6, 1], house_dehumidifiers: [6, 1], fan: [12, 2], mower: [12, 2], thermostat: [12, 2], mode: [12, 2], timer_switch: [12, 2], appliance: [12, 2], media: [12, 3], volume: [12, 2], levels: [12, 3], button: [12, 1], air: [12, 2], link: [12, 2], visit: [6, 'auto'], network_device: [6, 'auto'], offline: [6, 'auto'] };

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
  ha-card.offline { height: 88px; padding: 6px 0; }
  ha-card.offline .value { font-size: 22px; line-height: 1.1; }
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
    if (config.kind && !KINDS[modernize(config).kind]) {
      throw new Error(`Neznámý druh dlaždice "${config.kind}". Možnosti: ${Object.keys(KINDS).join(', ')}`);
    }
    const { card } = this.constructor;
    // Tiles written for versions 0.1 and 0.2 stay as they are.
    this.checked = config.kind ? null : new Check(card, config);
    this.config = card.kind === 'tile' ? modernize(config) : { ...config, kind: card.kind };
    this.view = KINDS[this.config.kind || 'tile'](this.config);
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

  /** Puts together the kind, the room from domov.yaml and the configuration of this tile. */
  build() {
    const c = this.config;
    const s = store.data;
    const r = this.reader;
    const room = c.room ? findRoom(r.hass, c.room) : undefined;
    const notice = (name, label, color = 'red') => ({ buttons: [], controls: [], accent: s.tiles.warning_colors, tap_action: { action: 'none' }, evaluator: new Evaluator(c, r, this), name: escapeHtml(name), color,
      ...(this.size().rows === 1 ? { layout: 'row', label } : label ? { value: '?', label } : {}) });
    if (c.room && !room) {
      // Until the settings arrive for the first time the tile stays empty instead of showing an error.
      return store.loaded ? notice(this.title || c.room, `Pokoj „${escapeHtml(c.room)}“ není v domov.yaml ani v oblastech HA`) : notice('', '', 'grey');
    }
    const lacks = c.kind === 'room' && room && !room[ROOM_SHOWS[roomShow(c)].needs] && ROOM_SHOWS[roomShow(c)];
    if (lacks) {
      return notice(this.title || room.name, `${lacks.label}: pokoj to nemá. Přidáš to v Nastavení → Zařízení a služby → Domov.`);
    }
    const needed = this.checked?.needed();
    if (needed) {
      return notice(this.title || this.constructor.card.name, needed);
    }
    const limits = { ...s.limits, ...room?.limits };
    const base = VIEWS[this.view]({ c: c.place === undefined ? c : { ...c, place: new Evaluator(c, r, this).text(c.place) }, s, r, room, limits, key: c.room });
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
      if (c[key] !== undefined && !(key === 'name' && base.own_name)) {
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
    if (!this.editing || !this.checked || !hass.states) {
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
  for (const key of Object.keys(roomNames())) {
    const room = findRoom(store.hass, key);
    const show = { temperature: [room.temperature], humidity: [room.humidity], opening: (room.openings || []).map((item) => item.entity), dehumidifier: (room.sockets || []).map((item) => item.entity), air_quality: [room.pollution], activity: [room.activity] };
    const found = Object.keys(show).find((item) => show[item].includes(id));
    if (found) {
      return { room: key, show: found, ...(show[found].length > 1 ? { entity: id } : {}) };
    }
  }
  return null;
};

const CARDS = {
  'domov-room': {
    kind: 'room', name: 'Pokoj', description: 'Co se v pokoji děje, teplota, vlhkost, okno nebo odvlhčovač. Pokoj je z domov.yaml, nebo oblast v HA.', fields: ['room', 'show', 'entity'],
    form: () => [select('room', roomNames()),
      select('show', Object.fromEntries(Object.entries(ROOM_SHOWS).map(([key, show]) => [key, show.label]))), NAMING, TAP],
    stub: (hass) => {
      const rooms = Object.keys(roomNames(hass));
      const measured = rooms.find((key) => findRoom(hass, key).temperature);
      return { room: measured || rooms[0], show: measured ? 'climate' : 'activity' };
    },
    suggest: (hass, id) => {
      const found = roomOf(id);
      return found && [found, ...(['temperature', 'humidity'].includes(found.show) ? [{ ...found, show: 'climate' }] : [])].map((config) => ({ label: ROOM_SHOWS[config.show].label, config }));
    },
  },
  'domov-house': {
    kind: 'house', name: 'Celý dům', description: 'Teplota doma, kolik světel svítí, co hraje nebo kolik odvlhčovačů běží. Složí se ze všech pokojů.', fields: ['show'],
    form: () => [select('show', Object.fromEntries(Object.entries(HOUSE_SHOWS).map(([key, show]) => [key, show.label]))), NAMING, TAP],
    stub: () => ({ show: 'temperature' }),
  },
  'domov-device': {
    kind: 'device', name: 'Zařízení', description: 'Světlo, zásuvka, okno, únik vody, ventilátor, čistička, termostat, sekačka, režim domu nebo počasí. Pozná se podle entity.',
    fields: ['entity', 'show', 'place', 'slider', 'timer', 'power', 'connected', 'automation', 'minutes', 'empty_water', 'memory', 'door', 'type_of', 'phase', 'end', 'program', 'last', 'air_quality', 'value', 'unit', 'bar', 'tint', 'accent'],
    form: () => [entity('entity', ['light', 'switch', 'binary_sensor', 'fan', 'climate', 'lawn_mower', 'input_boolean', 'weather', 'sensor']), NAMING, text('place'), TAP,
      more_settings('Zásuvka s časovačem', entity('timer', 'timer'), entity('power', 'sensor'), entity('automation', 'automation')),
      more_settings('Sušička, pračka nebo myčka', entity('phase'), entity('end'), entity('program'), entity('last'))],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('light.')) || all.find((id) => id.startsWith('switch.')) }),
    suggest: (hass, id) => {
      const known = ['light', 'switch', 'weather', 'input_boolean', 'fan', 'climate', 'lawn_mower'].includes(domainOf(id)) || (domainOf(id) === 'binary_sensor' && ['moisture', 'door', 'window', 'opening'].includes(hass.states[id]?.attributes.device_class));
      return known && !roomOf(id) ? [{ config: { entity: id } }] : null;
    },
  },
  'domov-button': {
    kind: 'button', name: 'Tlačítko', description: 'Spustí skript nebo akci, umí se zeptat a jde zamknout.', fields: ['entity', 'confirm', 'lock', 'restricted', 'restricted_message', 'side', 'accent', 'tint'],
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
  'domov-network': {
    kind: 'network', name: 'Síť', description: 'Zařízení v síti (device_tracker), Wi-Fi bod nebo jeho připojení.', fields: ['entity', 'show', 'clients', 'link', 'key', 'optional'],
    form: () => [entity('entity'), select('show', { device: 'Zařízení v síti', point: 'Wi-Fi bod', link: 'Přes co je bod připojený' }), { ...NAMING, ...only('show', 'point', 'link') },
      { ...entity('clients', 'sensor'), ...only('show', 'point') }, flag('optional', only('show', 'point')), { ...entity('link', 'sensor'), ...only('show', 'point') }, { ...text('key'), ...only('show', 'point', 'link') }, TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.endsWith('_uzel')) || all.find((id) => id.startsWith('device_tracker.')), show: 'device' }),
    suggest: (hass, id) => (NETWORK_ENTITY.test(id) ? [{ config: { entity: id, show: 'device' } }] : null),
  },
  'domov-people': {
    kind: 'person', name: 'Kdo je doma', description: 'Fotky lidí a kde právě jsou.', fields: ['people', 'shorten'],
    form: () => [{ name: 'people', selector: { object: {} } }],
    stub: (hass) => ({ people: Object.keys(hass.states).filter((id) => id.startsWith('person.')).slice(0, 2).map((id) => ({ entity: id, name: hass.states[id].attributes.friendly_name, place: id })) }),
  },
  'domov-camera': {
    kind: 'visit', name: 'Snímek z kamery', description: 'Poslední snímek kamery nebo obrázek. Umí i návštěvy z Frigate.', fields: ['entity', 'source', 'index'],
    form: () => [entity('entity', ['image', 'camera']), ...(store.data.sources.camera_visits ? [{ name: 'index', selector: { number: { min: 0, max: 100, step: 1, mode: 'box' } } }] : []), TAP],
    stub: (hass, all) => ({ entity: all.find((id) => id.startsWith('image.')) || all.find((id) => id.startsWith('camera.')), index: 0 }),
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
  automation: 'Automatizace, která zapíná', phase: 'Fáze cyklu', end: 'Konec', program: 'Program', last: 'Naposledy skončila', clients: 'Počet zařízení', optional: 'Smí být vypnutý', link: 'Senzor s propojením bodů',
  key: 'Klíč bodu v senzoru', people: 'Lidé', index: 'Kolikátá návštěva',
};
const HELP = {
  room: 'Pokoje z domov.yaml a pak oblasti z HA.', value: 'Třeba {} pro stav, {sensor.x|1} pro číslo na jedno desetinné místo.', label: 'Stejný zápis jako u hodnoty.', color: 'Název barvy, nebo pravidla. První, které platí, vyhraje.',
  bar: 'Entita s procenty, nebo {entity, max}.', confirm: 'Text otázky. Prázdné = neptat se.', people: 'Seznam: entity, name, place.',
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
  slider: ['light'], timer: ['timer_switch'], power: ['timer_switch'], connected: ['timer_switch'], minutes: ['timer_switch'], empty_water: ['timer_switch'], automation: ['timer_switch', 'contact'],
  memory: ['contact'], door: ['contact'], type_of: ['contact'], phase: ['appliance'], end: ['appliance'], program: ['appliance'], last: ['appliance'], air_quality: ['weather'],
  volume: ['media'], min: ['volume'], max: ['volume'], step: ['volume'], place: ['light', 'media', 'volume'], clients: ['wifi_point'], optional: ['wifi_point'], link: ['wifi_point'], key: ['wifi_point', 'link'],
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
        this.fail('', `nastavení „${key}“ sem nepatří. Tahle karta zná: ${own.join(', ')}.`);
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
    if (kind === 'device' && c.entity && c.show === undefined) {
      if (c.timer && domain !== 'switch') {
        this.fail(LABELS.timer, `patří jen k zásuvce (switch.…), tady je ${c.entity}`);
      }
      if (!c.timer && (c.phase || c.end || c.program) && !['sensor', 'binary_sensor', 'switch'].includes(domain)) {
        this.fail('Program', `nastavení sušičky, pračky nebo myčky potřebuje senzor se stavem spotřebiče, tady je ${c.entity}`);
      }
    }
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
    if (kind === 'network' && c.entity) {
      const view = KINDS.network(c);
      if (view === 'network_device' && !NETWORK_ENTITY.test(c.entity)) {
        this.fail(LABELS.entity, `zařízení v síti je device_tracker.… nebo sensor.…_uzel, tady je ${c.entity}`);
      }
      if ((view === 'link' || c.link) && !c.key) {
        this.fail(LABELS.key, 'chybí, podle něj se bod najde v senzoru');
      }
    }
    if (kind === 'tile' && c.levels && c.value) {
      this.notes.push('„value“ se vedle „levels“ neukáže');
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
      case 'room': return c.room ? '' : 'Vyber pokoj';
      case 'house': return '';
      case 'person': return c.people?.length ? '' : 'Přidej lidi';
      case 'button': return c.entity || c.tap_action ? '' : 'Vyber entitu nebo akci';
      case 'visit': return c.entity || c.source || store.data.sources.camera_visits ? '' : 'Vyber entitu';
      case 'tile': return ['entity', 'name', 'value', 'levels'].some((key) => c[key] !== undefined) ? '' : 'Vyber entitu';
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
const numberField = (...range) => (check, value, where) => check.number(value, where, ...range);
const optionField = (...options) => (check, value, where) => check.known(value, options, where);
const yesNoField = (check, value, where) => check.yesNo(value, where);
const buttonsField = (check, value, where) => check.list(value, where).forEach((item, i) => check.button(item, `${where}, ${i + 1}. tlačítko`));
const wordField = (check, value, where) => (typeof value === 'string' ? undefined : check.fail(where, `čekám text, ne „${value}“`));

/** What each setting may contain. */
const FIELDS = {
  name: contentField, label: contentField, warning: contentField, value: contentField, unit: contentField, side: contentField, place: contentField,
  icon: (check, value, where) => check.icon(value, where), color: (check, value, where) => check.color(value, where), icon_color: (check, value, where) => check.color(value, where),
  tap_action: (check, value, where) => check.action(value, where), icon_tap_action: (check, value, where) => check.action(value, where),
  refresh: numberField(1, 3600), columns: numberField(1, 48, true), rows: (check, value, where) => value === 'auto' || check.number(value, where, 1, 30, true),
  entity: (check, value, where) => check.entity(value, where, ...(check.card.kind === 'visit' ? ['image', 'camera'] : [])),
  room: wordField, key: wordField, confirm: wordField, restricted_message: wordField,
  // Rooms arrive later than cards, so only what can be shown is checked here.
  show: (check, value, where) => {
    const options = { room: Object.keys(ROOM_SHOWS), house: Object.keys(HOUSE_SHOWS), device: ['offline'], media: ['player', 'volume'], network: ['device', 'point', 'link'] }[check.card.kind];
    [].concat(value).forEach((item) => check.known(item, options, where));
    KINDS[check.card.kind](check.config);
  },
  strip: optionField('always', 'warning', 'none', 'filled'), type_of: optionField('door', 'window'), restricted: optionField(true, false, 'admin'),
  slider: yesNoField, empty_water: yesNoField, door: yesNoField, optional: yesNoField, lock: yesNoField, volume: yesNoField,
  timer: entityField('timer'), power: entityField('sensor'), connected: entityField('binary_sensor'), automation: entityField('automation'), phase: entityField('sensor', 'select'),
  end: entityField('sensor', 'input_datetime'), program: entityField('sensor', 'select', 'input_select'), last: entityField('sensor', 'input_datetime'), air_quality: entityField('sensor'),
  clients: entityField('sensor'), link: entityField('sensor'), source: entityField('sensor'),
  minutes: (check, value, where) => check.list(value, where).forEach((item) => check.number(item, where, 1, 1440, true)),
  memory: (check, value, where) => {
    if (!/^[a-z0-9_]+$/.test(value)) {
      check.fail(where, 'čekám začátek názvu pomocníků, třeba loznice_okno');
    }
    ['otevreno', 'zavreno'].forEach((end) => check.entities.add(`input_datetime.${value}_${end}`));
  },
  min: numberField(-1e6, 1e6), max: numberField(-1e6, 1e6), step: numberField(0.01, 1e6), index: numberField(0, 100, true),
  accent: (check, value, where) => check.list(value, where).forEach((item) => check.known(item, COLORS, where)),
  tint: (check, value, where) => check.test(value, where),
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
  corner: (check, value, where) => {
    if (!Array.isArray(value)) {
      check.content(value, where);
      return;
    }
    check.list(value, where).forEach((line) => {
      check.keys(line, ['text', 'color'], where);
      check.content(line.text ?? check.fail(where, 'chybí „text“'), where);
      line.color === undefined || check.color(line.color, `${where}, color`);
    });
  },
  levels: (check, value, where) => check.list(value, where).forEach((level) => {
    check.keys(level, ['entity', 'name', 'color'], where);
    check.entity(level.entity, where);
    if (isEmpty(level.name) || typeof level.color !== 'string') {
      check.fail(where, 'každý sloupec potřebuje entity, name a color');
    }
  }),
  buttons: buttonsField, controls: buttonsField,
  volume_row: (check, value, where) => {
    check.keys(value, ['entity', 'min', 'max', 'buttons'], where);
    check.entity(value.entity, where, 'input_number');
    value.buttons === undefined || buttonsField(check, value.buttons, where);
  },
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
const graph = (title, name, sensor, color, [min, max], digits) => (!customElements.get('apexcharts-card') ? {
  type: 'history-graph', title, hours_to_show: 24, entities: [{ entity: sensor, name }], grid_options: { columns: 12, rows: 'auto' },
} : {
  type: 'custom:apexcharts-card', graph_span: '24h', chart_type: 'line', header: { show: true, title, show_states: false }, yaxis: [{ min: `~${min}`, max: `~${max}`, decimals: digits }],
  series: [{ entity: sensor, name, color, stroke_width: 3, curve: 'smooth' }],
  apex_config: { chart: { height: 165 }, legend: { show: false }, xaxis: { labels: { format: 'HH:mm' } }, yaxis: { tickAmount: 4, forceNiceScale: false, decimalsInFloat: digits, labels: { show: true } } },
  grid_options: { columns: 12, rows: 'auto' },
});

/** Name of the device that an entity belongs to. */
const deviceName = (hass, id) => {
  const device = hass?.devices?.[hass.entities?.[id]?.device_id];
  return device?.name_by_user || device?.name || hass?.states[id]?.attributes.friendly_name || id;
};
/** A Wi-Fi point that is off most of the time. */
const SPARE = /z[aá]lo[zž]n[ií]|spare|backup/i;

/** A thermostat shows its temperature itself, the same number next to it would say nothing new. */
const measured = (room) => room.temperature && (room.humidity || !room.thermostats?.length);

/** Low batteries and devices that do not respond. The cards are always there and Home Assistant shows them only when something is wrong. */
const troubles = (hass, room, place) => {
  const watched = [room.temperature, room.water?.entity, ...[...(room.openings || []), ...(room.sockets || [])].map((item) => item.entity), ...(room.thermostats || [])].filter(Boolean);
  const name = (entity) => [place, deviceName(hass, entity).split(/ [-–] /).pop()].filter(Boolean).join(' – ');
  return [
    ...(room.batteries || []).map((entity) => ({ type: 'custom:domov-tile', entity, name: name(entity), icon: 'mdi:battery-alert', value: '{|0} %', label: 'Vyměň baterii', color: 'orange',
      visibility: [{ condition: 'numeric_state', entity, below: LOW_BATTERY }] })),
    ...watched.map((entity) => ({ type: 'custom:domov-device', show: 'offline', entity, visibility: [{ condition: 'state', entity, state: 'unavailable' }] })),
  ];
};
const LOW_BATTERY = 15;

const basePath = () => `/${window.location.pathname.split('/')[1]}`;

const PAGES = {
  /**
   * The same order in every room: what is wrong, sensors, lights, dehumidifier, fans, camera, Wi-Fi. What the room does not have is left out.
   * Then everything listed under "sections" of the room; an entity that is there is not shown twice.
   */
  room: (key, room, hass, base) => {
    const card = (show, extra) => ({ type: 'custom:domov-room', room: key, show, ...extra });
    // With more windows or sockets each card says which one it shows.
    const cards = (show, items, extra) => (items || []).map((item) => card(show, { ...(items.length > 1 ? { entity: item.entity, name: item.name || shortName(hass, item.entity) } : {}), ...extra }));
    const custom = JSON.stringify(room.sections || []);
    const free = (entity) => !custom.includes(`"${entity}"`);
    const device = (entity) => ({ type: 'custom:domov-device', entity, ...(shortName(hass, entity) ? { name: shortName(hass, entity) } : {}) });
    const devices = (list) => (list || []).filter(free).map(device);
    const sensors = [
      ...troubles(hass, room),
      ...(measured(room) ? [card('climate', { name: 'Teplota a vlhkost', icon: 'mdi:thermometer', tap_action: go(`${base}/klima-${key}`) })] : []),
      ...cards('opening', room.openings),
      ...(room.pollution ? [card('air_quality')] : []),
      ...(room.water && free(room.water.entity) ? [{ type: 'custom:domov-device', ...room.water }] : []),
      ...devices(room.thermostats),
    ];
    const lights = (room.lights || []).filter((light) => free(light.entity)).map((light) => ({ ...device(light.entity), ...light }));
    const cameras = (room.cameras || []).filter(free).map((entity) => ({ type: 'picture-entity', entity, camera_view: 'auto', show_name: false, show_state: false, grid_options: { columns: 12, rows: 'auto' } }));
    const clientsPage = store.data.network.pages?.[room.name] || store.data.network.pages?.default;
    const wifi = (room.wifi || []).filter((point) => free(point.entity)).map((point) => ({ type: 'custom:domov-network', show: 'point', name: 'Wi-Fi bod', ...point, ...(clientsPage ? { tap_action: go(clientsPage) } : {}), ...(SPARE.test(deviceName(hass, point.entity)) ? { optional: true } : {}) }));
    // Hidden warnings alone do not need a heading.
    const some = sensors.some((each) => !each.visibility);
    return {
      max_columns: 3,
      sections: [
        ...(sensors.length ? [[...(some ? [heading('Senzory')] : []), ...sensors]] : []),
        ...(lights.length ? [[heading('Světla'), ...lights]] : []),
        ...cards('dehumidifier', room.sockets).map((each) => [each]),
        ...devices(room.fans).map((each) => [each]),
        ...(cameras.length ? [[heading('Kamera'), ...cameras]] : []),
        ...(wifi.length ? [[heading('Wi-Fi'), ...wifi]] : []),
      ].map((list) => ({ type: 'grid', cards: list })).concat((room.sections || []).map(({ title, cards: own, ...rest }) => ({ type: 'grid', ...rest, cards: [...(title ? [heading(title)] : []), ...own] }))),
    };
  },

  /** Temperature and humidity with graphs. */
  climate: (key, room) => ({
    max_columns: 1,
    sections: [{ type: 'grid', cards: [
      ...['temperature', 'humidity', 'air_quality'].filter((show) => room[ROOM_SHOWS[show].needs]).map((show) => ({ type: 'custom:domov-room', room: key, show })),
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
    await store.ready(hass);
    const room = findRoom(hass, config.room);
    RoomPage.built.set(JSON.stringify(config), JSON.stringify(room));
    if (!room) {
      throw new Error(config.room ? `Pokoj „${config.room}“ není v domov.yaml ani v oblastech HA. Na výběr: ${Object.keys(roomNames(hass)).join(', ')}.` : 'Vyber pokoj.');
    }
    return { type: 'sections', cards: [], ...oneOf(config.page ?? 'room', PAGES)(config.room, room, hass, basePath()) };
  }

  /** A change of domov.yaml rebuilds the open page. */
  static shouldRegenerate(config) {
    const key = JSON.stringify(config);
    return RoomPage.built.has(key) && RoomPage.built.get(key) !== JSON.stringify(findRoom(store.hass, config.room));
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
    await store.ready(hass);
    const rooms = Object.keys(roomNames(hass));
    return { type: 'custom:domov-room', room: rooms.find((key) => findRoom(hass, key).temperature) || rooms[0] };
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
      this.form.computeLabel = (field) => ({ room: 'Pokoj', page: 'Co ukázat', show: 'Co ukázat' }[field.name]);
      this.form.addEventListener('value-changed', (event) => {
        event.stopPropagation();
        this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: { ...this.config, ...event.detail.value } }, bubbles: true, composed: true }));
      });
      this.append(this.form);
    }
    this.form.hass = this.currentHass;
    if (this.config.type === 'custom:domov-house') {
      this.form.data = { show: 'rooms', ...this.config };
      this.form.schema = [select('show', { summary: 'Souhrn', rooms: 'Místnosti', climate: 'Klima', lights: 'Světla', dehumidifiers: 'Odvlhčovače', media: 'Televize a hudba' })];
      return;
    }
    this.form.data = { page: 'room', ...this.config };
    this.form.schema = [CARDS['domov-room'].form()[0], select('page', { room: 'Všechno, co v pokoji je', climate: 'Teplota a vlhkost s grafy' })];
  }
}

/** With any of these a room has its own page, the same list is in rooms.py. */
const WORTH_PAGE = ['temperature', 'openings', 'sockets', 'lights', 'sections', 'fans', 'thermostats', 'cameras'];

const outside = (hass) => {
  const weather = store.data.sources.weather || Object.keys(hass.states).find((id) => id.startsWith('weather.'));
  return weather ? [{ type: 'custom:domov-device', entity: weather }] : [];
};

const HOUSE_SECTIONS = {
  /** People, warnings of the whole house and what is on. */
  summary: ({ hass, rooms, base }) => {
    const people = Object.keys(hass.states).filter((id) => id.startsWith('person.') && hass.states[id].attributes.device_trackers?.length)
      .slice(0, 4).map((id) => ({ entity: id, name: hass.states[id].attributes.friendly_name }));
    const any = (name) => rooms.some(([, room]) => room[name]?.length || room[name]?.entity);
    const house = (show, path) => ({ type: 'custom:domov-house', show, tap_action: go(`${base}/${path}`) });
    return [
      heading('Souhrn'),
      ...rooms.flatMap(([key, room]) => [
        ...(room.water ? [{ type: 'custom:domov-device', ...room.water, name: `${room.name} – únik vody`, grid_options: { columns: 12, rows: 2 }, visibility: [{ condition: 'state', entity: room.water.entity, state: 'on' }] }] : []),
        ...(room.openings || []).map(({ entity }) => ({ type: 'custom:domov-room', room: key, show: 'opening', ...(room.openings.length > 1 ? { entity } : {}), name: room.name, tap_action: go(`${base}/${key}`), visibility: [{ condition: 'state', entity, state: 'on' }] })),
        ...troubles(hass, room, room.name),
      ]),
      ...(people.length ? [{ type: 'custom:domov-people', people }] : []),
      ...(any('lights') ? [house('lights', 'svetla')] : []), ...(any('players') ? [house('media', 'media')] : []),
      ...(rooms.some(([, room]) => room.temperature) ? [house('temperature', 'klima')] : []),
      ...outside(hass),
      ...(any('sockets') ? [house('dehumidifiers', 'odvlhcovace')] : []),
    ];
  },

  rooms: ({ rooms, base }) => [heading('Místnosti'), ...rooms.map(([key]) => ({ type: 'custom:domov-room', room: key, tap_action: go(`${base}/${key}`) }))],

  climate: ({ hass, rooms, base }) => [
    ...rooms.flatMap(([, room]) => (room.thermostats || []).map((entity) => ({ type: 'custom:domov-device', entity, name: `Termostat – ${room.name}` }))),
    ...rooms.filter(([, room]) => measured(room)).map(([key]) => ({ type: 'custom:domov-room', room: key, show: 'climate', tap_action: go(`${base}/klima-${key}`) })),
    ...outside(hass),
  ],

  lights: ({ hass, rooms }) => rooms.flatMap(([, room]) => (room.lights || []).map((light) => ({ type: 'custom:domov-device', name: shortName(hass, light.entity) || room.name, place: room.name, ...light }))),

  /** Only those with a water tank, a socket with "empty_water: false" (a laundry dryer) is on the page of its room. */
  dehumidifiers: ({ rooms }) => rooms.flatMap(([key, room]) => (room.sockets || []).filter((item) => item.empty_water !== false)
    .map(({ entity }) => ({ type: 'custom:domov-room', room: key, show: 'dehumidifier', ...(room.sockets.length > 1 ? { entity } : {}), name: room.name }))),

  /** A television says what it is switched to and has a volume. Other players have all buttons when they play and are only a tile otherwise. */
  media: ({ hass, rooms }) => rooms.flatMap(([, room]) => (room.players || []).flatMap((entity) => {
    const name = shortName(hass, entity) || room.name;
    const size = { grid_options: { columns: 12, rows: 2 } };
    if (hass.states[entity].attributes.device_class === 'tv') {
      const off = ['off', 'standby', 'unavailable', 'unknown'];
      return [
        { type: 'custom:domov-tile', entity, name, icon: 'mdi:television', value: [{ state: 'unavailable', text: 'Nedostupná' }, { state: off, text: 'Vypnutá' }, { entity: '.source', known: true, text: '{.source}' }, 'Zapnutá'],
          label: [{ entity: '.media_title', known: true, text: '{.media_title}' }, room.name], color: [{ state: off, color: 'grey' }, 'blue'], accent: ['blue'], tint: { not: off },
          controls: [{ icon: 'mdi:power', active: { not: off }, tap_action: perform('media_player.toggle', entity) }], ...size },
        { type: 'custom:domov-media', entity, show: 'volume', place: name, visibility: [{ condition: 'state', entity, state_not: off }] },
      ];
    }
    const active = ['playing', 'paused', 'buffering'];
    return [
      { type: 'custom:domov-media', entity, place: name, volume: true, visibility: [{ condition: 'state', entity, state: active }] },
      { type: 'custom:domov-tile', entity, name, icon: 'mdi:speaker', value: { off: 'Vypnuto', standby: 'Vypnuto', unavailable: 'Nedostupné', default: 'Nic nehraje' }, label: room.name, color: 'grey', ...size,
        visibility: [{ condition: 'state', entity, state_not: active }] },
    ];
  })),
};

/**
 * Automatic section with something from all rooms. A new room or device appears by itself, own cards belong to the section next to it:
 *
 *   strategy: { type: custom:domov-house, show: rooms, hide: [garaz] }
 */
class HouseSection extends HTMLElement {
  static built = new Map();

  static last = new Map();

  static rooms(config, hass) {
    return houseRooms(hass).filter(([key, room]) => ![].concat(config.hide || []).includes(key) && WORTH_PAGE.some((name) => (Array.isArray(room[name]) ? room[name].length : room[name])));
  }

  static async generate(config, hass) {
    await store.ready(hass);
    const make = oneOf(config.show ?? 'rooms', HOUSE_SECTIONS);
    const rooms = HouseSection.rooms(config, hass);
    HouseSection.built.set(JSON.stringify(config), HouseSection.fingerprint(config, hass));
    return { type: 'grid', cards: make({ hass, rooms, base: basePath() }) };
  }

  /** Home Assistant asks after every change of a state, so it is counted again only when something about the rooms could change. */
  static fingerprint(config, hass) {
    const inputs = [JSON.stringify(config), hass?.entities, hass?.devices, hass?.areas, store.data, Object.keys(hass?.states || {}).length];
    const last = HouseSection.last.get(inputs[0]);
    if (last && inputs.every((input, i) => input === last.inputs[i])) {
      return last.value;
    }
    const value = JSON.stringify(HouseSection.rooms(config, hass));
    HouseSection.last.set(inputs[0], { inputs, value });
    return value;
  }

  static shouldRegenerate(config) {
    const key = JSON.stringify(config);
    return HouseSection.built.has(key) && !!store.hass && HouseSection.built.get(key) !== HouseSection.fingerprint(config, store.hass);
  }

  static getStubConfig() {
    return { type: 'custom:domov-house', show: 'rooms' };
  }

  static getConfigElement() {
    return document.createElement('domov-section-editor');
  }
}

Object.entries(CARDS).forEach(([type, card]) => register(type, card));
if (!customElements.get('ll-strategy-section-domov-room')) {
  customElements.define('domov-section-editor', SectionEditor);
  customElements.define('ll-strategy-section-domov-room', RoomSection);
  (window.customStrategies ??= []).push({
    type: 'domov-room', strategyType: 'section', name: 'Domov – Pokoj', description: 'Senzory, světla a odvlhčovač pokoje z domov.yaml nebo z oblasti v HA. Jde převést na běžnou sekci.',
    documentationURL: 'https://github.com/Ma1984/ha-home#nový-pokoj',
  });
}
if (!customElements.get('ll-strategy-section-domov-house')) {
  customElements.define('ll-strategy-section-domov-house', HouseSection);
  (window.customStrategies ??= []).push({
    type: 'domov-house', strategyType: 'section', name: 'Domov – Celý dům', description: 'Souhrn, místnosti, klima, světla, odvlhčovače nebo přehrávače ze všech oblastí. Nový pokoj nebo zařízení přibude samo.',
    documentationURL: 'https://github.com/Ma1984/ha-home#automatické-stránky',
  });
}
if (!customElements.get('ll-strategy-view-domov-room')) {
  customElements.define('ll-strategy-view-domov-room', RoomPage);
  window.domov = { version: VERSION, cards: Object.keys(CARDS), pages: Object.keys(PAGES), store };
  console.info(`domov ${VERSION}`);
}
