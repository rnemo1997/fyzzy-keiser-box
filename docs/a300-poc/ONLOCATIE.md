# A300 inprik-flow — voor op locatie

Doel: op locatie binnen ~5 minuten een ROM + geheugendump van een eChip op de bus, zonder iets te slopen.

> **Scope**: de ESP32 is hier **recon-gereedschap**, geen eindproduct. We willen beantwoorden: *kunnen we überhaupt data uit een A300 krijgen?* Zodra we pinout + presence + een geheugendump hebben, kan de Bridge het later overnemen via een USB-1-Wire-adapter (zie footer). De Bridge raken we nu niet aan.

> **Pre-flight thuis** (zie onderaan) eerst doen. Daar check je dat de hele keten ESP32↔level-converter↔RJ12-breakout werkt met je Blue Dot receptor + een losse eChip. Op locatie is dan alleen nog de A300-pinout een onbekende.

---

## Spullen

- ESP32 (geflasht met `esp32-reader/esp32-reader.ino` v2 — multi-pin probe)
- Laptop + USB-kabel naar ESP32
- HL-RJ12-4X breakout (RJ12-jack → header-pins)
- RJ12-kabel die in de A300-poort past (de kabel waar de Keiser-dongle normaal aan hangt)
- 4-kanaals bi-directionele level converter (3.3V ↔ 5V)
- Multimeter
- 4,7 kΩ weerstand
- Dupont-draden, breadboard
- Powerbank *(optioneel — ESP32 hangt sowieso aan laptop-USB)*
- Blue Dot + eChip *(optioneel, als sanity-check je ESP32 het nog doet)*

---

## Stap 1 — Pinout meten (60 seconden, verplicht)

1. **A300 aan**, nog niets anders verbonden.
2. **A300-kabel → RJ12-jack van de HL-breakout**. De andere jack blijft leeg.
3. Multimeter op **DC Volt**, zwart op chassis van de A300 (of het metalen schroefje van de behuizing).
4. Rode multimeter-probe op elke header-pin (1 t/m 6) van de breakout. Noteer:

| RJ12-pin | Idle-spanning | Soort signaal |
|---|---|---|
| 1 | ___ V | |
| 2 | ___ V | |
| 3 | ___ V | |
| 4 | ___ V | |
| 5 | ___ V | |
| 6 | ___ V | |

Interpretatie:
- **0 V** → dat is GND
- **constant ~3,3 of ~5 V** → data-lijn in idle-hoog (1-Wire). Onthoud dit nummer.
- **constant hogere spanning (bv. 5 V zonder data-dips)** → mogelijk Vcc/voeding
- **constant ~12 V of hoger** → **NIET aansluiten** op ESP32 / level-converter. Stop, foto maken, mij raadplegen.
- **fluctuerend / rare waarde** → waarschijnlijk serieel of iets anders. Noteer en stop.

> **Snel-check data-lijn**: als je bij een pin ~3-5 V ziet, raak de eChip kort aan tegen de A300-reader of doe één rep op de machine → de spanning moet kort "dippen" (activity). Dat bevestigt 1-Wire.

**Alleen doorgaan als je GND én data-pin zeker weet.** Twijfel = stoppen.

---

## Stap 2 — ESP32 aansluiten (90 seconden)

Bus-spanning bepaalt de bedrading:

### Variant A — bus is 5 V (verwacht)

```
  RJ12 data-pin ──┬── 4,7 kΩ ── 5 V (bus-Vcc als die er is, anders laten)
                  │
                  └── level-converter HV-kant (HV1)
                                   │
                                   └── LV1 ── GPIO4 van ESP32
  RJ12 GND-pin ────────── GND van ESP32 ─── GND van beide kanten level-converter
  ESP32 3V3 ────────────── LV (level-converter laagspannings-referentie)
  ESP32 5V ──────────────  HV (level-converter hoogspannings-referentie)
```

> De pull-up zit al op de bus (A300 heeft 'm), dus de 4,7 kΩ is **alleen** nodig als je zonder A300 test (pre-flight op bureau). Voor de echte test op de A300: laat 'm weg — anders twee pull-ups op dezelfde bus.

### Variant B — bus is 3,3 V

```
  RJ12 data-pin ── (optioneel 4,7 kΩ naar 3V3) ── GPIO4 ESP32
  RJ12 GND-pin ───── GND ESP32
```

Level converter overslaan.

---

## Stap 3 — Flashen & kijken (30 seconden)

1. ESP32 via USB aan laptop.
2. Serial monitor @ **115200 baud** openen (Arduino IDE, `arduino-cli monitor -p /dev/cu.SLAB_USBtoUART -c baudrate=115200`, of een tool als `screen`/`minicom`).
3. Je ziet:
   ```
   === A300 eChip reader (1-Wire multi-pin probe, v2) ===
   probing GPIOs: 4, 13, 14, 25, 26, 27
   ```
   De firmware test álle genoemde GPIOs — mocht je per ongeluk een andere pin bedraden dan GPIO4, dan vindt 'ie 'm toch.

4. **Chip aanwezig?** Steek een echte eChip in de A300-poort (indien mogelijk — anders doorgaan naar stap 4). De reader rapporteert:
   ```
   >>> presence on GPIO4 — enumerating devices:
   device ROM: 0C XX XX XX XX XX XX XX
     family code: 0x0C (12 dec) — DS1996 (Keiser dataChip)
     memory (0x00..1FF):
       0000: ...
   ```
   De dump bewaar je — dat is de referentie waar `echip-parser.js` straks tegenaan draait.

---

## Stap 4 — Schrijfactie opvangen (optioneel, 2 minuten)

Als je een logic analyzer bij je hebt (LOGIC8 + PulseView, 1-Wire-decoder):
1. Probes op data + GND via de breakout.
2. eChip in de A300-poort.
3. **Eén rep doen** op de A300.
4. Capture stoppen, exporteer als `.sr` of CSV. Die sturen we samen door de decoder — daaruit halen we de exacte byte-offsets voor `echip-parser.js`.

Zonder logic-analyzer kan ook: de reader-firmware dumpt het geheugen voor/na een rep. Diff = de bytes die een MachineSet-record vormen.

---

## Pre-flight thuis (doe dit ZONDAG of MAANDAG)

Je kunt stap 2 + 3 **nu al** valideren op je bureau, zonder A300:

1. Blue Dot receptor (DS1402D-DR8) heeft een RJ11-plug — past in de HL-RJ12-4X (6P6C accepteert ook 6P4C).
2. Prik een losse eChip (DS1996) tegen de twee pinnen van de Blue Dot.
3. Level converter wel of niet nodig? De Blue Dot heeft geen eigen pull-up — plaats de 4,7 kΩ pull-up naar 3V3 en sluit direct aan op GPIO4 (geen level converter).
4. Serial monitor → je moet de ROM zien, family code `0x0C`, en een dump.

Als dit werkt: je hardware/firmware is OK. Je weet vrijdag dat eventuele problemen alleen pinout- of bus-voltage-gerelateerd zijn — scheelt enorm in het debuggen onder tijdsdruk.

---

## Als iets misgaat

| Symptoom | Vermoedelijke oorzaak | Actie |
|---|---|---|
| `(no presence on any probed GPIO)` | Data-pin verkeerd geïdentificeerd / bedrading los / bus is niet 1-Wire | Multimeter opnieuw. Misschien is het serieel — foto van de dump + stop. |
| `!! ROM CRC mismatch` | Spanning niet goed (level-converter?) / ruis / verkeerde pull-up | Verifieer level-converter voltage-referenties; probeer met 2,2 kΩ pull-up |
| Family code anders dan `0x0C` | Je leest de RTC- of TZ-chip (code `0x24` / `0x2D`) | Prima, noteer. De dataChip komt er misschien bij als je de A300 iets laat doen. |
| Kapotte ESP32 (dood / rookt) | 12V+ op data-pin / level-converter overgeslagen bij 5V bus | **Stop**. Nieuwe ESP32 pakken, pinout opnieuw valideren. |

---

## Wat je mee terugneemt van de locatie

Minimaal:
- Volledig ingevulde pinout-tabel (stap 1)
- Serial-log met ROM + family code + eerste geheugendump (stap 3)
- *(bonus)* Logic-analyzer capture van één rep (stap 4)

Met die 3 dingen kunnen we `echip-parser.js` lokaal afmaken en de volgende fase voorbereiden. De PoC-vraag — *"komt er data uit een A300?"* — is dan beantwoord.

---

## Toekomst-architectuur (na recon, dus NIET nu)

Als blijkt dat de A300 inderdaad bruikbare data geeft, is het idee om de ESP32-per-machine helemaal over te slaan: elke A300-kabel loopt rechtstreeks naar de Bridge, die met een USB-1-Wire-adapter (bv. DS9490R) alle poorten uitleest. Voordelen:

- Geen stroomvoorziening per machine nodig (de Bridge hangt toch al aan 230 V)
- Geen firmware per ESP32 te onderhouden
- Eén cert-pad: alle data gaat via het Bridge-kanaal dat er al is

De recon-stappen hieronder blijven dan nog steeds de basis — de pinout en het geheugenmodel zijn hetzelfde, of je nou een ESP32 of de Bridge als 1-Wire-master gebruikt.
