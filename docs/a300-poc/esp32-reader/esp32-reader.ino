// A300 eChip PoC — ESP32 as 1-Wire MASTER (recon / read stage, multi-pin probe).
//
// v2 (2026-11-16): scans several GPIOs at once, so you don't need to know which
// RJ12-pin is the 1-Wire data line before you plug in. Any GPIO that gets a
// presence pulse is reported; devices on that pin are enumerated + dumped.
//
// Flash this, open Serial @115200, connect ESP32 to the HL-RJ12-4X breakout
// (see docs/a300-poc/ONLOCATIE.md for the wiring and the on-site flow).
//
// Library: "OneWire" by Paul Stoffregen (Arduino Library Manager).
//
// ⚠️ MEASURE THE BUS VOLTAGE FIRST. If the A300 1-Wire bus is 5 V, put a level
//    shifter between the bus and the GPIOs — ESP32 GPIO is 3.3 V only.
//
// Wiring per candidate pin: RJ12-data -> level-shifter LV-out -> GPIOxx,
//   RJ12-GND -> ESP32 GND. A 4.7 kOhm pull-up from each GPIO to 3V3 is harmless
//   even when the bus already has one.

#include <OneWire.h>

// Candidate GPIOs to probe. Keep away from strapping pins (0, 2, 5, 12, 15).
static const int CANDIDATE_PINS[] = {4, 13, 14, 25, 26, 27};
static const int NUM_PINS = sizeof(CANDIDATE_PINS) / sizeof(CANDIDATE_PINS[0]);

static const uint16_t DUMP_BYTES = 512;   // raise once the real chip capacity is known

static void hex(uint8_t b) { if (b < 16) Serial.print('0'); Serial.print(b, HEX); }

static const char *familyHint(uint8_t family) {
  // Keiser ChipType mapping (per PC Software Manual + dev docs):
  //   12 / 0x0C = dataChip (DS1996, 8 KB NV-RAM) -> the one we want
  //   36 / 0x24 = timeChip (DS1904 RTC)
  //   45 / 0x2D = tzChip   (DS2431 EEPROM, holds timezone offset)
  switch (family) {
    case 0x0C: return "DS1996 (Keiser dataChip)";
    case 0x24: return "DS1904 (Keiser RTC chip)";
    case 0x2D: return "DS2431 (Keiser TZ chip)";
    default:   return "unknown";
  }
}

// Dump memory using the generic "Read Memory" command (0xF0 + 2-byte address).
// Works for DS2431/DS2433/DS1996-style EEPROM/NVRAM. If it returns all 0xFF or
// garbage, the device uses a different read command — note the family code and
// look up the exact command in that family's datasheet.
static void dumpMemory(OneWire &ow, uint8_t *rom, uint16_t bytes) {
  Serial.print(F("  memory (0x00.."));
  Serial.print(bytes - 1, HEX);
  Serial.println(F("):"));
  ow.reset();
  ow.select(rom);
  ow.write(0xF0);        // Read Memory
  ow.write(0x00);        // address low
  ow.write(0x00);        // address high
  for (uint16_t i = 0; i < bytes; i++) {
    uint8_t b = ow.read();
    if (i % 16 == 0) {
      Serial.print(F("    "));
      if (i < 0x100) Serial.print('0');
      if (i < 0x010) Serial.print('0');
      Serial.print(i, HEX);
      Serial.print(F(": "));
    }
    hex(b); Serial.print(' ');
    if (i % 16 == 15) Serial.println();
  }
  Serial.println();
}

static bool probePin(int gpio) {
  OneWire ow(gpio);
  if (!ow.reset()) return false;   // no presence pulse -> nothing on this line

  Serial.print(F("\n>>> presence on GPIO"));
  Serial.print(gpio);
  Serial.println(F(" — enumerating devices:"));

  uint8_t rom[8];
  ow.reset_search();
  bool anyFound = false;
  while (ow.search(rom)) {
    anyFound = true;
    Serial.print(F("device ROM: "));
    for (int i = 0; i < 8; i++) { hex(rom[i]); Serial.print(' '); }
    Serial.println();

    uint8_t family = rom[0];
    Serial.print(F("  family code: 0x"));
    hex(family);
    Serial.print(F(" ("));
    Serial.print(family, DEC);
    Serial.print(F(" dec) — "));
    Serial.println(familyHint(family));

    if (OneWire::crc8(rom, 7) != rom[7]) {
      Serial.println(F("  !! ROM CRC mismatch (noise / wiring / voltage?)"));
      continue;
    }
    dumpMemory(ow, rom, DUMP_BYTES);
  }
  if (!anyFound) {
    Serial.println(F("  (presence pulse but no device enumerated — ROM-search failed)"));
  }
  return true;
}

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println(F("\n=== A300 eChip reader (1-Wire multi-pin probe, v2) ==="));
  Serial.print(F("probing GPIOs: "));
  for (int p = 0; p < NUM_PINS; p++) {
    Serial.print(CANDIDATE_PINS[p]);
    if (p < NUM_PINS - 1) Serial.print(F(", "));
  }
  Serial.println();
  Serial.println(F("place a known good eChip on the bus, or let the A300 do a write.\n"));
}

void loop() {
  bool any = false;
  for (int p = 0; p < NUM_PINS; p++) {
    if (probePin(CANDIDATE_PINS[p])) any = true;
  }
  if (!any) Serial.println(F("(no presence on any probed GPIO)"));
  Serial.println(F("---"));
  delay(2000);
}
