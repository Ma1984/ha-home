# Domov

Doplněk pro Home Assistant: hezké dlaždice, které si na stránku dáte sami. Texty jsou jen česky. Obsahuje jen vzhled:

- **19 karet** ve stejném vzhledu (klima, místnost, zařízení, přehrávač, síť…), každá má v editoru jen svoje pole,
- **motiv Domov** (světlý i tmavý),
- **soubor `config/domov.yaml`** s velikostmi, barvami a hranicemi společnými pro všechny dlaždice.

Stránky, automatizace ani pomocníky nezakládá a nemění, ty patří do HA. Když doplněk odeberete, zmizí dlaždice, ale automatizace poběží dál. Rozsah dne, trend vlhkosti i „Vyvětrej“ si dlaždice spočítá z historie v HA.

![Ukázka ve světlém režimu: úvodní stránka, ložnice a ostatní karty](https://raw.githubusercontent.com/Ma1984/ha-home/main/docs/svetly.png)
![Ukázka v tmavém režimu: úvodní stránka, ložnice a ostatní karty](https://raw.githubusercontent.com/Ma1984/ha-home/main/docs/tmavy.png)

Domácnost na obrázcích je vymyšlená.

## Instalace

1. Nastavení → Marketplace → Přidat z odkazu → `Ma1984/ha-home`, kategorie Integrace.
2. Nastavení → Zařízení a služby → Přidat integraci → **Domov**.

## Co kde opravit

| Chci změnit | Kde |
|---|---|
| velikost písma, sílu barev, výšku pruhu | `tiles:` v `domov.yaml` |
| co která barva podbarví | `colors:` v `domov.yaml` |
| barvu a rozsah grafů | `graphs:` v `domov.yaml`, třeba `humidity: { color: '#2196f3', range: [55, 75] }` |
| čidlo, které jsem vyměnil, novou lampu, celou stránku | v dashboardu, tužkou a „+“ |
| po jaké době se zásuvka sama vypne | v časovači v HA |
| od kdy se upozorňuje | `limits:`, `comfort:` a `air:` v `domov.yaml` |
| barvy a zaoblení celého dashboardu | `theme:` v `domov.yaml` |
| kdo smí na zamčená tlačítka | `access:` v `domov.yaml` |

`domov.yaml` jde upravit v Nastavení → Zařízení a služby → Domov → Nastavit, nebo jakýmkoli editorem souborů. Změna se projeví do
čtvrt minuty sama, bez restartu a bez obnovení stránky. Když je v souboru chyba, platí dál poslední správná verze a chyba je vidět
v Nastavení → Systém → Opravy, i po restartu. Při ukládání z HA zůstane předchozí verze v `domov.yaml.bak`.

## Přidat dlaždici

1. Na stránce klepněte na tužku a pak na „+“.
2. Najděte „Domov“ a vyberte kartu, třeba **Domov – Teplota, vlhkost a vzduch**.
3. Vyberte senzor nebo zařízení. Zbytek je nepovinný.

Rychleji: v okně „+“ na záložce podle entity vyberte zařízení a HA nabídne kartu, která se k němu hodí.

**Nová místnost:** přidejte stránku s motivem **Domov**, na ni dlaždice, a na úvodní stránku kartu **Domov – Místnost** se zařízeními, která má hlídat,
a s klepnutím na novou stránku. Rychlejší je zkopírovat stránku podobné místnosti a vyměnit v dlaždicích senzory.

### Odvlhčovač nebo sušák v zásuvce

Karta **Domov – Zásuvka s odpočtem** ukazuje časovač z HA a tlačítky ho spouští. Zásuvku zapíná a vypíná vaše automatizace, takže funguje i bez doplňku:

1. Nastavení → Zařízení a služby → Pomocníci → **Časovač**. Zadejte běžnou dobu, zapněte „Obnovit“ a pojmenujte ho stejně jako zásuvku: `switch.odvlhcovac` a `timer.odvlhcovac`. Jiný název se vybere v kartě.
2. Automatizace pro všechny takové zásuvky najednou:

```yaml
triggers:
  - {trigger: state, entity_id: [switch.odvlhcovac], to: "on", id: zapnuto}
  - {trigger: state, entity_id: [switch.odvlhcovac], to: "off", id: vypnuto}
  - {trigger: timer.started, target: {entity_id: [timer.odvlhcovac]}, id: odpocet}
  - {trigger: timer.finished, target: {entity_id: [timer.odvlhcovac]}, id: konec}
variables:
  zasuvka: "switch.{{ trigger.entity_id.split('.')[1] }}"
  casovac: "timer.{{ trigger.entity_id.split('.')[1] }}"
actions:
  - choose:
      - conditions: [{condition: trigger, id: zapnuto}, "{{ is_state(casovac, 'idle') }}"]
        sequence: [{action: timer.start, target: {entity_id: "{{ casovac }}"}}]
      - conditions: [{condition: trigger, id: vypnuto}]
        sequence: [{action: timer.cancel, target: {entity_id: "{{ casovac }}"}}]
      - conditions: [{condition: trigger, id: odpocet}]
        sequence: [{action: switch.turn_on, target: {entity_id: "{{ zasuvka }}"}}]
      - conditions: [{condition: trigger, id: konec}]
        sequence: [{action: switch.turn_off, target: {entity_id: "{{ zasuvka }}"}}]
mode: parallel
```

### Klima

Co je moc vlhko a co chladno, platí pro všechny dlaždice stejně:

```yaml
limits:
  humid_above: 70          # % v pokoji, od kdy je moc vlhko; konec upozornění je o 3 % níž
  corner_humid_above: 90   # % v nejchladnějším rohu, od kdy hrozí plíseň
comfort:                   # °C: moc chladno pod, chladno pod, teplo nad, moc teplo nad
  heating: [18, 19.5, 23, 24.5]
  rest: [17, 19, 25, 27]   # mimo topnou sezónu, nepovinné
sources:
  weather: weather.domov                        # venkovní teplota a vlhkost
  heating_season: input_boolean.topna_sezona    # bez něj platí pořád heating
```

Kde se vaří nebo sprchuje, zapněte v kartě „Vaří se tu nebo sprchuje“, počítá se pak nejnižší vlhkost za hodinu.

Vlhkost v rohu je odhad: roh obvodové zdi má teplotu venku + 70 % rozdílu dovnitř. „Vyvětrej“ se píše, jen když je venku aspoň o 1 g/m³ vody méně než
v pokoji, jinak „Odvlhči“. Bez `weather` rozhoduje jen vlhkost v pokoji.

**Kvalita vzduchu** má známky 1 až 5, upozorňuje se od trojky (`limits: { pollution_level: 3 }`). Známka má všude stejnou barvu.
Čísla jsou nejvyšší hodnoty pro známku 1, 2, 3 a 4, nad nimi je 5. Bez nich platí tyhle:

```yaml
air:
  voc_ppb: [65, 220, 660, 2200]       # VOC v ppb
  voc_ug: [300, 1000, 3000, 10000]    # VOC v µg/m³
  pm25: [10, 20, 25, 50]              # prach PM2.5 a PM1 v µg/m³
  pm10: [20, 40, 50, 100]             # prach PM10 v µg/m³
  co2: [800, 1000, 1400, 2000]        # ppm
  aqi: [50, 100, 150, 200]            # vzduch venku, americký index
  colors: [green, green, orange, red, red]   # barvy známek 1 až 5
```

Další nepovinné `sources`: `outdoor_air` (senzor s americkým indexem AQI) ukáže u počasí kvalitu vzduchu venku, `camera_visits` (atribut `navstevy`: seznam `id`, `od`, `do`
a `kamera` z Frigate) dá kartě kamery jednotlivé návštěvy. Klepnutí přehraje záznam od `od` do `do`; bez `kamera` nebo když už Frigate záznam smazal, ukáže fotku. `offline_names:` mění názvy v kartě nedostupného zařízení.

### Síť

Karta **Domov – Zařízení v síti** funguje s `device_tracker` z kteréhokoli routeru. Zbylé dvě potřebují šablonový senzor, protože každý router posílá něco jiného:

- **Domov – Wi-Fi bod** ukazuje počet zařízení i bez něj. Jen údaj „Přes…“ bere z atributu `body`; v kartě se vybere senzor do „Senzor s propojením bodů“ a klíč, tady `patro`.
- **Domov – Neznámá zařízení** ukazuje zařízení z atributu `bez_jmena` a jméno předá skriptu.

Do `configuration.yaml`:

```yaml
template:
  - sensor:
      - name: Síť
        unique_id: sit
        state: "{{ states.device_tracker | selectattr('state', 'eq', 'home') | list | count }}"
        attributes:
          # Přes co je který bod připojený. "pasmo" a "dbm" jsou nepovinné, místo pevných hodnot tu můžou být senzory routeru.
          body: "{{ {'patro': {'pres': 'Hlavní router', 'pasmo': '5 GHz', 'dbm': -58}} }}"
          # Připojená zařízení, kterým jste v HA ještě nedali vlastní jméno.
          bez_jmena: >-
            {% set ns = namespace(l=[]) %}
            {% for x in states.device_tracker if x.state == 'home' and x.attributes.mac is defined and not device_attr(x.entity_id, 'name_by_user') %}
              {% set ns.l = ns.l + [{'tracker': x.entity_id, 'jmeno': x.name, 'mac': x.attributes.mac, 'ip': x.attributes.ip | default('')}] %}
            {% endfor %}
            {{ ns.l }}
```

Skript, který jméno uloží. Přejmenovat zařízení umí akce `homeassistant.update_device` z doplňku [Spook](https://github.com/frenck/spook) a smí to jen správce:

```yaml
sequence:
  - variables:
      tracker: >-
        {{ (state_attr('sensor.sit', 'bez_jmena') or []) | selectattr('mac', 'search', zarizeni[-5:] ~ '$', true) | map(attribute='tracker') | first | default('') }}
  - condition: template
    value_template: "{{ tracker != '' }}"
  - action: homeassistant.update_device
    data: {device_id: "{{ device_id(tracker) }}", name_by_user: "{{ jmeno }}"}
  - variables:
      odpoved: {ok: true, zprava: "Uloženo: {{ jmeno }}"}
  - stop: Hotovo
    response_variable: odpoved
```

Karta skriptu pošle `zarizeni` (končí posledními dvěma částmi MAC adresy) a `jmeno`, a zpátky čeká `ok` a `zprava`. Nepovinný atribut `nova` je seznam názvů nově připojených zařízení;
tlačítko „Známe“ pak skript spustí s `potvrdit: true`.

## Karty

Ve výběru karet jsou pod názvem „Domov – …“. Když tam vyberete entitu, HA rovnou nabídne tu, která se k ní hodí.

| Karta | Co ukazuje | Hlavní nastavení |
|---|---|---|
| `domov-climate` | klima místnosti | `temperature`, `humidity`, `pollution`, `opening`, `show` |
| `domov-room` | co se v místnosti děje: otevřené okno, co svítí a běží | `name`, `icon`, `entities`, `appliances`, `tap_action` |
| `domov-house` | to samé pro celý dům: teplota, světla, co hraje, odvlhčovače | `show`, `entities` |
| `domov-people` | kdo je doma | `people` |
| `domov-device` | zařízení, vzhled se pozná podle entity | `entity`, `place` |
| `domov-socket` | zásuvka s odpočtem | `entity`, `timer`, `minutes`, `power`, `connected` |
| `domov-appliance` | sušička, pračka, myčka | `entity`, `phase`, `end`, `program`, `last` |
| `domov-media` | přehrávač nebo jen hlasitost | `entity`, `show`, `place`, `volume` |
| `domov-tv` | televize se zdroji, kanály a hlasitostí | `entity`, `sources`, `script`, `channels`, `max` |
| `domov-network` | zařízení v síti (`device_tracker` nebo AsusRouter) | `entity` |
| `domov-wifi` | Wi-Fi bod a přes co je připojený | `entity`, `clients`, `link`, `key`, `optional` |
| `domov-unknown` | neznámá zařízení s políčkem na jméno | `entity`, `script` |
| `domov-number` | číslo, které za hranicí zoranžoví nebo zčervená | `entity`, `attribute`, `digits`, `orange_above`, `red_above`, `orange_below`, `red_below` |
| `domov-fill` | zaplnění s pruhem, nebo víc sloupců (inkoust) | jako `domov-number`, navíc `max`, `value`, `levels` |
| `domov-graph` | graf za 24 hodin: teplota, vlhkost, kvalita vzduchu nebo jiné číslo | `entity` |
| `domov-list` | zařízení pod sebou se stavem: baterie, nedostupná zařízení | `entities` |
| `domov-camera` | obrázek `image` nebo `camera`, návštěva z Frigate | `entity`, `index` |
| `domov-button` | nízké tlačítko | `entity` nebo `tap_action`, `confirm`, `lock` |
| `domov-tile` | cokoli, co nemá svou kartu, s vlastním textem a barvou | `entity`, `value`, `label`, `color` |

`domov-climate` podle `show`: `all` vše v jedné dlaždici · `temperature` · `humidity` · `air` kvalita vzduchu.

`domov-device` podle entity: světlo a zásuvka (klepnutí na ikonu přepíná) · ventilátor nebo čistička s režimy, rychlostmi a otáčením · termostat · sekačka · `binary_sensor` okno, dveře nebo
únik vody · `input_boolean` režim domu · `weather` venku.

`domov-list` nejlíp funguje v kartě `auto-entities`, která zařízení vybere a seřadí sama. Pět nejslabších baterií:

```yaml
type: custom:auto-entities
filter:
  include: [{domain: sensor, attributes: {device_class: battery}}]
  exclude: [{state: unavailable}, {state: unknown}]
sort: {method: state, numeric: true, count: 5}
card: {type: custom:domov-list}
```

Od kolika procent je baterie slabá a skoro prázdná, je v `limits: { battery_low: 20, battery_empty: 10 }`, filtr čističky v `filter_low: 25`.

`domov-number` a `domov-fill`: `limit_entity` je jiná entita, podle které se bere barva. `domov-tv`: každý zdroj má `name` a `source`, přepne ho `script` (dostane proměnnou `zdroj`), jinak sama televize.

`domov-tile` umí dvě hodnoty vedle sebe: vpravo je `side` s názvem `side_name` a textem v pruhu `side_label`, klepnutí vpravo otevře `side_entity`. Jednotka `unit` platí pro obě hodnoty.

Název a ikona se vezmou z entity, když nejsou vyplněné. `name`, `icon`, `label`, `color` a `tap_action` jde přepsat u každé karty.

```yaml
type: custom:domov-tile
entity: sensor.server_pamet
name: Paměť
icon: mdi:memory
value: "{|0} %"
label: "Swap {sensor.server_swap|0} %"
color:
  - above: 90
    color: red
  - entity: sensor.server_swap
    above: 50
    color: orange
  - grey
bar: state
```

### Texty

| Zápis | Význam |
|---|---|
| `{}` | stav entity dlaždice |
| `{sensor.x}`, `{sensor.x.atribut}`, `{.atribut}` | stav nebo atribut |
| `{sensor.a + sensor.b}`, `{sensor.a - 10}`, `{1.2 * sensor.a}` | výpočet, kolem znaménka musí být mezery |
| `{sensor.min – sensor.max\|0}` | rozsah „18 – 21“, při stejných hodnotách jen jedna |
| `text[ část {sensor.x\|0}]` | část v hranatých závorkách zmizí, když hodnota není známá |
| `{on: Zapnuto, off: Vypnuto, default: "?"}` | jiný text podle stavu |

Za svislou čárou je formát, může jich být víc za sebou (`{sensor.x|last|lower}`):

| Formát | Výsledek |
|---|---|
| `0`, `1`, `2` · `1.1` | nejvýš tolik desetinných míst · přesně jedno |
| `auto` · `power` | bez desetin od stovky výš · W nebo kW |
| `when` `day` `time` `date` `ago` `since` `uptime` | datum a čas slovy |
| `plus30` | o 30 minut později, pak třeba `time` |
| `num1`, `num2` · `part1`, `last` | první a druhé číslo v textu · část textu mezi „ · “ |
| `first`, `lower` | velké první písmeno, malá písmena |

### Pravidla

Text, ikona i barva můžou být seznam pravidel. V editoru dlaždice jsou pod **Podle stavu: jiný text, barva, ikona**, pořadí se mění přetažením. Pole nahoře platí, když nesedí žádné pravidlo.

V YAML platí první, které sedí; samotný text na konci je výchozí:

```yaml
label:
  - entity: sensor.disk_zdravi
    not: Healthy
    text: Hlásí závadu
  - above: 60
    text: Disk je moc horký
  - Zdraví v pořádku
```

Podmínky: `state`, `not`, `above`, `below`, `starts`, `contains`, `known` (true/false), `older_than_days`. Bez `entity` se týkají entity dlaždice; `entity` může
být i atribut, výpočet nebo seznam entit, z nichž stačí jedna. Další podmínky, které musí platit zároveň, patří pod `if`. Pravidlo s víc podmínkami editor ukáže jako YAML. Výsledek je v `text`, `icon` nebo `color`.

Barvy mají jedno pravidlo pro všechny dlaždice a je v `domov.yaml`. `none` nebarví nic, `strip` pruh a ikonu, `tile` i celou dlaždici:

```yaml
colors:
  grey: none      # klid
  green: strip    # dobré: známka vzduchu, doprava, levná elektřina
  orange: strip   # podívejte se na to
  red: tile       # nefunguje nebo je to špatné
  blue: tile      # běží nebo hraje
  amber: tile     # svítí
```

Barva bez známé hodnoty je šedá. `strip: warning` ukáže pruh jen při upozornění, `strip: none` nikdy.

Klepnutí podle stavu:

```yaml
tap_action:
  - if: { entity: sensor.televize_zdroj, state: Live TV }
    action: more-info
    entity: input_select.lg_kanal
  - action: more-info
```

Kde nestačí ani to, je lepší udělat v HA pomocníka (šablonový senzor) a ukázat ho. JavaScript v `[[[ … ]]]` funguje dál.

## Kontrola nesmyslů

| Kde | Co se stane |
|---|---|
| překlep, neznámá barva, číslo mimo rozsah, neúplné pravidlo v kartě | místo dlaždice je „Chyba nastavení“, při úpravě stránky i s vysvětlením |
| entita nebo akce, která neexistuje, nastavení bez účinku | červený řádek na dlaždici, jen při úpravě stránky |
| chyba v `domov.yaml` | z HA se soubor neuloží a ukáže se, co je špatně; při úpravě jinde platí poslední správná verze a chyba je v Opravách |
| v `domov.yaml` neexistující entita nebo uživatel | upozornění v Opravách, soubor se používá |

Uložit kartu s chybou HA dovolí, náhled v editoru ale chybu ukáže hned.

## Starší verze

- Verze 1.0 měla v jedné kartě víc věcí, časovač zásuvek a šablony automatizací. Ve verzi 1.1 mají zásuvka, sušička, televize, Wi-Fi bod a neznámá zařízení vlastní karty, sloupce (`levels`) jsou v `domov-fill`
  a `auto_off:` v `domov.yaml` smažte, místo něj je časovač v HA (viz výš).
- Verze 0.10 a 0.11 skládaly stránky z oblastí. Komponenty a senzory `sensor.domov_*` se při prvním startu odstraní, `rooms:`, `dashboard:` a `activity_colors:` v `domov.yaml` smažte.

## Vývoj

```
node --test tests/tile.test.mjs
python -m pytest -q
```
