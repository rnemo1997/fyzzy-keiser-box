// A300 eChip PoC — ESP32 as 1-Wire MASTER (recon / read stage).
//
// Flash this, put a real Keiser eChip on the bus, open Serial @115200. It scans
// the 1-Wire bus, prints each device's ROM + family code, and attempts a memory
// dump. Use the family code (first ROM byte) to pick the OneWireHub device in
// the emulator sketch, and keep the memory dump as the parser reference.
//
// Library: "OneWire" by Paul Stoffregen (Arduino Library Manager).
//
// ⚠️ MEASURE THE BUS VOLTAGE FIRST. If the A300 1-Wire bus is 5 V, put a level
//    shifter between the bus and ONEWIRE_PIN — ESP32 GPIO is 3.3 V only.
//
// Wiring: RJ data line -> ONEWIRE_PIN, RJ GND -> ESP32 GND, 4.7k pull-up from
//         ONEWIRE_PIN to 3V3 (only if the bus isn't already pulled up).

#include <OneWire.h>

static const int ONEWIRE_PIN = 4;   // any free GPIO; adjust to your wiring
OneWire ow(ONEWIRE_PIN);

static void hex(uint8_t b) { if (b < 16) Serial.print('0'); Serial.print(b, HEX); }

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println(F("\n=== A300 eChip reader (1-Wire master) ==="));
  Serial.println(F("Scanning bus every 2s. Place an eChip on the bus.\n"));
}

// Dump memory using the generic "Read Memory" command (0xF0 + 2-byte address).
// Works for DS2431/DS2433/DS1996-style EEPROM/NVRAM. If it returns all 0xFF or
// garbage, the device uses a different read command — note the family code and
// we look up the exact command (see the datasheet for that family).
static void dumpMemory(uint8_t *rom, uint16_t bytes) {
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
    if (i % 16 == 0) { Serial.print(F("    ")); if (i < 16) Serial.print('0'); Serial.print(i, HEX); Serial.print(F(": ")); }
    hex(b); Serial.print(' ');
    if (i % 16 == 15) Serial.println();
  }
  Serial.println();
}

void loop() {
  uint8_t rom[8];
  ow.reset_search();
  bool found = false;

  while (ow.search(rom)) {
    found = true;
    Serial.print(F("device ROM: "));
    for (int i = 0; i < 8; i++) { hex(rom[i]); Serial.print(' '); }
    Serial.println();

    uint8_t family = rom[0];
    Serial.print(F("  family code: 0x")); hex(family);
    Serial.print(F("  ("));
    Serial.print(family, DEC);
    Serial.println(F(" dec)"));   // compare with ChipType: data=12/0x0C, rtc=36/0x24, tz=45/0x2D

    if (OneWire::crc8(rom, 7) != rom[7]) {
      Serial.println(F("  !! ROM CRC mismatch (noise / wiring / voltage?)"));
    } else {
      dumpMemory(rom, 512);   // adjust size once the real chip capacity is known
    }
    Serial.println();
  }

  if (!found) Serial.println(F("(no device found)"));
  Serial.println(F("---"));
  delay(2000);
}
