# A300 eChip PoC — test-kit & recon

> **Projectcontext voor nieuwe Claude-sessie:** `CLAUDE.md` in deze map. Bevat alle beslissingen, de huidige architectuur (ESP32-POE per A300 → POE-switch → Bridge), hardware-inventaris, status 16-11-2026, werkregels, en volgende stappen. **Lees dat eerst.**
>
> **Volledige projectgids:** `a300-project-guide.html` → `voorstellen/mijnfysio-docs/Fyzzy-A300-Projectgids.pdf`
> (waarom, originele architectuur, wat kopen met links, wat bouwen, de fasen, risico's). Deze README is de beknopte repo-referentie.
>
> **Uitrol/productisatie** (eigen PCB, batterij vs. voeding uit de poort, sniffen vs. emuleren, P1-kastje) staat in de projectgids **§8 — Fase 2**. Let op: het eindbeeld is 16-11 bijgesteld naar ESP32-POE-per-machine (zie `CLAUDE.md` §2-3).

Doel: bewijzen dat we de **Keiser A300** via de RJ/1-Wire-poort kunnen uitlezen
(en uiteindelijk de eChip kunnen **emuleren**), zodat de data net als de A400 in
Fyzzy komt. Dit mapje bevat alles om op de testlocatie te beginnen.

> Architectuur-eindbeeld: **ESP32 (dom, per machine) → Bridge (parse + sync) → Fyzzy**.
> ESP32 leest/emuleert 1-Wire en stuurt **ruwe geheugenpagina's** door; de Bridge
> draait de parser (`echip-parser.js`) en pusht naar Fyzzy via het bestaande kanaal.
> Voor de eerste test heb je de Bridge nog NIET nodig — alleen ESP32 + laptop.

## Inhoud
| Bestand | Wat |
| --- | --- |
| `esp32-reader/esp32-reader.ino` | ESP32 als 1-Wire **master**: vindt chips, print ROM + family-code + geheugen (stap 2/3). |
| `esp32-emulator/esp32-emulator.ino` | ESP32 als 1-Wire **slave** (OneWireHub): bootst de eChip na, dumpt wat de A300 schrijft (stap 4). |
| `echip-parser.js` | Node-parser-scaffold: ruwe pagina's → `MachineSet` (draait straks op de Bridge). |

## Boodschappenlijst (kit)
- 2× **ESP32 dev board** — ESP32-WROOM (CP2102) + 2 USB-kabels — https://www.tinytronics.nl/en/development-boards/microcontroller-boards/with-wi-fi/esp32-wifi-and-bluetooth-board-cp2102
- **USB logic analyzer** — 8-kan, 24 MHz (LOGIC8) + gratis **PulseView/sigrok** (1-Wire-decoder) — https://www.tinytronics.nl/en/tools-and-mounting/tools/measuring/oscilloscopes-and-logic-analyzers/logic-analyzer-8-channel-usb
- **Logic level converter** 3,3 V ↔ 5 V, 4-kanaals bi-directioneel — alleen nodig als de bus 5 V blijkt (open-drain, past bij 1-Wire) — https://www.tinytronics.nl/en/communication-and-signals/level-converters/spi-i2c-uart-bi-directional-logic-level-converter-4-channel
- **RJ11/RJ12-breakout** naar schroefterminal (6P6C) + patchkabel — https://www.winford.com/products/brk6p6c4b.php (goedkoper via AliExpress)
- **Multimeter** (elke multimeter) + **4,7 kΩ** weerstand, dupont-draad, breadboard (elke elektronica-shop/starterkit).
- *(optioneel)* **DS9490R** USB-1-Wire-adapter — losse chip valideren met Keiser's MIT-library — https://www.ibuttonlink.com/products/ds9490r (datasheet: https://www.analog.com/en/products/ds9490.html). Companion: **DS1402D-DR8 "Blue Dot"-receptor** (RJ11) om een losse iButton tegenaan te houden/lezen — https://www.ibuttonshop.com/readers/ds1402d-dr8-blue-dot-reader. NB: dit is leesgereedschap voor een lósse chip, géén tap voor de A300-poort.
- 🔑 **Referentiechip** — hoeft GEEN Keiser-merkchip te zijn. De dataChip is een standaard **DS1996(L-F5+)** iButton (family `0x0C`, 8 KB NV-RAM). Een blanco DS1996 wordt door de A300 zelf geformatteerd (beide duimknoppen) en is dan bruikbaar. Generiek te koop: https://www.ibuttonshop.com/ds1996l-f5 (EU) · https://www.ibuttonlink.com/products/ds1996l (US) · Mouser/Digikey (`DS1996L-F5+`). Bevestig family `0x0C` met stap 2 vóór je er meerdere koopt. Evt. key-fob-houder **DS9093** om 'm fysiek in de slot te steken (niet nodig voor bus-tappen/emuleren).

## ⚠️ Veiligheid eerst — vóór je een ESP32 aansluit
1. **Meet de busspanning** op de datalijn (t.o.v. GND). 1-Wire kan **5 V** zijn.
2. ESP32-GPIO is **3,3 V**. Bij 5 V-bus → **level-shifter** ertussen (of een 3,3V-tolerante buffer). Direct aansluiten op 5 V = kapotte ESP32.
3. Tap af via de **RJ-breakout**, knip nooit Keiser's eigen kabel.

## Pinout vinden (vul in op locatie)
De A300-RJ is vermoedelijk de 1-Wire-bus (data + GND), mogelijk met Vcc. Meet en noteer:

| RJ-pin | Signaal (meten) | Spanning | Notitie |
| --- | --- | --- | --- |
| 1 | ? | | |
| 2 | ? | | |
| 3 | ? | | |
| 4 | ? | | |
| 5 | ? | | |
| 6 | ? | | |

Tip: GND = pin met 0 V t.o.v. machinechassis; dataline = idle-hoog (~3,3/5 V) met korte omlaag-pulsen bij activiteit; Vcc = constante spanning.

## Teststappen (volgorde)
1. **Recon (passief).** Logic analyzer (1-Wire-decoder) op data+GND. Zie je reset/presence-pulsen → het is 1-Wire. Noteer de pinout + spanning. *(Serieel i.p.v. 1-Wire? Dan draait het plan om — meld het, dan pas ik de aanpak aan.)*
2. **Echte chip lezen.** Flash `esp32-reader.ino`. Chip op de bus → seriële monitor toont **ROM + family-code** (1e byte; verwacht `0x0C`) en een geheugendump. Bewaar die dump. *(Of: DS9490 + `@keiser/echip-webusb` in Chrome, als cross-check.)*
3. **Machine zien schrijven.** Logic analyzer op de bus, echte chip erin, **doe één set** op de A300 → capture de schrijf-transactie. Exporteer de capture (`.sr`/CSV) — die sturen we samen door de decoder.
4. **Emuleren.** Flash `esp32-emulator.ino` (zet de juiste device-familie uit stap 2). ESP32 op de bus, **géén** fysieke chip. Doe een set → ziet de A300 'm als geldige chip en schrijft 'ie? De seriële monitor dumpt het geschreven geheugen. Lukt dit → de PoC staat.

## Wat we nog niet weten (in te vullen met stap 2-3)
- Exacte **DS-familie** van de dataChip (en de RTC/TZ-chips, codes 36/45) → bepaalt of OneWireHub 'm al kan.
- **Geheugen-layout** van een `MachineSet` (byte-offsets) → in `echip-parser.js` gemarkeerd met `TODO`, te vullen uit de capture + de MIT-broncode.
- Of de A300 **überhaupt schrijft** zonder geldige chip (daarom stap 3-4 met een echte chip als referentie).

## Keiser-manuals (datamodel + chip-feiten)
Bevestigen de A300-chip en geven het volledige datamodel:
- **Chip System & Display Module Manual (Rev I)** — chip = batterij-gevoede 1-Wire-geheugenchip (24 machines / 240 sets); opslag na 3 reps; chip-types rood=user, zwart/blauw/groen=timeset+tijdzone (= library-codes 12/36/45; RTC/TZ alleen voor de klok); blanco key = machine formatteert 'm (beide duimknoppen). https://manuals.keiser.com/Software/E-Card/Chip%20System%20Manual-Revision%20I.pdf
- **Chip System PC Software Manual** — de reader-dongle is een 1-Wire-adapter (USB óf serieel); documenteert de **volledige CSV-kolomuitvoer** (resistance, reps/"Pr", model, seat×4, sw-versie hex, serial 4×4, low/high power-test power·velocity·force·position, Loc-eenheidscode, PeakPwr W, Work J, distance). https://manuals.keiser.com/Software/E-Card/Chip%20System%20PC%20Software%20Manual.pdf

Die velddefinities + de `Loc`-eenheidscodes (0/1/3/5/7) staan nu in `echip-parser.js`; alleen de byte-offsets volgen uit de capture + de WebUSB-broncode.

## Referenties
- Keiser dev-docs: https://dev.keiser.com/air/echip/
- Keiser MIT-library (bron voor de byte-layout): https://github.com/KeiserCorp/Keiser.Air.eChip.WebUSB
- OneWireHub (slave-emulatie): https://github.com/orgua/OneWireHub
- Arduino OneWire (master): https://github.com/PaulStoffregen/OneWire
- DS9490R USB-1-Wire-adapter (alléén nodig voor de optionele chip-validatie; onze
  ESP32 doet 1-Wire native): https://www.analog.com/en/products/ds9490.html
  — NB: Maxim is overgenomen door **Analog Devices**, dus de maximintegrated.com-links
  in Keiser's docs (DS9490 + de AN5705 1-Wire-appnote/drivers) wijzen nu naar analog.com.
