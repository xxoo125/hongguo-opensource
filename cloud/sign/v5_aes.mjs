// v5 AES 封装（移植自 openhongguo 0.4.2 internal/protocol/sign/playback_v5_aes.go 与 aes.go，Apache-2.0）
import { playbackV5SboxHex } from "./v5_const.mjs";

const con2Table = [
  [2, 0, 3, 1],
  [1, 3, 2, 0],
  [3, 2, 1, 0],
  [2, 3, 1, 0],
];

const orderTable = [
  [0, 9, 14, 15, 4, 13, 2, 7, 8, 1, 6, 3, 12, 5, 10, 11],
  [0, 9, 14, 11, 4, 13, 2, 3, 8, 1, 6, 15, 12, 5, 10, 7],
  [0, 9, 14, 3, 4, 13, 2, 15, 8, 1, 6, 11, 12, 5, 10, 7],
  [0, 9, 14, 15, 4, 13, 2, 3, 8, 1, 6, 11, 12, 5, 10, 7],
];

const initialTable = [0xbbb5de72, 0xd4638d5b, 0x92a5f73b, 0x89f8a1c9];
const wire = [6, 5, 3, 4, 2, 7, 1, 0];
const compact = [1, 7, 3, 6, 2, 0, 4, 5];

let sboxCache = null;
function v5Sbox() {
  if (!sboxCache) sboxCache = Buffer.from(playbackV5SboxHex, "hex");
  return sboxCache;
}

function xorBytes(a, b) {
  const out = Buffer.from(a);
  for (let i = 0; i < out.length; i++) out[i] ^= b[i % b.length];
  return out;
}

function expandWith(key, init, box) {
  const le = Buffer.alloc(4);
  le.writeUInt32LE(init >>> 0, 0);
  const initial = Buffer.alloc(16);
  for (let i = 0; i < 4; i++) le.copy(initial, i * 4);
  const expanded = Buffer.alloc(48);
  const first = xorBytes(initial, key);
  first.copy(expanded, 0);
  let rounds = 8;
  for (let i = 4; i < 12; i++) {
    const at = 4 * (i - 1);
    let a = expanded[at];
    let b = expanded[at + 1];
    let c = expanded[at + 2];
    let d = expanded[at + 3];
    if ((i & 3) === 0) {
      const t = (((init >>> (rounds & 24)) ^ box[b]) & 255) >>> 0;
      b = box[c];
      c = box[d];
      d = box[a];
      a = t;
    }
    rounds = (rounds + 2) >>> 0;
    expanded[at + 4] = a ^ expanded[at - 12];
    expanded[at + 5] = b ^ expanded[at - 11];
    expanded[at + 6] = c ^ expanded[at - 10];
    expanded[at + 7] = d ^ expanded[at - 9];
  }
  const keys = [];
  for (let i = 0; i < 12; i++) {
    keys.push([expanded[i * 4], expanded[i * 4 + 1], expanded[i * 4 + 2], expanded[i * 4 + 3]]);
  }
  return keys;
}

function addCon(state, keys, con2) {
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) state[i][j] ^= keys[i][con2[j]];
  }
}

function sub(a, state) {
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) state[i][j] = a.box[state[i][j]];
  }
  const old = state.map((row) => row.slice());
  for (let i = 0; i < 4; i++) state[i] = old[a.con2[i]].slice();
}

function shift(a, state) {
  const flat = new Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) flat[i * 4 + j] = state[i][j];
  }
  for (let i = 0; i < 16; i++) state[(i / 4) | 0][i % 4] = flat[a.order[i]];
}

function shiftCon(state, con2) {
  const old = state.map((row) => row.slice());
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) state[i][j] = old[i][con2[j]];
  }
}

function xt(x) {
  let v = (x << 1) & 0xff;
  if ((x & 128) !== 0) v ^= 0x1b;
  return v;
}

function mixColumns(state) {
  for (let i = 0; i < 4; i++) {
    const t = state[0][i] ^ state[1][i] ^ state[2][i] ^ state[3][i];
    const u = state[0][i];
    state[0][i] ^= t ^ xt(state[0][i] ^ state[1][i]);
    state[1][i] ^= t ^ xt(state[1][i] ^ state[2][i]);
    state[2][i] ^= t ^ xt(state[2][i] ^ state[3][i]);
    state[3][i] ^= t ^ xt(state[3][i] ^ u);
  }
}

function block(a, value) {
  const state = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) state[i][j] = value[i * 4 + j];
  }
  const keys = a.keys;
  addCon(state, keys.slice(0, 4), a.con2);
  for (let i = 1; i < 3; i++) {
    sub(a, state);
    shift(a, state);
    if (i === 1) {
      shiftCon(state, a.con2);
      mixColumns(state);
    }
    addCon(state, keys.slice(i * 4, i * 4 + 4), a.con2);
  }
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) state[i][j] ^= keys[4 + i][j];
  }
  const out = Buffer.alloc(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) out[i * 4 + j] = state[i][j];
  }
  return out;
}

export function encryptPlaybackV5(data, key, iv, timestamp) {
  const word = (timestamp >>> 0) & 3;
  const all = v5Sbox();
  const box = all.subarray(word * 256, word * 256 + 256);
  const cipher = {
    box,
    con2: con2Table[word],
    order: orderTable[word],
    keys: expandWith(key, initialTable[word], box),
  };
  const plain = Buffer.alloc(32);
  for (let i = 0; i < 31; i++) {
    for (let j = 0; j < 8; j++) {
      const at = i * 8 + j;
      if (at < data.length) plain[i] |= ((data[at] >> wire[j]) & 1) << compact[j];
    }
  }
  plain[31] = 1;
  const first = block(cipher, xorBytes(plain.subarray(0, 16), iv));
  const second = block(cipher, xorBytes(plain.subarray(16, 32), first));
  const bits = Buffer.concat([first, second]);
  const out = Buffer.from(data);
  for (let i = 0; i < 31; i++) {
    for (let j = 0; j < 8; j++) {
      const at = i * 8 + j;
      if (at < out.length) {
        out[at] = (out[at] & ~(1 << wire[j])) | (((bits[i] >> compact[j]) & 1) << wire[j]);
      }
    }
  }
  return Buffer.concat([Buffer.from([bits[31]]), out]);
}
