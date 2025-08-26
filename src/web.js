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

// Daily statistics with date filtering
app.get('/api/daily-stats', (req, res) => {
  try {
    const { date, start_date, end_date } = req.query;
    let whereClause = '';
    let params = [];
    
    if (date) {
      // Single day
      whereClause = `WHERE date(datetime(ts/1000, 'unixepoch')) = ?`;
      params = [date];
    } else if (start_date && end_date) {
      // Date range
      whereClause = `WHERE date(datetime(ts/1000, 'unixepoch')) BETWEEN ? AND ?`;
      params = [start_date, end_date];
    } else {
      // Today
      whereClause = `WHERE date(datetime(ts/1000, 'unixepoch')) = date('now')`;
    }
    
    const stats = db.prepare(`
      SELECT 
        COUNT(*) as total_readings,
        AVG(moisture) as avg_moisture,
        MIN(moisture) as min_moisture,
        MAX(moisture) as max_moisture,
        AVG(battery_mV) as avg_battery,
        MIN(battery_mV) as min_battery,
        MAX(battery_mV) as max_battery,
        AVG(rssi) as avg_rssi,
        AVG(snr) as avg_snr
      FROM readings 
      ${whereClause}
    `).get(...params);
    
    res.json(stats);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Irrigation analysis
app.get('/api/irrigation-stats', (req, res) => {
  try {
    const { date, start_date, end_date } = req.query;
    let whereClause = '';
    let params = [];
    
    if (date) {
      whereClause = `WHERE date(datetime(ts/1000, 'unixepoch')) = ?`;
      params = [date];
    } else if (start_date && end_date) {
      whereClause = `WHERE date(datetime(ts/1000, 'unixepoch')) BETWEEN ? AND ?`;
      params = [start_date, end_date];
    } else {
      whereClause = `WHERE date(datetime(ts/1000, 'unixepoch')) = date('now')`;
    }
    
    // Get valve state changes
    const valveChanges = db.prepare(`
      SELECT 
        valve_state,
        datetime(ts/1000, 'unixepoch') as time,
        ts
      FROM readings 
      ${whereClause}
      AND valve_state IS NOT NULL
      ORDER BY ts ASC
    `).all(...params);
    
    // Calculate irrigation sessions
    let irrigationSessions = [];
    let currentSession = null;
    
    for (let i = 0; i < valveChanges.length; i++) {
      const change = valveChanges[i];
      
      if (change.valve_state === 'OTWARTY' && !currentSession) {
        // Start new session
        currentSession = {
          start: change.time,
          start_ts: change.ts
        };
      } else if (change.valve_state === 'ZAMKNIETY' && currentSession) {
        // End session
        currentSession.end = change.time;
        currentSession.end_ts = change.ts;
        currentSession.duration_minutes = Math.round((change.ts - currentSession.start_ts) / 60000);
        irrigationSessions.push(currentSession);
        currentSession = null;
      }
    }
    
    // If valve is still open, count as ongoing session
    if (currentSession) {
      const now = Date.now();
      currentSession.end = new Date(now).toISOString();
      currentSession.end_ts = now;
      currentSession.duration_minutes = Math.round((now - currentSession.start_ts) / 60000);
      currentSession.ongoing = true;
      irrigationSessions.push(currentSession);
    }
    
    // Calculate statistics
    const totalSessions = irrigationSessions.length;
    const totalDuration = irrigationSessions.reduce((sum, session) => sum + session.duration_minutes, 0);
    const avgDuration = totalSessions > 0 ? Math.round(totalDuration / totalSessions) : 0;
    const maxDuration = Math.max(...irrigationSessions.map(s => s.duration_minutes), 0);
    
    res.json({
      sessions: irrigationSessions,
      summary: {
        total_sessions: totalSessions,
        total_duration_minutes: totalDuration,
        average_duration_minutes: avgDuration,
        max_duration_minutes: maxDuration,
        ongoing_sessions: irrigationSessions.filter(s => s.ongoing).length
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Hourly statistics
app.get('/api/hourly-stats', (req, res) => {
  try {
    const { date } = req.query;
    const targetDate = date || 'date("now")';
    
    const hourlyData = db.prepare(`
      SELECT 
        strftime('%H', datetime(ts/1000, 'unixepoch')) as hour,
        COUNT(*) as readings_count,
        AVG(moisture) as avg_moisture,
        AVG(battery_mV) as avg_battery,
        COUNT(CASE WHEN valve_state = 'OTWARTY' THEN 1 END) as valve_open_count
      FROM readings 
      WHERE date(datetime(ts/1000, 'unixepoch')) = ${targetDate}
      GROUP BY strftime('%H', datetime(ts/1000, 'unixepoch'))
      ORDER BY hour ASC
    `).all();
    
    res.json(hourlyData);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Available dates for filtering
app.get('/api/available-dates', (req, res) => {
  try {
    const dates = db.prepare(`
      SELECT DISTINCT date(datetime(ts/1000, 'unixepoch')) as date
      FROM readings 
      ORDER BY date DESC
      LIMIT 30
    `).all();
    
    res.json(dates.map(d => d.date));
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
