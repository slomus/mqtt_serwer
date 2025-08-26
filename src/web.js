import express from 'express';
import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.WEB_PORT || 3000;
const dbPath = process.env.DB_PATH || './data/messages.db';

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Database connection
const db = new Database(dbPath);

// API Routes
app.get('/api/stats', (req, res) => {
  try {
    const stats = {
      messages: db.prepare('SELECT COUNT(*) as count FROM messages').get().count,
      deviceLogs: db.prepare('SELECT COUNT(*) as count FROM device_logs').get().count,
      metrics: db.prepare('SELECT COUNT(*) as count FROM metrics').get().count,
      readings: db.prepare('SELECT COUNT(*) as count FROM readings').get().count,
      lastMessage: db.prepare('SELECT datetime(ts/1000, "unixepoch") as time FROM messages ORDER BY ts DESC LIMIT 1').get()?.time,
      lastReading: db.prepare('SELECT datetime(ts/1000, "unixepoch") as time FROM readings ORDER BY ts DESC LIMIT 1').get()?.time,
    };
    res.json(stats);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/readings', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const readings = db.prepare(`
      SELECT sensor_id, moisture, battery_mV, rssi, snr, valve_state, 
             datetime(ts/1000, 'unixepoch') as time
      FROM readings 
      ORDER BY ts DESC 
      LIMIT ?
    `).all(limit);
    res.json(readings);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/metrics', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const metrics = db.prepare(`
      SELECT sensor_id, metric, value, datetime(ts/1000, 'unixepoch') as time
      FROM metrics 
      ORDER BY ts DESC 
      LIMIT ?
    `).all(limit);
    res.json(metrics);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/logs', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const logs = db.prepare(`
      SELECT sensor_id, message, datetime(ts/1000, 'unixepoch') as time
      FROM device_logs 
      ORDER BY ts DESC 
      LIMIT ?
    `).all(limit);
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/chart-data', (req, res) => {
  try {
    const hours = parseInt(req.query.hours) || 24;
    const data = db.prepare(`
      SELECT 
        moisture, battery_mV, rssi, snr,
        datetime(ts/1000, 'unixepoch') as time
      FROM readings 
      WHERE ts > (strftime('%s', 'now') - ? * 3600) * 1000
      ORDER BY ts ASC
    `).all(hours);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Serve dashboard
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
app.listen(port, () => {
  console.log(`[web] Dashboard available at http://localhost:${port}`);
});

export default app;
