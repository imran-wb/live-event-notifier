const express = require("express");
const webpush = require("web-push");
const Parser = require("rss-parser");
const path = require("path");

const app = express();
const parser = new Parser();

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
let PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;

if (!PUBLIC_KEY || !PRIVATE_KEY) {
  const generated = webpush.generateVAPIDKeys();
  PUBLIC_KEY = generated.publicKey;
  PRIVATE_KEY = generated.privateKey;
  console.log("========================================");
  console.log("COPY THESE INTO RENDER ENVIRONMENT VARIABLES:");
  console.log("VAPID_PUBLIC_KEY=" + PUBLIC_KEY);
  console.log("VAPID_PRIVATE_KEY=" + PRIVATE_KEY);
  console.log("========================================");
}

webpush.setVapidDetails(
  process.env.VAPID_EMAIL || "mailto:admin@example.com",
  PUBLIC_KEY,
  PRIVATE_KEY
);

let subscriptions = [];
let alerts = [];

app.get("/health", (req, res) => {
  res.json({
    status: "running",
    activeAlerts: alerts.filter((a) => a.active).length,
  });
});

app.get("/api/vapid-public-key", (req, res) => {
  res.json({ publicKey: PUBLIC_KEY });
});

app.post("/api/subscribe", (req, res) => {
  const sub = req.body;
  if (sub && sub.endpoint && !subscriptions.find((s) => s.endpoint === sub.endpoint)) {
    subscriptions.push(sub);
  }
  res.status(201).json({ ok: true });
});

app.post("/api/test-notification", async (req, res) => {
  await sendPushToAll({
    title: "Notifications Active",
    body: "Your live event server is connected and ready to alert you.",
    url: "/",
  });
  res.json({ ok: true });
});

app.get("/api/alerts", (req, res) => {
  res.json(alerts);
});

app.post("/api/alerts", (req, res) => {
  const { query, keywords } = req.body;
  if (!query || !keywords) {
    return res.status(400).json({ error: "Query and keywords are required." });
  }

  const newAlert = {
    id: Date.now().toString(),
    query: query.trim(),
    keywords: keywords
      .split(",")
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean),
    active: true,
    lastChecked: null,
    matchedHeadline: null,
    matchedUrl: null,
  };

  alerts.unshift(newAlert);
  checkAlerts();
  res.status(201).json(newAlert);
});

app.delete("/api/alerts/:id", (req, res) => {
  alerts = alerts.filter((a) => a.id !== req.params.id);
  res.json({ ok: true });
});

async function sendPushToAll(payloadObj) {
  const payload = JSON.stringify(payloadObj);
  const validSubs = [];

  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(sub, payload, { urgency: "high" });
      validSubs.push(sub);
    } catch (err) {
      if (err.statusCode !== 410 && err.statusCode !== 404) {
        validSubs.push(sub);
      }
      console.error("Push error:", err.statusCode || err.message);
    }
  }
  subscriptions = validSubs;
}

let isChecking = false;

async function checkAlerts() {
  if (isChecking) return;
  isChecking = true;

  try {
    for (const alert of alerts) {
      if (!alert.active) continue;

      const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(
        alert.query
      )}+when:1d&hl=en-IN&gl=IN&ceid=IN:en`;

      try {
        const feed = await parser.parseURL(rssUrl);
        alert.lastChecked = new Date().toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
        });

        for (const item of feed.items.slice(0, 10)) {
          const titleLower = (item.title || "").toLowerCase();
          const matched = alert.keywords.some((kw) => titleLower.includes(kw));

          if (matched) {
            alert.active = false;
            alert.matchedHeadline = item.title;
            alert.matchedUrl = item.link;

            console.log(`MATCH: [${alert.query}] -> ${item.title}`);
            await sendPushToAll({
              title: `Live Alert: ${alert.query}`,
              body: item.title,
              url: item.link,
            });
            break;
          }
        }
      } catch (err) {
        console.error(`Error checking "${alert.query}":`, err.message);
      }
    }
  } finally {
    isChecking = false;
  }
}

setInterval(checkAlerts, 60 * 1000);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
  
