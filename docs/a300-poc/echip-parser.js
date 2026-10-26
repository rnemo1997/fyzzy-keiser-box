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

// "Loc" units-of-measure code per set (Keiser Chip System PC Software Manual).
// Power values are always correct/identical regardless of Loc; force/velocity/
// position are expressed in these units. 0 = not translated to the handle.
const LocUnits = {
  0: { note: 'SI at the air-cylinder clevis (no handle translation)' },
  1: { system: 'SI-linear',   rom: 'm',      velocity: 'm/s',      force: 'N' },
  3: { system: 'SI-rotary',   rom: 'rad',    velocity: 'rad/s',    force: 'N·m' },
  5: { system: 'Imp-linear',  rom: 'inch',   velocity: 'inch/s',   force: 'lb' },
  7: { system: 'Imp-rotary',  rom: 'deg',    velocity: 'deg/s',    force: 'ft·lb' },
};

// Field semantics below come from the Keiser Chip System PC Software Manual
// (the documented CSV export) + the eChip WebUSB library. That fixes the OUTPUT
// shape; only the on-chip BYTE layout is still unknown (fill from capture + src).
// Notes worth carrying into the parser once we have bytes:
//  - a power test stores reps as "Pr"/"PwrTst" (not a number) and splits into a
//    LOW block (LPower/LVel/LForce/LPos) and a HIGH block (UPower/UVel/UForce/UPos);
//  - resistance > 65000 on a power test = measurement error (Er1..Er4);
//  - data is only written after 3 reps; "visit" = sets within a 4-hour window;
//  - machine serial = four groups of four chars (A420-built-pre-2005 = invalid);
//  - the RTC (36) / TZ (45) chips only set the machine clock — no workout data.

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

export { Precision, ForceUnit, TestType, ChipType, LocUnits, parseDataChip, parseMachineBlock, toFyzzyRecord };

// Quick manual check:  node echip-parser.js <hexstring>
import { fileURLToPath } from 'node:url';
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hex = process.argv[2];
  if (!hex) { console.log('usage: node echip-parser.js <hexdump>'); process.exit(0); }
  console.log(JSON.stringify(parseDataChip(Buffer.from(hex.replace(/[^0-9a-f]/gi, ''), 'hex')), null, 2));
}
