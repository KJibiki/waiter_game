# BLE 通信の実験

センサーが届く前に、Arduino と MacBook の Chrome が、Bluetooth(BLE)で十分に速く、安定して通信できるかを確かめる。

## 準備

1. Arduino IDE で、ライブラリ「ArduinoBLE」を入れる
2. `arduino/ble_test/ble_test.ino` を、UNO R4 WiFi に書き込む
3. ターミナルで `web/` に移り、`python3 -m http.server 8000` を実行する
4. Chrome で `http://localhost:8000/ble_test.html` を開く
5. 「接続する」を押し、`TrayTest` を選ぶ

(Web Bluetooth は Chrome だけで動く。Safari は非対応。`file://` で開くと動かないことがあるので、localhost から開く。)

## 見るところ

| 項目 | 目安 |
| --- | --- |
| 受信回数 / 秒 | 約33(毎秒30回以上で安定していればよい) |
| 欠けたパケット | 数分間で、ほぼ0 |
| 最大の受信間隔 | 100ms を大きく超えないこと |
| 30° 以上の瞬間を検出した回数 | 10秒に1回(模擬の瞬間的な傾きを、取りこぼしていない) |

## 判断

- 上の目安を満たす: BLE で進める
- 受信回数が毎秒30を大きく下回る、欠けが多い、切れる: Wi-Fi に切り替える(角度を受け取る部分だけを入れ替える)
