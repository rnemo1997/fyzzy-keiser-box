// A300 eChip parser — SCAFFOLD (runs on the Bridge, Node — ESM to match the repo).
//
// Turns the raw 1-Wire memory pages (shipped by the ESP32) into structured sets
// we can map onto Fyzzy's model (ExerciseRecord / PerformanceTest), the same
// shape we already use for the A400.
//
// The DATA MODEL below is Keiser's documented eChip structure
// (https://dev.keiser.com/air/echip/). The BYTE LAYOUT (offsets, encodings) is
// NOT public and is marked `TODO`: fill it from (a) the real-chip memory dump
// from esp32-reader.ino, (b) the logic-analyzer write capture, cross-checked
// against the MIT library source (KeiserCorp/Keiser.Air.eChip.WebUSB, src/).
//
// Deliberately dependency-free so it drops straight into the Bridge.

/** @enum {string} */
const Precision = { dec: 'dec', int: 'int' };
/** @enum {string} */
const ForceUnit = { lb: 'lb', kg: 'kg', ne: 'ne', er: 'er' };
/** @enum {string} */
const TestType = { power6r: 'power6r', a4206r: 'a4206r', a42010r: 'a42010r' };
/** @enum {number} */
const ChipType = { unknown: 0, dataChip: 12, rtcChip: 36, tzChip: 45 };

/**
 * @typedef {Object} MachineSet
 * @property {string} version
 * @property {string} serial        // machine serial
 * @property {string} time          // ISO timestamp of the set
 * @property {number} resistance
 * @property {Precision} precision
 * @property {ForceUnit} units
 * @property {number} repetitions
 * @property {number|null} peak
 * @property {number|null} work
 * @property {number|null} distance
 * @property {number|null} chest
 * @property {number|null} rom2
 * @property {number|null} rom1
 * @property {number|null} seat
 * @property {Object|null} test     // { type, high, low } — see dev docs
 */

/**
 * Parse one machine record block into its sets.
 * @param {Buffer} block  bytes for a single machine's record
 * @returns {{ position: object, sets: MachineSet[] }}
 */
function parseMachineBlock(block) {
  // TODO (from capture + MIT src/):
  //  - machine 4-digit model number + serial
  //  - per-set record size and how many sets this block holds
  //  - field offsets: resistance, reps, peak, work, distance, time, test
  //  - encodings: precision (dec/int), force unit, endianness, time epoch
  return { position: { chest: null, rom2: null, rom1: null, seat: null }, sets: [] };
}

/**
 * Parse a full data-chip image (concatenated 1-Wire pages).
 * @param {Buffer} raw  the full chip memory as sent by the ESP32
 * @returns {{ type: number, machineData: Object<string,object>, validStructure: boolean, rawHex: string }}
 */
function parseDataChip(raw) {
  const result = { type: ChipType.dataChip, machineData: {}, validStructure: false, rawHex: raw.toString('hex') };

  // TODO: validate the chip structure/markers/CRC before trusting the data
  //  (the eChip holds up to 200 sets across 24 machines; records roll over when
  //   full). Identify the per-machine blocks, then:
  //
  // for (const { modelNumber, block } of splitMachineBlocks(raw)) {
  //   result.machineData[modelNumber] = parseMachineBlock(block);
  // }
  // result.validStructure = true;

  return result;
}

/**
 * Map a decoded MachineSet onto the Fyzzy ingestion shape (align with the A400
 * path so A300 sets land in the same ExerciseRecord/PerformanceTest flow).
 * @param {string} modelNumber
 * @param {MachineSet} set
 */
function toFyzzyRecord(modelNumber, set) {
  return {
    source: 'a300-echip',
    model_number: modelNumber,
    machine_serial: set.serial,
    completed_at: set.time,          // normalize to UTC on the Bridge
    resistance: set.resistance,
    reps: set.repetitions,
    peak_power: set.peak,
    work: set.work,
    units: set.units,
    // test (power6r / a420) → PerformanceTest when present
    test: set.test || null,
  };
}

export { Precision, ForceUnit, TestType, ChipType, parseDataChip, parseMachineBlock, toFyzzyRecord };

// Quick manual check:  node echip-parser.js <hexstring>
import { fileURLToPath } from 'node:url';
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hex = process.argv[2];
  if (!hex) { console.log('usage: node echip-parser.js <hexdump>'); process.exit(0); }
  console.log(JSON.stringify(parseDataChip(Buffer.from(hex.replace(/[^0-9a-f]/gi, ''), 'hex')), null, 2));
}
