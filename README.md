# Domov

> Doplněk je dělaný pro jednu konkrétní domácnost a je celý česky. Obecné dlaždice, soubor s nastavením a motiv budou fungovat i jinde,
> karty Pokoj, Síť a Snímek z kamery ale počítají s vlastními šablonovými senzory a českými názvy.

Doplněk pro Home Assistant, který drží vzhled a nastavení domácích dashboardů na jednom místě. Obsahuje:

- **8 karet** ve stejném vzhledu (pokoj, zařízení, tlačítko, přehrávač, síť…), každá má v editoru jen svoje pole,
- **stránku pokoje**, která se složí sama z `domov.yaml`,
- **soubor `config/domov.yaml`** s pokoji, hranicemi a velikostmi, společný pro všechny dlaždice,
- **motiv Domov** (světlý i tmavý), který jde upravit ve stejném souboru,
- **blueprint** „Domov – upozornění na stav“ pro zprávy, které se liší jen parametry.

## Instalace

1. Nastavení → Marketplace → Přidat z odkazu → `Ma1984/ha-home`, kategorie Integrace.
2. Nastavení → Zařízení a služby → Přidat integraci → **Domov**.

## Co kde opravit

| Chci změnit | Kde |
|---|---|
| velikost písma, sílu barev, výšku pruhu | `tiles:` v `domov.yaml` |
| čidlo, které jsem vyměnil | `rooms:` v `domov.yaml` |
| od kdy se upozorňuje | `limits:` v `domov.yaml` |
| barvy a zaoblení celého dashboardu | `theme:` v `domov.yaml` |
| kdo smí na zamčená tlačítka | `access:` v `domov.yaml` |
| co je na stránce pokoje | `lights:`, `water:` a `sections:` u pokoje v `domov.yaml` |
| jednu dlaždici jinde | v dashboardu, tužkou nebo v YAML |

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

## Nový pokoj

1. Do `domov.yaml` přidejte pokoj. Povinný je jen `name`, zbytek podle toho, co v něm je:

   ```yaml
   rooms:
     pracovna:
       name: Pracovna
       icon: mdi:desk
       page: /dashboard-home2/pracovna
       temperature: sensor.pracovna_teplota
       humidity: sensor.pracovna_vlhkost
       opening: { entity: binary_sensor.pracovna_okno }
       lights:
         - { entity: light.pracovna_lampa, name: Lampa, icon: mdi:desk-lamp }
   ```

2. V dashboardu přidejte stránku, v jejím okně zvolte ⋮ → **Upravit v YAML** a vložte:

   ```yaml
   title: Pracovna
   path: pracovna
   theme: Domov
   subview: true
   strategy:
     type: custom:domov-room
     room: pracovna
   ```

   Stránku s grafy teploty a vlhkosti udělá totéž s řádkem `page: climate` u `strategy`.

3. Na úvodní stránku přidejte kartu **Domov – Pokoj** a vyberte „Co se v pokoji děje“. Potřebuje u pokoje `activity`, senzor s krátkým textem.

Automatickou stránku nejde upravit tužkou, HA to nedovolí. Cokoli navíc patří u pokoje do `sections`: je to seznam sekcí s `title` a `cards`
zapsanými stejně jako v dashboardu. Kdo chce mít stránku celou ve svých rukou, udělá obyčejnou stránku a poskládá ji z karet.

## Karty

Ve výběru karet jsou pod názvem „Domov – …“. Když tam vyberete entitu, HA rovnou nabídne tu, která se k ní hodí. Nastavení, které ke kartě nepatří,
karta odmítne a napíše, co umí.

| Karta | Co ukazuje | Hlavní nastavení |
|---|---|---|
| `domov-room` | něco z pokoje v `domov.yaml` | `room`, `show` |
| `domov-device` | zařízení, pozná se podle entity | `entity`, `place` |
| `domov-button` | nízké tlačítko | `entity` nebo `tap_action`, `confirm`, `lock` |
| `domov-media` | přehrávač nebo jen hlasitost | `entity`, `show`, `place`, `volume` |
| `domov-network` | zařízení v síti, Wi-Fi bod, jeho připojení | `entity`, `show` |
| `domov-people` | kdo je doma | `people` |
| `domov-camera` | snímek návštěvy z kamery | `index` |
| `domov-tile` | cokoli jiného s vlastním textem a barvou | `entity`, `value`, `label`, `color` |

`domov-room` podle `show`: `activity` co se v pokoji děje · `climate` teplota a vlhkost · `temperature` · `humidity` · `opening` okno nebo dveře ·
`dehumidifier` odvlhčovač s časovačem · `air_quality`.

`domov-device` podle entity: světlo a zásuvka (klepnutí na ikonu přepíná) · cokoli s `timer` je zásuvka s časovačem · `binary_sensor` okno, dveře nebo
únik vody · `input_boolean` režim domu · `weather` venku · sušička s `phase`, `end`, `program` · `show: offline` zařízení, které neodpovídá.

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
  - green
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

Text, ikona i barva můžou být seznam pravidel. Platí první, které sedí; samotný text na konci je výchozí:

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
být i atribut, výpočet nebo seznam entit, z nichž stačí jedna. Další podmínky, které musí platit zároveň, patří pod `if`. Výsledek je v `text`, `icon` nebo `color`.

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

### Starší verze

`custom:domov-tile` s `kind` z verzí 0.1 a 0.2 funguje dál, jen se neupravuje tužkou.

## Vývoj

```
node --test tests/tile.test.mjs
python -m pytest -q
```
