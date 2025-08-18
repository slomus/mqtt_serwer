import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { connect } from 'mqtt';
import Database from 'better-sqlite3';

const mqttUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';
const mqttUsername = process.env.MQTT_USERNAME || undefined;
const mqttPassword = process.env.MQTT_PASSWORD || undefined;
const topicsEnv = process.env.MQTT_TOPICS || 'ogrod/#';
const clientIdPrefix = process.env.CLIENT_ID_PREFIX || 'ingester';
const dbPath = process.env.DB_PATH || './data/messages.db';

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
`);
const insertMessage = db.prepare(
  'INSERT INTO messages (topic, payload, qos, retain, ts) VALUES (?, ?, ?, ?, ?)'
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
});

process.on('SIGINT', () => {
  console.log('\nShutting down...');
  try { client.end(true); } catch {}
  try { db.close(); } catch {}
  process.exit(0);
});
