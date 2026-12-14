/**
 * useFirebase — Real-time Firebase hook for Prakruthi / QuantumGrow Smart Polyhouse
 *
 * Direct Hardware Integration with ESP32 Dual-Core Firmware:
 *   Endpoint: smart-polyhouse-dc97b-default-rtdb.asia-southeast1.firebasedatabase.app
 *
 * READS (ESP1 MASTER -> Firebase RTDB /QuantumGrow -> UI, with legacy /sensors fallback):
 *   QuantumGrow/climate/temp1, temp2              DHT11 Temperatures (°C)
 *   QuantumGrow/climate/humidity1, humidity2      DHT11 Relative Humidity (%)
 *   QuantumGrow/light/ldr1, ldr2                  LDR Light Sensors (ADC 0–4095)
 *   QuantumGrow/soil/soil1Percent, soil2Wet       Soil Moisture 1 (%) & Soil 2 Digital
 *   QuantumGrow/gas/mq2                           MQ-2 Gas / Smoke Sensor (ADC)
 *   QuantumGrow/automation/led12Percent, led34Percent, pwm1, pwm2, humidifier, hoursLit
 *   QuantumGrow/solar/voltageV, shuntVoltageMV, currentMA, powerMW, energyWh  (INA219)
 *   QuantumGrow/sequence, QuantumGrow/system/espNowSequence, wifiConnected
 *
 * WRITES (UI -> Firebase RTDB -> Hardware):
 *   controls/mode          "Auto" | "Manual"
 *   controls/ledOn         boolean
 *   controls/ledIntensity  number (0–100)
 *   controls/mistOn        boolean
 *   actuators/humidifier   boolean
 */

import { useEffect, useRef, useState } from "react";
import { ref, onValue, set } from "firebase/database";
import { db } from "@/lib/firebase";
import { toast } from "sonner";

type Mode = "Auto" | "Manual";

export interface FirebaseState {
  // ── Dual & Primary Sensor Readings ────────────────────────────
  temp: number;
  temp1: number;
  temp2: number;

  humidity: number;
  hum1: number;
  hum2: number;

  lux: number;
  ldr1: number;
  ldr2: number;

  soilMoisture: number;
  soil1Percent: number;
  soil2Wet: boolean;
  soil1: number;
  soil2: number;

  mq2: number;

  ledBrightness: number;
  led12Percent: number;
  led34Percent: number;
  pwm1: number;
  pwm2: number;

  hoursLit: number;
  humidifierState: boolean;

  lightRaw: number;
  solarVoltage: number;
  solarShuntVoltageMV: number;
  solarCurrentMA: number;
  solarPowerMW: number;
  solarEnergyWh: number;
  packetSequence: number;
  hardwareLastUpdateMs: number;
  lastUpdated: string | null;

  // ── Control state ─────────────────────────────────────────────
  mode: Mode;
  ledOn: boolean;
  ledIntensity: number;
  mistOn: boolean;

  // ── Status ────────────────────────────────────────────────────
  connected: boolean;   // true once real Firebase telemetry snapshot is received
  loading: boolean;     // true during initial connection phase

  // ── Write helpers ─────────────────────────────────────────────
  setMode: (mode: Mode) => Promise<void>;
  setLedOn: (on: boolean) => Promise<void>;
  setLedIntensity: (pct: number) => Promise<void>;
  setMistOn: (on: boolean) => Promise<void>;
}

/** Initial fallback state shown while first hardware packet is establishing */
const DEFAULTS = {
  temp: 29.6,
  temp1: 29.6,
  temp2: 0,
  humidity: 31,
  hum1: 31,
  hum2: 0,
  lux: 18500,
  ldr1: 694,
  ldr2: 2826,
  soilMoisture: 45,
  soil1Percent: 45,
  soil2Wet: true,
  soil1: 45,
  soil2: 1,
  mq2: 769,
  ledBrightness: 54,
  led12Percent: 21,
  led34Percent: 87,
  pwm1: 224,
  pwm2: 54,
  hoursLit: 0.05,
  humidifierState: true,
  lightRaw: 694,
  solarVoltage: 0,
  solarShuntVoltageMV: 0,
  solarCurrentMA: 0,
  solarPowerMW: 0,
  solarEnergyWh: 0,
  packetSequence: 0,
  hardwareLastUpdateMs: 0,
  mode: "Auto" as Mode,
  ledOn: true,
  ledIntensity: 54,
  mistOn: true,
};

export function useFirebase(): FirebaseState {
  const [temp1, setTemp1] = useState(DEFAULTS.temp1);
  const [temp2, setTemp2] = useState(DEFAULTS.temp2);
  const [temp, setTemp] = useState(DEFAULTS.temp);

  const [hum1, setHum1] = useState(DEFAULTS.hum1);
  const [hum2, setHum2] = useState(DEFAULTS.hum2);
  const [humidity, setHumidity] = useState(DEFAULTS.humidity);

  const [ldr1, setLdr1] = useState(DEFAULTS.ldr1);
  const [ldr2, setLdr2] = useState(DEFAULTS.ldr2);
  const [lux, setLux] = useState(DEFAULTS.lux);

  const [soil1Percent, setSoil1Percent] = useState(DEFAULTS.soil1Percent);
  const [soil2Wet, setSoil2Wet] = useState(DEFAULTS.soil2Wet);
  const [soilMoisture, setSoilMoisture] = useState(DEFAULTS.soilMoisture);

  const [mq2, setMq2] = useState(DEFAULTS.mq2);

  const [led12Percent, setLed12Percent] = useState(DEFAULTS.led12Percent);
  const [led34Percent, setLed34Percent] = useState(DEFAULTS.led34Percent);
  const [ledBrightness, setLedBrightness] = useState(DEFAULTS.ledBrightness);
  const [pwm1, setPwm1] = useState(DEFAULTS.pwm1);
  const [pwm2, setPwm2] = useState(DEFAULTS.pwm2);

  const [hoursLit, setHoursLit] = useState(DEFAULTS.hoursLit);
  const [humidifierState, setHumidifierState] = useState(DEFAULTS.humidifierState);

  const [lightRaw, setLightRaw] = useState(DEFAULTS.lightRaw);
  const [solarVoltage, setSolarVoltage] = useState(DEFAULTS.solarVoltage);
  const [solarShuntVoltageMV, setSolarShuntVoltageMV] = useState(DEFAULTS.solarShuntVoltageMV);
  const [solarCurrentMA, setSolarCurrentMA] = useState(DEFAULTS.solarCurrentMA);
  const [solarPowerMW, setSolarPowerMW] = useState(DEFAULTS.solarPowerMW);
  const [solarEnergyWh, setSolarEnergyWh] = useState(DEFAULTS.solarEnergyWh);
  const [packetSequence, setPacketSequence] = useState(DEFAULTS.packetSequence);
  const [hardwareLastUpdateMs, setHardwareLastUpdateMs] = useState(DEFAULTS.hardwareLastUpdateMs);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const [mode, setModeState] = useState<Mode>(DEFAULTS.mode);
  const [ledOn, setLedOnState] = useState(DEFAULTS.ledOn);
  const [ledIntensity, setLedIntensityState] = useState(DEFAULTS.ledIntensity);
  const [mistOn, setMistOnState] = useState(DEFAULTS.mistOn);

  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);

  // Map LDR analog values (LDR_BRIGHT 300 to LDR_DARK 3500) to estimated canopy Lux
  function calculateLux(l1: number, l2: number): number {
    const minLdr = Math.min(l1 > 0 ? l1 : 3500, l2 > 0 ? l2 : 3500);
    // Darker = higher LDR ADC, Brighter = lower LDR ADC
    const fraction = Math.max(0, Math.min(1, (3500 - minLdr) / (3500 - 300)));
    return Math.round(200 + fraction * 62000);
  }

  function markTelemetricArrival() {
    setLoading(false);
    setConnected(true);
    setLastUpdated(
      new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    );
  }

  useEffect(() => {
    // ── Primary ESP1 MASTER Node Listener (/QuantumGrow) ─────────────
    const quantumGrowRef = ref(db, "QuantumGrow");
    const unsubQuantumGrow = onValue(quantumGrowRef, (snap) => {
      if (!snap.exists()) return;
      const root = snap.val();
      if (!root || typeof root !== "object") return;

      // 1. Climate: supports both /QuantumGrow/climate/* and /QuantumGrow/temperature|humidity/*
      const climateObj = root.climate && typeof root.climate === "object" ? root.climate : {};
      const tempObj = root.temperature && typeof root.temperature === "object" ? root.temperature : {};
      const t1 =
        typeof climateObj.temp1 === "number"
          ? climateObj.temp1
          : typeof tempObj.temp1 === "number"
          ? tempObj.temp1
          : null;
      const t2 =
        typeof climateObj.temp2 === "number"
          ? climateObj.temp2
          : typeof tempObj.temp2 === "number"
          ? tempObj.temp2
          : null;
      if (t1 !== null) setTemp1(t1);
      if (t2 !== null) setTemp2(t2);
      if (t1 !== null && t2 !== null && t2 > 0) {
        setTemp(+((t1 + t2) / 2).toFixed(1));
      } else if (t1 !== null) {
        setTemp(+t1.toFixed(1));
      }

      const humObj = root.humidity && typeof root.humidity === "object" ? root.humidity : {};
      const h1 =
        typeof climateObj.humidity1 === "number"
          ? climateObj.humidity1
          : typeof humObj.hum1 === "number"
          ? humObj.hum1
          : null;
      const h2 =
        typeof climateObj.humidity2 === "number"
          ? climateObj.humidity2
          : typeof humObj.hum2 === "number"
          ? humObj.hum2
          : null;
      if (h1 !== null) setHum1(h1);
      if (h2 !== null) setHum2(h2);
      if (h1 !== null && h2 !== null && h2 > 0) {
        setHumidity(Math.round((h1 + h2) / 2));
      } else if (h1 !== null) {
        setHumidity(Math.round(h1));
      }

      // 2. Light
      const lightObj = root.light && typeof root.light === "object" ? root.light : {};
      const l1 = typeof lightObj.ldr1 === "number" ? lightObj.ldr1 : null;
      const l2 = typeof lightObj.ldr2 === "number" ? lightObj.ldr2 : null;
      if (l1 !== null) {
        setLdr1(l1);
        setLightRaw(l1);
      }
      if (l2 !== null) setLdr2(l2);
      if (l1 !== null || l2 !== null) {
        setLux(calculateLux(l1 ?? 2000, l2 ?? 2000));
      }

      // 3. Soil & MQ-2 Gas
      const soilObj = root.soil && typeof root.soil === "object" ? root.soil : {};
      const s1 = typeof soilObj.soil1Percent === "number" ? soilObj.soil1Percent : null;
      const s2Wet =
        typeof soilObj.soil2Wet === "boolean"
          ? soilObj.soil2Wet
          : typeof soilObj.soil2Wet === "string"
          ? soilObj.soil2Wet === "true" || soilObj.soil2Wet === "WET"
          : null;
      if (s1 !== null) {
        setSoil1Percent(s1);
        setSoilMoisture(s1);
      }
      if (s2Wet !== null) setSoil2Wet(s2Wet);

      const gasObj = root.gas && typeof root.gas === "object" ? root.gas : {};
      if (typeof gasObj.mq2 === "number") setMq2(gasObj.mq2);

      // 4. Automation (LEDs, PWMs, Humidifier, Hours Lit)
      const autoObj = root.automation && typeof root.automation === "object" ? root.automation : {};
      const l12 = typeof autoObj.led12Percent === "number" ? autoObj.led12Percent : null;
      const l34 = typeof autoObj.led34Percent === "number" ? autoObj.led34Percent : null;
      if (l12 !== null) setLed12Percent(l12);
      if (l34 !== null) setLed34Percent(l34);
      if (typeof autoObj.pwm1 === "number") {
        setPwm1(autoObj.pwm1);
      } else if (l34 !== null) {
        setPwm1(Math.round((l34 / 100) * 255));
      }
      if (typeof autoObj.pwm2 === "number") {
        setPwm2(autoObj.pwm2);
      } else if (l12 !== null) {
        setPwm2(Math.round((l12 / 100) * 255));
      }
      if (l12 !== null && l34 !== null) {
        const avgBri = Math.round((l12 + l34) / 2);
        setLedBrightness(avgBri);
        setLedIntensityState(avgBri);
        setLedOnState(avgBri > 0);
      }
      if (typeof autoObj.humidifier === "boolean") {
        setHumidifierState(autoObj.humidifier);
        setMistOnState(autoObj.humidifier);
      }
      if (typeof autoObj.hoursLit === "number") {
        setHoursLit(+autoObj.hoursLit.toFixed(3));
      }

      // 5. INA219 Solar Panel Monitoring
      const solarObj = root.solar && typeof root.solar === "object" ? root.solar : {};
      if (typeof solarObj.voltageV === "number") setSolarVoltage(+solarObj.voltageV.toFixed(2));
      if (typeof solarObj.shuntVoltageMV === "number")
        setSolarShuntVoltageMV(+solarObj.shuntVoltageMV.toFixed(2));
      if (typeof solarObj.currentMA === "number")
        setSolarCurrentMA(+solarObj.currentMA.toFixed(1));
      if (typeof solarObj.powerMW === "number")
        setSolarPowerMW(+solarObj.powerMW.toFixed(1));
      if (typeof solarObj.energyWh === "number")
        setSolarEnergyWh(+solarObj.energyWh.toFixed(4));

      // 6. System Sequence & Update Timestamp
      const sysObj = root.system && typeof root.system === "object" ? root.system : {};
      if (typeof root.sequence === "number") {
        setPacketSequence(root.sequence);
      } else if (typeof sysObj.espNowSequence === "number") {
        setPacketSequence(sysObj.espNowSequence);
      } else if (typeof sysObj.sequence === "number") {
        setPacketSequence(sysObj.sequence);
      }
      if (typeof sysObj.lastUpdate === "number") setHardwareLastUpdateMs(sysObj.lastUpdate);

      markTelemetricArrival();
    });

    // ── Legacy Hardware Sensors Node Listener (/sensors) ────────────
    const sensorsRef = ref(db, "sensors");
    const unsubSensors = onValue(sensorsRef, (snap) => {
      if (!snap.exists()) return;
      const data = snap.val();
      if (!data || typeof data !== "object") return;

      // 1. Temperatures
      const t1 = typeof data.temp1 === "number" ? data.temp1 : typeof data.temperature === "number" ? data.temperature : null;
      const t2 = typeof data.temp2 === "number" ? data.temp2 : null;

      if (t1 !== null) setTemp1(t1);
      if (t2 !== null) setTemp2(t2);

      if (t1 !== null && t2 !== null && t2 > 0) {
        setTemp(+((t1 + t2) / 2).toFixed(1));
      } else if (t1 !== null) {
        setTemp(t1);
      }

      // 2. Humidity
      const h1 = typeof data.hum1 === "number" ? data.hum1 : typeof data.humidity === "number" ? data.humidity : null;
      const h2 = typeof data.hum2 === "number" ? data.hum2 : null;

      if (h1 !== null) setHum1(h1);
      if (h2 !== null) setHum2(h2);

      if (h1 !== null && h2 !== null && h2 > 0) {
        setHumidity(Math.round((h1 + h2) / 2));
      } else if (h1 !== null) {
        setHumidity(h1);
      }

      // 3. LDR & Light
      const l1 = typeof data.ldr1 === "number" ? data.ldr1 : typeof data.lightRaw === "number" ? data.lightRaw : null;
      const l2 = typeof data.ldr2 === "number" ? data.ldr2 : null;

      if (l1 !== null) {
        setLdr1(l1);
        setLightRaw(l1);
      }
      if (l2 !== null) setLdr2(l2);

      if (typeof data.lux === "number") {
        setLux(data.lux);
      } else if (l1 !== null || l2 !== null) {
        setLux(calculateLux(l1 ?? 2000, l2 ?? 2000));
      }

      // 4. Soil Moisture
      const s1 = typeof data.soil1Percent === "number" ? data.soil1Percent : typeof data.soilMoisture === "number" ? data.soilMoisture : null;
      const s2Wet = typeof data.soil2Wet === "boolean" ? data.soil2Wet : typeof data.soil2Wet === "string" ? data.soil2Wet === "true" || data.soil2Wet === "WET" : null;

      if (s1 !== null) {
        setSoil1Percent(s1);
        setSoilMoisture(s1);
      }
      if (s2Wet !== null) setSoil2Wet(s2Wet);

      // 5. MQ-2 Gas Sensor
      if (typeof data.mq2 === "number") setMq2(data.mq2);

      // 6. LED Brightness & PWMs
      const l12 = typeof data.led12Percent === "number" ? data.led12Percent : null;
      const l34 = typeof data.led34Percent === "number" ? data.led34Percent : null;
      if (l12 !== null) setLed12Percent(l12);
      if (l34 !== null) setLed34Percent(l34);

      if (l12 !== null && l34 !== null) {
        const avgBri = Math.round((l12 + l34) / 2);
        setLedBrightness(avgBri);
        setLedIntensityState(avgBri);
        setLedOnState(avgBri > 0);
      } else if (typeof data.ledBrightness === "number") {
        setLedBrightness(data.ledBrightness);
        setLedIntensityState(data.ledBrightness);
        setLedOnState(data.ledBrightness > 0);
      }

      if (typeof data.pwm1 === "number") setPwm1(data.pwm1);
      if (typeof data.pwm2 === "number") setPwm2(data.pwm2);

      // 7. Cumulative Hours Lit
      if (typeof data.hoursLit === "number") setHoursLit(+data.hoursLit.toFixed(3));

      // 8. Solar INA219 readings if present under legacy /sensors
      if (typeof data.solarVoltage === "number") setSolarVoltage(+data.solarVoltage.toFixed(2));
      if (typeof data.solarVoltageV === "number") setSolarVoltage(+data.solarVoltageV.toFixed(2));
      if (typeof data.solarShuntVoltageMV === "number")
        setSolarShuntVoltageMV(+data.solarShuntVoltageMV.toFixed(2));
      if (typeof data.solarCurrentMA === "number")
        setSolarCurrentMA(+data.solarCurrentMA.toFixed(1));
      if (typeof data.solarPowerMW === "number")
        setSolarPowerMW(+data.solarPowerMW.toFixed(1));
      if (typeof data.solarEnergyWh === "number")
        setSolarEnergyWh(+data.solarEnergyWh.toFixed(4));
      if (data.solar && typeof data.solar === "object") {
        if (typeof data.solar.voltageV === "number") setSolarVoltage(+data.solar.voltageV.toFixed(2));
        if (typeof data.solar.shuntVoltageMV === "number")
          setSolarShuntVoltageMV(+data.solar.shuntVoltageMV.toFixed(2));
        if (typeof data.solar.currentMA === "number")
          setSolarCurrentMA(+data.solar.currentMA.toFixed(1));
        if (typeof data.solar.powerMW === "number")
          setSolarPowerMW(+data.solar.powerMW.toFixed(1));
        if (typeof data.solar.energyWh === "number")
          setSolarEnergyWh(+data.solar.energyWh.toFixed(4));
      }

      markTelemetricArrival();
    });

    // ── Actuators Node Listener (Humidifier / Mist) ─────────────────
    const actuatorsRef = ref(db, "actuators");
    const unsubActuators = onValue(actuatorsRef, (snap) => {
      if (!snap.exists()) return;
      const act = snap.val();
      if (!act || typeof act !== "object") return;

      if (typeof act.humidifier === "boolean") {
        setHumidifierState(act.humidifier);
        setMistOnState(act.humidifier);
      }
      markTelemetricArrival();
    });

    // ── Controls Node Listener (User overrides sync) ────────────────
    const controlsRef = ref(db, "controls");
    const unsubControls = onValue(controlsRef, (snap) => {
      if (!snap.exists()) return;
      const ctrl = snap.val();
      if (!ctrl || typeof ctrl !== "object") return;

      if (ctrl.mode === "Auto" || ctrl.mode === "Manual") setModeState(ctrl.mode);
      if (typeof ctrl.ledOn === "boolean") setLedOnState(ctrl.ledOn);
      if (typeof ctrl.ledIntensity === "number") setLedIntensityState(ctrl.ledIntensity);
      if (typeof ctrl.mistOn === "boolean") {
        setMistOnState(ctrl.mistOn);
        setHumidifierState(ctrl.mistOn);
      }
      markTelemetricArrival();
    });

    return () => {
      unsubQuantumGrow();
      unsubSensors();
      unsubActuators();
      unsubControls();
    };
  }, []);

  // ── Write helpers with optimistic local state ─────────────────────
  async function writeControl<T>(path: string, value: T) {
    try {
      await set(ref(db, path), value);
    } catch (err) {
      console.error(`Firebase write failed [${path}]:`, err);
      toast.error("Could not sync with Firebase. Check network credentials.");
      throw err;
    }
  }

  const setMode = async (m: Mode) => {
    const prev = mode;
    setModeState(m);
    try {
      await writeControl("controls/mode", m);
      toast.success(`Operating mode updated to ${m}`);
    } catch {
      setModeState(prev);
    }
  };

  const setLedOn = async (on: boolean) => {
    const prev = ledOn;
    setLedOnState(on);
    try {
      await writeControl("controls/ledOn", on);
      if (!on) {
        setLedIntensityState(0);
        await writeControl("controls/ledIntensity", 0);
      } else {
        const defaultInt = ledIntensity > 0 ? ledIntensity : 60;
        setLedIntensityState(defaultInt);
        await writeControl("controls/ledIntensity", defaultInt);
      }
      toast.success(on ? "Grow lights turned ON" : "Grow lights turned OFF");
    } catch {
      setLedOnState(prev);
    }
  };

  const setLedIntensity = async (pct: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(pct)));
    const prevInt = ledIntensity;
    const prevOn = ledOn;

    setLedIntensityState(clamped);
    setLedOnState(clamped > 0);

    try {
      await writeControl("controls/ledIntensity", clamped);
      await writeControl("controls/ledOn", clamped > 0);
    } catch {
      setLedIntensityState(prevInt);
      setLedOnState(prevOn);
    }
  };

  const setMistOn = async (on: boolean) => {
    const prev = mistOn;
    setMistOnState(on);
    setHumidifierState(on);
    try {
      await writeControl("controls/mistOn", on);
      await writeControl("actuators/humidifier", on);
      toast.success(on ? "Humidifier / misting ACTIVATED" : "Humidifier / misting STOPPED");
    } catch {
      setMistOnState(prev);
      setHumidifierState(prev);
    }
  };

  return {
    temp,
    temp1,
    temp2,
    humidity,
    hum1,
    hum2,
    lux,
    ldr1,
    ldr2,
    soilMoisture,
    soil1Percent,
    soil2Wet,
    soil1: soil1Percent,
    soil2: soil2Wet ? 85 : 15,
    mq2,
    ledBrightness,
    led12Percent,
    led34Percent,
    pwm1,
    pwm2,
    hoursLit,
    humidifierState,
    lightRaw,
    solarVoltage,
    solarShuntVoltageMV,
    solarCurrentMA,
    solarPowerMW,
    solarEnergyWh,
    packetSequence,
    hardwareLastUpdateMs,
    lastUpdated,
    mode,
    ledOn,
    ledIntensity,
    mistOn,
    connected,
    loading,
    setMode,
    setLedOn,
    setLedIntensity,
    setMistOn,
  };
}
