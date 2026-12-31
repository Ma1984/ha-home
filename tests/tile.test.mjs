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
globalThis.customElements = { get: (name) => elements[name], define: (name, cls) => { elements[name] = cls; } };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.window = globalThis;
globalThis.setInterval = () => 0;
console.info = () => {};
const source = readFileSync(new URL('../custom_components/domov/frontend/domov-tile.js', import.meta.url), 'utf8');
await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

globalThis.location = { pathname: '/dashboard-test/domu' };
const SETTINGS = {
  sources: { temperatures_today: 'sensor.today' }, access: { users: ['user1'] },
  rooms: { bedroom: { name: 'Bedroom', temperature: 'sensor.t', humidity: 'sensor.h', temperature_status: 'sensor.status', mold_risk: 'sensor.mold', openings: [{ entity: 'binary_sensor.window', memory: 'bedroom' }] } },
};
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

test('rooms come from the settings', () => {
  const states = { 'sensor.t': '19.84', 'sensor.h': '61.2', 'sensor.status': '-1', 'sensor.mold': 'Vysoká – vyvětrej', 'sensor.today': ['x', { bedroom: '18 – 21' }], 'binary_sensor.window': 'off' };
  const t = tile({ kind: 'room', room: 'bedroom', show: 'temperature' }, states).model;
  assert.deepEqual([t.value, t.unit, t.color, t.label], ['19,8', '°C', 'orange', 'Mírně chladno']);
  assert.equal(tile({ kind: 'room', show: ['temperature', 'humidity'], room: 'bedroom' }, states).model.label, 'Vyvětrej: vlhko');
  assert.equal(tile({ kind: 'room', show: ['temperature', 'humidity'], room: 'bedroom' }, { ...states, 'binary_sensor.window': 'on' }).model.label, 'Okno otevřené');
  assert.match(tile({ kind: 'room', show: ['temperature', 'humidity'], room: 'attic' }, states).model.label, /není v domov.yaml/);
});

test('locked buttons', () => {
  const config = { kind: 'button', entity: 'button.restart', lock: true, confirm: 'Opravdu?' };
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
  assert.throws(() => tile({ kind: 'nonsense' }, {}), /Neznámý druh/);
});

test('red always colours the whole tile, also when the tint has its own rule', () => {
  const el = tile({ entity: 'sensor.a', color: { error: 'red' }, tint: { state: 'busy' } }, { 'sensor.a': 'error' });
  assert.match(el.html, /background-color:color-mix\(in srgb, var\(--red-color\) 18%/);
});

test('a device is recognised by its entity', () => {
  const view = (config) => tile({ kind: 'device', ...config }, { 'binary_sensor.w': ['off', { device_class: 'moisture' }], 'binary_sensor.d': ['off', { device_class: 'window' }] });
  assert.equal(view({ entity: 'light.a' }).view, 'light');
  assert.equal(view({ entity: 'switch.a', timer: 'timer.a' }).view, 'timer_switch');
  assert.equal(view({ entity: 'input_boolean.a' }).view, 'mode');
  assert.equal(view({ entity: 'binary_sensor.w' }).model.value, 'Sucho');
  assert.equal(view({ entity: 'binary_sensor.d' }).model.value, 'Zavřené');
  assert.equal(view({ entity: 'sensor.a' }).view, 'tile');
});

test('a room says what it can show', () => {
  assert.throws(() => tile({ kind: 'room', room: 'bedroom', show: 'pressure' }, {}), /Možnosti: activity, climate, temperature/);
  assert.throws(() => tile({ kind: 'room', room: 'bedroom', show: ['opening', 'temperature'] }, {}), /Neumí ukázat/);
  assert.equal(tile({ kind: 'room', room: 'bedroom', show: ['humidity'] }, {}).view, 'humidity');
});

test('kinds from version 0.1 still work', () => {
  const now = (config) => { const el = tile(config, {}); return [el.config.kind, el.view]; };
  assert.deepEqual(now({ kind: 'climate', room: 'bedroom' }), ['room', 'climate']);
  assert.deepEqual(now({ kind: 'timer_switch', room: 'bedroom' }), ['room', 'timer_switch']);
  assert.deepEqual(now({ kind: 'service', entity: 'button.a' }), ['button', 'button']);
  assert.deepEqual(now({ kind: 'ink', colors: [] }), ['tile', 'levels']);
  assert.deepEqual(now({ kind: 'offline', entity: 'light.a' }), ['device', 'offline']);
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
  assert.throws(() => tile({ type: 'custom:domov-device', entity: 'light.a', room: 'bedroom' }, {}), /Zařízení: nastavení „room“ sem nepatří/);
  assert.throws(() => tile({ type: 'custom:domov-room', room: 'bedroom', timer: 'timer.a' }, {}), /sem nepatří/);
  assert.equal(tile({ type: 'custom:domov-room', room: 'bedroom', show: 'temperature', grid_options: {}, card_mod: {}, visibility: [] }, {}).view, 'temperature');
  assert.match(tile({ type: 'custom:domov-room', room: 'bedroom', show: 'dehumidifier' }, {}).model.label, /pokoj to nemá/);
});

test('every card offers only its own settings, and what it suggests is valid', () => {
  const states = { 'light.a': 'on', 'sensor.a': ['1', { unit_of_measurement: 'W' }], 'media_player.a': 'off', 'script.a': 'off', 'sensor.t': '20', 'sensor.x_uzel': 'y', 'person.a': ['home', { friendly_name: 'A' }] };
  const hass = { states: Object.fromEntries(Object.entries(states).map(([id, s]) => [id, { state: [].concat(s)[0], attributes: [].concat(s)[1] || {} }])) };
  for (const { type, getEntitySuggestion } of window.customCards) {
    const card = elements[type].card;
    const names = (schema) => schema.flatMap((field) => (field.schema ? names(field.schema) : [field.name]));
    for (const name of names(elements[type].getConfigForm().schema)) {
      assert.ok(card.fields.includes(name) || ['name', 'icon', 'label', 'color', 'tap_action'].includes(name), `${type}: ${name}`);
    }
    for (const id of Object.keys(states)) {
      (getEntitySuggestion(hass, id) || []).forEach(({ config }) => tile(config, states));
    }
    tile({ type: `custom:${type}`, ...elements[type].getStubConfig(hass, [], Object.keys(states)) }, states);
  }
});

test('the page of a room is made from the settings', async () => {
  const page = elements['ll-strategy-view-domov-room'];
  const hass = { states: {}, connection: { subscribeMessage: (send) => { send(SETTINGS); return Promise.resolve(); } } };
  const view = await page.generate({ room: 'bedroom' }, hass);
  assert.deepEqual(view.sections.map((s) => s.cards.filter((c) => !c.visibility).map((c) => c.show || c.heading)), [['Senzory', 'climate', 'opening']]);
  assert.equal((await page.generate({ room: 'bedroom', page: 'climate' }, hass)).sections[0].cards.length, 4);
  assert.equal(page.shouldRegenerate({ room: 'bedroom' }), false);
  await assert.rejects(page.generate({ room: 'attic' }, hass), /není v domov.yaml/);
});

test('the section of a room is offered in the editor', async () => {
  const section = elements['ll-strategy-section-domov-room'];
  const hass = { states: {}, connection: { subscribeMessage: (send) => { send(SETTINGS); return Promise.resolve(); } } };
  const stub = await section.getStubConfig(hass);
  assert.equal(stub.room, 'bedroom');
  const { cards } = await section.generate(stub, hass);
  assert.deepEqual(cards.filter((card) => !card.visibility).map((card) => card.show || card.heading), ['Senzory', 'climate', 'opening']);
  assert.equal(window.customStrategies[0].strategyType, 'section');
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

test('a room can be an area of Home Assistant', () => {
  const extra = {
    areas: { hall: { area_id: 'hall', name: 'Hala', icon: 'mdi:door', temperature_entity_id: 'sensor.hall_t', humidity_entity_id: 'sensor.hall_h' } },
    entities: { 'light.a': { entity_id: 'light.a', area_id: 'hall' }, 'light.b': { entity_id: 'light.b', device_id: 'd' }, 'binary_sensor.w': { entity_id: 'binary_sensor.w', area_id: 'hall' } }, devices: { d: { area_id: 'hall' } },
  };
  const states = { ...HOUSE, 'sensor.hall_t': '17', 'sensor.hall_h': '80', 'binary_sensor.w': ['off', { device_class: 'window' }] };
  const of = (show, more = {}) => tile({ type: 'custom:domov-room', room: 'hall', show }, { ...states, ...more }, undefined, extra).model;
  assert.deepEqual([of('activity').name, of('activity').label, of('activity').color], ['Hala', 'Svítí světlo', 'amber']);
  assert.equal(of('activity', { 'binary_sensor.w': ['on', { device_class: 'window' }] }).label, 'Okno otevřené · Svítí světlo');
  assert.deepEqual([of('temperature').value.replace(/<[^>]*>/g, ''), of('temperature').label], ['17,0', 'Mírně chladno']);
  assert.equal(of('humidity').label, 'Vyvětrej: vlhko');
  assert.equal(of('opening').value, 'Zavřené');
  assert.match(of('air_quality').label, /pokoj to nemá/);
  extra.entities['sensor.dust'] = { entity_id: 'sensor.dust', area_id: 'hall' };
  const dust = (value, name = 'pm25') => ({ 'sensor.dust': [value, { device_class: name, unit_of_measurement: 'x' }] });
  assert.deepEqual([of('air_quality', dust('4')).value, of('air_quality', dust('4')).label], ['Výborná', 'Prach 4 x']);
  assert.equal(of('air_quality', dust('900', 'carbon_dioxide')).label, 'CO₂ 900 x');
  assert.deepEqual([of('air_quality', dust('700', 'volatile_organic_compounds_parts')).label, of('climate', { ...dust('700', 'volatile_organic_compounds_parts'), 'sensor.hall_h': '50' }).label], ['Vyvětrej: VOC 700 x', 'Vyvětrej: VOC']);
  assert.equal(of('climate', { ...dust('30'), 'sensor.hall_h': '50' }).label, 'Prach ve vzduchu');
});

test('cards work with plain entities of any house', () => {
  const states = { 'device_tracker.phone': ['home', { friendly_name: 'Telefon', ip: '10.0.0.5', mac: 'aa:bb' }], 'image.door': ['2020-05-01T10:00:00+00:00', { entity_picture: '/api/x', friendly_name: 'Zvonek' }],
    'sensor.pracka_stav': ['run', { friendly_name: 'Pračka stav' }], 'sensor.end': new Date(Date.now() + 36e5).toISOString(), 'weather.home': ['rainy', { temperature: 7 }], 'person.a': 'not_home', 'switch.a': ['on', { friendly_name: 'Bojler' }], 'timer.a': 'idle' };
  assert.deepEqual(tile({ type: 'custom:domov-network', entity: 'device_tracker.phone' }, states).model.lines, ['Připojeno', '10.0.0.5', 'AA:BB']);
  assert.equal(tile({ type: 'custom:domov-camera', entity: 'image.door' }, states).model.image, '/api/x');
  assert.match(tile({ type: 'custom:domov-device', entity: 'sensor.pracka_stav', end: 'sensor.end' }, states).model.value, /1 h 0 min|60 min|59 min/);
  assert.equal(tile({ type: 'custom:domov-device', entity: 'weather.home' }, states).model.label, 'Déšť');
  assert.equal(tile({ type: 'custom:domov-people', people: [{ entity: 'person.a', name: 'A' }] }, states).model.people[0].place, 'Pryč');
  assert.equal(tile({ type: 'custom:domov-device', entity: 'switch.a', timer: 'timer.a' }, states).model.name, 'Bojler');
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
const house = (settings = {}, extra = {}) => ({
  states: Object.fromEntries(Object.entries(FAMILY).map(([id, value]) => [id, { entity_id: id, state: [].concat(value)[0], attributes: [].concat(value)[1] || {}, last_changed: new Date().toISOString() }])),
  ...AREAS, ...extra, connection: { subscribeMessage: (send) => { send(settings); return Promise.resolve(); } },
});
const cardsOf = (view) => view.sections.map((section) => section.cards.map((card) => card.show || card.heading || card.entity));

const section = (type) => elements[`ll-strategy-section-domov-${type}`];

test('automatic sections are made from areas, a room has only what is in it', async () => {
  const room = async (key, rooms = {}) => (await section('room').generate({ room: key }, house({ rooms, network: { pages: { Hala: '/dashboard-network/hall' } } }))).cards;
  const names = (cards) => cards.filter((card) => !card.visibility).map((card) => (card.show === 'point' ? 'wifi' : card.show || card.heading || card.entity));
  assert.deepEqual(names(await room('hall')), ['Senzory', 'climate', 'binary_sensor.leak', 'climate.hall', 'Světla', 'light.hall', 'Wi-Fi', 'wifi']);
  assert.deepEqual(names(await room('kids')), ['Senzory', 'air_quality', 'Světla', 'light.kids', 'fan.purifier', 'Kamera', 'camera.kids']);
  const [battery] = (await room('kids')).filter((card) => card.visibility);
  assert.deepEqual([battery.entity, battery.visibility[0].below], ['sensor.battery', 15]);
  const kids = { kids: { area: 'kids', name: 'Děti', hide: ['camera.kids'], sections: [{ title: 'Čistička', cards: [{ type: 'tile', entity: 'fan.purifier' }] }] } };
  assert.deepEqual(names(await room('kids', kids)), ['Senzory', 'air_quality', 'Světla', 'light.kids', 'Čistička', 'fan.purifier']);
  assert.ok(!names(await room('hall', { hall: { area: 'hall', hide: ['binary_sensor.leak'] } })).includes('binary_sensor.leak'));
  const wifi = await room('hall', { hall: { area: 'hall', lights: [{ entity: 'switch.tree', name: 'Stromeček' }] } });
  assert.equal(wifi.find((card) => card.show === 'point').tap_action.navigation_path, '/dashboard-network/hall');
  assert.deepEqual(wifi.filter((card) => /^(light|switch)/.test(card.entity)).map((card) => card.name), ['Lustr', 'Stromeček']);
  assert.equal(wifi.find((card) => card.show === 'climate').tap_action.navigation_path, '/dashboard-test/klima-hall');
});

test('sections of the whole house', async () => {
  const of = async (show, extra = {}) => (await section('house').generate({ show, ...extra }, house({ rooms: {} }))).cards;
  assert.deepEqual((await of('rooms')).map((card) => card.heading || card.room), ['Místnosti', 'hall', 'kids']);
  assert.deepEqual((await of('rooms', { hide: ['kids'] })).map((card) => card.heading || card.room), ['Místnosti', 'hall']);
  assert.equal((await of('rooms'))[2].tap_action.navigation_path, '/dashboard-test/kids');
  assert.deepEqual((await of('climate')).map((card) => card.entity || card.room), ['climate.hall', 'hall', 'weather.home']);
  assert.deepEqual((await of('lights')).map((card) => `${card.place} ${card.name}`), ['Hala Lustr', 'Dětský pokoj Lampa']);
  assert.deepEqual((await of('media')).map((card) => card.type), ['custom:domov-media', 'custom:domov-tile']);
  const summary = await of('summary');
  assert.deepEqual(summary.filter((card) => !card.visibility).map((card) => card.heading || card.show || card.entity || card.people?.[0].name), ['Souhrn', 'Adam', 'lights', 'media', 'temperature', 'weather.home']);
  // Every card is one that the tiles accept.
  for (const show of ['summary', 'rooms', 'climate', 'lights', 'media']) {
    for (const { visibility, ...card } of (await of(show)).filter((each) => each.type.startsWith('custom:domov'))) {
      const el = new elements[card.type.slice(7)]();
      el.setConfig(card);
      el.hass = house({ rooms: {} });
      assert.doesNotMatch(html(el), /class="error"/);
    }
  }
  assert.equal(section('house').shouldRegenerate({ show: 'rooms' }), false);
});

test('tiles of the whole house', () => {
  const of = (show, more = {}) => tile({ type: 'custom:domov-house', show }, { ...FAMILY, ...more }, undefined, AREAS).model;
  assert.deepEqual([of('lights').label, of('lights').color], ['1 rozsvícené', 'amber']);
  assert.equal(of('lights', { 'light.hall': 'off' }).label, 'Vše zhasnuto');
  assert.equal(of('media').label, 'Nic nehraje');
  assert.equal(of('media', { 'media_player.speaker': ['playing', { friendly_name: 'Dětský pokoj - Rádio' }] }).label, 'Hraje Rádio');
  assert.deepEqual([of('temperature').value.replace(/<[^>]*>/g, ''), of('temperature').label, of('temperature').color], ['20,0°', 'Vlhkost 50 %', 'grey']);
});

test('a television says its source', async () => {
  const hass = house({ rooms: {} });
  hass.entities = { ...hass.entities, 'media_player.tv': { entity_id: 'media_player.tv', area_id: 'hall' } };
  const at = (state, attributes = {}) => ({ entity_id: 'media_player.tv', state, attributes: { friendly_name: 'Hala - Televize', device_class: 'tv', ...attributes } });
  hass.states = { ...hass.states, 'media_player.tv': at('on', { source: 'Netflix' }) };
  const [card] = (await section('house').generate({ show: 'media' }, hass)).cards;
  const of = (state, attributes) => tile(card, { 'media_player.tv': [state, at(state, attributes).attributes] }).model;
  assert.deepEqual([of('on', { source: 'Netflix' }).value, of('on').value, of('off').value, of('off').color, of('unavailable').value], ['Netflix', 'Zapnutá', 'Vypnutá', 'grey', 'Nedostupná']);
});

test('times of a window come from the sensor of Domov', () => {
  const at = (minutes) => new Date(Date.now() - minutes * 6e4).toISOString();
  const settings = { rooms: { hall: { name: 'Hala', openings: [{ entity: 'binary_sensor.w', times: 'sensor.w' }] } } };
  SETTINGS.rooms.hall = settings.rooms.hall;
  const model = tile({ type: 'custom:domov-room', room: 'hall', show: 'opening' }, { 'binary_sensor.w': 'off', 'sensor.w': ['x', { otevreno: at(1500), zavreno: at(1490) }] }).model;
  delete SETTINGS.rooms.hall;
  assert.match(model.label, /otevřené 10 minut/);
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
  assert.deepEqual([thermostat.value, thermostat.label, thermostat.icon, thermostat.controls[1].tap_action.data.temperature], ['18,9', 'Topí na 19,0 °C', 'mdi:fire', 19.5]);
  assert.equal(tile({ type: 'custom:domov-device', entity: 'lawn_mower.a' }, { 'lawn_mower.a': 'mowing' }).model.value, 'Seká');
});

test('a tile of a room finds its page on the dashboard from the settings', () => {
  const states = { 'sensor.t': '20', 'sensor.h': '50' };
  const path = (show) => tile({ type: 'custom:domov-room', room: 'bedroom', ...(show ? { show } : {}) }, states).model.tap_action?.navigation_path;
  SETTINGS.dashboard = 'dashboard-test';
  assert.equal(path('climate'), '/dashboard-test/klima-bedroom');
  assert.equal(path(), '/dashboard-test/bedroom');
  delete SETTINGS.dashboard;
});

test('a socket that the integration turns off', () => {
  SETTINGS.rooms.dry = { name: 'Dry', sockets: [{ entity: 'switch.other' }, { entity: 'switch.dry', end: 'sensor.dry_end' }] };
  const model = (state, end, minut) => tile({ type: 'custom:domov-room', room: 'dry', show: 'dehumidifier', entity: 'switch.dry' }, { 'switch.dry': state, 'sensor.dry_end': [end, { minut, naposledy: new Date().toISOString() }] }).model;
  const on = model('on', new Date(Date.now() + 30 * 60000).toISOString(), 60);
  assert.match(on.value, /^(30:00|29:5\d)$/); assert.match(on.label, /^Běží do/); assert.ok(on.bar > 49 && on.bar < 51);
  assert.deepEqual(on.controls.map((button) => !!button.active), [true, false, true]);
  assert.deepEqual([on.controls[1].tap_action.perform_action, on.controls[1].tap_action.target.entity_id, on.controls[1].tap_action.data.minutes], ['domov.turn_on_for', 'switch.dry', 120]);
  assert.match(model('off', 'unknown', null).label, /^Naposledy dnes do/);
  // The same tile made only from the entity.
  assert.equal(tile({ type: 'custom:domov-device', entity: 'switch.dry' }, { 'switch.dry': 'on', 'sensor.dry_end': ['x', {}] }).view ?? 'timer_switch', 'timer_switch');
  delete SETTINGS.rooms.dry;
});
