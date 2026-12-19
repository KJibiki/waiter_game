// お盆コントローラー(Arduino UNO R4 WiFi + GY-521 / MPU-6050)
// 仕様: docs/tray-controller-spec.md §3
//
// GY-521 ──I2C──▶ このスケッチ(100Hz で角度を計算)──BLE 通知(30ms ごと、14バイト)──▶ Chrome
//
// 送るのは、ゼロ点補正をしていない、生の角度(板座標、0.01°単位)。補正はブラウザ側で行う。
//
// 角度のパケット(14バイト、リトルエンディアン):
//   0 uint16 seq   通し番号(送るたびに +1)
//   2 int16  px    左右の最新値(右を上げると正)
//   4 int16  pz    前後の最新値(手前を上げると正)
//   6 int16  minX  左右の最小(直近の2区間、約60ms)
//   8 int16  maxX  左右の最大
//  10 int16  minZ  前後の最小
//  12 int16  maxZ  前後の最大
//
// 命令(1バイト、書き込み):
//   0x01 ジャイロのバイアスを取り直す(静止中に)
//   0x02 加速度だけのモード
//   0x03 相補フィルタのモード
//
// 必要なもの: ボードマネージャー「Arduino UNO R4 Boards」、ライブラリ「ArduinoBLE」
#include <ArduinoBLE.h>
#include <Wire.h>
#include "config.h"

// ---------------------------------------------------------------
// BLE
// ---------------------------------------------------------------
const char* SERVICE_UUID = "19B10010-E8F2-537E-4F6C-D104768A1214";
const char* ANGLE_UUID   = "19B10011-E8F2-537E-4F6C-D104768A1214";
const char* CMD_UUID     = "19B10012-E8F2-537E-4F6C-D104768A1214";

BLEService trayService(SERVICE_UUID);
BLECharacteristic angleChar(ANGLE_UUID, BLERead | BLENotify, 14, true);
BLEByteCharacteristic cmdChar(CMD_UUID, BLEWrite | BLEWriteWithoutResponse);

const uint8_t CMD_GYRO_CAL   = 0x01;
const uint8_t CMD_MODE_ACCEL = 0x02;
const uint8_t CMD_MODE_COMP  = 0x03;

// ---------------------------------------------------------------
// MPU-6050 のレジスタ
// ---------------------------------------------------------------
const uint8_t REG_CONFIG       = 0x1A;
const uint8_t REG_GYRO_CONFIG  = 0x1B;
const uint8_t REG_ACCEL_CONFIG = 0x1C;
const uint8_t REG_ACCEL_XOUT_H = 0x3B;
const uint8_t REG_PWR_MGMT_1   = 0x6B;
const uint8_t REG_WHO_AM_I     = 0x75;

const float ACCEL_LSB_PER_G   = 8192.0f;  // ±4g
const float GYRO_LSB_PER_DPS  = 65.5f;    // ±500 °/s

// ---------------------------------------------------------------
// 時間
// ---------------------------------------------------------------
const uint32_t SAMPLE_US = 10000;  // 読み取り: 100Hz
const uint32_t SEND_MS   = 30;     // 送信: 約33回/秒

// ---------------------------------------------------------------
// 状態
// ---------------------------------------------------------------
bool sensorOk = false;
uint8_t readFailCount = 0;
uint32_t lastSensorRetry = 0;

bool useGyro = (USE_GYRO != 0);
float angX = 0, angZ = 0;       // 平滑化・フィルタ後の角度 [°]
bool angInit = false;

// ジャイロのバイアス(センサー座標、生の値)
float gyroBias[3] = {0, 0, 0};
bool  gyroCalibrating = false;
uint32_t gyroCalStart = 0;
long  gyroCalSum[3] = {0, 0, 0};
uint16_t gyroCalCount = 0;

// 送信用
uint16_t seq = 0;
int16_t latestX = 0, latestZ = 0;
int16_t curMinX = 32767, curMaxX = -32768, prevMinX = 32767, prevMaxX = -32768;
int16_t curMinZ = 32767, curMaxZ = -32768, prevMinZ = 32767, prevMaxZ = -32768;
bool haveSample = false;

uint32_t nextSampleUs = 0;
uint32_t lastSendMs = 0;

// デバッグ用の数
uint16_t sampleCount = 0, sendCount = 0;
uint32_t lastDebugMs = 0;

// ---------------------------------------------------------------
// I2C
// ---------------------------------------------------------------
bool writeReg(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(val);
  return Wire.endTransmission() == 0;
}

bool readRegs(uint8_t reg, uint8_t* buf, uint8_t n) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((uint8_t)MPU_ADDR, n) != n) return false;
  for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

void startWire() {
  Wire.begin();
  Wire.setClock(400000);
}

bool initSensor() {
  uint8_t who = 0;
  if (!readRegs(REG_WHO_AM_I, &who, 1)) {
    Serial.print("センサーが見つかりません(アドレス 0x");
    Serial.print(MPU_ADDR, HEX);
    Serial.println(")。配線と i2c_scan で確認してください");
    return false;
  }
  if (who != 0x68) {
    Serial.print("警告: WHO_AM_I = 0x");
    Serial.print(who, HEX);
    Serial.println("(0x68 ではない。互換品として続行)");
  }
  bool ok = writeReg(REG_PWR_MGMT_1, 0x00)    // スリープ解除
         && writeReg(REG_ACCEL_CONFIG, 0x08)  // ±4g
         && writeReg(REG_GYRO_CONFIG, 0x08)   // ±500 °/s
         && writeReg(REG_CONFIG, 0x03);       // ローパス 44/42Hz
  if (ok) {
    Serial.print("センサー OK(WHO_AM_I = 0x");
    Serial.print(who, HEX);
    Serial.println(")");
  }
  return ok;
}

// 失敗が続いたら Wire を初期化し直す
void recoverSensor() {
  Serial.println("センサーの読み取りに失敗。I2C を初期化し直します");
  Wire.end();
  startWire();
  sensorOk = initSensor();
  readFailCount = 0;
  angInit = false;
}

// ---------------------------------------------------------------
// 座標の変換(§2.2)と角度(§2.1)
// ---------------------------------------------------------------
// axis: ±1=X, ±2=Y, ±3=Z(config.h の AXIS_*)
float pick(const float v[3], int8_t axis) {
  int8_t i = (axis > 0 ? axis : -axis) - 1;
  return axis > 0 ? v[i] : -v[i];
}

void toBoard(const float s[3], float b[3]) {
  b[0] = pick(s, BOARD_X);
  b[1] = pick(s, BOARD_Y);
  b[2] = pick(s, BOARD_Z);
}

// 加速度(板座標、g)→ 角度(°)
//   P.x = atan2(ax, sqrt(ay² + az²))   右が上がると正
//   P.z = atan2(ay, sqrt(ax² + az²))   手前が上がると正
void anglesFromAccel(const float a[3], float& px, float& pz) {
  px = atan2f(a[0], sqrtf(a[1] * a[1] + a[2] * a[2])) * RAD_TO_DEG;
  pz = atan2f(a[1], sqrtf(a[0] * a[0] + a[2] * a[2])) * RAD_TO_DEG;
}

void startGyroCal() {
  gyroCalibrating = true;
  gyroCalStart = millis();
  gyroCalSum[0] = gyroCalSum[1] = gyroCalSum[2] = 0;
  gyroCalCount = 0;
  Serial.println("ジャイロのバイアスを測ります。お盆を動かさないでください");
}

// ---------------------------------------------------------------
// 1回の読み取り(10ms ごと)
// ---------------------------------------------------------------
bool sampleSensor(float& outX, float& outZ) {
  uint8_t buf[14];
  if (!readRegs(REG_ACCEL_XOUT_H, buf, 14)) {
    if (++readFailCount >= 5) recoverSensor();
    return false;
  }
  readFailCount = 0;

  int16_t raw[7];
  for (uint8_t i = 0; i < 7; i++) raw[i] = (int16_t)((buf[2 * i] << 8) | buf[2 * i + 1]);
  // raw: 0..2 加速度 X,Y,Z、3 温度、4..6 ジャイロ X,Y,Z

  // ジャイロのバイアス測定中(静止している前提で平均する)
  if (gyroCalibrating) {
    for (uint8_t i = 0; i < 3; i++) gyroCalSum[i] += raw[4 + i];
    gyroCalCount++;
    if (millis() - gyroCalStart >= GYRO_CAL_MS && gyroCalCount > 0) {
      for (uint8_t i = 0; i < 3; i++) gyroBias[i] = (float)gyroCalSum[i] / gyroCalCount;
      gyroCalibrating = false;
      Serial.print("ジャイロのバイアス: ");
      Serial.print(gyroBias[0]); Serial.print(' ');
      Serial.print(gyroBias[1]); Serial.print(' ');
      Serial.println(gyroBias[2]);
    }
  }

  float accS[3], gyroS[3], acc[3], gyro[3];
  for (uint8_t i = 0; i < 3; i++) {
    accS[i]  = raw[i] / ACCEL_LSB_PER_G;
    gyroS[i] = (raw[4 + i] - gyroBias[i]) / GYRO_LSB_PER_DPS;
  }
  toBoard(accS, acc);
  toBoard(gyroS, gyro);

  float accX, accZ;
  anglesFromAccel(acc, accX, accZ);

  if (!angInit) {
    angX = accX; angZ = accZ;
    angInit = true;
  } else if (useGyro && !gyroCalibrating) {
    // 相補フィルタ。
    // 板座標(X=右、Y=手前、Z=上)で、右が上がるのは Y 軸まわりの正の回転、
    // 手前が上がるのは X 軸まわりの負の回転。符号は実機で確かめる(config.h)。
    const float dt = SAMPLE_US / 1e6f;
    float rateX =  gyro[1] * GYRO_PX_SIGN;
    float rateZ = -gyro[0] * GYRO_PZ_SIGN;
    angX = COMP_K * (angX + rateX * dt) + (1.0f - COMP_K) * accX;
    angZ = COMP_K * (angZ + rateZ * dt) + (1.0f - COMP_K) * accZ;
  } else {
    // 加速度だけ: 指数移動平均
    angX += SMOOTH_ALPHA * (accX - angX);
    angZ += SMOOTH_ALPHA * (accZ - angZ);
  }
  outX = angX;
  outZ = angZ;
  return true;
}

// 模擬の角度: ゆっくりした揺れ + 10秒ごとに 20ms だけ瞬間的な傾き
void sampleSim(uint32_t ms, float& outX, float& outZ) {
  outX = 10.0f * sinf(2.0f * PI * (float)ms / 4000.0f);
  outZ = 8.0f * sinf(2.0f * PI * (float)ms / 5300.0f);
  if ((ms % 10000) < 20) outX = 40.0f;
  else if ((ms % 10000) >= 5000 && (ms % 10000) < 5020) outZ = -40.0f;
}

int16_t toCenti(float deg) {
  float v = deg * 100.0f;
  if (v > 32767.0f) v = 32767.0f;
  if (v < -32768.0f) v = -32768.0f;
  return (int16_t)lroundf(v);
}

void recordSample(float x, float z) {
  latestX = toCenti(x);
  latestZ = toCenti(z);
  if (latestX < curMinX) curMinX = latestX;
  if (latestX > curMaxX) curMaxX = latestX;
  if (latestZ < curMinZ) curMinZ = latestZ;
  if (latestZ > curMaxZ) curMaxZ = latestZ;
  haveSample = true;
  sampleCount++;
}

// ---------------------------------------------------------------
// 送信(30ms ごと)
// ---------------------------------------------------------------
void putI16(uint8_t* p, int16_t v) {
  p[0] = (uint8_t)(v & 0xFF);
  p[1] = (uint8_t)((uint16_t)v >> 8);
}

void sendPacket() {
  // 区間内にサンプルがなければ、最新値で埋める
  if (curMinX > curMaxX) { curMinX = curMaxX = latestX; }
  if (curMinZ > curMaxZ) { curMinZ = curMaxZ = latestZ; }
  int16_t minX = min(curMinX, prevMinX), maxX = max(curMaxX, prevMaxX);
  int16_t minZ = min(curMinZ, prevMinZ), maxZ = max(curMaxZ, prevMaxZ);

  if (haveSample && BLE.connected()) {
    uint8_t buf[14];
    putI16(buf + 0, (int16_t)seq);
    putI16(buf + 2, latestX);
    putI16(buf + 4, latestZ);
    putI16(buf + 6, minX);
    putI16(buf + 8, maxX);
    putI16(buf + 10, minZ);
    putI16(buf + 12, maxZ);
    angleChar.writeValue(buf, 14);
    seq++;  // 実際に送ったときだけ進める(ブラウザ側の欠けの計算のため)
    sendCount++;
  }

  prevMinX = curMinX; prevMaxX = curMaxX;
  prevMinZ = curMinZ; prevMaxZ = curMaxZ;
  curMinX = 32767; curMaxX = -32768;
  curMinZ = 32767; curMaxZ = -32768;
}

// ---------------------------------------------------------------
// BLE のイベント・命令
// ---------------------------------------------------------------
void onConnected(BLEDevice central) {
  Serial.print("接続: ");
  Serial.println(central.address());
}

void onDisconnected(BLEDevice central) {
  Serial.println("切断。広告を再開します");
  BLE.advertise();
}

void handleCommand() {
  if (!cmdChar.written()) return;
  uint8_t c = cmdChar.value();
  switch (c) {
    case CMD_GYRO_CAL:
      startGyroCal();
      break;
    case CMD_MODE_ACCEL:
      useGyro = false;
      Serial.println("モード: 加速度だけ");
      break;
    case CMD_MODE_COMP:
      useGyro = true;
      Serial.println("モード: 相補フィルタ(加速度 + ジャイロ)");
      break;
    default:
      Serial.print("不明な命令: 0x");
      Serial.println(c, HEX);
  }
}

// ---------------------------------------------------------------
// LED: 接続待ち = ゆっくり点滅、接続中 = 点灯、センサーなし = 速く点滅
// ---------------------------------------------------------------
void updateLed(uint32_t ms) {
  bool on;
  if (!SIM_MODE && !sensorOk)  on = (ms / 100) % 2;
  else if (BLE.connected())    on = true;
  else                         on = (ms / 500) % 2;
  digitalWrite(LED_BUILTIN, on ? HIGH : LOW);
}

// ---------------------------------------------------------------
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 1500) {}  // USB のシリアルを少し待つ(なくても動く)

  Serial.println("TrayController 起動");
#if SIM_MODE
  Serial.println("SIM_MODE: センサーを読まず、模擬の角度を送ります");
#else
  startWire();
  sensorOk = initSensor();
  if (sensorOk && useGyro) startGyroCal();
#endif

  if (!BLE.begin()) {
    Serial.println("BLE の開始に失敗しました");
    while (true) {  // 速く点滅して止まる
      digitalWrite(LED_BUILTIN, (millis() / 100) % 2);
    }
  }
  BLE.setLocalName("TrayController");
  BLE.setDeviceName("TrayController");
  BLE.setAdvertisedService(trayService);
  trayService.addCharacteristic(angleChar);
  trayService.addCharacteristic(cmdChar);
  BLE.addService(trayService);
  BLE.setConnectionInterval(6, 12);  // 7.5〜15ms(効かないこともある)
  BLE.setEventHandler(BLEConnected, onConnected);
  BLE.setEventHandler(BLEDisconnected, onDisconnected);

  uint8_t zero[14] = {0};
  angleChar.writeValue(zero, 14);
  BLE.advertise();
  Serial.println("接続待ち(TrayController)");

  nextSampleUs = micros() + SAMPLE_US;
  lastSendMs = millis();
}

void loop() {
  BLE.poll();
  handleCommand();

  uint32_t nowUs = micros();
  if ((int32_t)(nowUs - nextSampleUs) >= 0) {
    nextSampleUs += SAMPLE_US;
    // 大きく遅れたら(50ms 以上)、追いつこうとせず時刻を合わせ直す
    if ((int32_t)(nowUs - nextSampleUs) > 5 * (int32_t)SAMPLE_US) nextSampleUs = nowUs + SAMPLE_US;

    float x, z;
#if SIM_MODE
    sampleSim(millis(), x, z);
    recordSample(x, z);
#else
    if (sensorOk) {
      if (sampleSensor(x, z)) recordSample(x, z);
    } else if (millis() - lastSensorRetry >= 1000) {
      lastSensorRetry = millis();  // 見つからないときは、1秒ごとにやり直す
      recoverSensor();
      if (sensorOk && useGyro) startGyroCal();
    }
#endif
  }

  uint32_t nowMs = millis();
  if (nowMs - lastSendMs >= SEND_MS) {
    lastSendMs += SEND_MS;
    if (nowMs - lastSendMs >= SEND_MS * 5) lastSendMs = nowMs;
    sendPacket();
  }

  updateLed(nowMs);

#if DEBUG_SERIAL
  if (nowMs - lastDebugMs >= 1000) {
    lastDebugMs = nowMs;
    Serial.print("px ");   Serial.print(latestX / 100.0f, 2);
    Serial.print("  pz "); Serial.print(latestZ / 100.0f, 2);
    Serial.print("  rate "); Serial.print(sendCount);
    Serial.print("/s  sample "); Serial.print(sampleCount);
    Serial.print("/s  ");
    Serial.print(useGyro ? "gyro" : "accel");
    if (gyroCalibrating) Serial.print(" (cal)");
    Serial.println(BLE.connected() ? "  [接続中]" : "  [接続待ち]");
    sampleCount = 0;
    sendCount = 0;
  }
#endif
}
