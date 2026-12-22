// お盆コントローラーの受信(docs/tray-controller-spec.md §4)
// 画面(DOM)に依存しない。main.js から使う。
//
//   TrayController: Web Bluetooth で Arduino(TrayController)から角度を受け取る
//   SimTray       : 同じ形のインターフェースの模擬(?mock=tray、テスト、センサーなしの確認用)
//
// 角度の向きは logic.js と同じ: x は右を上げると正、z は手前を上げると正(°)。
import { tilt, mag } from './logic.js';

export const SERVICE   = '19b10010-e8f2-537e-4f6c-d104768a1214';
export const ANGLE_CHR = '19b10011-e8f2-537e-4f6c-d104768a1214';
export const CMD_CHR   = '19b10012-e8f2-537e-4f6c-d104768a1214';
export const DEVICE_NAME = 'TrayController';
export const PACKET_BYTES = 14;

export const CMD = { GYRO_CAL: 0x01, MODE_ACCEL: 0x02, MODE_COMP: 0x03 };

export const LOST_MS = 300;          // 通知がこの時間来なければ「途絶」
export const RECONNECT_MS = 1000;    // 切断のあと、再接続を試す間隔
export const RECONNECT_TRIES = 10;   // 再接続を試す回数
export const AUTO_MS = 3000;         // 自動接続: 未接続のあいだ、前に許可したお盆を探す間隔
export const AUTO_TIMEOUT_MS = 6000; // 自動接続: 1回の接続を待つ時間

export const CALIB_SEC = 2;          // ゼロ点補正: 集める時間
export const CALIB_MOVE_DEG = 1.5;   // この幅を超えて動いたら、やり直し
export const CALIB_TRIES = 3;        // やり直しの上限(超えたら、最後の値で続ける)

// ---------------------------------------------------------------
// 純粋な関数(テストする)
// ---------------------------------------------------------------

// 14バイト(リトルエンディアン): seq, x, z, minX, maxX, minZ, maxZ(角度は 0.01° 単位)
export function parsePacket(dv) {
  if (dv.byteLength < PACKET_BYTES) throw new Error(`パケットが短い(${dv.byteLength} バイト)`);
  return {
    seq: dv.getUint16(0, true),
    x: dv.getInt16(2, true) / 100,
    z: dv.getInt16(4, true) / 100,
    minX: dv.getInt16(6, true) / 100,
    maxX: dv.getInt16(8, true) / 100,
    minZ: dv.getInt16(10, true) / 100,
    maxZ: dv.getInt16(12, true) / 100,
  };
}

// parsePacket の逆(SimTray とテストで使う)
export function encodePacket(p) {
  const dv = new DataView(new ArrayBuffer(PACKET_BYTES));
  const c = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 100)));
  dv.setUint16(0, p.seq & 0xffff, true);
  dv.setInt16(2, c(p.x), true); dv.setInt16(4, c(p.z), true);
  dv.setInt16(6, c(p.minX), true); dv.setInt16(8, c(p.maxX), true);
  dv.setInt16(10, c(p.minZ), true); dv.setInt16(12, c(p.maxZ), true);
  return dv;
}

// 加速度(板座標、g)→ 角度(°)。§2.1(Arduino 側と同じ式)
export function anglesFromAccel(ax, ay, az) {
  const D = 180 / Math.PI;
  return {
    x: Math.atan2(ax, Math.hypot(ay, az)) * D,
    z: Math.atan2(ay, Math.hypot(ax, az)) * D,
  };
}

// ブラウザ側の軸の補正(§2.2)。cfg = { swap, flipX, flipZ }
//   swap : 左右と前後を入れ替える(先に行う)
//   flipX: 左右の符号を反転、flipZ: 前後の符号を反転
export function applyAxis(v, cfg = {}) {
  let o = { ...v };
  if (cfg.swap) o = { ...o, x: v.z, z: v.x, minX: v.minZ, maxX: v.maxZ, minZ: v.minX, maxZ: v.maxX };
  if (cfg.flipX) { const mn = o.minX, mx = o.maxX; o.x = -o.x; o.minX = -mx; o.maxX = -mn; }
  if (cfg.flipZ) { const mn = o.minZ, mx = o.maxZ; o.z = -o.z; o.minZ = -mx; o.maxZ = -mn; }
  for (const k of ['x', 'z', 'minX', 'maxX', 'minZ', 'maxZ']) if (o[k] === 0) o[k] = 0; // -0 を 0 に
  return o;
}

// ゼロ点補正: 集めた値 [{x, z}] の平均と、動いた幅
export function calibStats(samples, moveDeg = CALIB_MOVE_DEG) {
  if (!samples.length) return { x: 0, z: 0, rangeX: 0, rangeZ: 0, n: 0, moved: true };
  let sx = 0, sz = 0, mnX = Infinity, mxX = -Infinity, mnZ = Infinity, mxZ = -Infinity;
  for (const s of samples) {
    sx += s.x; sz += s.z;
    mnX = Math.min(mnX, s.x); mxX = Math.max(mxX, s.x);
    mnZ = Math.min(mnZ, s.z); mxZ = Math.max(mxZ, s.z);
  }
  const rangeX = mxX - mnX, rangeZ = mxZ - mnZ;
  return { x: sx / samples.length, z: sz / samples.length, rangeX, rangeZ, n: samples.length, moved: rangeX > moveDeg || rangeZ > moveDeg };
}

// 補正後の値 = 生の角度 − ゼロ点(最小・最大にも同じオフセットを引く)。lim で ±lim に収める
export function applyZero(v, zero, lim = Infinity) {
  const c = (a) => Math.max(-lim, Math.min(lim, a));
  return {
    x: c(v.x - zero.x), z: c(v.z - zero.z),
    minX: c(v.minX - zero.x), maxX: c(v.maxX - zero.x),
    minZ: c(v.minZ - zero.z), maxZ: c(v.maxZ - zero.z),
  };
}

// 一瞬の傾きの判定用(§4.3): P の最小・最大の4つの角で、|tilt(R, P)| の最大
export function peakTilt(R, p) {
  let m = 0;
  for (const x of [p.minX, p.maxX]) for (const z of [p.minZ, p.maxZ]) m = Math.max(m, mag(tilt(R, { x, z })));
  return m;
}

// 受信の集計: 回数/秒、seq の飛びから欠けの割合、最大の受信間隔
export class LinkStats {
  constructor() { this.reset(); }
  reset() { this.lastSeq = null; this.lastT = null; this.received = 0; this.lost = 0; this.maxGapMs = 0; this.stamps = []; }
  // 途絶のあとは、間隔と seq の飛びを数えない(つなぎ直したときの1回分)
  pause() { this.lastSeq = null; this.lastT = null; }
  feed(seq, t) {
    if (this.lastSeq !== null) {
      const d = (seq - this.lastSeq + 65536) % 65536;
      if (d > 1 && d < 1000) this.lost += d - 1;
    }
    if (this.lastT !== null) this.maxGapMs = Math.max(this.maxGapMs, t - this.lastT);
    this.lastSeq = seq; this.lastT = t; this.received++;
    this.stamps.push(t);
    while (this.stamps.length && t - this.stamps[0] > 1000) this.stamps.shift();
  }
  get(now = this.lastT) {
    while (this.stamps.length && now - this.stamps[0] > 1000) this.stamps.shift();
    const total = this.received + this.lost;
    return { rate: this.stamps.length, lossPct: total ? (this.lost / total) * 100 : 0, maxGapMs: this.maxGapMs, received: this.received, lost: this.lost };
  }
}

// ---------------------------------------------------------------
// 共通の部分(状態、イベント、途絶の検出)
// ---------------------------------------------------------------
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

class TrayBase {
  constructor() {
    this._state = 'idle';
    this._latest = null;
    this._handlers = { state: [], data: [] };
    this._stats = new LinkStats();
    this._watch = null;
  }
  get state() { return this._state; }           // 'idle' | 'connecting' | 'connected' | 'lost'
  get latest() { return this._latest; }         // { x, z, minX, maxX, minZ, maxZ, seq, t }
  get stats() { return this._stats.get(now()); } // { rate, lossPct, maxGapMs }
  on(ev, fn) { (this._handlers[ev] ||= []).push(fn); return () => { this._handlers[ev] = this._handlers[ev].filter((f) => f !== fn); }; }
  _emit(ev, v) { for (const f of this._handlers[ev] || []) { try { f(v); } catch (e) { console.error(e); } } }
  _setState(s) {
    if (s === this._state) return;
    this._state = s;
    if (s === 'lost' || s === 'idle') this._stats.pause();
    this._emit('state', s);
  }
  _onPacket(dv) {
    let p;
    try { p = parsePacket(dv); } catch (e) { console.warn(e.message); return; }
    p.t = now();
    this._latest = p;
    this._stats.feed(p.seq, p.t);
    if (this._state === 'lost' && this._linkUp()) this._setState('connected');
    this._emit('data', p);
  }
  _linkUp() { return true; }
  _startWatch() {
    this._stopWatch();
    // 通知が LOST_MS 来なければ途絶(通知が止まる故障への対策)
    this._watch = setInterval(() => {
      if (this._state === 'connected' && (!this._latest || now() - this._latest.t > LOST_MS)) this._setState('lost');
    }, 50);
  }
  _stopWatch() { if (this._watch) { clearInterval(this._watch); this._watch = null; } }
}

// ---------------------------------------------------------------
// Web Bluetooth
// ---------------------------------------------------------------
export class TrayController extends TrayBase {
  constructor() {
    super();
    this.device = null; this.angleChr = null; this.cmdChr = null;
    this._retry = null; this._manual = false;
    this._onValue = (e) => this._onPacket(e.target.value);
    this._onDisconnect = () => this._handleDisconnect();
  }

  static get supported() { return typeof navigator !== 'undefined' && !!navigator.bluetooth; }

  // ボタンのクリックの中から呼ぶ(接続の選択画面を出す)
  async connect() {
    if (!TrayController.supported) throw new Error('この環境では Web Bluetooth が使えません(Chrome で、localhost か HTTPS から開いてください)');
    if (this._state === 'connecting' || this._state === 'connected') return;
    this._cancelRetry();
    this._manual = false;
    this._setState('connecting');
    try {
      const dev = await navigator.bluetooth.requestDevice({ filters: [{ name: DEVICE_NAME }], optionalServices: [SERVICE] });
      if (this.device && this.device !== dev) this.device.removeEventListener('gattserverdisconnected', this._onDisconnect);
      this.device = dev;
      dev.addEventListener('gattserverdisconnected', this._onDisconnect);
      await this._open();
    } catch (e) {
      this._setState('idle');
      throw e;
    }
  }

  async _open() {
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(SERVICE);
    this.angleChr = await svc.getCharacteristic(ANGLE_CHR);
    try { this.cmdChr = await svc.getCharacteristic(CMD_CHR); } catch { this.cmdChr = null; }
    this.angleChr.removeEventListener('characteristicvaluechanged', this._onValue);
    this.angleChr.addEventListener('characteristicvaluechanged', this._onValue);
    await this.angleChr.startNotifications();
    this._stats.reset();
    this._latest = null;
    this._setState('connected');
    this._startWatch();
  }

  _linkUp() { return !!(this.device && this.device.gatt.connected); }

  // 切断されたら、同じ device で 1秒おきに最大10回つなぎ直す(選択画面は出さない)
  _handleDisconnect() {
    this.cmdChr = null;
    if (this._state === 'idle' || this._state === 'connecting') return; // 接続の途中で失敗した(自動接続の打ち切りなど)
    if (this._manual) { this._stopWatch(); this._setState('idle'); return; }
    this._setState('lost');
    this._cancelRetry();
    let tries = 0;
    const attempt = async () => {
      this._retry = null;
      if (this._manual || !this.device) return;
      tries++;
      try {
        await this._open();
      } catch (e) {
        if (tries >= RECONNECT_TRIES) { this._stopWatch(); this._setState('idle'); return; }
        this._retry = setTimeout(attempt, RECONNECT_MS);
      }
    };
    this._retry = setTimeout(attempt, RECONNECT_MS);
  }

  _cancelRetry() { if (this._retry) { clearTimeout(this._retry); this._retry = null; } }

  // ---- 自動接続 ----
  // 一度選択画面で選んだお盆には、次から選択画面なしでつなげる(Chrome の getDevices が使えるとき)。
  // 未接続のあいだ AUTO_MS ごとに試す。試している間も状態は 'idle' のまま(searching が true)。
  static get canAuto() { return TrayController.supported && typeof navigator.bluetooth.getDevices === 'function'; }
  get searching() { return !!this._autoTimer && this._state === 'idle'; }
  // 前に許可したお盆があるか
  async knownDevice() {
    if (!TrayController.canAuto) return null;
    try { return (await navigator.bluetooth.getDevices()).find((d) => d.name === DEVICE_NAME) || null; } catch { return null; }
  }
  async tryAuto() {
    if (this._state !== 'idle' || this._autoBusy) return false;
    this._autoBusy = true;
    let timer = null;
    try {
      const dev = await this.knownDevice();
      if (!dev || this._state !== 'idle') return false;
      if (this.device && this.device !== dev) this.device.removeEventListener('gattserverdisconnected', this._onDisconnect);
      if (this.device !== dev) { this.device = dev; dev.addEventListener('gattserverdisconnected', this._onDisconnect); }
      this._manual = false;
      // 範囲にいないと、接続がなかなか終わらないので、時間で打ち切る
      await Promise.race([this._open(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), AUTO_TIMEOUT_MS); })]);
      return true;
    } catch {
      if (this._state !== 'connected') { try { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); } catch { /* 無視 */ } }
      return false;
    } finally { clearTimeout(timer); this._autoBusy = false; }
  }
  startAuto() {
    if (this._autoTimer || !TrayController.canAuto) return false;
    this._autoTimer = setInterval(() => this.tryAuto(), AUTO_MS);
    this.tryAuto();
    return true;
  }
  stopAuto() { if (this._autoTimer) { clearInterval(this._autoTimer); this._autoTimer = null; } }

  disconnect() {
    this._manual = true;
    this._cancelRetry();
    this._stopWatch();
    if (this.device && this.device.gatt.connected) this.device.gatt.disconnect();
    this._setState('idle');
  }

  async sendCommand(byte) {
    if (!this.cmdChr) throw new Error('接続していません');
    const data = new Uint8Array([byte & 0xff]);
    if (this.cmdChr.writeValueWithoutResponse) await this.cmdChr.writeValueWithoutResponse(data);
    else await this.cmdChr.writeValue(data);
  }
}

// ---------------------------------------------------------------
// 模擬(?mock=tray)
//   Arduino と同じように 10ms ごとに角度を作り、30ms ごとに 14バイトのパケットにして渡す。
//   target: 手で構えている角度(main.js が、スティック・キーボードの値を入れる)
//   offset: 取り付けのずれ(ゼロ点補正で消えることを確かめる)
// ---------------------------------------------------------------
export class SimTray extends TrayBase {
  constructor(opts = {}) {
    super();
    this.target = { x: 0, z: 0 };
    this.offset = opts.offset || { x: 1.2, z: -0.7 };
    this.noise = opts.noise ?? 0.08;     // 手の細かい揺れ(°)
    this.connectMs = opts.connectMs ?? 300;
    this.commands = [];
    this._timers = [];
    this._seq = 0;
    this._cur = null; this._prev = null;
    this._muteUntil = 0;  // 通知が止まる(drop)
    this._spike = null;   // 一瞬の傾き
    this._pending = null;
  }
  setTarget(x, z) { this.target = { x, z }; }
  // 自動接続の模擬: startAuto で、少しして接続する
  get searching() { return !!this._auto && this._state === 'idle'; }
  async knownDevice() { return { name: DEVICE_NAME }; }
  startAuto() { if (this._auto) return true; this._auto = setInterval(() => { if (this._state === 'idle') this.connect(); }, 1500); return true; }
  stopAuto() { clearInterval(this._auto); this._auto = null; }

  async connect() {
    if (this._state === 'connecting' || this._state === 'connected') return;
    this._setState('connecting');
    await new Promise((r) => { this._pending = setTimeout(r, this.connectMs); });
    this._pending = null;
    if (this._state !== 'connecting') return; // 途中で切断された
    this._stats.reset(); this._latest = null;
    this._setState('connected');
    this._run();
    this._startWatch();
  }

  _run() {
    this._stop();
    const t0 = now();
    const sample = () => {
      const t = now() - t0;
      let x = this.target.x + this.offset.x + 0.15 * Math.sin(t / 700) + (Math.random() - 0.5) * 2 * this.noise;
      let z = this.target.z + this.offset.z + 0.15 * Math.sin(t / 900) + (Math.random() - 0.5) * 2 * this.noise;
      if (this._spike && now() < this._spike.until) { x += this._spike.x; z += this._spike.z; }
      this._last = { x, z };
      const c = (this._cur ||= { minX: x, maxX: x, minZ: z, maxZ: z });
      c.minX = Math.min(c.minX, x); c.maxX = Math.max(c.maxX, x);
      c.minZ = Math.min(c.minZ, z); c.maxZ = Math.max(c.maxZ, z);
    };
    const send = () => {
      if (!this._last) return;
      const cur = this._cur || { minX: this._last.x, maxX: this._last.x, minZ: this._last.z, maxZ: this._last.z };
      const prev = this._prev || cur;
      this._prev = cur; this._cur = null;
      if (now() < this._muteUntil) return;
      const pkt = {
        seq: this._seq, x: this._last.x, z: this._last.z,
        minX: Math.min(cur.minX, prev.minX), maxX: Math.max(cur.maxX, prev.maxX),
        minZ: Math.min(cur.minZ, prev.minZ), maxZ: Math.max(cur.maxZ, prev.maxZ),
      };
      this._seq = (this._seq + 1) & 0xffff;
      this._onPacket(encodePacket(pkt));
    };
    sample();
    this._timers.push(setInterval(sample, 10), setInterval(send, 30));
  }
  _stop() { for (const t of this._timers) clearInterval(t); this._timers = []; }

  disconnect() {
    if (this._pending) { clearTimeout(this._pending); this._pending = null; }
    this._stop(); this._stopWatch();
    this._setState('idle');
  }

  // テスト用: ms の間、通知を止める(途絶 → 再開)
  drop(ms = 1000) { this._muteUntil = now() + ms; }
  // テスト用: ms の間だけ、傾きを足す(一瞬の傾き)
  spike(x, z = 0, ms = 20) { this._spike = { x, z, until: now() + ms }; }

  async sendCommand(byte) {
    if (this._state !== 'connected') throw new Error('接続していません');
    this.commands.push(byte);
  }
}
