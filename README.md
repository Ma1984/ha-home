# Domov

> Doplněk je dělaný pro jednu konkrétní domácnost a je celý česky. Obecné dlaždice, soubor s nastavením a motiv budou fungovat i jinde,
> některé druhy ale počítají s vlastními šablonovými senzory a českými názvy entit (`room`, `visit`, `network`).

Doplněk pro Home Assistant, který drží vzhled a nastavení domácích dashboardů na jednom místě. Obsahuje:

- **dlaždici `domov-tile`** s 8 druhy (pokoj, zařízení, tlačítko, přehrávač, síť…),
- **soubor `config/domov.yaml`** s pokoji, hranicemi a velikostmi, společný pro všechny dlaždice,
- **motiv Domov** (světlý i tmavý), který jde upravit ve stejném souboru,
- **blueprint** „Domov – upozornění na stav“ pro zprávy, které se liší jen parametry.

## Instalace

1. Nastavení → Marketplace → Přidat z odkazu → `Ma1984/ha-home`, kategorie Integrace. Restartovat HA.
2. Nastavení → Zařízení a služby → Přidat integraci → **Domov**.

## Co kde opravit

| Chci změnit | Kde |
|---|---|
| velikost písma, sílu barev, výšku pruhu | `tiles:` v `domov.yaml` |
| čidlo, které jsem vyměnil | `rooms:` v `domov.yaml` |
| od kdy se upozorňuje | `limits:` v `domov.yaml` |
| barvy a zaoblení celého dashboardu | `theme:` v `domov.yaml` |
| kdo smí na zamčená tlačítka | `access:` v `domov.yaml` |
| jednu dlaždici | v dashboardu, tužkou nebo v YAML |

`domov.yaml` jde upravit v Nastavení → Zařízení a služby → Domov → Nastavit, nebo jakýmkoli editorem souborů. Změna se projeví do
čtvrt minuty sama, bez restartu a bez obnovení stránky. Když je v souboru chyba, platí dál poslední správná verze a chyba je vidět
v Nastavení → Systém → Opravy. Při ukládání z HA zůstane předchozí verze v `domov.yaml.bak`.

```yaml
rooms:
  loznice:
    name: Ložnice
    icon: mdi:bed-king
    temperature: sensor.loznice_teplota
    humidity: sensor.loznice_vlhkost
    opening:
      entity: binary_sensor.loznice_okno
```

## Dlaždice

```yaml
type: custom:domov-tile
kind: room
room: loznice
show: temperature
```

Obecná dlaždice s vlastním textem a barvou:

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
  - green
bar: state
```

### Druhy (`kind`)

| Druh | Co ukazuje | Nastavení |
|---|---|---|
| *(nic)* | obecná dlaždice; s `levels` sloupce, třeba inkoust | `entity` |
| `room` | něco z pokoje v `domov.yaml`, viz níže | `room`, `show` |
| `device` | zařízení, pozná se podle entity, viz níže | `entity` |
| `button` | nízké tlačítko | `entity` nebo `tap_action`, `confirm`, `lock` |
| `media` | přehrávač, s `show: volume` jen hlasitost | `entity`, `place`, `volume` |
| `network` | zařízení v síti, s `clients` Wi-Fi bod | `entity` |
| `person`, `visit` | kdo je doma, snímek z kamery | `people`, `index` |

Co umí `room` podle `show`:

| `show` | Co ukazuje |
|---|---|
| *(nic)* nebo `activity` | co se v pokoji děje, klepnutí otevře jeho stránku |
| `temperature` | teplota |
| `humidity` | vlhkost |
| `[temperature, humidity]` | obojí a upozornění, kdy větrat |
| `opening` | okno nebo dveře a kdy byly otevřené |
| `dehumidifier` | odvlhčovač s časovačem |

Co udělá `device` podle entity:

| Entita | Dlaždice |
|---|---|
| `light.*`, `switch.*` | zapnuto a jas, klepnutí na ikonu přepíná |
| cokoli s `timer` | zásuvka s časovačem |
| `binary_sensor.*` | okno nebo dveře, u čidla vody únik vody |
| `input_boolean.*` | přepínač režimu domu |
| `weather.*` | venku |
| sušička (`phase`, `end`, `program`) | co suší a kdy skončí |
| cokoli s `show: offline` | zařízení, které neodpovídá |

Druhy z verze 0.1 (`temperature`, `climate`, `light`, `service`…) fungují dál.

Cokoli, co druh vyplní sám, jde v dlaždici přepsat (`name`, `icon`, `value`, `unit`, `label`, `color`, `bar`, `tap_action`…).

### Texty

| Zápis | Význam |
|---|---|
| `{}` | stav entity dlaždice |
| `{sensor.x}`, `{sensor.x.atribut}`, `{.atribut}` | stav nebo atribut |
| `{sensor.x\|1}` | číslo nejvýš na jedno desetinné místo |
| `{sensor.x\|when}`, `day`, `time`, `date`, `ago`, `uptime` | datum a čas slovy |
| `text[ část {sensor.x\|0}]` | část v hranatých závorkách zmizí, když hodnota není známá |
| `{on: Zapnuto, off: Vypnuto, default: "?"}` | jiný text podle stavu |
| `[[[ return … ]]]` | JavaScript, když nic jiného nestačí (`entity`, `states`, `hass`, `variables`) |

### Barvy

`color` je název, mapa podle stavu, nebo seznam pravidel (`above`, `below`, `state`, `not`, `older_than_days`, volitelně `entity`).
Platí první pravidlo, které sedí; samotný název na konci je výchozí. Bez známé hodnoty je dlaždice šedá.

`strip: warning` ukáže pruh jen při upozornění, `strip: none` nikdy.

## Vývoj

```
node --test tests/tile.test.mjs
python -m pytest -q
```
