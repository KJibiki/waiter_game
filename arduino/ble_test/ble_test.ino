// BLE 通信の実験用スケッチ(UNO R4 WiFi + ArduinoBLE)
// センサーなしで、模擬の角度を送る。通信の速さと、一瞬の傾きの取りこぼしを確かめる。
//
// 送るデータ(8バイト、リトルエンディアン):
//   uint16 seq    通し番号
//   int16  angle  最新の角度(0.01°単位)
//   int16  minA   直近2区間(約60ms)の最小の角度
//   int16  maxA   直近2区間(約60ms)の最大の角度
//
// 模擬の角度: ±10° のゆっくりした揺れ + 10秒ごとに20ms だけ 40° の瞬間的な傾き
#include <ArduinoBLE.h>

const char* SERVICE_UUID = "19B10000-E8F2-537E-4F6C-D104768A1214";
const char* CHAR_UUID    = "19B10001-E8F2-537E-4F6C-D104768A1214";

BLEService trayService(SERVICE_UUID);
BLECharacteristic angleChar(CHAR_UUID, BLERead | BLENotify, 8);

const uint32_t SAMPLE_MS = 10;  // 読み取り: 毎秒100回
const uint32_t SEND_MS   = 30;  // 送信: 毎秒約33回

uint16_t seq = 0;
int16_t latest = 0;
int16_t curMin = 32767, curMax = -32768;   // いまの区間
int16_t prevMin = 32767, prevMax = -32768; // ひとつ前の区間
uint32_t lastSample = 0, lastSend = 0;

int16_t readAngle(uint32_t ms) {
  // センサーが届いたら、ここを加速度から求めた角度に置き換える
  float a = 10.0f * sinf(2.0f * PI * (float)ms / 4000.0f);
  if ((ms % 10000) < 20) a = 40.0f;  // 20ms の瞬間的な傾き
  return (int16_t)(a * 100.0f);
}

void setup() {
  Serial.begin(115200);
  if (!BLE.begin()) {
    Serial.println("BLE の開始に失敗");
    while (true) {}
  }
  BLE.setLocalName("TrayTest");
  BLE.setAdvertisedService(trayService);
  trayService.addCharacteristic(angleChar);
  BLE.addService(trayService);
  BLE.advertise();
  Serial.println("TrayTest: 接続待ち");
}

void loop() {
  BLE.poll();
  uint32_t now = millis();

  if (now - lastSample >= SAMPLE_MS) {
    lastSample += SAMPLE_MS;
    latest = readAngle(now);
    if (latest < curMin) curMin = latest;
    if (latest > curMax) curMax = latest;
  }

  if (now - lastSend >= SEND_MS) {
    lastSend += SEND_MS;
    int16_t minA = min(curMin, prevMin);
    int16_t maxA = max(curMax, prevMax);
    if (BLE.connected()) {
      uint8_t buf[8];
      memcpy(buf + 0, &seq, 2);
      memcpy(buf + 2, &latest, 2);
      memcpy(buf + 4, &minA, 2);
      memcpy(buf + 6, &maxA, 2);
      angleChar.writeValue(buf, 8);
    }
    seq++;
    prevMin = curMin; prevMax = curMax;
    curMin = 32767; curMax = -32768;
  }
}
