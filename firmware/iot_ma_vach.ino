#include <Arduino.h>
#include <ArduinoJson.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#if __has_include("config.h")
  #include "config.h"
#else
  #include "config.example.h"
#endif

// ------------------- Hardware Pinout & OLED -------------------
#define ESP_RX_PIN 26
#define ESP_TX_PIN 27
#define LED_GREEN  14

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET   -1

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);
HardwareSerial ScannerSerial(2);

// ------------------- State Machine & Timing -------------------
enum SystemState { STATE_IDLE, STATE_PROCESSING, STATE_SUCCESS, STATE_ERROR };
SystemState currentState = STATE_IDLE;
unsigned long lastStateChangeTime = 0;
unsigned long lastWifiRetry = 0;

const unsigned long FEEDBACK_DURATION = 3000;
const unsigned long WIFI_RETRY_INTERVAL = 5000;
const int HTTP_TIMEOUT_MS = 3000;

// Non-blocking UART line buffer
static char uartBuffer[128];
static size_t uartIndex = 0;

void setSystemState(SystemState newState);
void processBarcode(const String& barcode);

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n[SYSTEM] Booting Smart POS Barcode Reader...");

  pinMode(LED_GREEN, OUTPUT);
  digitalWrite(LED_GREEN, LOW);

  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println(F("[ERROR] SSD1306 OLED not found!"));
    for (;;) { delay(1000); }
  }

  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 20);
  display.println("HE THONG SUPER POS");
  display.println("Dang ket noi Wi-Fi...");
  display.display();

  ScannerSerial.begin(115200, SERIAL_8N1, ESP_RX_PIN, ESP_TX_PIN);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 10000) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("[WIFI] Connected! IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("[WIFI] Initial connect timeout, will retry in background.");
  }

  setSystemState(STATE_IDLE);
}

void maintainWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiRetry >= WIFI_RETRY_INTERVAL) {
    lastWifiRetry = millis();
    Serial.println("[WIFI] Reconnecting...");
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  }
}

void readScannerDataNonBlocking() {
  while (ScannerSerial.available() > 0) {
    char c = (char)ScannerSerial.read();
    if (c == '\r') continue;

    if (c == '\n') {
      uartBuffer[uartIndex] = '\0';
      String barcodeData = String(uartBuffer);
      barcodeData.trim();
      uartIndex = 0;

      if (barcodeData.length() > 0) {
        Serial.print("\n[SCANNER] Barcode: ");
        Serial.println(barcodeData);
        processBarcode(barcodeData);
      }
    } else if (uartIndex < sizeof(uartBuffer) - 1) {
      uartBuffer[uartIndex++] = c;
    } else {
      // Buffer overflow protection: reset buffer
      uartIndex = 0;
    }
  }
}

void processBarcode(const String& barcode) {
  setSystemState(STATE_PROCESSING);

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WIFI] Disconnected!");
    display.clearDisplay();
    display.setCursor(0, 16);
    display.setTextSize(1);
    display.println("MAT KET NOI WIFI!");
    display.display();
    setSystemState(STATE_ERROR);
    return;
  }

  StaticJsonDocument<256> reqDoc;
  reqDoc["barcode"] = barcode;
  reqDoc["device_id"] = DEVICE_ID;

  String jsonString;
  serializeJson(reqDoc, jsonString);

  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.begin(SERVER_URL);
  http.addHeader("Content-Type", "application/json");

  int httpResponseCode = http.POST(jsonString);

  display.clearDisplay();
  display.setCursor(0, 0);
  Serial.print("[HTTP] Status: ");
  Serial.println(httpResponseCode);

  if (httpResponseCode == 200) {
    String payload = http.getString();
    StaticJsonDocument<512> resDoc;
    DeserializationError error = deserializeJson(resDoc, payload);

    if (!error) {
      const char* name = resDoc["name"] | "SAN PHAM";
      int price = resDoc["price"] | 0;

      display.setTextSize(1);
      display.println("SAN PHAM:");
      display.setTextSize(2);
      display.println(name);
      display.setTextSize(1);
      display.print("GIA: ");
      display.setTextSize(2);
      display.print(price);
      display.println(" d");

      setSystemState(STATE_SUCCESS);
    } else {
      Serial.println("[ERROR] JSON parse failed");
      display.setTextSize(1);
      display.println("JSON ERROR!");
      setSystemState(STATE_ERROR);
    }
  } else if (httpResponseCode == 404) {
    display.setTextSize(2);
    display.println("LOI:");
    display.println("KHONG TIM");
    display.println("THAY HANG!");
    setSystemState(STATE_ERROR);
  } else {
    display.setTextSize(1);
    display.println("LOI SERVER!");
    display.print("Code: ");
    display.println(httpResponseCode);
    setSystemState(STATE_ERROR);
  }

  display.display();
  http.end();
}

void setSystemState(SystemState newState) {
  currentState = newState;
  lastStateChangeTime = millis();

  switch (currentState) {
    case STATE_IDLE:
      digitalWrite(LED_GREEN, LOW);
      display.clearDisplay();
      display.setTextSize(1);
      display.setCursor(0, 0);
      display.println("   SUPER POS 2025   ");
      display.drawLine(0, 10, 128, 10, SSD1306_WHITE);
      display.setCursor(10, 25);
      display.setTextSize(2);
      display.println("READY!");
      display.setTextSize(1);
      display.setCursor(0, 55);
      display.print("IP: ");
      display.print(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "Offline");
      display.display();
      break;

    case STATE_PROCESSING:
      display.clearDisplay();
      display.setTextSize(1);
      display.setCursor(0, 25);
      display.println("Dang xu ly...");
      display.display();
      break;

    case STATE_SUCCESS:
      digitalWrite(LED_GREEN, HIGH);
      break;

    case STATE_ERROR:
      digitalWrite(LED_GREEN, LOW);
      break;
  }
}

void updateSystem() {
  if (currentState == STATE_SUCCESS || currentState == STATE_ERROR) {
    if (millis() - lastStateChangeTime >= FEEDBACK_DURATION) {
      setSystemState(STATE_IDLE);
    }
  }
}

void loop() {
  maintainWiFi();
  readScannerDataNonBlocking();
  updateSystem();
}
