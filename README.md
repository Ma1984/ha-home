# Domov

> Karty fungují s obyčejnými entitami a oblastmi HA. Vlhko, trend vlhkosti a denní rozsahy si doplněk počítá sám.
> Kdo má vlastní senzory (co se v pokoji děje, návštěvy z Frigate…), může je připojit navíc, viz [Senzory navíc](#senzory-navíc). Texty jsou jen česky.

Doplněk pro Home Assistant, který drží vzhled a nastavení domácích dashboardů na jednom místě. Obsahuje:

- **9 karet** ve stejném vzhledu (pokoj, zařízení, tlačítko, přehrávač, síť…), každá má v editoru jen svoje pole,
- **automatické stránky** složené z oblastí v HA: přehled, klima, světla, televize a hudba a stránka každého pokoje, dál upravitelné tužkou,
- **sekci „Domov – Pokoj“**, která složí karty pokoje sama a jde převést na běžnou,
- **soubor `config/domov.yaml`** s hranicemi, velikostmi a doplňujícími údaji o pokojích, společný pro všechny dlaždice,
- **výpočet klimatu pokojů** (vlhko a riziko plísně, trend, chladno a teplo, rozsahy dne) podle hranic ze stejného souboru,
- **motiv Domov** (světlý i tmavý), který jde upravit ve stejném souboru,
- **blueprinty** pro automatizace: upozornění na stav, ovladač se stmíváním a barvami.

## Instalace

1. Nastavení → Marketplace → Přidat z odkazu → `Ma1984/ha-home`, kategorie Integrace.
2. Nastavení → Zařízení a služby → Přidat integraci → **Domov**.

## Co kde opravit

| Chci změnit | Kde |
|---|---|
| velikost písma, sílu barev, výšku pruhu | `tiles:` v `domov.yaml` |
| čidlo, které jsem vyměnil, nové okno, odvlhčovač, světlo | Nastavení → Zařízení a služby → Domov |
| od kdy se upozorňuje | `limits:` a `comfort:` v `domov.yaml` |
| barvy a zaoblení celého dashboardu | `theme:` v `domov.yaml` |
| kdo smí na zamčená tlačítka | `access:` v `domov.yaml` |
| jednu dlaždici nebo stránku | v dashboardu, tužkou a „+“ |

`domov.yaml` jde upravit v Nastavení → Zařízení a služby → Domov → Nastavit, nebo jakýmkoli editorem souborů. Změna se projeví do
čtvrt minuty sama, bez restartu a bez obnovení stránky. Když je v souboru chyba, platí dál poslední správná verze a chyba je vidět
v Nastavení → Systém → Opravy, i po restartu. Při ukládání z HA zůstane předchozí verze v `domov.yaml.bak`.

## Místnosti a komponenty

Místnost je **oblast v HA**. Co v ní je, pozná doplněk většinou sám: teploměr a vlhkoměr, okna, světla, ventilátory, termostat, kameru, Wi-Fi bod i slabé baterie.
Zbytek se přidá v **Nastavení → Zařízení a služby → Domov → Přidat**. Vyberete místnost a zařízení, dlaždice, výpočty i časovač se udělají samy:

| Komponenta | Co přidá |
|---|---|
| Teplota, vlhkost a vzduch | dlaždici, stránku s grafy a upozornění, kdy vyvětrat; znečištění je senzor VOC, prachu nebo CO₂ |
| Okno nebo dveře | jestli je otevřeno a kdy to bylo naposledy; může jich být víc |
| Odvlhčovač nebo sušák | zásuvku, která se sama vypne, bez pomocníka a automatizace |
| Světlo | zásuvku, která svítí (stromeček), nebo jiný název a ikonu světla |
| Spotřebič | sušičku, pračku nebo myčku se stavem a koncem programu |
| Jiná dlaždice, Vlastní karta | cokoli dalšího na stránku místnosti |
| Místnost | jiný název a ikonu, a co na stránce neukazovat |

Komponentu jde kdykoli upravit nebo smazat na stejném místě, bez restartu. Pokoje zapsané dřív v `domov.yaml` se na komponenty převedou samy při prvním startu
nové verze, `rooms:` pak jde ze souboru smazat. Zápis v souboru dál funguje a komponenta má před ním přednost.

### Odvlhčovač nebo sušák v zásuvce

Zásuvka přidaná jako komponenta se po zapnutí (z dlaždice, tlačítkem i z automatizace) sama vypne za nastavený počet minut, jinak za hodinu. Kdy to bude, říká senzor
`sensor.domov_<pokoj>_odvlhcovac_do`. Odpočet přežije restart HA, a když zásuvka zrovna neodpovídá, doplněk ji zkouší vypnout každou minutu. Jinou dobu nastaví akce
`domov.turn_on_for` (`entity_id`, `minutes`).

### Automatické stránky

1. Nastavení → Dashboardy → Přidat dashboard → **Nový dashboard od začátku**, adresa třeba `dashboard-domov`.
2. Do `domov.yaml` napište `dashboard: dashboard-domov`.

Doplněk do něj založí stránky Domů, Klima, Světla, Odvlhčovače, Televize a hudba a jednu pro každý pokoj. Jsou to **obyčejné stránky s automatickými sekcemi**:

- co je v automatické sekci, mění se samo podle oblastí v HA,
- vedle ní jde tužkou přidat vlastní sekce a karty, přesouvat je a mazat,
- automatickou sekci jde v jejím menu převést na ruční,
- pro nový pokoj přibude stránka sama; co už existuje, doplněk nemění, a smazaná stránka se nevrátí.

Každý pokoj má stejné pořadí a ukáže jen to, co v něm je: závady → teplota a vlhkost, okno, kvalita vzduchu, čidlo vody, termostat → světla → odvlhčovač →
ventilátor nebo čistička → kamera → Wi-Fi bod → vlastní `sections`. Grafy za 24 hodin se otevřou klepnutím na teplotu. Závada je slabá baterie nebo čidlo, které neodpovídá, a ukáže se,
jen když nastane.

Zařízení, které na stránku nepatří (kontrolka ventilátoru, LED routeru), se skryje v HA u entity, nebo v `domov.yaml` u pokoje položkou `hide: [light.kontrolka]`.
Tak se vyřadí i dvířka sušičky, která by se jinak tvářila jako okno. Co je v `sections` pokoje, se podruhé neukáže.

Zásuvka, která má být mezi světly (stromeček, světýlka), se připíše k pokoji: `lights: [{ entity: switch.stromecek, name: Stromeček }]`. Přidá se ke světlům
z oblasti a počítá se i do souhrnu. Co otevře Wi-Fi bod v pokoji, říká `network.pages` podle jména pokoje.

| Sekce | Co ukazuje |
|---|---|
| `custom:domov-room` + `room` | pokoj; `page: climate` teplota a vlhkost s grafy |
| `custom:domov-house` + `show` | `summary` souhrn · `rooms` místnosti · `climate` · `lights` · `dehumidifiers` · `media`; `hide: [garaz]` vynechá pokoje |

### Nová stránka pokoje

1. V dashboardu přidejte stránku s motivem **Domov**.
2. Zvolte **Vytvořit sekci → Automatická sekce → Domov – Pokoj** a vyberte pokoj. Umí ukázat senzory, světla a odvlhčovač, nebo teplotu a vlhkost s grafy.
3. Kdo chce karty upravovat po jedné, zvolí v menu sekce ⋮ → **Převést na ruční sekci**. Pak má každá dlaždice svoji tužku a sekce svoje „+“.
4. Další věci přidejte přes „+“, třeba kartou **Domov – Zařízení**.
5. Na úvodní stránku přidejte kartu **Domov – Pokoj** a vyberte „Co se v pokoji děje“.

Dokud je sekce automatická, mění se sama podle oblasti a `domov.yaml`. Po převodu zůstanou karty, jak jsou, čidla si ale berou odtamtud dál, takže po výměně
čidla stačí opravit jedno místo.

### Klima pokojů

Pro každou místnost s komponentou a každou oblast, která má v HA vybraný teploměr nebo vlhkoměr, vytvoří doplněk senzory. Dlaždice si je berou samy, nic se nikam nezapisuje.

| Senzor | Co říká |
|---|---|
| `sensor.domov_<pokoj>_vlhko` | V pořádku · Zvýšená · Vysoká – vyvětrej · Vysoká – zapni odvlhčovač |
| `sensor.domov_<pokoj>_trend_vlhkosti` | jak rychle vlhkost stoupá nebo klesá |
| `sensor.domov_<pokoj>_teplota_stav` | 0 v pořádku, ±1 mírně, ±2 moc chladno nebo teplo; jen když je v souboru `comfort` |
| `sensor.domov_<pokoj>_otevreno` | kdy se okno nebo dveře naposledy otevřely, v atributech i kdy se zavřely |
| `sensor.domov_dnes` | v atributech rozsah teploty a vlhkosti dne a změna teploty za hodinu pro všechny pokoje |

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

Hranici vlhkosti jde změnit i pro jednu místnost, v komponentě Teplota, vlhkost a vzduch. Kde se vaří nebo sprchuje, zapněte tam i počítání nejnižší vlhkosti za hodinu.

Vlhkost v rohu je odhad: roh obvodové zdi má teplotu venku + 70 % rozdílu dovnitř. „Vyvětrej“ se píše, jen když je venku aspoň o 1 g/m³ vody méně než
v pokoji, jinak „zapni odvlhčovač“. Bez `weather` rozhoduje jen vlhkost v pokoji. Vzorce jsou v `custom_components/domov/climate_math.py`.

**Kvalita vzduchu** má pět stupňů, upozorňuje se od třetího (`limits: { pollution_level: 3 }`):

| Senzor | 1 do | 2 do | 3 do | 4 do |
|---|---|---|---|---|
| VOC (ppb) | 65 | 220 | 660 | 2200 |
| VOC (µg/m³) | 300 | 1000 | 3000 | 10000 |
| prach PM2.5 a PM1 (µg/m³) | 10 | 20 | 25 | 50 |
| prach PM10 (µg/m³) | 20 | 40 | 50 | 100 |
| CO₂ (ppm) | 800 | 1000 | 1400 | 2000 |

### Senzory navíc

Nic z toho není potřeba. Senzor zapsaný tady má přednost před tím, co si doplněk počítá sám:

| Kam | Položka | Co má senzor vracet | Bez něj |
|---|---|---|---|
| pokoj | `activity` | krátký text, co se v pokoji děje | složí se z okna, světel a odvlhčovače |
| pokoj | `temperature_status` | 0 v pořádku, ±1 mírně, ±2 moc chladno nebo teplo | senzor doplňku podle `comfort`, jinak hranice `cold_below` a `warm_above` |
| pokoj | `mold_risk` | text začínající „Vysoká“, případně se slovem „vyvětrej“ | senzor doplňku |
| pokoj | `humidity_trend` | „Stoupá…“, „Klesá…“ nebo „Beze změny“ | senzor doplňku |
| okno | `opening: memory` | začátek názvu pomocníků `input_datetime.…_otevreno` a `…_zavreno` | senzor doplňku |
| `sources` | `temperatures_today` | atributy `<pokoj>`, `<pokoj>_vlhkost` s rozsahem dne, `<pokoj>_zmena` °C/h | senzor doplňku |
| `sources` | `outdoor_air` | atributy `color`, `icon_num` | slovo o počasí |
| `sources` | `camera_visits` | atribut `navstevy`: seznam `id`, `od`, `do` z Frigate | obrázek entity |

`activity_colors:` říká, jakou barvu má který text z `activity` (pravidla se slovy `contains`, `starts`, `state`, `not`). `offline_names:` mění názvy
v kartě nedostupného zařízení.

## Karty

Ve výběru karet jsou pod názvem „Domov – …“. Když tam vyberete entitu, HA rovnou nabídne tu, která se k ní hodí.

| Karta | Co ukazuje | Hlavní nastavení |
|---|---|---|
| `domov-room` | něco z pokoje (oblasti) | `room`, `show` |
| `domov-house` | celý dům: teplota, světla, co hraje, odvlhčovače | `show` |
| `domov-device` | zařízení, pozná se podle entity | `entity`, `place` |
| `domov-button` | nízké tlačítko | `entity` nebo `tap_action`, `confirm`, `lock` |
| `domov-media` | přehrávač nebo jen hlasitost | `entity`, `show`, `place`, `volume` |
| `domov-network` | zařízení v síti (`device_tracker` nebo AsusRouter), Wi-Fi bod, jeho připojení | `entity`, `show` |
| `domov-people` | kdo je doma | `people` |
| `domov-camera` | obrázek `image` nebo `camera`, návštěva z Frigate | `entity`, `index` |
| `domov-tile` | cokoli jiného s vlastním textem a barvou | `entity`, `value`, `label`, `color` |

`domov-room` podle `show`: `activity` co se v pokoji děje · `climate` teplota a vlhkost · `temperature` · `humidity` · `opening` okno nebo dveře ·
`dehumidifier` odvlhčovač s časovačem · `air_quality`.

`domov-device` podle entity: světlo a zásuvka (klepnutí na ikonu přepíná) · ventilátor nebo čistička s režimy a rychlostmi · termostat s tlačítky − a + · sekačka · cokoli s `timer` je zásuvka s časovačem · `binary_sensor` okno, dveře nebo
únik vody · `input_boolean` režim domu · `weather` venku · sušička, pračka nebo myčka s `end`, `phase`, `program` · `show: offline` zařízení, které neodpovídá.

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

## Kontrola nesmyslů

| Kde | Co se stane |
|---|---|
| překlep, neznámá barva, číslo mimo rozsah, neúplné pravidlo v kartě | místo dlaždice je „Chyba nastavení“, při úpravě stránky i s vysvětlením |
| entita nebo akce, která neexistuje, nastavení bez účinku | červený řádek na dlaždici, jen při úpravě stránky |
| chyba v `domov.yaml` | z HA se soubor neuloží a ukáže se, co je špatně; při úpravě jinde platí poslední správná verze a chyba je v Opravách |
| v `domov.yaml` neexistující entita, oblast nebo uživatel, prohozená teplota a vlhkost, stejné čidlo ve dvou pokojích | upozornění v Opravách, soubor se používá |

Uložit kartu s chybou HA dovolí, náhled v editoru ale chybu ukáže hned.

## Starší verze

`custom:domov-tile` s `kind` z verzí 0.1 a 0.2 funguje dál, jen se neupravuje tužkou.

## Vývoj

```
node --test tests/tile.test.mjs
python -m pytest -q
```
