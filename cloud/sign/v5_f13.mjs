// v5 field-13 摘要（移植自 openhongguo 0.4.2 internal/protocol/sign/f13_v5.go，Apache-2.0）
import { getIV, le32, rol32, ror32 } from "./prim.mjs";
import { branch0Init, branch0TT, expandWords, mixRounds } from "./f13.mjs";
import { f13V5Final, f13V5IV, f13V5K, f13V5Order, f13V5Pad, f13V5Shift } from "./v5_const.mjs";

function ror8(value, count) {
  const c = count & 7;
  return (((value >> c) | (value << (8 - c))) & 0xff) >>> 0;
}

export function f13V5Variant(querySM3, bodyMD5, tsLE) {
  let iv = getIV(0x20230928, querySM3);
  iv = getIV(iv, bodyMD5);
  iv = getIV(iv, tsLE);
  return iv & 15;
}

export function f13V5Supported(variant) {
  return variant === 5 || variant === 12;
}

export function f13V5Tail(head) {
  let h = 0x20220420;
  for (let i = 0; i < 8; i++) {
    const cb = head[i];
    if ((i & 1) === 0) {
      h = ((h << 7) ^ cb ^ (h >>> 3) ^ h) >>> 0;
    } else {
      h = ~((((h << 11) | cb) ^ (h >>> 5) ^ h) >>> 0) >>> 0;
    }
  }
  const out = le32(h);
  out[0] &= 0xdb;
  out[3] ^= 1;
  return out;
}

export function f13V5HeadMD5(querySM3, bodyMD5, ts) {
  const input = Buffer.alloc(52);
  querySM3.copy(input, 0, 0, 32);
  bodyMD5.copy(input, 32, 0, 16);
  input.writeUInt32LE(ts >>> 0, 48);
  const w = (at) => input.readUInt32LE(at) >>> 0;

  const pad = Buffer.alloc(8);
  for (let i = 0; i < 8; i++) pad[i] = ror8(f13V5Pad[i], (ts - 1) & 7);

  const m = [
    w(36), w(32), pad.readUInt32LE(0) >>> 0, w(24),
    w(40), w(28), pad.readUInt32LE(4) >>> 0, w(44),
    w(0), w(4), w(8), 0x1a0,
    w(48), w(16), w(20), w(12),
  ];

  const iv = f13V5IV.map((v) => ror32(v, (ts + 2) & 31));
  let a = iv[0];
  let b = iv[1];
  let c = iv[2];
  let d = iv[3];
  for (let i = 0; i < 64; i++) {
    let f;
    const phase = (i / 16) | 0;
    if (phase === 0) f = (d ^ (b & (c ^ d))) >>> 0;
    else if (phase === 1) f = (c ^ (d & (b ^ c))) >>> 0;
    else if (phase === 2) f = (b ^ c ^ d) >>> 0;
    else f = (c ^ (b | (~d >>> 0))) >>> 0;
    const k = ror32(f13V5K[i], (ts + 3 + phase) & 31);
    const x = (a + f + m[f13V5Order[i]] + k) >>> 0;
    const oldB = b;
    const oldC = c;
    const oldD = d;
    a = oldD;
    b = (oldB + rol32(x, f13V5Shift[i])) >>> 0;
    c = oldB;
    d = oldC;
  }
  const state = [a, b, c, d];
  const out = Buffer.alloc(16);
  for (let i = 0; i < 4; i++) {
    const v = (((iv[i] + state[i]) >>> 0) ^ ror32(f13V5Final[i], (ts + 8) & 31)) >>> 0;
    out.writeUInt32LE(v, i * 4);
  }
  return out;
}

export function f13V5HeadSHA(querySM3, bodyMD5, ts) {
  const seed = 0x9d4a97c2;
  const count = (seed + ts) >>> 0;
  const table = branch0TT.map((v) => ror32(v, (count + 1) & 31));
  const pad = [0xfa, 0x45, 0x61, 0xd7].map((v) => {
    const combined = (v | (v << 8)) & 0xffff;
    return (combined >>> ((count + 2) & 7)) & 0xff;
  });
  const data = Buffer.concat([
    querySM3,
    bodyMD5,
    le32(ts >>> 0),
    Buffer.from(pad),
    Buffer.from("00000000000001a0", "hex"),
  ]);
  const words = expandWords(data);
  const initial = branch0Init.map((v) => ror32(v, count & 31));
  const rounds = [96, 1, 3, 4, 0, 6, 5, 2, 0, 7, 7];
  const state = mixRounds(initial.slice(), rounds, words, table, seed);
  const result = Buffer.alloc(32);
  for (let i = 0; i < 8; i++) result.writeUInt32BE((state[i] + initial[i]) >>> 0, i * 4);
  const out = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) out[i] = result[i] ^ result[i + 16];
  return out;
}

// 返回 20 字节（16 头 + 4 尾）；不支持的变体返回 null
export function f13V5(querySM3, bodyMD5, ts) {
  const variant = f13V5Variant(querySM3, bodyMD5, le32(ts >>> 0));
  let head;
  if (variant === 5) head = f13V5HeadMD5(querySM3, bodyMD5, ts >>> 0);
  else if (variant === 12) head = f13V5HeadSHA(querySM3, bodyMD5, ts >>> 0);
  else return null;
  return Buffer.concat([head, f13V5Tail(head)]);
}
