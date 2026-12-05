# A300 eChip-project — volledige projectcontext

> Dit bestand is bedoeld voor een **nieuwe Claude Code sessie** die in deze map begint.
> Het bevat alle beslissingen, de hardware die Nemo heeft, de stand van zaken op 16-11-2026,
> en het eindbeeld van de architectuur. Lees dit vóór je iets gaat voorstellen — er zijn
> onderweg al een paar keer koers-correcties geweest.

---

## 0. TL;DR

- **Wat:** Keiser **A300**-krachtmachines koppelen aan Fyzzy, net zoals de A400 dat al doet via de Hub.
- **Waarom lastig:** de A300 heeft **geen** live Hub. Data zit op een losse **eChip** (DS1996 1-Wire-chip, family `0x0C`, 8 KB NV-RAM) die je in de machinepoort steekt. Keiser documenteert het datamodel openlijk; de WebUSB-lib is MIT.
- **Doel (Nemo):** *"Ik wil live kunnen inzien, dat is het hele doel van dit project."* Dus **niet** eChip-batch-syncen, maar een live-tap per machine die direct doorstreamt naar de Bridge → Fyzzy.
- **Huidige stand (16-11-2026):**
  - Bench-test geslaagd: eChip via Mac + DS9490R + iButtonShop Blue Dot + `@keiser/echip-webusb` gelezen (chip-ID `6B0000004E15120C`, type 12 = dataChip). De hele leesketen werkt dus buiten de A300 om.
  - Vrijdag **20-11-2026** gaat Nemo naar een locatie met een A300 om te checken of er daadwerkelijk data uit de RJ-poort van de machine komt (pinout meten, presence pulse, geheugendump).
- **Eindbeeld architectuur:** per A300 een ESP32 met POE die als 1-Wire **slave** (eChip-emulator via OneWireHub) in de RJ11-poort hangt, UTP-kabels lopen langs de bestaande luchtdrukslangen naar een POE-switch in de compressorruimte, Bridge pakt die 4-16 ESP32's op via WiFi/Ethernet, en pusht realtime naar Fyzzy.

---

## 1. Doel van het project (in Nemo's woorden)

- *"Mijn idee is om later, zonder esp, de kabels van de a300 machines rechtstreeks naar de bridge te laten lopen, daarmee hebben we het stroom probleem dan ook opgelost namelijk."* — initial idee (16-11)
- *"ik wil live kunnen inzien, dat is het hele doel van dit project."* — hard requirement
- *"we kunnen de bridge namelijk bij de compressor van Keiser plaatsen waar toch al vanaf elke machine een luchtdruk slang naartoe gaat, we kunnen langs die slang een RJ11 kabel leggen."* — infrastructuur-inzicht
- *"In de toekomst wil ik hier een eigen printplaat voor ontwikkelen. Met deze oplossing zorg je ervoor dat de bridge het verbindingspunt met onze fyzzy app blijft."* — langetermijnvisie

---

## 2. Architectuur-eindbeeld

```
   A300 #1 (RJ11)              A300 #2              A300 #3 ... #N
       │                          │                       │
       │ (UTP langs bestaande      │                       │
       │  luchtdrukslang)          │                       │
       ▼                          ▼                       ▼
  ┌──────────┐              ┌──────────┐             ┌──────────┐
  │ ESP32    │              │ ESP32    │             │ ESP32    │
  │ +POE     │              │ +POE     │             │ +POE     │
  │ +1-Wire  │              │ +1-Wire  │             │ +1-Wire  │
  │ slave    │              │ slave    │             │ slave    │
  │ emulator │              │ emulator │             │ emulator │
  └────┬─────┘              └────┬─────┘             └────┬─────┘
       │                         │                        │
       └───────────┬─────────────┴────────────┬───────────┘
                   │                          │
                   ▼                          ▼
             ┌──────────────────────────────────────┐
             │   POE-switch (compressorruimte)      │
             └──────────────┬───────────────────────┘
                            │
                            ▼
                     ┌──────────────┐
                     │    Bridge    │  ← zelfde doos als Keiser Hub-bridge
                     │ (Fyzzy Pi)   │
                     └──────┬───────┘
                            │ (WAN/4G, bestaande cert-pad)
                            ▼
                      Fyzzy cloud
```

**Waarom zo (de belangrijkste constraint):** 1-Wire is **single-master**. Je kunt niet
meerdere A300's op één USB-1-Wire-adapter op de Bridge hangen — elk ding dat de bus
aanstuurt moet alleen zijn. Dus per A300 één microcontroller. Dat werd pas duidelijk
nadat Nemo eerst "Bridge-direct met 1 USB-adapter en 4-weg tap" had voorgesteld (HL-RJ12-4X
als multi-tap). Dat gaat niet werken; vandaar ESP32-per-machine.

**Waarom slave-emulator (OneWireHub) en geen master-reader?** Omdat Nemo *live* wil zien:
als de ESP32 de eChip emuleert, dan **schrijft** de A300 na elke rep in zijn geheugen alsof
het de echte chip is → ESP32 vangt die writes direct op en pusht ze realtime naar de Bridge.
Een master-reader zou alleen een statische chip kunnen lezen (recon-gereedschap), dat is
nuttig voor de PoC maar niet voor de live-oplossing.

**Waarom POE?** Bij de A300 is géén stopcontact. Luchtdrukslangen lopen al door de zaal
naar de compressor — daar wil Nemo de POE-switch en de Bridge plaatsen. ESP32 trekt ~1W,
ruim binnen 802.3af (15W) spec.

---

## 3. Architectuur-evolutie — waarom het is zoals het is

| Datum | Idee | Waarom verworpen / aangepast |
|---|---|---|
| ~27 oktober | Oorspronkelijk plan: **ESP32 als 1-Wire master**, chip erin, lezen + emuleren als productpad (zie `a300-project-guide.html` §8). | Fase-1 bench-tool; voor productie te duur per machine (eigen stroom/firmware). |
| 16-11 vroeg | **Bridge-direct**: alle A300-kabels naar één USB-1-Wire-adapter op de Bridge, geen ESP32 per machine. | 1-Wire = single-master. Je kunt niet vier A300-bussen parallel op één adapter hangen zonder bus-conflicten. |
| 16-11 vroeger | **HL-RJ12-4X als multi-tap**: 4 machines naar 1 breakout naar 1 adapter. | Dezelfde reden: single-master. Ook: Bridge zou als slave moeten emuleren naar meerdere masters tegelijk = chaos. |
| 16-11 later | **ESP32-per-machine met offline-sync** (ESP32 bufferen tot WiFi-contact). | Nemo: *"ik wil live kunnen inzien"* — geen batch. |
| 16-11 eind | **ESP32-POE-per-machine → POE-switch → Bridge als aggregator** = huidige eindbeeld. | OK. |

---

## 4. Hardware die Nemo nu heeft (16-11-2026)

In huis, klaar voor de bench-test en de vrijdag-trip:

- 2× **ESP32 dev board** (ESP32-WROOM, CP2102 USB-seriëel)
- **Keiser eChips** (losse DS1996-chips in rode houder)
- **DS9490R** USB-1-Wire-adapter (Maxim/ADI, vendor `0x04FA` product `0x2490`)
- **iButtonShop Blue Dot** receptor (DS1402D-DR8, RJ11-plug) — dit is wat werkte in de bench-test (Keiser's eigen zwarte receptor-cable was defect)
- **HL-RJ12-4X** breakout (RJ12-jack naar header-pins, AliExpress — nuttig als pinout-tap, **niet** als multi-tap)
- **4-kanaals bi-directionele level converter** (3,3V ↔ 5V)
- Multimeter, breadboard, dupont-draden, 4,7 kΩ weerstand

**Mogelijke extra aankoop voor pilot (nog niet besteld):**
- **4× Olimex ESP32-POE-ISO** (~€30/st, open-source hardware, galvanisch geïsoleerd) → ~€120
- **POE-switch** (bijv. TP-Link TL-SG1005P, 5-poorts) → ~€50
- Totaal pilot: **~€170-200**

---

## 5. Status op 16-11-2026

**Werkt:**
- Bench-leesketen via Mac + DS9490R + Blue Dot + `@keiser/echip-webusb` — chip ID `6B0000004E15120C` gelezen als DataChip (type 12). Dev-server draait in de map `/Users/nemostrengman/nemostrengman.nl/projecten/keiser-echip-webusb/` (`NODE_OPTIONS=--openssl-legacy-provider npm start`, localhost:8080).
- ESP32-reader v2 firmware (`esp32-reader/esp32-reader.ino`) met multi-pin probe (GPIOs 4, 13, 14, 25, 26, 27), ROM-enumeratie + 512B memory-dump via standaard Read Memory-command (`0xF0` + 2-byte address) + family-code-hints voor DS1996/DS1904/DS2431.
- Locatie-trip runbook (`ONLOCATIE.md`) met 60-sec multimeter-check, bedrading per bus-voltage, pre-flight thuis met Blue Dot, troubleshooting-tabel.

**Nog niet gedaan:**
- Vrijdag-trip naar A300-locatie (gepland **vrijdag 20-11-2026**).
- Logic-analyzer capture van 1 rep (voor byte-offsets in `echip-parser.js`).
- `echip-parser.js` byte-offsets invullen (nu TODO-markers).
- OneWireHub DS1996-profiel toevoegen (of verifiëren of het al bestaat) — nodig voor slave-emulator.
- POE-pilot bestellen.
- Eigen PCB-ontwerp (optioneel; zie §7).

**Git-state:**
- Lokale branch `feature/a300-reader-v2` in `fyzzy-bridge` repo, commit `29a0915`: reader v2 + `ONLOCATIE.md`.
- **Nog niet** naar GitHub gepusht (per `feedback_no_merge_main` + `feedback_ask_before_release` — bouw+verifieer vrij, release pas op expliciete toestemming).
- Twee WIP-wijzigingen op `main` (`README.md`, `a300-project-guide.html`) zijn bewust NIET aangeraakt.

---

## 6. Vrijdag 20-11-2026 — locatie-trip

Zie `ONLOCATIE.md` voor de volledige inprik-flow (5 minuten). Samengevat:

1. **60-sec multimeter-check** op de RJ12-pinnen van de A300. Als je >12V ziet: STOP.
2. **Bedrading per bus-voltage:** 5V-bus → level converter ertussen; 3,3V-bus → direct GPIO4.
3. **Flash & kijk:** ESP32 reader v2 via USB → serial monitor @115200 → zie je presence-pulse op GPIO4, ROM `0C XX XX XX XX XX XX XX`, family `0x0C`, geheugendump → PoC-vraag ("komt er data uit een A300?") beantwoord.
4. **Optioneel:** logic-analyzer capture van 1 rep → byte-offsets voor parser.
5. **Pre-flight thuis** (zondag/maandag): de hele keten valideren met Blue Dot + losse eChip zonder A300.

**Wat Nemo meeneemt terug:** pinout-tabel + serial-log met ROM + geheugendump. Bonus: scope-capture.

---

## 7. Fable 5.2 PCB-route — optie voor eigen bordje

**Context:** Nemo wil op termijn een eigen PCB (ESP32 + RJ11 + POE-PD + Ethernet-PHY) in plaats van Olimex-ESP32-POE-ISO forken. Anthropic's research-pagina (https://www.anthropic.com/research/claude-electronics-design) laat zien dat **Fable 5.2** al drie werkende prototypes heeft ontworpen, waaronder een voice-assistant hub met **Ethernet differential pairs + USB high-speed + 100-pin connector + geoptimaliseerde power supply (5V/3,3V)** — first-time-right op circuit-niveau, via Diode Computers als fab partner. Benchmark: 69% op Diode's PCB Gym (was 25% bij Fable 5), 83,5% op BenchCAD 2.1.

**Wat ligt dicht bij Nemo's spec:**
- ✅ Ethernet differential pairs (bewezen)
- ✅ Power supply met meerdere rails (bewezen)
- ✅ ESP32 integratie (triviaal voor dit niveau)
- ✅ 1-Wire aanvulling (triviaal)
- ⚠️ POE-PD (isolation + flyback-transformer) — **niet** expliciet in de demo's, extra complexiteit maar niet onbereikbaar
- ⚠️ Caveats van Anthropic zelf: "haven't been through electrical validation, antenna tuning, thermal testing, or certification"; "weren't designed for mass production"

**Praktische flow als Nemo deze route kiest:**
1. Nieuwe Claude Code sessie met **Fable 5.2** (`/model` → kies Fable).
2. Prompt met exacte spec: ESP32-WROOM-32E + LAN8720A PHY + RJ45 w/ magnetics + TPS23730 POE-PD + flyback + vrije GPIO → 6P6C RJ11 met 4,7kΩ pull-up. 4-laags, max 50×50mm. Levert: KiCad project (schematic + layout), BOM met LCSC-codes, Gerbers volgens JLCPCB naming, pick-and-place CSV.
3. Review in KiCad (DRC + 3D-view).
4. Order 5 proto's bij JLCPCB PCBA (~€40-60 all-in).
5. Fysieke validatie op bureau.

**Vangnet:** parallel 4× Olimex ESP32-POE-ISO bestellen voor de pilot zodat het pad niet blokkeert als Fable-route langer duurt.

---

## 8. Veiligheidspunten (uit `ONLOCATIE.md`)

- **60-sec multimeter-check verplicht** vóór ESP32 inschakelen. Bij 12V+ op een RJ12-pin: **niet aansluiten**, foto maken, raadplegen.
- **Level converter** nodig bij 5V-bus. ESP32 GPIO is 3,3V-only — directe 5V op GPIO = kapotte ESP.
- **4,7 kΩ pull-up** op data-lijn: alleen bij bench-test (zonder A300). Op de A300 zit al een pull-up in de bus — dubbele pull-up ongewenst.
- Nooit Keiser's eigen kabel knippen — altijd via RJ-breakout aftappen.

---

## 9. Code in deze map

| Bestand | Status | Wat |
|---|---|---|
| `README.md` | v1.1 | Beknopte repo-referentie + boodschappenlijst + teststappen. Verwijst voor de volledige projectgids naar `a300-project-guide.html`. |
| `a300-project-guide.html` | v1.1 | De originele projectgids (waarom, architectuur, kopen met links, bouwen, fasen, risico's). §8 beschrijft uitrol/productisatie — nu deels achterhaald door het Bridge/POE-eindbeeld maar nuttig als achtergrond. |
| `ONLOCATIE.md` | 16-11 | 1-pager inprik-flow voor vrijdag: pinout meten, bedrading, flash+read, pre-flight thuis, troubleshooting. |
| `esp32-reader/esp32-reader.ino` | v2 (16-11) | Multi-pin probe (GPIOs 4/13/14/25/26/27), herkent presence op élke bedrade pin, family-code-hints voor DS1996/DS1904/DS2431. **Dit is de reader voor vrijdag.** |
| `esp32-emulator/esp32-emulator.ino` | scaffold | OneWireHub slave-emulator — stand-in op DS2433, moet naar DS1996. **Dit wordt het eindproduct** (per-machine ESP32 die eChip emuleert). Nog niet werkend. |
| `echip-parser.js` | scaffold | Node ESM-module met Keiser's datamodel (`LocUnits`, `MachineSet`, `Precision`, `ForceUnit`) + TODO-byte-offsets. Draait straks op de Bridge. |
| `logo-fyzzy.svg` | asset | Voor de projectgids-PDF. |

---

## 10. Volgende stappen (geordend)

**Onmiddellijk / deze week:**
1. ✓ Reader v2 flashen op ESP32 (Nemo doet zelf)
2. ✓ Pre-flight thuis met Blue Dot (zondag/maandag)
3. **Vrijdag 20-11:** locatie-trip volgens `ONLOCATIE.md`

**Na vrijdag — afhankelijk van uitkomst:**
- Geheugendump → `echip-parser.js` byte-offsets afmaken (met logic-analyzer capture + MIT-lib broncode cross-check).
- OneWireHub DS1996-profiel toevoegen/verifiëren → `esp32-emulator.ino` werkend krijgen op bureau (ESP32 emuleert eChip, A300 schrijft → ESP32 vangt op).

**Pilot / productisatie:**
- Olimex ESP32-POE-ISO besteld + POE-switch → pilot bij 1 locatie met 4 A300's.
- Bridge-code uitbreiden: WiFi/mDNS-discovery van ESP32's, aggregator-service, pipe naar bestaande Fyzzy-push-kanaal.
- Fable 5.2 PCB-sessie (optioneel, parallel aan Olimex-pilot).

---

## 11. Werkregels voor nieuwe sessie

- **Nooit mergen/pushen naar `main`** zonder expliciete toestemming (zie memory `feedback_no_merge_main`).
- **Ask before release:** bouw + verifieer vrij, maar tag/push/deploy pas na expliciete "release" van Nemo (zie memory `feedback_ask_before_release`).
- **Datums altijd verifiëren** met `date` — nooit uit het hoofd kalenderdagen (zie memory `feedback_verify_dates`).
- **Bridge nu niet aanraken** — A300-PoC loopt parallel, `fyzzy-bridge/main` heeft WIP-wijzigingen die we niet storen.
- **Taal:** antwoorden in het Nederlands; code-identifiers + technische termen in hun originele vorm.

---

## 12. Referenties

**In de Fyzzy-memory** (`/Users/nemostrengman/.claude/.../memory/`):
- `reference_a300_echip_poc.md` — korte project-reference (hoofdlijnen)
- `project_fyzzy_bridge.md` — hoofd-Bridge-project (deze A300-tak hangt eraan)
- `reference_keiser_hub_ws_stream.md` — A400-pad ter vergelijking (hoe doet de Hub het)
- `feedback_ask_before_release.md`, `feedback_no_merge_main.md`, `feedback_verify_dates.md`

**Keiser extern:**
- Dev-docs: https://dev.keiser.com/air/echip/
- MIT WebUSB-lib (bron voor byte-layout): https://github.com/KeiserCorp/Keiser.Air.eChip.WebUSB
- Chip System Manual (Rev I): https://manuals.keiser.com/Software/E-Card/Chip%20System%20Manual-Revision%20I.pdf
- Chip System PC Software Manual (CSV-exportvelden): https://manuals.keiser.com/Software/E-Card/Chip%20System%20PC%20Software%20Manual.pdf

**Hardware / libraries:**
- OneWireHub (slave-emulatie ESP32): https://github.com/orgua/OneWireHub
- Arduino OneWire (master): https://github.com/PaulStoffregen/OneWire
- DS9490R USB-1-Wire-adapter: https://www.analog.com/en/products/ds9490.html
- Olimex ESP32-POE-ISO: https://www.olimex.com/Products/IoT/ESP32/ESP32-POE-ISO/open-source-hardware

**Fable 5.2 / PCB-design:**
- Anthropic research: https://www.anthropic.com/research/claude-electronics-design
- JLCPCB PCBA: https://jlcpcb.com/
