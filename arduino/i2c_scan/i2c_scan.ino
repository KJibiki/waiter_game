// I2C のアドレスを走査して、シリアル(115200 bps)に出す。配線の確認用。
// GY-521(MPU-6050)なら 0x68(AD0 を HIGH にした基板は 0x69)が見えれば成功。
//
// 配線(UNO R4 WiFi): VCC→5V(または 3.3V)、GND→GND、SDA→SDA(A4)、SCL→SCL(A5)
#include <Wire.h>

void setup() {
  Serial.begin(115200);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 3000) {}
  Wire.begin();
  Serial.println("I2C スキャン(5秒ごと)");
}

void loop() {
  uint8_t found = 0;
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.print("  見つかった: 0x");
      if (addr < 16) Serial.print('0');
      Serial.print(addr, HEX);
      if (addr == 0x68 || addr == 0x69) Serial.print("(MPU-6050 の可能性)");
      Serial.println();
      found++;
    }
  }
  if (found == 0) Serial.println("  なにも見つからない。配線(SDA/SCL、電源、GND)を確認");
  else { Serial.print("  合計 "); Serial.print(found); Serial.println(" 個"); }
  Serial.println();
  delay(5000);
}
