// A300 eChip PoC — ESP32 as 1-Wire SLAVE (emulate the eChip).
//
// Goal: make the A300 believe a chip is present so it WRITES each set to us,
// with no physical chip. After doing a set on the machine, this prints the
// emulated memory so we can see what the A300 wrote; those raw pages later go
// to the Bridge (echip-parser.js) and on to Fyzzy.
//
// Library: "OneWireHub" by orgua  ->  https://github.com/orgua/OneWireHub
//
// IMPORTANT: the eChip dataChip is a DS1996 — family 0x0C, 8 KB NV-RAM (confirm
// on-site with esp32-reader.ino). The emulator must present as a DS1996. If
// OneWireHub has no DS1996 profile yet, add one (8 KB memory + the standard
// read/write-memory commands) — the DS2433 below is only a stand-in to check
// whether the A300 talks to us at all on first contact.
//
// ⚠️ Same 3.3 V vs 5 V bus caution as the reader — level-shift if needed.

#include "OneWireHub.h"
#include "DS2433.h"     // swap for the matching device once the family is known

static const int ONEWIRE_PIN = 4;

OneWireHub hub(ONEWIRE_PIN);

// A fake-but-valid ROM id. Byte 0 = family code; set it to what the A300 expects
// (from esp32-reader.ino). OneWireHub fills the CRC byte itself.
DS2433 echip(0x23, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06);

static uint8_t lastDump[32];

static void hex(uint8_t b) { if (b < 16) Serial.print('0'); Serial.print(b, HEX); }

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println(F("\n=== A300 eChip emulator (1-Wire slave / OneWireHub) ==="));
  hub.attach(echip);
  Serial.println(F("Attached. Do a set on the A300 and watch for writes.\n"));
}

// Poll the hub constantly (this answers the A300's 1-Wire traffic), and every
// second dump the first bytes of emulated memory so we can see what the machine
// wrote into us.
void loop() {
  hub.poll();

  static uint32_t last = 0;
  if (millis() - last > 1000) {
    last = millis();
    uint8_t buf[32];
    echip.readMemory(buf, sizeof(buf), 0x000);   // read emulated page 0
    if (memcmp(buf, lastDump, sizeof(buf)) != 0) {
      memcpy(lastDump, buf, sizeof(buf));
      Serial.print(F("[write detected] page0: "));
      for (uint8_t i = 0; i < sizeof(buf); i++) { hex(buf[i]); Serial.print(' '); }
      Serial.println();
    }
  }
}
