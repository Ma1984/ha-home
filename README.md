# Domov

> Doplněk je dělaný pro jednu konkrétní domácnost a je celý česky. Obecné dlaždice, soubor s nastavením a motiv budou fungovat i jinde,
> některé druhy ale počítají s vlastními šablonovými senzory a českými názvy entit (`room`, `visit`, `network_device`, upozornění u teploty a vlhkosti).

Doplněk pro Home Assistant, který drží vzhled a nastavení domácích dashboardů na jednom místě. Obsahuje:

- **dlaždici `domov-tile`** se 22 druhy (světlo, okno, teplota, časovač, přehrávač, server…),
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
kind: temperature
room: loznice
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

| Druh | Co ukazuje | Potřebuje |
|---|---|---|
| *(nic)* | obecná dlaždice | `entity` |
| `light` | světlo s jasem, klepnutí na ikonu přepíná | `entity`, `place` |
| `temperature`, `humidity`, `climate` | teplota, vlhkost, obojí s upozorněním | `room` |
| `opening` | okno nebo dveře a kdy byly otevřené | `room` |
| `room` | co se v pokoji děje, klepnutí otevře jeho stránku | `room` |
| `timer_switch` | zásuvka s časovačem | `room`, nebo `entity`, `timer`, `power` |
| `mode` | přepínač režimu domu | `entity`, `label` |
| `action` | tlačítko | `tap_action` |
| `service` | tlačítko s potvrzením a zámkem | `entity`, `confirm` |
| `media`, `volume` | přehrávač, hlasitost | `entity`, `place` |
| `dryer`, `leak`, `ink`, `weather` | sušička, únik vody, inkoust, venku | `entity` |
| `person`, `visit` | kdo je doma, snímek z kamery | `people`, `index` |
| `wifi_point`, `network_device`, `offline` | Wi-Fi bod, zařízení v síti, zařízení bez odezvy | `entity` |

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
