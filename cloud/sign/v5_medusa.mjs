// v5 x-medusa（移植自 openhongguo 0.4.2 internal/protocol/sign/medusa_v5.go、medusa_device.go，Apache-2.0）
import { createHash } from "node:crypto";
import { md5Raw, le32 } from "./prim.mjs";
import { protoBytes, protoFloat, protoSInt, protoString, protoEmpty } from "./proto.mjs";
import { sm3 } from "./sm3.mjs";
import { keyHash, xmxor } from "./medusa.mjs";
import { f13V5 } from "./v5_f13.mjs";
import { encryptPlaybackV5 } from "./v5_aes.mjs";
import {
  appID,
  medusaV5EnvVersion,
  medusaV5PackedHead,
  medusaV5SDKCode,
  medusaV5SDKVersion,
  playbackV5License,
  playbackV5MagicHex,
  playbackV5SignKeyHex,
} from "./v5_const.mjs";

const NOT_SET = "!notset!";
const NO_PERM = "!noperm!";
const NO_PERM_INT = -888888;
const UNSET_INT = -999999;
const MEDUSA_INSTALL_ANCHOR = 1795440816000;
const MEDUSA_V5_VERSION = 5;
const MEDUSA_DEVICE_STATUS = 369;

export const medusaDeviceFlags = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0]);
export const medusaEmulatorFlags = Buffer.from([0x08, 0, 0, 0, 0, 0, 0, 0]);

const magic = Buffer.from(playbackV5MagicHex, "hex");
const signKey = Buffer.from(playbackV5SignKeyHex, "hex");

function concat(...parts) {
  return Buffer.concat(parts.filter((p) => p != null && p.length > 0));
}

// ---------- 默认环境（真机 status=369） ----------
export function defaultMedusaEnv(launchMillis) {
  return {
    PID: 4321,
    PPID: 1234,
    LaunchMillis: launchMillis,
    Clock18: 766353820,
    Clock19: 16,
    Clock20: -1072050540,
    Channel: "xiaomi_8662_64",
    UnH: 2398682137,
    Sts: 27,
    Fkd: 1963693275,
    Pd: 1442983616,
    Lp: "2|520830913092|521433182354|2078052786776|1081701896",
    Fl: "0|0|2523408538|2586339478|997724116|0|0|0|0|606600138",
    Status: MEDUSA_DEVICE_STATUS,
    Device: null,
  };
}

let processEnvCache = null;
function processMedusaEnv() {
  if (!processEnvCache) {
    const now = Date.now();
    const env = defaultMedusaEnv(now);
    const nano = now * 1000000;
    env.PID = 3000 + (nano % 25000);
    env.PPID = 500 + (Math.floor(nano / 25000) % 700);
    processEnvCache = env;
  }
  return processEnvCache;
}

let medusaCounter = null;
function nextMedusaCount() {
  if (medusaCounter === null) medusaCounter = 20 + (Date.now() % 100);
  medusaCounter += 1;
  return medusaCounter;
}

export function envFlags(env) {
  return env.Device ? medusaDeviceFlags : medusaEmulatorFlags;
}

function parseQuery(query) {
  const map = {};
  for (const seg of String(query || "").split("&")) {
    if (!seg) continue;
    const i = seg.indexOf("=");
    const rawKey = i >= 0 ? seg.slice(0, i) : seg;
    const rawVal = i >= 0 ? seg.slice(i + 1) : "";
    const dec = (s) => {
      try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch (e) { return s; }
    };
    const k = dec(rawKey);
    if (!(k in map)) map[k] = dec(rawVal);
  }
  return map;
}

// 从签名 query 读出请求声称的设备（无 device_type 则退回模拟器布局）
export function medusaDeviceOf(query, deviceID) {
  const q = parseQuery(query);
  const model = q.device_type || "";
  if (!model) return null;
  const digest = createHash("sha256").update("medusa-device\0" + deviceID, "utf8").digest();
  const pick = (i, n) => digest.readUInt32LE(i * 4) % n;
  const storageBase = [106.83, 108.57, 229.36, 233.91, 487.62][pick(0, 5)];
  const storage = Math.fround(Math.fround(storageBase) + Math.fround(Math.fround(pick(1, 400)) / 1000));
  const memoryBase = [5.37, 7.42, 11.18, 15.07][pick(2, 4)];
  const memory = Math.fround(Math.fround(memoryBase) + Math.fround(Math.fround(pick(3, 90)) / 1000));
  const day = 24 * 60 * 60 * 1000;
  const freeRatio = Math.fround(0.25 + Math.fround(Math.fround(pick(5, 500)) / 1000));
  return {
    AppVersion: q.version_name || "",
    Model: model,
    Brand: q.device_brand || "",
    OSVersion: q.os_version || "",
    InstallMillis: MEDUSA_INSTALL_ANCHOR - day - pick(4, 20 * day),
    StorageGB: storage,
    StorageFreeGB: Math.fround(storage * freeRatio),
    MemoryGB: memory,
    MemoryFreeGB: Math.fround(0.35 + Math.fround(Math.fround(pick(6, 900)) / 1000)),
  };
}

export function requestMedusaEnv(query, deviceID) {
  const env = { ...processMedusaEnv() };
  env.Device = medusaDeviceOf(query, deviceID);
  return env;
}

// ---------- 请求输入 ----------
export function newMedusaV5Input(query, body, ts) {
  const querySM3 = sm3(Buffer.from(query, "utf8"));
  const bodyMD5 = body != null ? md5Raw(body) : Buffer.alloc(16);
  const digest = f13V5(querySM3, bodyMD5, ts >>> 0);
  if (!digest) return null;
  return { querySM3, bodyMD5, digest, ts: ts >>> 0 };
}

function medusaV5JSON(env) {
  return '{"cmr":16777216,"cmr2":16777216,"un_h":' + env.UnH + ',"vpn":0,"sts":' + env.Sts +
    ',"kd":0,"fkd":' + env.Fkd + ',"pd":' + env.Pd + ',"lp":"' + env.Lp + '","fl":"' + env.Fl +
    '","dyn":"","do":0,"tk":true}';
}

function medusaV5DeviceBlock(deviceID, env, nowMillis) {
  const d = env.Device;
  const str = (tag, s) => protoString(tag, s || NOT_SET);
  return concat(
    protoSInt(1, 1),
    protoString(3, appID),
    protoString(4, deviceID),
    protoString(5, NOT_SET),
    protoString(6, NO_PERM),
    protoSInt(7, NO_PERM_INT),
    protoSInt(8, NO_PERM_INT),
    protoSInt(9, 2),
    protoSInt(10, NO_PERM_INT),
    protoString(11, NOT_SET),
    protoString(12, "Asia/Shanghai,8"),
    protoString(13, "zh_CN"),
    protoSInt(14, 8),
    protoFloat(16, d.StorageGB),
    protoFloat(17, d.StorageFreeGB),
    protoFloat(18, d.MemoryGB),
    protoFloat(19, d.MemoryFreeGB),
    protoFloat(20, Math.fround(d.StorageGB * 2)),
    protoFloat(21, Math.fround(d.StorageFreeGB * 2)),
    str(22, d.OSVersion),
    protoSInt(23, 60),
    protoSInt(24, 10),
    protoSInt(25, d.InstallMillis),
    protoSInt(26, env.LaunchMillis + 540),
    protoSInt(27, d.InstallMillis),
    protoSInt(28, nowMillis),
    protoSInt(29, 1),
    str(30, d.Model),
    str(31, d.Brand),
    protoString(32, NOT_SET),
    protoString(33, NOT_SET),
    protoString(34, NOT_SET),
    str(35, d.Brand),
    protoString(36, NOT_SET),
    protoSInt(38, 3),
    protoSInt(40, env.LaunchMillis),
  );
}

function medusaV5Device(deviceID, env) {
  let out = Buffer.alloc(0);
  const push = (b) => { out = Buffer.concat([out, b]); };
  push(protoSInt(1, 1));
  push(protoString(3, appID));
  push(protoString(4, deviceID));
  for (let tag = 5; tag <= 40; tag++) {
    if (tag === 5 || tag === 6 || (tag >= 11 && tag <= 13) || tag === 15 || tag === 22 || (tag >= 30 && tag <= 37)) {
      push(protoString(tag, NOT_SET));
    } else if ((tag >= 7 && tag <= 10) || tag === 14 || (tag >= 23 && tag <= 25) || tag === 27 || tag === 29 || tag === 38) {
      push(protoSInt(tag, UNSET_INT));
    } else if (tag >= 16 && tag <= 21) {
      push(protoFloat(tag, UNSET_INT));
    } else if (tag === 26 || tag === 28 || tag === 40) {
      push(protoSInt(tag, env.LaunchMillis));
    }
  }
  return out;
}

function medusaV5Env(ts, deviceID, env, rnd) {
  if (env.Device) {
    let uptime = ts - Math.floor(env.LaunchMillis / 1000);
    if (uptime < 1) uptime = 1;
    const version = env.Device.AppVersion || NOT_SET;
    return concat(
      protoSInt(1, uptime),
      protoString(6, medusaV5EnvVersion),
      protoSInt(7, env.PID),
      protoString(8, env.Channel),
      protoBytes(12, medusaV5DeviceBlock(deviceID, env, ts * 1000 + (rnd.Message % 1000))),
      protoEmpty(13),
      protoString(14, version),
      protoSInt(15, env.PPID),
      protoSInt(18, ts + env.Clock18),
      protoSInt(19, ts + env.Clock19),
      protoSInt(20, ts + env.Clock20),
    );
  }
  return concat(
    protoString(6, medusaV5EnvVersion),
    protoSInt(7, env.PID),
    protoString(8, env.Channel),
    protoBytes(12, medusaV5Device(deviceID, env)),
    protoEmpty(13),
    protoString(14, NOT_SET),
    protoSInt(15, env.PPID),
    protoSInt(18, ts + env.Clock18),
    protoSInt(19, ts + env.Clock19),
    protoSInt(20, ts + env.Clock20),
  );
}

function medusaV5Message(input, deviceID, env, rnd) {
  const ts = input.ts;
  const unset = 694367;
  let counters = concat(
    protoSInt(1, unset), protoSInt(2, unset), protoSInt(3, unset), protoSInt(5, unset),
  );
  let appVersion = Buffer.alloc(0);
  if (env.Device) {
    counters = concat(
      protoSInt(1, nextMedusaCount()), protoSInt(2, 5), protoSInt(3, UNSET_INT), protoSInt(5, UNSET_INT),
    );
    appVersion = protoString(7, env.Device.AppVersion);
  }
  return concat(
    protoBytes(1, magic),
    protoSInt(2, MEDUSA_V5_VERSION),
    protoSInt(3, rnd.Message),
    protoString(4, appID),
    protoString(5, deviceID),
    protoString(6, playbackV5License),
    appVersion,
    protoString(8, medusaV5SDKVersion),
    protoSInt(9, medusaV5SDKCode),
    protoBytes(10, envFlags(env)),
    protoSInt(12, ts),
    protoBytes(13, input.digest),
    protoBytes(14, input.querySM3.subarray(0, 6)),
    protoBytes(15, counters),
    protoSInt(17, ts),
    protoString(20, "none"),
    protoSInt(21, env.Status),
    protoBytes(23, medusaV5Env(ts, deviceID, env, rnd)),
    protoString(24, medusaV5JSON(env)),
  );
}

function sealMedusaV5(message, input, rnd, flags) {
  const ts = input.ts;
  const { hash, seed } = keyHash(signKey, rnd.Key);
  const transformed = Buffer.from(concat(flags, xmxor(message, hash)));
  for (let i = 0, j = transformed.length - 1; i < j; i++, j--) {
    const tmp = transformed[i];
    transformed[i] = transformed[j];
    transformed[j] = tmp;
  }
  for (let i = 0; i < transformed.length; i++) transformed[i] ^= seed[(~i) & 3];
  const check = (0x18000001 | ((input.querySM3[0] & 63) << 14) | ((input.digest[0] & 63) << 8)) >>> 0;
  const packed = concat(
    Buffer.from([medusaV5PackedHead]),
    le32(rnd.Packed >>> 0),
    le32(check),
    transformed,
    Buffer.from([(rnd.Key >>> 16) & 255, (rnd.Key >>> 24) & 255]),
  );
  const key = md5Raw(signKey.subarray(0, 16));
  const iv = md5Raw(signKey.subarray(16));
  const encrypted = encryptPlaybackV5(packed, key, iv, ts);
  const prefix = concat(le32(MEDUSA_V5_VERSION), Buffer.from(magic));
  for (let i = 0; i < prefix.length; i++) prefix[i] ^= (ts >>> ((i & 3) * 8)) & 255;
  return Buffer.concat([
    prefix,
    Buffer.from([rnd.Key & 255, (rnd.Key >>> 8) & 255, 0, 1]),
    encrypted,
  ]).toString("base64");
}

export function assembleMedusaV5(input, deviceID, env, rnd) {
  return sealMedusaV5(medusaV5Message(input, deviceID, env, rnd), input, rnd, envFlags(env));
}
