import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { connect } from 'mqtt';
import Database from 'better-sqlite3';
import './web.js'; // Start web server

const mqttUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';
const mqttUsername = process.env.MQTT_USERNAME || undefined;
const mqttPassword = process.env.MQTT_PASSWORD || undefined;
const topicsEnv = process.env.MQTT_TOPICS || 'ogrod/#';
const clientIdPrefix = process.env.CLIENT_ID_PREFIX || 'ingester';
const dbPath = process.env.DB_PATH || './data/messages.db';
const defaultSensorId = process.env.DEFAULT_SENSOR_ID || 'unknown';

const clientId = `${clientIdPrefix}_${Math.random().toString(16).slice(2)}`;

// Ensure DB directory exists
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

// Init SQLite
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT NOT NULL,
    payload TEXT,
    qos INTEGER,
    retain INTEGER,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_messages_topic_ts ON messages(topic, ts);
  
  CREATE TABLE IF NOT EXISTS device_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sensor_id TEXT,
    topic TEXT NOT NULL,
    message TEXT,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_device_logs_sensor_ts ON device_logs(sensor_id, ts);

  CREATE TABLE IF NOT EXISTS metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sensor_id TEXT,
    metric TEXT NOT NULL,
    value TEXT,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_metrics_sensor_metric_ts ON metrics(sensor_id, metric, ts);

  CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sensor_id TEXT,
    moisture INTEGER,
    battery_mV INTEGER,
    rssi INTEGER,
    snr INTEGER,
    valve_state TEXT,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_readings_sensor_ts ON readings(sensor_id, ts);
`);
const insertMessage = db.prepare(
  'INSERT INTO messages (topic, payload, qos, retain, ts) VALUES (?, ?, ?, ?, ?)'
);
const insertDeviceLog = db.prepare(
  'INSERT INTO device_logs (sensor_id, topic, message, ts) VALUES (?, ?, ?, ?)'
);
const insertMetric = db.prepare(
  'INSERT INTO metrics (sensor_id, metric, value, ts) VALUES (?, ?, ?, ?)'
);
const insertReading = db.prepare(
  'INSERT INTO readings (sensor_id, moisture, battery_mV, rssi, snr, valve_state, ts) VALUES (?, ?, ?, ?, ?, ?, ?)'
);

// Connect MQTT
const client = connect(mqttUrl, {
  clientId,
  username: mqttUsername,
  password: mqttPassword,
  keepalive: 60,
  clean: true,
  reconnectPeriod: 2000,
});

const topics = topicsEnv
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

client.on('connect', () => {
  console.log(`[mqtt] connected as ${clientId} to ${mqttUrl}`);
  if (topics.length > 0) {
    client.subscribe(topics, { qos: 0 }, (err, granted) => {
      if (err) {
        console.error('[mqtt] subscribe error:', err);
      } else {
        console.log('[mqtt] subscribed to:', granted.map((g) => `${g.topic}(qos=${g.qos})`).join(', '));
      }
    });
  }
});

client.on('reconnect', () => console.log('[mqtt] reconnecting...'));
client.on('close', () => console.log('[mqtt] connection closed'));
client.on('error', (err) => console.error('[mqtt] error:', err));

client.on('message', (topic, payloadBuffer, packet) => {
  const payload = payloadBuffer?.toString('utf8') ?? '';
  const qos = packet?.qos ?? 0;
  const retain = packet?.retain ? 1 : 0;
  const ts = Date.now();

  try {
    insertMessage.run(topic, payload, qos, retain, ts);
  } catch (e) {
    console.error('[db] insert error:', e);
    return;
  }

  console.log(`[msg] ${new Date(ts).toISOString()} topic=${topic} qos=${qos} retain=${retain} payload=${payload}`);

  // Domain-specific handling for convenience and better PM2 visibility
  try {
    if (topic === 'ogrod/czujnik/odczyt') {
      let obj;
      try {
        obj = JSON.parse(payload || '{}');
      } catch (e) {
        console.warn('[reading] invalid JSON payload:', payload);
        return;
      }

      const sensorId = obj?.id || defaultSensorId;
      const moisture = Number.isFinite(Number(obj?.moisture)) ? Number(obj.moisture) : null;
      const battery = Number.isFinite(Number(obj?.battery)) ? Number(obj.battery) : null;
      const rssi = Number.isFinite(Number(obj?.rssi)) ? Number(obj.rssi) : null;
      const snr = Number.isFinite(Number(obj?.snr)) ? Number(obj.snr) : null;
      const valve = typeof obj?.valve === 'string' ? obj.valve : (obj?.valve ? 'OTWARTY' : 'ZAMKNIETY');

      insertReading.run(
        sensorId,
        moisture,
        battery,
        rssi,
        snr,
        valve,
        ts,
      );

      if (moisture !== null) insertMetric.run(sensorId, 'wilgotnosc', String(moisture), ts);
      if (battery !== null) insertMetric.run(sensorId, 'bateria_mV', String(battery), ts);
      if (valve) insertMetric.run(sensorId, 'zawor_stan', valve, ts);

      console.log(`[reading][${sensorId}] wilgotnosc=${moisture} bateria=${battery}mV rssi=${rssi} snr=${snr} zawor=${valve}`);
      return;
    }
    if (topic === 'ogrod/system/log') {
      insertDeviceLog.run(defaultSensorId, topic, payload, ts);
      console.log(`[device-log][${defaultSensorId}] ${payload}`);
      return;
    }

    if (topic === 'ogrod/czujnik/wilgotnosc') {
      const value = Number.parseInt(payload, 10);
      if (!Number.isNaN(value)) {
        insertMetric.run(defaultSensorId, 'wilgotnosc', String(value), ts);
        console.log(`[reading][wilgotnosc] ${value}`);
      } else {
        console.warn(`[reading][wilgotnosc] non-numeric payload: ${payload}`);
      }
      return;
    }

    if (topic === 'ogrod/czujnik/bateria') {
      const value = Number.parseInt(payload, 10);
      if (!Number.isNaN(value)) {
        insertMetric.run(defaultSensorId, 'bateria_mV', String(value), ts);
        console.log(`[reading][bateria] ${value} mV`);
      } else {
        console.warn(`[reading][bateria] non-numeric payload: ${payload}`);
      }
      return;
    }

    if (topic === 'ogrod/zawor/stan') {
      insertMetric.run(defaultSensorId, 'zawor_stan', payload, ts);
      console.log(`[valve] state=${payload}`);
      return;
    }
  } catch (e) {
    console.error('[db] domain insert error:', e);
  }
});

process.on('SIGINT', () => {
  console.log('\nShutting down...');
  try { client.end(true); } catch {}
  try { db.close(); } catch {}
  process.exit(0);
});
