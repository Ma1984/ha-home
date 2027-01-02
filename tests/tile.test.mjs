// The tile runs in a tiny stand-in for the browser: enough to build the model and the HTML of a tile.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import nonsense from './nonsense.mjs';

globalThis.HTMLElement = class {
  attachShadow() { this.shadowRoot = { innerHTML: '', querySelector: () => ({ addEventListener() {} }), querySelectorAll: () => [] }; return this.shadowRoot; }
  get isConnected() { return true; }
  dispatchEvent(event) { (this.events ??= []).push(event); }
};
const elements = {};
globalThis.customElements = { get: (name) => elements[name], define: (name, cls) => { elements[name] = cls; }, whenDefined: () => new Promise(() => {}) };
globalThis.document = { scripts: [] };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.window = globalThis;
globalThis.setInterval = () => 0;
console.info = () => {};
const source = readFileSync(new URL('../custom_components/domov/frontend/domov-tile.js', import.meta.url), 'utf8');
await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const SETTINGS = { sources: { weather: 'weather.home' }, access: { users: ['user1'] }, limits: { humid_above: 70 } };
function tile(config, states, user = { is_admin: true, id: 'admin' }, extra = {}) {
  const all = Object.fromEntries(Object.entries(states).map(([id, s]) => {
    const [state, attributes = {}] = [].concat(s);
    return [id, { entity_id: id, state, attributes, last_changed: new Date().toISOString() }];
  }));
  const el = new elements[config.type?.slice(7) || 'domov-tile']();
  el.setConfig(config);
  el.hass = { states: all, user, entities: {}, devices: {}, areas: {}, ...extra, connection: { subscribeMessage: (send) => { send(SETTINGS); return Promise.resolve(); } } };
  el.refresh();
  return el;
}

test('placeholders, rounding and unknown values', () => {
  const m = tile({ entity: 'sensor.a', value: '{|1} W', label: 'Je {sensor.b.power|0}[ a {sensor.c|0} Kč]' }, { 'sensor.a': '12.345', 'sensor.b': ['x', { power: 7.6 }], 'sensor.c': 'unknown' }).model;
  assert.equal(m.value, '12,3 W');
  assert.equal(m.label, 'Je 8');
  assert.equal(tile({ entity: 'sensor.a', value: '{|0} W' }, { 'sensor.a': 'unavailable' }).model.value, '?');
});

test('states cannot inject HTML', () => {
  assert.equal(tile({ entity: 'sensor.a' }, { 'sensor.a': '<img src=x>' }).model.value, '&lt;img src=x&gt;');
});

test('colour rules: first match wins, default only with a known value', () => {
  const color = [{ above: 90, color: 'red' }, { entity: 'sensor.b', above: 50, color: 'orange' }, 'green'];
  const of = (a, b) => tile({ entity: 'sensor.a', color }, { 'sensor.a': a, 'sensor.b': b }).model.color;
  assert.equal(of('95', '60'), 'red');
  assert.equal(of('50', '60'), 'orange');
  assert.equal(of('50', '10'), 'green');
  assert.equal(of('unknown', '10'), 'grey');
  assert.equal(of('unknown', '60'), 'orange');
});

const CLIMATE = { type: 'custom:domov-climate', temperature: 'sensor.t', humidity: 'sensor.h', opening: 'binary_sensor.window' };
const INSIDE = { 'sensor.t': ['19.84', { device_class: 'temperature' }], 'sensor.h': ['61.2', { device_class: 'humidity' }], 'binary_sensor.window': ['off', { device_class: 'window' }], 'weather.home': ['cloudy', { temperature: 10, humidity: 60 }] };

test('climate of a room from the sensors chosen in the card', () => {
  const of = (more = {}, config = {}) => tile({ ...CLIMATE, ...config }, { ...INSIDE, ...more }).model;
  assert.deepEqual([of().value, of().unit, of().side, of().label, of().color], ['19,8', '°C', '61 %', '&nbsp;', 'grey']);
  assert.deepEqual([of({ 'sensor.h': '75' }).label, of({ 'sensor.h': '75' }).color], ['Vyvětrej: vlhko', 'orange']);
  // Until it drops 3 % below the limit the warning stays, then it ends.
  assert.equal(of({ 'sensor.h': '68' }).label, 'Vyvětrej: vlhko');
  assert.equal(of({ 'sensor.h': '66' }).label, '&nbsp;');
  assert.equal(of({ 'sensor.h': '75', 'weather.home': ['rainy', { temperature: 19, humidity: 99 }] }).label, 'Odvlhči: vlhko');
  assert.equal(of({ 'sensor.h': '66' }, { steam: true }).label, '&nbsp;');
  assert.equal(of({ 'sensor.h': '72' }, { steam: true }).label, '&nbsp;');
  // Mould starts in the coldest corner, in a hard frost already at 61 %.
  assert.equal(of({ 'weather.home': ['snowy', { temperature: -12, humidity: 80 }] }).label, 'Vyvětrej: vlhko');
  assert.equal(of({ 'sensor.h': '60', 'binary_sensor.window': ['on', { device_class: 'door' }] }).label, 'Dveře otevřené');
  assert.equal(of({ 'sensor.t': '17' }, { show: 'temperature' }).label, 'Mírně chladno');
  assert.equal(of({ 'sensor.h': '30' }, { show: 'humidity' }).label, 'Suchý vzduch');
});

test('air is graded from the sensor alone', () => {
  const of = (value, name, show = 'air') => tile({ ...CLIMATE, pollution: 'sensor.air', show }, { ...INSIDE, 'sensor.h': '50', 'sensor.air': [value, { device_class: name, unit_of_measurement: 'x' }] }).model;
  assert.deepEqual([of('4', 'pm25').value, of('4', 'pm25').label], ['Výborná', 'Prach 4 x']);
  assert.equal(of('900', 'carbon_dioxide').label, 'CO₂ 900 x');
  assert.equal(of('700', 'volatile_organic_compounds_parts').label, 'Vyvětrej: VOC 700');
  const grades = ['30', '100', '300', '700', '3000'].map((value) => of(value, 'volatile_organic_compounds_parts'));
  assert.deepEqual(grades.map((m) => [m.badge.number, m.color]), [[1, 'green'], [2, 'green'], [3, 'orange'], [4, 'red'], [5, 'red']]);
  assert.ok(grades.every((m) => m.badge.color === m.color));
  SETTINGS.air = { voc_ppb: [10, 20, 29, 40], colors: ['grey', 'grey', 'orange', 'purple', 'red'] };
  assert.equal(of('30', 'volatile_organic_compounds_parts').color, 'purple');
  assert.equal(of('30', 'volatile_organic_compounds_parts').value, 'Špatná');
  assert.equal(of('900', 'carbon_dioxide').value, 'Dobrá');
  delete SETTINGS.air;
  assert.deepEqual(['100', '300', '700'].map((value) => of(value, 'volatile_organic_compounds_parts', 'all').color), ['grey', 'orange', 'red']);
  assert.deepEqual([of('700', 'volatile_organic_compounds_parts', 'all').label, of('700', 'volatile_organic_compounds_parts', 'all').badge], ['Vyvětrej: VOC', { number: 4, color: 'red' }]);
  assert.equal(of('30', 'pm25', 'all').label, 'Prach ve vzduchu');
});

test('ranges, trends and times come from the history', async () => {
  const at = (minutes) => new Date(Date.now() - minutes * 60000);
  const rows = (values) => values.map((mean, i) => ({ start: at((values.length - i) * 5).getTime(), min: mean - 0.1, max: mean + 0.1, mean }));
  const asked = [];
  const callWS = (message) => {
    asked.push(message.type);
    return Promise.resolve(message.type.startsWith('recorder') ? { 'sensor.t2': rows([20, 20.2, 20.4]), 'sensor.h2': rows([60, 61, 62]) }
      : { 'binary_sensor.w2': [{ s: 'off', lu: at(300) / 1000 }, { s: 'on', lu: at(200) / 1000 }, { s: 'off', lu: at(180) / 1000 }] });
  };
  const states = { ...INSIDE, 'sensor.t2': '20.4', 'sensor.h2': '62', 'binary_sensor.w2': ['off', { device_class: 'window' }] };
  const both = tile({ type: 'custom:domov-climate', temperature: 'sensor.t2', humidity: 'sensor.h2' }, states, undefined, { callWS });
  const window = tile({ type: 'custom:domov-device', entity: 'binary_sensor.w2' }, states, undefined, { callWS });
  await new Promise((resolve) => { setTimeout(resolve, 120); });
  both.refresh(true); window.refresh(true);
  assert.deepEqual(asked, ['recorder/statistics_during_period', 'history/history_during_period']);
  assert.match(both.model.side, /↗/);
  // Just after midnight there may be nothing from today yet.
  assert.match(both.model.label, /^(Dnes (19,9 – )?20,\d( – 20,5)? °C|&nbsp;)$/);
  assert.match(window.model.label, /otevřené 20 minut$/);
});

test('locked buttons', () => {
  const config = { type: 'custom:domov-button', entity: 'button.restart', lock: true, confirm: 'Opravdu?' };
  const press = (user) => {
    const el = tile(config, { 'button.restart': 'unknown' }, user);
    el.events = [];
    el.run(el.model.tap_action, el.model.restricted);
    return el.events[0];
  };
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } };
  assert.equal(press({ is_admin: false, id: 'child' }).type, 'hass-notification');
  const allowed = press({ is_admin: false, id: 'user1' });
  assert.equal(allowed.type, 'hass-action');
  assert.equal(allowed.detail.config.tap_action.confirmation.text, 'Opravdu?');
});

test('an error in one tile does not break it', () => {
  console.warn = () => {};
  assert.equal(tile({ entity: 'sensor.a', value: '[[[ return nothing.here; ]]]' }, { 'sensor.a': '1' }).model.value, undefined);
});

test('a colour looks the same in every tile', () => {
  const look = (color) => {
    const { html } = tile({ entity: 'sensor.a', label: 'x', color }, { 'sensor.a': '1' });
    return [/<ha-card[^>]*background-color/.test(html), /class="strip[^>]*var\(--(?!primary-text)[a-z]+-color\) 35%/.test(html), /ha-icon[^>]*--secondary-text-color/.test(html)];
  };
  assert.deepEqual(['grey', 'green', 'orange'].map(look), [[false, false, true], [false, true, false], [false, true, false]]);
  assert.deepEqual(['red', 'blue', 'amber'].map(look), Array(3).fill([true, true, false]));
  SETTINGS.colors = { orange: 'tile', blue: 'strip', green: 'none' };
  assert.deepEqual(['orange', 'blue', 'green', 'red'].map(look), [[true, true, false], [false, true, false], [false, false, true], [true, true, false]]);
  delete SETTINGS.colors;
});

test('a device is recognised by its entity', () => {
  const view = (config) => tile({ type: 'custom:domov-device', ...config }, { 'binary_sensor.w': ['off', { device_class: 'moisture' }], 'binary_sensor.d': ['off', { device_class: 'window' }] });
  assert.equal(view({ entity: 'light.a' }).view, 'light');
  assert.equal(view({ entity: 'input_boolean.a' }).view, 'mode');
  assert.equal(view({ entity: 'binary_sensor.w' }).model.value, 'Sucho');
  assert.equal(view({ entity: 'binary_sensor.d' }).model.value, 'Zavřené');
  assert.equal(view({ entity: 'sensor.a' }).view, 'tile');
});

test('a climate card says what it can show', () => {
  assert.throws(() => tile({ ...CLIMATE, show: 'pressure' }, {}), /all, temperature, humidity, air/);
  assert.equal(tile({ ...CLIMATE, show: 'humidity' }, {}).view, 'humidity');
});

test('texts and icons can follow rules', () => {
  const config = { entity: 'sensor.a', icon: [{ below: 1, icon: 'mdi:alert' }, 'mdi:check'], value: [{ known: false, text: '?' }, { below: 1, text: 'Nejde' }, '{|0} W'],
    label: [{ entity: 'sensor.b', starts: ['x', 'y'], if: { entity: 'sensor.c', state: 'on' }, text: 'první' }, { entity: ['sensor.b', 'sensor.c'], contains: 'z', text: 'druhý' }, 'jinak'] };
  const of = (a, b, c) => { const m = tile(config, { 'sensor.a': a, 'sensor.b': b, 'sensor.c': c }).model; return [m.icon, m.value, m.label]; };
  assert.deepEqual(of('0', 'xa', 'on'), ['mdi:alert', 'Nejde', 'první']);
  assert.deepEqual(of('5', 'xa', 'z'), ['mdi:check', '5 W', 'druhý']);
  assert.deepEqual(of('unknown', 'q', 'on'), ['mdi:check', '?', 'jinak']);
});

test('calculations, ranges and formats', () => {
  const states = { 'sensor.a': ['7', { last_period: 2.5 }], 'sensor.b': '3', 'sensor.c': 'unknown', 'sensor.t': '19,3 °C · cíl 20 °C', 'sensor.w': '1530' };
  const of = (value) => tile({ entity: 'sensor.a', value }, states).model.value;
  assert.equal(of('{sensor.a + sensor.b * 2 - 1}'), '12');
  assert.equal(of('{sensor.a.last_period + sensor.b|1}'), '5,5');
  assert.equal(of('{sensor.a + sensor.c}'), '?');
  assert.equal(of('{sensor.b – sensor.a|1.1}'), '3,0 – 7,0');
  assert.equal(of('{sensor.a – sensor.a|0}'), '7');
  assert.equal(of('{sensor.t|num2} {sensor.t|last}'), '20 cíl 20 °C');
  assert.equal(of('{sensor.w|power}').replace(/\u00a0/g, ' '), '1,5 kW');
  assert.equal(tile({ entity: 'sensor.a', color: [{ above: '2 * sensor.b', color: 'red' }, 'green'] }, states).model.color, 'red');
});

test('a tap can depend on the state', () => {
  const config = { type: 'custom:domov-button', entity: 'script.a', tap_action: [{ if: { state: 'on' }, action: 'more-info' }, { action: 'navigate', navigation_path: '/x' }] };
  assert.deepEqual(tile(config, { 'script.a': 'on' }).model.tap_action, { action: 'more-info' });
  assert.equal(tile(config, { 'script.a': 'off' }).model.tap_action.navigation_path, '/x');
});

test('a card refuses settings of another card and explains it', () => {
  assert.throws(() => tile({ type: 'custom:domov-device', entity: 'light.a', humidity: 'sensor.h' }, {}), /Zařízení: nastavení „humidity“ sem nepatří/);
  assert.throws(() => tile({ type: 'custom:domov-room', entities: ['light.a'], minutes: [5] }, {}), /má ho karta Zásuvka s odpočtem/);
  assert.equal(tile({ ...CLIMATE, show: 'temperature', grid_options: {}, card_mod: {}, visibility: [] }, {}).view, 'temperature');
  assert.match(tile({ type: 'custom:domov-climate', temperature: 'sensor.t', show: 'humidity' }, {}).model.label, /Vyber: vlhkost/);
});

test('every card offers only its own settings, and what it suggests is valid', () => {
  const states = { 'light.a': 'on', 'sensor.a': ['1', { unit_of_measurement: 'W' }], 'media_player.a': 'off', 'script.a': 'off', 'sensor.t': ['20', { device_class: 'temperature' }], 'sensor.x_uzel': 'y', 'person.a': ['home', { friendly_name: 'A' }] };
  const hass = { states: Object.fromEntries(Object.entries(states).map(([id, s]) => [id, { state: [].concat(s)[0], attributes: [].concat(s)[1] || {} }])) };
  for (const { type, getEntitySuggestion } of window.customCards) {
    const card = elements[type].card;
    const names = (schema) => schema.flatMap((field) => (field.schema ? names(field.schema) : [field.name]));
    for (const name of names(card.form())) {
      assert.ok(card.fields.includes(name) || ['name', 'icon', 'label', 'color', 'tap_action'].includes(name), `${type}: ${name}`);
    }
    for (const id of Object.keys(states)) {
      (getEntitySuggestion(hass, id) || []).forEach(({ config }) => tile(config, states));
    }
    if (type === 'domov-graph') {
      continue;
    }
    tile({ type: `custom:${type}`, ...elements[type].getStubConfig(hass, [], Object.keys(states)) }, states);
  }
});

const HOUSE = { 'sensor.t': '20', 'sensor.zero': '0', 'light.a': 'on', 'light.b': 'off', 'switch.a': 'on', 'binary_sensor.a': 'on', 'media_player.a': ['on', { volume_level: 0.3 }], 'number.a': ['5', { min: 0, max: 10 }], 'script.a': 'off',
  'timer.a': 'idle', 'person.a': 'home' };
const RUNNING = { config: { state: 'RUNNING' }, services: { script: {} } };
const html = (el) => el.shadowRoot.innerHTML.replace(/<style>[^]*?<\/style>/, '');

test('nonsense is explained in Czech instead of being shown as something else', () => {
  for (const [what, { preview, ...config }] of nonsense) {
    let message;
    try {
      const el = tile(config, HOUSE, undefined, RUNNING);
      el.preview = !!preview;
      const [, hint] = html(el).match(/class="(?:hint|error)">([^<]*)/) || [];
      message = hint || (/Vyber|Přidej|doplň|neexistuje|není v domov/.test(html(el)) ? el.model.label : el.model.value === '?' ? 'není známo' : '');
    } catch (err) {
      message = err.message;
    }
    assert.match(message || '', /[ěščřžýáíéůúó]|Vyber|existuje/i, `${what}: ${message}`);
  }
});

test('typos are recognised, new settings of Home Assistant are not refused', () => {
  assert.throws(() => tile({ type: 'custom:domov-tile', entity: 'sensor.t', nmae: 'x' }, HOUSE), /nemá to být „name“/);
  const el = tile({ type: 'custom:domov-tile', entity: 'sensor.t', something_new: 1 }, HOUSE, undefined, RUNNING);
  assert.equal(el.model.value, '20');
  assert.doesNotMatch(html(el), /something_new/);
  el.preview = true;
  assert.match(html(el), /„something_new“ nic nedělá/);
});

test('what is going on in a room, from the devices chosen in the card', () => {
  const entities = ['light.a', 'switch.tree', 'binary_sensor.w', 'fan.a', 'media_player.tv'];
  const of = (more = {}) => tile({ type: 'custom:domov-room', name: 'Hala', entities, appliances: ['switch.dry'], tap_action: { action: 'navigate', navigation_path: '/x' } }, {
    'light.a': ['off', { friendly_name: 'Hala - Lustr' }], 'switch.tree': ['off', { friendly_name: 'Hala - Stromeček' }], 'switch.dry': ['off', { friendly_name: 'Hala - Odvlhčovač' }], 'binary_sensor.w': ['off', { device_class: 'window' }],
    'fan.a': ['off', { friendly_name: 'Hala - Čistička' }], 'media_player.tv': ['off', { device_class: 'tv' }], ...more }).model;
  assert.deepEqual([of().name, of().label, of().color, of().tap_action.navigation_path], ['Hala', 'Nic neběží', 'grey', '/x']);
  assert.deepEqual([of({ 'switch.tree': ['on', { friendly_name: 'Hala - Stromeček' }] }).label, of({ 'switch.tree': ['on', { friendly_name: 'Hala - Stromeček' }] }).color], ['Stromeček svítí', 'amber']);
  assert.equal(of({ 'light.a': 'on', 'switch.tree': 'on' }).label, 'Svítí 2 světla');
  assert.equal(of({ 'switch.dry': ['on', { friendly_name: 'Hala - Odvlhčovač' }], 'binary_sensor.w': ['on', { device_class: 'window' }] }).label, 'Okno otevřené · Odvlhčovač zapnutý');
  assert.equal(of({ 'fan.a': ['on', { friendly_name: 'Hala - Čistička' }], 'media_player.tv': ['on', { device_class: 'tv' }] }).label, 'Čistička běží · TV zapnutá');
});

test('cards work with plain entities of any house', () => {
  const states = { 'device_tracker.phone': ['home', { friendly_name: 'Telefon', ip: '10.0.0.5', mac: 'aa:bb' }], 'image.door': ['2020-05-01T10:00:00+00:00', { entity_picture: '/api/x', friendly_name: 'Zvonek' }],
    'sensor.pracka_stav': ['run', { friendly_name: 'Pračka stav' }], 'sensor.end': new Date(Date.now() + 36e5).toISOString(), 'weather.home': ['rainy', { temperature: 7 }], 'person.a': 'not_home', 'switch.a': ['on', { friendly_name: 'Bojler' }], 'timer.a': 'idle' };
  assert.deepEqual(tile({ type: 'custom:domov-network', entity: 'device_tracker.phone' }, states).model.lines, ['Připojeno', '10.0.0.5', 'AA:BB']);
  assert.equal(tile({ type: 'custom:domov-camera', entity: 'image.door' }, states).model.image, '/api/x');
  assert.match(tile({ type: 'custom:domov-appliance', entity: 'sensor.pracka_stav', end: 'sensor.end' }, states).model.value, /1 h 0 min|60 min|59 min/);
  assert.equal(tile({ type: 'custom:domov-device', entity: 'weather.home' }, states).model.label, 'Déšť');
  assert.equal(tile({ type: 'custom:domov-people', people: [{ entity: 'person.a', name: 'A' }] }, states).model.people[0].place, 'Pryč');
  assert.equal(tile({ type: 'custom:domov-socket', entity: 'switch.a', minutes: ['30'] }, states).model.name, 'Bojler');
});

const AREAS = {
  areas: { hall: { area_id: 'hall', name: 'Hala', icon: 'mdi:door', floor_id: 'down', temperature_entity_id: 'sensor.hall_t', humidity_entity_id: 'sensor.hall_h' }, kids: { area_id: 'kids', name: 'Dětský pokoj', floor_id: 'up' },
    empty: { area_id: 'empty', name: 'Garáž' } },
  floors: { down: { floor_id: 'down', name: 'Přízemí', level: 0 }, up: { floor_id: 'up', name: 'Patro', level: 1 } },
  devices: { purifier: { area_id: 'kids' } },
  entities: Object.fromEntries([['light.hall', 'hall'], ['climate.hall', 'hall'], ['binary_sensor.leak', 'hall'], ['light.kids', 'kids'], ['camera.kids', 'kids'], ['binary_sensor.point', 'hall'], ['media_player.speaker', 'kids'], ['sensor.battery', 'kids']].map(([id, area]) => [id, { entity_id: id, area_id: area }])
    .map(([id, entry]) => [id, id === 'binary_sensor.point' ? { ...entry, device_id: 'point' } : entry]).concat([['sensor.point_connected_devices', { entity_id: 'sensor.point_connected_devices', device_id: 'point' }]]).concat(['fan.purifier', 'sensor.quality', 'sensor.pm', 'sensor.filter_life'].map((id) => [id, { entity_id: id, device_id: 'purifier' }]))),
};
const FAMILY = {
  'sensor.hall_t': '20', 'sensor.hall_h': '50', 'light.hall': ['on', { friendly_name: 'Hala - Lustr' }], 'binary_sensor.leak': ['off', { device_class: 'moisture' }], 'light.kids': ['off', { friendly_name: 'Dětský pokoj - Lampa' }], 'camera.kids': 'idle',
  'climate.hall': ['heat', { friendly_name: 'Hala - Termostat', current_temperature: 18.9, temperature: 19, hvac_action: 'heating', target_temp_step: 0.5, min_temp: 10, max_temp: 30 }],
  'fan.purifier': ['on', { friendly_name: 'Dětský pokoj - Čistička', preset_modes: ['auto', 'sleep'], preset_mode: 'auto', percentage: null, percentage_step: 33.3, supported_features: 57 }],
  'sensor.quality': 'good', 'sensor.pm': ['4', { device_class: 'pm25' }], 'sensor.filter_life': ['20', { unit_of_measurement: '%' }], 'person.a': ['home', { friendly_name: 'Adam', device_trackers: ['device_tracker.a'] }], 'person.admin': ['unknown', { device_trackers: [] }],
  'weather.home': ['sunny', { temperature: 5 }],
  'binary_sensor.point': ['on', { device_class: 'connectivity' }], 'sensor.point_connected_devices': '7', 'media_player.speaker': ['idle', { friendly_name: 'Dětský pokoj - Rádio' }], 'sensor.battery': ['80', { device_class: 'battery' }],
};
test('tiles of the whole house', () => {
  const chosen = { lights: ['light.hall', 'light.kids'], media: ['media_player.speaker'], temperature: ['sensor.hall_t', 'sensor.hall_h'] };
  const classes = { 'sensor.hall_t': ['20', { device_class: 'temperature' }], 'sensor.hall_h': ['50', { device_class: 'humidity' }] };
  const extra = { entities: { 'sensor.hall_t': { device_id: 'x' }, 'sensor.hall_h': { device_id: 'x' } } };
  const of = (show, more = {}) => tile({ type: 'custom:domov-house', show, entities: chosen[show] }, { ...FAMILY, ...classes, ...more }, undefined, extra).model;
  assert.deepEqual([of('lights').label, of('lights').color], ['1 rozsvícené', 'amber']);
  assert.equal(of('lights', { 'light.hall': 'off' }).label, 'Vše zhasnuto');
  assert.equal(of('media').label, 'Nic nehraje');
  assert.equal(of('media', { 'media_player.speaker': ['playing', { friendly_name: 'Dětský pokoj - Rádio' }] }).label, 'Hraje Rádio');
  assert.deepEqual([of('temperature').value.replace(/<[^>]*>/g, ''), of('temperature').label, of('temperature').color], ['20,0°', 'Vlhkost 50 %', 'grey']);
  assert.equal(of('temperature', { 'sensor.hall_h': ['80', { device_class: 'humidity' }] }).color, 'orange');
});

test('fan, thermostat and mower', () => {
  const states = Object.fromEntries(Object.entries(FAMILY));
  const of = (entity, more = {}) => tile({ type: 'custom:domov-device', entity }, { ...states, ...more }, undefined, AREAS).model;
  const purifier = of('fan.purifier');
  assert.deepEqual([purifier.value, purifier.color, purifier.corner.replace(/<[^>]*>/g, ' ').trim()], ['Dobrý vzduch', 'grey', 'PM2.5: 4 µg/m³  Filtr 20 %']);
  assert.deepEqual(purifier.buttons.map((each) => each.name || each.icon), ['Auto', 'Noční', 'Nízký', 'Střední', 'Vysoký', 'mdi:power']);
  assert.equal(of('fan.purifier', { 'fan.purifier': ['on', { percentage: 66, percentage_step: 33.3, supported_features: 1 }], 'sensor.quality': 'unknown' }).value, 'Střední');
  assert.equal(of('fan.purifier', { 'fan.purifier': 'unavailable' }).value, 'Nedostupná');
  const thermostat = of('climate.hall');
  assert.deepEqual([thermostat.value, thermostat.label, thermostat.icon, thermostat.icon_color], ['18,9', 'Nastaveno 19 °C · právě se topí', 'mdi:fire', 'orange']);
  const narrow = tile({ type: 'custom:domov-device', entity: 'climate.hall', grid_options: { columns: 6 } }, { 'climate.hall': ['heat', { current_temperature: 20, temperature: 19.5, hvac_action: 'idle' }] }).model;
  assert.deepEqual([narrow.value, narrow.label, narrow.icon], ['20,0', 'Nastaveno 19,5 °C', 'mdi:fire-off']);
  assert.deepEqual([of('climate.hall', { 'climate.hall': 'unavailable' }).label, of('climate.hall', { 'climate.hall': 'unavailable' }).color], ['Nejde se připojit', 'orange']);
  const near = { entities: Object.fromEntries(['lawn_mower.a', 'sensor.power', 'binary_sensor.net'].map((id) => [id, { entity_id: id, device_id: 'm' }])) };
  const mower = (net) => tile({ type: 'custom:domov-device', entity: 'lawn_mower.a' }, { 'lawn_mower.a': 'mowing', 'sensor.power': ['80', { device_class: 'battery' }], 'binary_sensor.net': [net, { device_class: 'connectivity' }] }, undefined, near).model;
  assert.deepEqual([mower('on').value, mower('on').label, mower('off').label], ['Seká', 'Baterie 80 %', 'Baterie 80 % · offline']);
  const stand = tile({ type: 'custom:domov-device', entity: 'fan.stand' }, { 'fan.stand': ['on', { preset_modes: ['Straight Wind', 'Natural Wind'], preset_mode: 'Natural Wind', percentage: 40, oscillating: true, supported_features: 59 }] }).model;
  assert.deepEqual([stand.value, stand.icon, ...stand.buttons.map((each) => each.name || each.icon)], ['Přírodní', 'mdi:fan', 'Přímý', 'Přírodní', 'Nízký', 'Střední', 'Vysoký', 'mdi:arrow-left-right', 'mdi:power']);
  assert.deepEqual([stand.buttons[5].active, stand.buttons[5].tap_action.perform_action, stand.buttons[5].tap_action.data.oscillating], [true, 'fan.oscillate', false]);
});

test('a socket with a countdown of Home Assistant', () => {
  const model = (state, timer, config = {}) => tile({ type: 'custom:domov-socket', entity: 'switch.dry', minutes: [60, 120], ...config }, { 'switch.dry': state, ...(timer ? { [config.timer || 'timer.dry']: timer } : {}) }).model;
  const running = (duration) => ['active', { duration, finishes_at: new Date(Date.now() + 30 * 60000).toISOString() }];
  const on = model('on', running('1:00:00'));
  assert.match(on.value, /^(30:00|29:5\d)$/); assert.match(on.label, /^Běží do/); assert.ok(on.bar > 49 && on.bar < 51);
  assert.deepEqual(on.controls.map((button) => !!button.active), [true, false, true]);
  assert.deepEqual([on.controls[1].tap_action.perform_action, on.controls[1].tap_action.target.entity_id, on.controls[1].tap_action.data.duration], ['timer.start', 'timer.dry', 7200]);
  assert.deepEqual(model('on', running('2:00:00'), { timer: 'timer.other' }).controls.map((button) => !!button.active), [false, true, true]);
  assert.equal(model('on', ['idle', { duration: '1:00:00' }]).label, 'Běží bez časovače');
  // Without a timer nothing could turn the socket off, so there is nothing to offer.
  assert.equal(model('on').controls.length, 1);
  assert.equal(model('off', ['idle', { duration: '1:00:00' }]).value, 'Vypnutý');
});

test('a number with limits and how full something is', () => {
  const states = { 'sensor.t': ['76.4', { unit_of_measurement: '°C' }], 'sensor.p': ['81.2', { unit_of_measurement: '%' }], 'sensor.free': '12.6', 'sensor.v': '255', 'sensor.cost': ['5', { today: 48.3, quota: 50 }], 'sensor.off': 'unknown' };
  const of = (type, config) => { const m = tile({ type: `custom:domov-${type}`, ...config }, states).model; return [m.value, m.color, m.label, m.bar]; };
  assert.deepEqual(of('number', { entity: 'sensor.t', digits: 0, orange_above: 75, red_above: 90, label: 'V {sensor.p|0} %' }), ['76 °C', 'orange', 'V 81 %', undefined]);
  assert.deepEqual(of('number', { entity: 'sensor.t', red_above: 70 }).slice(0, 2), ['76,4 °C', 'red']);
  assert.deepEqual(of('number', { entity: 'sensor.t', limit_entity: 'sensor.v', orange_below: 207, orange_above: 253 })[1], 'orange');
  assert.deepEqual(of('number', { entity: 'sensor.cost', attribute: 'today', unit: 'Kč', digits: 0 }).slice(0, 2), ['48 Kč', 'grey']);
  assert.deepEqual(of('number', { entity: 'sensor.off', orange_above: 1 }).slice(0, 2), ['?', 'grey']);
  assert.deepEqual(of('number', { entity: 'sensor.p', orange_below: 25, red_below: 10 })[1], 'grey');
  assert.deepEqual(of('fill', { entity: 'sensor.p', digits: 0, orange_above: 70, red_above: 80 }), ['81 %', 'red', undefined, 81.2]);
  assert.deepEqual(of('fill', { entity: 'sensor.p', value: '{sensor.free|0} GB', label: 'Volno' }), ['13 GB', 'grey', 'Volno', 81.2]);
  assert.deepEqual(of('fill', { entity: 'sensor.cost', attribute: 'today', max: 100, unit: 'GB', digits: 0 }), ['48 GB', 'grey', undefined, 48.3]);
  assert.deepEqual(tile({ type: 'custom:domov-fill', levels: [{ entity: 'sensor.p', name: 'Černá', color: '#000' }] }, states).model.levels[0].value, 81.2);
});

test('a television', () => {
  const config = { type: 'custom:domov-tv', entity: 'media_player.tv', script: 'script.source', channels: 'input_select.channel', max: 14, sources: [{ name: 'YouTube', source: 'YouTube' }, { name: 'Netflix', source: 'Netflix', script: 'script.netflix' }, { name: 'Živě', source: 'Live TV' }] };
  const of = (state, attributes, more = {}) => tile({ ...config, ...more }, { 'media_player.tv': [state, attributes], 'input_select.channel': '12 · ČT1 HD T2' }).model;
  const live = of('on', { source: 'Live TV', volume_level: 0.14, is_volume_muted: true });
  assert.deepEqual([live.value, live.color, live.height, live.tap_action.entity], ['ČT1', 'blue', 3, 'input_select.channel']);
  assert.deepEqual(live.controls.map(({ icon }) => icon), ['mdi:chevron-left', 'mdi:chevron-right', 'mdi:power']);
  assert.deepEqual(live.buttons.map(({ name, active }) => [name, active]), [['YouTube', false], ['Netflix', false], ['Živě', true]]);
  assert.deepEqual([live.buttons[0].tap_action.perform_action, live.buttons[0].tap_action.data.zdroj, live.buttons[1].tap_action.perform_action], ['script.source', 'YouTube', 'script.netflix']);
  const row = live.volume_row;
  assert.deepEqual([row.slider.value, row.slider.max, row.after[0].tap_action.data.volume_level, row.before[0].tap_action.data.volume_level, row.after[1].active, row.after[1].tap_action.data.is_volume_muted], [14, 14, 0.14, 0.13, true, false]);
  const other = of('on', { source: 'YouTube' });
  assert.deepEqual([other.value, other.controls.length, other.tap_action.action], ['YouTube', 1, 'more-info']);
  const off = of('off', {});
  assert.deepEqual([off.value, off.color, off.height, off.volume_row, off.buttons.length], ['Vypnutá', 'grey', 2, null, 3]);
  assert.equal(of('on', {}, { script: undefined }).buttons[0].tap_action.perform_action, 'media_player.select_source');
});

test('a Wi-Fi point and what it is connected through', () => {
  const states = { 'binary_sensor.p': 'on', 'sensor.n': '7', 'sensor.net': ['x', { body: { kids: { pres: 'Patro', pasmo: '5 GHz', dbm: -60 } } }] };
  const point = tile({ type: 'custom:domov-wifi', entity: 'binary_sensor.p', clients: 'sensor.n', link: 'sensor.net', key: 'kids' }, states).model;
  assert.deepEqual([point.value, point.unit, point.label], [7, 'zařízení', 'Přes Patro']);
  const link = tile({ type: 'custom:domov-wifi', link: 'sensor.net', key: 'kids' }, states).model;
  assert.deepEqual([link.name, link.value, link.label], ['Připojený přes', 'Patro', '5 GHz · signál −60 dBm']);
});

test('a graph knows its colour and range from the sensor', async () => {
  const made = [];
  window.loadCardHelpers = async () => ({ createCardElement: (config) => { made.push(config); return {}; } });
  const el = new elements['domov-graph']();
  el.replaceChildren = () => {};
  el.setConfig({ type: 'custom:domov-graph', entity: 'sensor.t' });
  const connection = { subscribeMessage: (send) => { connection.send = send; send(SETTINGS); return Promise.resolve(); } };
  el.hass = { connection, states: { 'sensor.t': { state: '20', attributes: { device_class: 'temperature' } } } };
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.deepEqual([made.length, made[0].type, made[0].title], [1, 'history-graph', 'Teplota – posledních 24 hodin']);
  el.setConfig({ type: 'custom:domov-graph', entity: 'sensor.air' });
  el.hass = { connection, states: { 'sensor.air': { state: '12', attributes: { device_class: 'pm25' } } } };
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(made[1].title, 'Kvalita vzduchu – posledních 24 hodin');
  // A change in domov.yaml draws it again, anything else does not.
  el.connectedCallback();
  const GET = customElements.get;
  customElements.get = (name) => (name === 'apexcharts-card' ? class {} : elements[name]);
  connection.send({ ...SETTINGS, graphs: { air: { color: '#ff0000' } } });
  connection.send({ ...SETTINGS, graphs: { air: { color: '#ff0000' } }, limits: {} });
  assert.deepEqual([made.length, made[2].series[0].color, made[2].yaxis[0].max], [3, '#ff0000', '~20']);
  connection.send(SETTINGS);
  customElements.get = GET;
  el.disconnectedCallback();
  assert.throws(() => el.setConfig({ type: 'custom:domov-graph', entity: 'teplota' }), /není/);
});

test('unknown devices in the network', () => {
  const at = (attributes, hass = {}) => tile({ type: 'custom:domov-unknown', entity: 'sensor.net', script: 'script.name' }, { 'sensor.net': ['Pozor', attributes] }, undefined, hass);
  const phone = { tracker: 'device_tracker.a', jmeno: 'iPhone', mac: 'AA:BB:CC:DD:EE:FF', ip: '10.0.0.7' };
  assert.deepEqual([at({}).model.value, at({}).model.naming], ['Žádná', null]);
  const fresh = at({ nova: ['Watch'] }).model;
  assert.deepEqual([fresh.value, fresh.label, fresh.color, fresh.controls[0].tap_action.data.potvrdit], ['1', 'Nová: Watch', 'orange', true].map((x) => (x === '1' ? 1 : x)));
  assert.match(at({ bez_jmena: [phone] }).html, /<option value="iPhone · EE:FF">iPhone · 10\.0\.0\.7</);
  assert.equal(at({ bez_jmena: [phone] }, { entities: { 'device_tracker.a': { device_id: 'd' } }, devices: { d: { name_by_user: 'Eli' } } }).model.value, 'Žádná');
});

test('what used to need a helper', () => {
  const people = (state) => tile({ type: 'custom:domov-people', people: [{ entity: 'person.a', name: 'A', place: 'sensor.phone' }] }, { 'person.a': state, 'sensor.phone': ['Long 1', { Locality: 'Hlučín' }] }).model.people[0].place;
  assert.deepEqual([people('home'), people('not_home'), people('Práce')], ['Doma', 'Hlučín', 'Práce']);
  SETTINGS.sources.outdoor_air = 'sensor.aqi';
  const outside = (aqi) => tile({ type: 'custom:domov-device', entity: 'weather.home' }, { 'weather.home': ['cloudy', { temperature: 5 }], 'sensor.aqi': aqi }).model;
  assert.deepEqual([outside('52').badge, outside('52').label, outside('120').color, outside('unknown').label], [{ number: 2, color: 'green' }, 'Čistý vzduch', 'orange', 'Bez údajů']);
  delete SETTINGS.sources.outdoor_air;
});

test('a visit of a camera plays its recording and a running fan has its power button lit', () => {
  const visit = (more) => tile({ type: 'custom:domov-camera', index: 0, source: 'sensor.visits' }, { 'sensor.visits': ['x', { navstevy: [{ id: '1.2-a', od: 100, do: 110, ...more }] }] }).model;
  assert.deepEqual([visit({ kamera: 'vchod 1' }).video, visit({}).video], [{ camera: 'vchod%201', from: 97, to: 114 }, undefined]);
  const power = (state) => tile({ type: 'custom:domov-device', entity: 'fan.a' }, { 'fan.a': [state, { supported_features: 1, percentage: 33, percentage_step: 33.33 }] }).model.buttons.map((b) => b.active);
  assert.deepEqual([power('on'), power('off')], [[true, false, false, true], [false, false, false, false]]);
});

test('a list of batteries and of devices that do not respond', () => {
  const battery = { device_class: 'battery', unit_of_measurement: '%' };
  const states = { 'sensor.a': ['56.5', battery], 'sensor.b': ['15', battery], 'sensor.c': ['4', battery], 'light.d': ['unavailable', { friendly_name: 'Stůl' }], 'light.e': ['unavailable', {}] };
  const extra = { entities: { 'sensor.a': { device_id: 'x' } }, devices: { x: { name_by_user: 'Dětský pokoj Modrý - Senzor otevření', area_id: 'm' } }, areas: { m: { name: 'Modrý' } } };
  SETTINGS.offline_names = { 'light.e': ['Pergola', 'Pásek'] };
  const el = tile({ type: 'custom:domov-list', entities: [{ entity: 'sensor.a' }, 'sensor.b', 'sensor.c', 'light.d', 'light.e'] }, states, undefined, extra);
  assert.deepEqual(el.model.rows.map((row) => [row.place, row.name, row.value, row.color]), [['Modrý', 'Senzor otevření', '57 %', 'grey'], ['', 'sensor.b', '15 %', 'orange'], ['', 'sensor.c', '4 %', 'red'],
    ['', 'Stůl', 'Nedostupné', 'orange'], ['Pergola', 'Pásek', 'Nedostupné', 'orange']]);
  assert.deepEqual(el.model.rows.map((row) => row.icon).slice(0, 4), ['mdi:battery-60', 'mdi:battery-20', 'mdi:battery-outline', 'mdi:lightbulb-off-outline']);
  assert.equal(tile({ type: 'custom:domov-list', entities: [] }, states).model.rows.length, 0);
  delete SETTINGS.offline_names;
});

test('two values in one tile, each opens its own history', () => {
  const config = { entity: 'sensor.cpu', name: 'Procesor', value: '{|0} %', label: '54 °C', side_name: 'Paměť', side: '{sensor.ram|0} %', side_label: 'swap 10 %', side_entity: 'sensor.ram' };
  const el = tile(config, { 'sensor.cpu': '11.1', 'sensor.ram': '74.2' });
  assert.deepEqual([el.model.value, el.model.side_name, el.model.side, el.model.label_right], ['11 %', 'Paměť', '74 %', 'swap 10 %']);
  assert.match(el.html, /data-side/);
  assert.equal(tile({ entity: 'sensor.up', value: '{|days}' }, { 'sensor.up': '10d 1h 24m' }).model.value, '10 dní');
  assert.doesNotMatch(tile({ entity: 'sensor.cpu' }, { 'sensor.cpu': '1' }).html, /data-side/);
  assert.equal(tile({ ...config, unit: 'GB' }, { 'sensor.cpu': '1', 'sensor.ram': '2' }).html.match(/class="unit"/g).length, 2);
  assert.throws(() => el.setConfig({ ...config, type: 'custom:domov-tile', side_entity: 'ram' }), /není/);
});

test('the editor shows rules as a list and writes back only what changed', () => {
  const { toForm, fromForm, schema } = elements['domov-editor'];
  const names = (fields) => fields.flatMap((field) => (field.schema ? names(field.schema) : [field.name]));
  const config = { type: 'custom:domov-tile', entity: 'sensor.a', value: { on: 'Běží', default: '?' }, label: [{ entity: 'sensor.b.x', starts: ['A', 'B'], text: 'Dobrá' }, { known: false, text: 'Nic' }, '{|0} W'],
    color: [{ above: '1.2 * sensor.b', color: 'orange' }, { older_than_days: 1.25, color: 'red' }, 'grey'], icon: [{ if: [{ state: 'x' }], icon: 'mdi:lamp' }], bar: { entity: 'sensor.a', max: 20 }, grid_options: { columns: 6 } };
  const data = toForm(config);
  assert.equal(data.value, '?');
  assert.deepEqual(data.value_rules, [{ test: 'je', than: 'on', result: 'Běží' }]);
  assert.deepEqual(data.label_rules, [{ entity: 'sensor.b.x', test: 'začíná na', than: 'A, B', result: 'Dobrá' }, { test: 'nemá hodnotu', result: 'Nic' }]);
  assert.deepEqual(fromForm(config, data), config);
  // More conditions at once do not fit in the form: YAML box, no list.
  const fields = schema(elements['domov-tile'].card, config);
  assert.ok(names(fields).includes('color_rules') && !names(fields).includes('icon_rules'));
  // A changed rule is written in the same form that the tile reads, the others stay.
  const changed = fromForm(config, { ...data, label_rules: [...data.label_rules, { test: 'je víc než', than: '1,5', result: 'Moc' }], value_rules: [], value: '{}' });
  assert.deepEqual(changed.label, [{ entity: 'sensor.b.x', starts: ['A', 'B'], text: 'Dobrá' }, { known: false, text: 'Nic' }, { above: 1.5, text: 'Moc' }, '{|0} W']);
  assert.deepEqual([changed.value, changed.color], ['{}', config.color]);
  assert.equal(fromForm(config, { ...data, bar: { entity: 'sensor.b' } }).bar, 'sensor.b');
  tile(changed, { 'sensor.a': '1' });
  assert.equal(data.color_rules[0].result, 'Oranžová – podívej se');
  assert.deepEqual(fromForm(config, { ...data, color_rules: data.color_rules.slice(0, 1) }).color, [config.color[0], 'grey']);
  assert.ok(names(schema(elements['domov-tile'].card, { entity: 'sensor.a', color: '{sensor.a.barva}' })).includes('color'));
  // A setting that the form of a card does not have is added when the card uses it.
  assert.ok(names(schema(elements['domov-button'].card, { entity: 'script.a', label: { on: 'a' } })).includes('label_rules'));
});

test('since when a device does not respond', async () => {
  const at = (hours) => (Date.now() - hours * 3600000) / 1000;
  const history = { 'light.a': [{ s: 'on', lu: at(100) }, { s: 'unavailable', lu: at(50) }, { s: 'unknown', lu: at(3) }, { s: 'unavailable', lu: at(2) }], 'light.b': [{ s: 'unavailable', lu: at(240) }] };
  const el = tile({ type: 'custom:domov-list', entities: ['light.a', 'light.b'] }, { 'light.a': 'unavailable', 'light.b': 'unavailable' }, undefined, { callWS: () => Promise.resolve(history) });
  assert.equal(el.model.rows[0].value, 'Nedostupné');
  await new Promise((resolve) => { setTimeout(resolve, 120); });
  el.refresh(true);
  const day = new Date(Date.now() - 50 * 3600000);
  assert.deepEqual(el.model.rows.map((row) => row.value), [`od ${day.getDate()}.${day.getMonth() + 1}.`, 'přes 10 dní']);
});
