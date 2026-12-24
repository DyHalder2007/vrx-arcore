/*
 * VR-X / NeoView ESP32 + MPU6050 + Push Button Laser Pointer Controller
 * ---------------------------------------------------------------------
 * Zero third-party libraries needed (uses built-in Wire, WiFi, WiFiUdp).
 *
 * WIRING:
 *   MPU6050 VCC  -> ESP32 3.3V
 *   MPU6050 GND  -> ESP32 GND
 *   MPU6050 SDA  -> ESP32 GPIO 21
 *   MPU6050 SCL  -> ESP32 GPIO 22
 *
 *   Push Button (Trigger / Click / Hold / Double-Click Recenter):
 *     Pin 1      -> ESP32 GPIO 27 (uses internal INPUT_PULLUP)
 *     Pin 2      -> ESP32 GND
 *
 *   Optional 2nd Push Button (Dedicated Recenter):
 *     Pin 1      -> ESP32 GPIO 26 (uses internal INPUT_PULLUP)
 *     Pin 2      -> ESP32 GND
 *
 * USAGE:
 *   1. Edit WIFI_SSID, WIFI_PASS, and LAPTOP_IP below.
 *   2. Flash to your ESP32 in Arduino IDE (Board: ESP32 Dev Module).
 *   3. Hold the controller still for ~1.5 seconds on power-up while it
 *      auto-calibrates the MPU6050 gyro (onboard LED blinks fast, then stays ON).
 *   4. Controls in VR-X:
 *      - Point controller       -> Moves 3D cyan laser pointer
 *      - Single click (GPIO 27) -> Click / select button
 *      - Press & hold (GPIO 27) -> Grab & drag VR windows / mouse drag
 *      - Double-click (GPIO 27) -> Recenter laser straight ahead (or press GPIO 26)
 */

#include <WiFi.h>
#include <WiFiUdp.h>
#include <Wire.h>
#include <math.h>

// ===================== USER CONFIG =====================
const char* WIFI_SSID     = "RH-2.4G-D8D6A0";
const char* WIFI_PASSWORD = "palindrome12";
const char* LAPTOP_IP     = "192.168.1.3";   // Fallback PC IP (auto-discovered via UDP broadcast too)

// 5005 = Direct to VR-X server.js (recommended, no Python needed)
// 5006 = Through Stage 3 tracker_server.py (for ArUco 6-DOF position fusion)
const uint16_t UDP_PORT = 5005;

// Pins
const int PIN_SDA      = 21;
const int PIN_SCL      = 22;
const int PIN_BTN      = 27;   // Main push button switch -> GND
const int PIN_RECENTER = 26;   // Optional recenter button -> GND
const int PIN_LED      = 2;    // Built-in ESP32 LED
// =======================================================

const uint8_t MPU_ADDR = 0x68;
WiFiUDP udp;
IPAddress targetIP;
bool serverFound = false;
unsigned long lastDiscoverMs = 0;

// Gyro calibration offsets (rad/s) + bias-independent variance ZUPT drift-canceller
float gxBias = 0.0f, gyBias = 0.0f, gzBias = 0.0f;
float gxLP = 0.0f, gyLP = 0.0f, gzLP = 0.0f, aMagLP = 1.0f;
float gxDev = 1.0f, gyDev = 1.0f, gzDev = 1.0f, aDev = 1.0f;
unsigned long stillSinceMs = 0;

// Orientation quaternion (w, x, y, z)
float qw = 1.0f, qx = 0.0f, qy = 0.0f, qz = 0.0f;

// Timing
unsigned long lastMicros = 0;
unsigned long lastSendMs = 0;

// Button debounce + tap / hold / double-click state
bool btnStable = false;
bool btnLastRaw = false;
unsigned long btnDebounceMs = 0;
unsigned long btnDownMs = 0;
unsigned long lastTapMs = 0;
bool holdActive = false;
bool recenterLast = false;

void mpuWrite(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(val);
  Wire.endTransmission(true);
}

bool mpuReadRaw(int16_t& ax, int16_t& ay, int16_t& az, int16_t& gx, int16_t& gy, int16_t& gz) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)MPU_ADDR, 14, true) != 14) return false;
  ax = (Wire.read() << 8) | Wire.read();
  ay = (Wire.read() << 8) | Wire.read();
  az = (Wire.read() << 8) | Wire.read();
  Wire.read(); Wire.read(); // skip temperature
  gx = (Wire.read() << 8) | Wire.read();
  gy = (Wire.read() << 8) | Wire.read();
  gz = (Wire.read() << 8) | Wire.read();
  return true;
}

void initMPU6050() {
  Wire.begin(PIN_SDA, PIN_SCL, 400000);
  Wire.setClock(400000); // 400 kHz Fast Mode I2C
  delay(40);
  mpuWrite(0x6B, 0x01); // Wake up MPU6050 using PLL with X-axis gyro clock (more stable)
  delay(40);
  mpuWrite(0x19, 0x00); // SMPLRT_DIV = 0 -> full 1 kHz internal sample rate
  mpuWrite(0x1A, 0x03); // DLPF = 44 Hz (~4.9 ms delay, 3x lower gyro noise & thermal drift)
  mpuWrite(0x1B, 0x10); // Gyro +/- 1000 deg/s (32.8 LSB / (deg/s), no fast-flick clipping)
  mpuWrite(0x1C, 0x00); // Accel +/- 2g (16384 LSB / g)
}

void calibrateGyro() {
  Serial.println("[MPU6050] Hold controller still to calibrate gyro...");
  const int SAMPLES = 500;
  double sx = 0, sy = 0, sz = 0;
  int count = 0;
  for (int i = 0; i < SAMPLES; i++) {
    int16_t ax, ay, az, gx, gy, gz;
    if (mpuReadRaw(ax, ay, az, gx, gy, gz)) {
      sx += gx; sy += gy; sz += gz;
      count++;
    }
    if (i % 40 == 0) digitalWrite(PIN_LED, !digitalRead(PIN_LED));
    delay(2);
  }
  if (count > 0) {
    const float toRad = (M_PI / 180.0f) / 32.8f;
    gxBias = (float)(sx / count) * toRad;
    gyBias = (float)(sy / count) * toRad;
    gzBias = (float)(sz / count) * toRad;
    gxLP = gxBias; gyLP = gyBias; gzLP = gzBias;
    gxDev = 0.0f; gyDev = 0.0f; gzDev = 0.0f; aDev = 0.0f;
  }
  Serial.printf("[MPU6050] Gyro bias: %.4f, %.4f, %.4f rad/s\n", gxBias, gyBias, gzBias);
}

// Fast Madgwick AHRS update (keeps pitch/roll drift-free using gravity, crisp yaw from gyro)
void madgwickUpdate(float gx, float gy, float gz, float ax, float ay, float az, float dt) {
  const float beta = 0.045f; // Low beta avoids accel-induced yaw coupling while keeping tilt locked
  float q0 = qw, q1 = qx, q2 = qy, q3 = qz;

  float qDot1 = 0.5f * (-q1 * gx - q2 * gy - q3 * gz);
  float qDot2 = 0.5f * ( q0 * gx + q2 * gz - q3 * gy);
  float qDot3 = 0.5f * ( q0 * gy - q1 * gz + q3 * gx);
  float qDot4 = 0.5f * ( q0 * gz + q1 * gy - q2 * gx);

  float aNorm = sqrtf(ax * ax + ay * ay + az * az);
  // Only apply gravity correction when not under strong linear hand acceleration
  if (aNorm > 0.75f && aNorm < 1.25f) {
    ax /= aNorm; ay /= aNorm; az /= aNorm;
    float _2q0 = 2.0f * q0, _2q1 = 2.0f * q1, _2q2 = 2.0f * q2, _2q3 = 2.0f * q3;
    float _4q0 = 4.0f * q0, _4q1 = 4.0f * q1, _4q2 = 4.0f * q2;
    float _8q1 = 8.0f * q1, _8q2 = 8.0f * q2;
    float q0q0 = q0 * q0, q1q1 = q1 * q1, q2q2 = q2 * q2, q3q3 = q3 * q3;

    float s0 = _4q0 * q2q2 + _2q2 * ax + _4q0 * q1q1 - _2q1 * ay;
    float s1 = _4q1 * q3q3 - _2q3 * ax + 4.0f * q0q0 * q1 - _2q0 * ay - _4q1 + _8q1 * q1q1 + _8q1 * q2q2 + _4q1 * az;
    float s2 = 4.0f * q0q0 * q2 + _2q0 * ax + _4q2 * q3q3 - _2q3 * ay - _4q2 + _8q2 * q1q1 + _8q2 * q2q2 + _4q2 * az;
    float s3 = 4.0f * q1q1 * q3 - _2q1 * ax + 4.0f * q2q2 * q3 - _2q2 * ay;

    float sNorm = sqrtf(s0 * s0 + s1 * s1 + s2 * s2 + s3 * s3);
    if (sNorm > 1e-6f) {
      s0 /= sNorm; s1 /= sNorm; s2 /= sNorm; s3 /= sNorm;
      qDot1 -= beta * s0;
      qDot2 -= beta * s1;
      qDot3 -= beta * s2;
      qDot4 -= beta * s3;
    }
  }

  q0 += qDot1 * dt;
  q1 += qDot2 * dt;
  q2 += qDot3 * dt;
  q3 += qDot4 * dt;

  float qNorm = sqrtf(q0 * q0 + q1 * q1 + q2 * q2 + q3 * q3);
  if (qNorm > 1e-6f) {
    qw = q0 / qNorm;
    qx = q1 / qNorm;
    qy = q2 / qNorm;
    qz = q3 / qNorm;
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BTN, INPUT_PULLUP);
  pinMode(PIN_RECENTER, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
  digitalWrite(PIN_LED, LOW);

  initMPU6050();

  // Connect Wi-Fi FIRST so the 3.3V rail & RF heat stabilize before gyro calibration
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false); // Low latency UDP
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
  while (WiFi.status() != WL_CONNECTED) {
    digitalWrite(PIN_LED, !digitalRead(PIN_LED));
    delay(250);
    Serial.print(".");
  }
  targetIP.fromString(LAPTOP_IP);
  udp.begin(UDP_PORT); // Listen for VR-X server auto-discovery ACK
  delay(350); // Let 3.3V regulator settle under Wi-Fi load
  calibrateGyro();
  digitalWrite(PIN_LED, HIGH);
  Serial.printf("\n[WiFi] Connected! IP: %s -> streaming UDP to %s:%u (auto-discover ON)\n",
                WiFi.localIP().toString().c_str(), targetIP.toString().c_str(), UDP_PORT);

  lastMicros = micros();
  lastSendMs = millis();
  lastDiscoverMs = 0;
  stillSinceMs = millis();
}

void loop() {
  unsigned long nowUs = micros();
  float dt = (nowUs - lastMicros) * 1e-6f;
  if (dt < 0.002f) return; // Run IMU fusion at ~500 Hz for ultra-low latency
  if (dt > 0.05f) dt = 0.004f;
  lastMicros = nowUs;

  unsigned long nowMs = millis();
  int16_t rawAx, rawAy, rawAz, rawGx, rawGy, rawGz;
  if (mpuReadRaw(rawAx, rawAy, rawAz, rawGx, rawGy, rawGz)) {
    const float gyroScale = (M_PI / 180.0f) / 32.8f;
    const float accelScale = 1.0f / 16384.0f;

    float gxRaw = rawGx * gyroScale;
    float gyRaw = rawGy * gyroScale;
    float gzRaw = rawGz * gyroScale;

    float ax = rawAx * accelScale;
    float ay = rawAy * accelScale;
    float az = rawAz * accelScale;
    float aMag = sqrtf(ax * ax + ay * ay + az * az);

    // Bias-independent variance ZUPT: detects stillness from signal stability (works even if bias shifted!)
    gxLP += 0.08f * (gxRaw - gxLP);
    gyLP += 0.08f * (gyRaw - gyLP);
    gzLP += 0.08f * (gzRaw - gzLP);
    aMagLP += 0.08f * (aMag - aMagLP);
    gxDev += 0.12f * (fabsf(gxRaw - gxLP) - gxDev);
    gyDev += 0.12f * (fabsf(gyRaw - gyLP) - gyDev);
    gzDev += 0.12f * (fabsf(gzRaw - gzLP) - gzDev);
    aDev  += 0.12f * (fabsf(aMag - aMagLP) - aDev);

    bool isSteady = (gxDev < 0.024f && gyDev < 0.024f && gzDev < 0.024f && aDev < 0.035f);
    bool lockedStill = false;
    if (isSteady) {
      if (nowMs - stillSinceMs >= 160) {
        // Rapidly converge gyro bias to true stationary reading (eliminates thermal & boot drift)
        const float alpha = 0.035f;
        gxBias += alpha * (gxRaw - gxBias);
        gyBias += alpha * (gyRaw - gyBias);
        gzBias += alpha * (gzRaw - gzBias);
        lockedStill = true;
      }
    } else {
      stillSinceMs = nowMs;
    }

    if (!lockedStill) {
      float gx = gxRaw - gxBias;
      float gy = gyRaw - gyBias;
      float gz = gzRaw - gzBias;
      // Clean deadband removes residual micro-drift during slow aiming
      if (fabsf(gx) < 0.015f) gx = 0.0f;
      if (fabsf(gy) < 0.015f) gy = 0.0f;
      if (fabsf(gz) < 0.015f) gz = 0.0f;
      madgwickUpdate(gx, gy, gz, ax, ay, az, dt);
    }
  }

  // Push button state machine (active LOW, fast 12 ms debounce)
  int tapEvent = 0;
  int recenterEvent = 0;

  bool rawBtn = (digitalRead(PIN_BTN) == LOW);
  if (rawBtn != btnLastRaw) {
    btnDebounceMs = nowMs;
    btnLastRaw = rawBtn;
  }
  if ((nowMs - btnDebounceMs) > 12 && rawBtn != btnStable) {
    btnStable = rawBtn;
    if (btnStable) {
      btnDownMs = nowMs;
      holdActive = false;
      digitalWrite(PIN_LED, LOW); // Blink LED on press
    } else {
      digitalWrite(PIN_LED, HIGH);
      if (!holdActive) {
        // Quick click -> tap (or double-click -> recenter)
        if ((nowMs - lastTapMs) < 340) {
          recenterEvent = 1;
          lastTapMs = 0;
        } else {
          tapEvent = 1;
          lastTapMs = nowMs;
        }
      }
      holdActive = false;
    }
  }
  if (btnStable && !holdActive && (nowMs - btnDownMs) >= 180) {
    holdActive = true; // Sustained hold for dragging VR windows / PC mouse drag
  }

  // Optional dedicated recenter button (GPIO 26)
  bool rawRecenter = (digitalRead(PIN_RECENTER) == LOW);
  if (rawRecenter && !recenterLast) recenterEvent = 1;
  recenterLast = rawRecenter;

  // Auto-discover laptop IP over UDP broadcast so DHCP IP changes never break connection
  if (WiFi.status() == WL_CONNECTED) {
    int pktSize = udp.parsePacket();
    if (pktSize > 0) {
      char rx[32];
      int rlen = udp.read(rx, sizeof(rx) - 1);
      if (rlen > 0) {
        rx[rlen] = '\0';
        if (strstr(rx, "VRX_ACK")) {
          IPAddress found = udp.remoteIP();
          if (!serverFound || found != targetIP) {
            targetIP = found;
            serverFound = true;
            Serial.printf("[UDP] Auto-discovered VR-X server at %s:%u\n", targetIP.toString().c_str(), UDP_PORT);
          }
        }
      }
    }
    if (!serverFound && (nowMs - lastDiscoverMs) >= 1500) {
      lastDiscoverMs = nowMs;
      const char* ping = "{\"discover\":\"VRX_ESP32\"}";
      IPAddress bcast = WiFi.broadcastIP();
      udp.beginPacket(bcast, UDP_PORT);
      udp.write((const uint8_t*)ping, strlen(ping));
      udp.endPacket();
    }
  }

  // Stream at ~166 Hz (6 ms) or immediately on tap / recenter
  if (tapEvent || recenterEvent || (nowMs - lastSendMs) >= 6) {
    lastSendMs = nowMs;
    if (WiFi.status() == WL_CONNECTED) {
      // Map MPU6050 (X right, Y forward, Z up) -> Three.js (X right, Y up, Z backward)
      char buf[192];
      int n = snprintf(
        buf, sizeof(buf),
        "{\"mode\":\"ESP32_LASER\",\"qx\":%.4f,\"qy\":%.4f,\"qz\":%.4f,\"qw\":%.4f,\"tap\":%d,\"hold\":%d,\"recenter\":%d}",
        qx, qz, -qy, qw, tapEvent, holdActive ? 1 : 0, recenterEvent
      );
      udp.beginPacket(targetIP, UDP_PORT);
      udp.write((const uint8_t*)buf, n);
      udp.endPacket();
    }
  }
}
