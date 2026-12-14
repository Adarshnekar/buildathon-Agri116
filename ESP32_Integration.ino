#include <Arduino.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Wire.h>
#include <DHT.h>
#include <Adafruit_INA219.h>
#include <Firebase_ESP_Client.h>
#include <math.h>

// =====================================================
// WIFI AND FIREBASE CREDENTIALS
// =====================================================

#define WIFI_SSID     "Strawhats"
#define WIFI_PASSWORD "shikajm.r9776"

#define API_KEY         "AIzaSyA0v6MgduPFUY1wOdDmvXkklP8ocWVnreE"
#define DATABASE_URL    "https://smart-polyhouse-dc97b-default-rtdb.asia-southeast1.firebasedatabase.app/"

#define FIREBASE_USER_EMAIL "polyhouse299@gmail.com"
#define FIREBASE_USER_PASSWORD "Polyhouse@123"

// =====================================================
// PIN CONFIGURATION
// =====================================================

#define DHT1_PIN 33
#define DHT2_PIN 25
#define DHT_TYPE DHT11

#define LDR1_PIN 36
#define LDR2_PIN 39

#define SOIL1_PIN 35
#define SOIL2_PIN 27

#define MQ2_PIN 34

#define LED1_PIN 18
#define LED2_PIN 19
#define LED3_PIN 5
#define LED4_PIN 4

#define HUMIDIFIER_PIN 23

#define I2C_SDA 21
#define I2C_SCL 22

// =====================================================
// SETTINGS - CALIBRATE THESE FOR YOUR SENSORS
// =====================================================

#define DARK_THRESHOLD 1800

#define SOIL_DRY_VALUE 3500
#define SOIL_WET_VALUE 1200

#define HUMIDITY_THRESHOLD 60.0

// Set true if your humidifier relay is active LOW.
#define HUMIDIFIER_ACTIVE_LOW false

// =====================================================
// SENSOR OBJECTS
// =====================================================

DHT dht1(DHT1_PIN, DHT_TYPE);
DHT dht2(DHT2_PIN, DHT_TYPE);

Adafruit_INA219 ina219;

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

// =====================================================
// ESP-NOW DATA STRUCTURE
// MUST MATCH ESP2 EXACTLY
// =====================================================

struct __attribute__((packed)) SensorData {
  uint32_t sequence;

  float temp1;
  float temp2;
  float hum1;
  float hum2;

  int ldr1;
  int ldr2;

  int soil1Percent;
  bool soil2Wet;

  int mq2;

  int led12Percent;
  int led34Percent;

  int pwm1;
  int pwm2;

  float hoursLit;

  bool humidifierState;

  float solarVoltageV;
  float solarShuntVoltageMV;
  float solarCurrentMA;
  float solarPowerMW;
  float solarEnergyWh;
};

SensorData sensorData = {};

// ESP-NOW broadcast address
uint8_t broadcastAddress[] = {
  0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF
};

// =====================================================
// TIMERS
// =====================================================

unsigned long lastSensorRead = 0;
unsigned long lastSend = 0;
unsigned long lastFirebaseUpload = 0;
unsigned long lastSolarRead = 0;
unsigned long lastEnergyUpdate = 0;
unsigned long lastLightUpdate = 0;

const unsigned long SENSOR_INTERVAL = 2000;
const unsigned long SEND_INTERVAL = 1000;
const unsigned long FIREBASE_INTERVAL = 5000;
const unsigned long SOLAR_INTERVAL = 1000;

// =====================================================
// SETUP WIFI
// =====================================================

void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  Serial.print("Connecting to WiFi");

  unsigned long start = millis();

  while (WiFi.status() != WL_CONNECTED &&
         millis() - start < 20000) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("WiFi connected");
    Serial.print("IP: ");
    Serial.println(WiFi.localIP());

    Serial.print("WiFi channel: ");
    Serial.println(WiFi.channel());
  } else {
    Serial.println("WiFi connection failed!");
    Serial.println("Check SSID and password.");
  }
}

// =====================================================
// SETUP ESP-NOW
// =====================================================

void setupESPNow() {
  if (esp_now_init() != ESP_OK) {
    Serial.println("ESP-NOW initialization failed!");
    return;
  }

  esp_now_peer_info_t peerInfo = {};

  memcpy(peerInfo.peer_addr, broadcastAddress, 6);

  peerInfo.channel = 0;
  peerInfo.encrypt = false;
  peerInfo.ifidx = WIFI_IF_STA;

  if (!esp_now_is_peer_exist(broadcastAddress)) {
    if (esp_now_add_peer(&peerInfo) != ESP_OK) {
      Serial.println("Failed to add ESP-NOW peer");
      return;
    }
  }

  Serial.println("ESP-NOW ready");
}

// =====================================================
// SETUP FIREBASE
// =====================================================

void setupFirebase() {
  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;

  auth.user.email = FIREBASE_USER_EMAIL;
  auth.user.password = FIREBASE_USER_PASSWORD;

  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);

  Serial.println("Firebase initialized");
}

// =====================================================
// SETUP PWM
// ESP32 Arduino Core 3.x
// =====================================================

void setupLEDs() {
  ledcAttach(LED1_PIN, 5000, 8);
  ledcAttach(LED2_PIN, 5000, 8);
  ledcAttach(LED3_PIN, 5000, 8);
  ledcAttach(LED4_PIN, 5000, 8);

  ledcWrite(LED1_PIN, 0);
  ledcWrite(LED2_PIN, 0);
  ledcWrite(LED3_PIN, 0);
  ledcWrite(LED4_PIN, 0);
}

// =====================================================
// SOIL MOISTURE CONVERSION
// =====================================================

int getSoilPercentage(int rawValue) {
  int percentage = map(
    rawValue,
    SOIL_DRY_VALUE,
    SOIL_WET_VALUE,
    0,
    100
  );

  return constrain(percentage, 0, 100);
}

// =====================================================
// READ ALL SENSORS
// =====================================================

void readSensors() {
  float t1 = dht1.readTemperature();
  float h1 = dht1.readHumidity();

  float t2 = dht2.readTemperature();
  float h2 = dht2.readHumidity();

  if (!isnan(t1)) sensorData.temp1 = t1;
  if (!isnan(h1)) sensorData.hum1 = h1;

  if (!isnan(t2)) sensorData.temp2 = t2;
  if (!isnan(h2)) sensorData.hum2 = h2;

  sensorData.ldr1 = analogRead(LDR1_PIN);
  sensorData.ldr2 = analogRead(LDR2_PIN);

  int soilRaw = analogRead(SOIL1_PIN);
  sensorData.soil1Percent = getSoilPercentage(soilRaw);

  // Common digital soil module behavior:
  // LOW = wet, HIGH = dry.
  sensorData.soil2Wet = (digitalRead(SOIL2_PIN) == LOW);

  sensorData.mq2 = analogRead(MQ2_PIN);

  Serial.println("\n----- SENSOR READINGS -----");

  Serial.printf("Temperature 1: %.1f C\n", sensorData.temp1);
  Serial.printf("Temperature 2: %.1f C\n", sensorData.temp2);

  Serial.printf("Humidity 1: %.1f %%\n", sensorData.hum1);
  Serial.printf("Humidity 2: %.1f %%\n", sensorData.hum2);

  Serial.printf("LDR 1: %d\n", sensorData.ldr1);
  Serial.printf("LDR 2: %d\n", sensorData.ldr2);

  Serial.printf("Soil 1: %d %%\n", sensorData.soil1Percent);
  Serial.printf("Soil 2 wet: %s\n",
                sensorData.soil2Wet ? "YES" : "NO");

  Serial.printf("MQ2: %d\n", sensorData.mq2);
}

// =====================================================
// LED AUTOMATION
// =====================================================

void controlLEDs() {
  int averageLDR = (sensorData.ldr1 + sensorData.ldr2) / 2;

  // Assumes lower ADC reading means darker conditions.
  bool isDark = averageLDR < DARK_THRESHOLD;

  int brightness = isDark ? 255 : 0;

  ledcWrite(LED1_PIN, brightness);
  ledcWrite(LED2_PIN, brightness);
  ledcWrite(LED3_PIN, brightness);
  ledcWrite(LED4_PIN, brightness);

  sensorData.led12Percent = isDark ? 100 : 0;
  sensorData.led34Percent = isDark ? 100 : 0;

  sensorData.pwm1 = brightness;
  sensorData.pwm2 = brightness;

  unsigned long now = millis();

  if (isDark) {
    if (lastLightUpdate != 0) {
      sensorData.hoursLit +=
        (now - lastLightUpdate) / 3600000.0;
    }
  }

  lastLightUpdate = now;
}

// =====================================================
// HUMIDIFIER AUTOMATION
// =====================================================

void controlHumidifier() {
  bool humidityLow =
    sensorData.hum1 < HUMIDITY_THRESHOLD &&
    sensorData.hum2 < HUMIDITY_THRESHOLD;

  sensorData.humidifierState = humidityLow;

  bool outputState = humidityLow;

  if (HUMIDIFIER_ACTIVE_LOW) {
    outputState = !outputState;
  }

  digitalWrite(
    HUMIDIFIER_PIN,
    outputState ? HIGH : LOW
  );

  Serial.print("Humidifier: ");
  Serial.println(humidityLow ? "ON" : "OFF");
}

// =====================================================
// SEND DATA THROUGH ESP-NOW
// =====================================================

void sendESPNowData() {
  sensorData.sequence++;

  esp_err_t result = esp_now_send(
    broadcastAddress,
    (uint8_t *)&sensorData,
    sizeof(sensorData)
  );

  if (result == ESP_OK) {
    Serial.println("ESP-NOW packet sent");
  } else {
    Serial.printf("ESP-NOW send error: %d\n", result);
  }
}

// =====================================================
// FIREBASE UPLOAD
// =====================================================

void uploadFirebase() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Firebase upload skipped: WiFi disconnected");
    return;
  }

  if (!Firebase.ready()) {
    Serial.println("Firebase not ready");
    return;
  }

  FirebaseJson json;

  json.set("sequence", (int)sensorData.sequence);

  json.set("climate/temp1", sensorData.temp1);
  json.set("climate/temp2", sensorData.temp2);
  json.set("climate/humidity1", sensorData.hum1);
  json.set("climate/humidity2", sensorData.hum2);

  json.set("light/ldr1", sensorData.ldr1);
  json.set("light/ldr2", sensorData.ldr2);

  json.set("soil/soil1Percent", sensorData.soil1Percent);
  json.set("soil/soil2Wet", sensorData.soil2Wet);

  json.set("gas/mq2", sensorData.mq2);

  json.set("automation/led12Percent", sensorData.led12Percent);
  json.set("automation/led34Percent", sensorData.led34Percent);
  json.set("automation/pwm1", sensorData.pwm1);
  json.set("automation/pwm2", sensorData.pwm2);
  json.set("automation/humidifier", sensorData.humidifierState);
  json.set("automation/hoursLit", sensorData.hoursLit);

  json.set("solar/voltageV", sensorData.solarVoltageV);
  json.set("solar/shuntVoltageMV", sensorData.solarShuntVoltageMV);
  json.set("solar/currentMA", sensorData.solarCurrentMA);
  json.set("solar/powerMW", sensorData.solarPowerMW);
  json.set("solar/energyWh", sensorData.solarEnergyWh);

  json.set("system/wifiConnected", true);
  json.set("system/espNowSequence", (int)sensorData.sequence);

  if (Firebase.RTDB.setJSON(&fbdo, "/QuantumGrow", &json)) {
    Serial.println("Firebase upload successful");
  } else {
    Serial.print("Firebase upload failed: ");
    Serial.println(fbdo.errorReason());
  }
}

// =====================================================
// SETUP
// =====================================================

void setup() {
  Serial.begin(115200);

  analogReadResolution(12);

  pinMode(SOIL2_PIN, INPUT);
  pinMode(HUMIDIFIER_PIN, OUTPUT);

  digitalWrite(HUMIDIFIER_PIN,
    HUMIDIFIER_ACTIVE_LOW ? HIGH : LOW);

  dht1.begin();
  dht2.begin();

  Wire.begin(I2C_SDA, I2C_SCL);

  setupLEDs();

  connectWiFi();

  setupESPNow();

  setupFirebase();

  if (ina219.begin()) {
    Serial.println("INA219 detected");
    ina219.setCalibration_32V_2A();
  } else {
    Serial.println("INA219 not detected. Check wiring.");
  }

  Serial.println("\nQUANTUM GROW ESP1 MASTER READY");
}

// =====================================================
// MAIN LOOP
// =====================================================

void loop() {
  unsigned long now = millis();

  if (now - lastSensorRead >= SENSOR_INTERVAL) {
    lastSensorRead = now;

    readSensors();
    controlLEDs();
    controlHumidifier();
  }

  if (now - lastSolarRead >= SOLAR_INTERVAL) {
    lastSolarRead = now;

    // Read the already-initialized INA219.
    sensorData.solarShuntVoltageMV = ina219.getShuntVoltage_mV();

    sensorData.solarVoltageV =
      ina219.getBusVoltage_V() +
      sensorData.solarShuntVoltageMV / 1000.0;

    sensorData.solarCurrentMA = ina219.getCurrent_mA();
    sensorData.solarPowerMW = ina219.getPower_mW();

    unsigned long energyNow = millis();

    if (lastEnergyUpdate != 0 &&
        sensorData.solarPowerMW > 0) {
      sensorData.solarEnergyWh +=
        sensorData.solarPowerMW *
        (energyNow - lastEnergyUpdate) /
        3600000000.0;
    }

    lastEnergyUpdate = energyNow;
  }

  if (now - lastSend >= SEND_INTERVAL) {
    lastSend = now;
    sendESPNowData();
  }

  if (now - lastFirebaseUpload >= FIREBASE_INTERVAL) {
    lastFirebaseUpload = now;
    uploadFirebase();
  }

  delay(5);
}
