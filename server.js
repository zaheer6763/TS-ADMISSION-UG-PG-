require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const path    = require('path');
const app     = express();
const PORT    = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api/colleges', require('./routes/colleges'));

app.get('/api/health', (_req, res) =>
  res.json({ status: 'ok', version: '4.0.0', chatbot: !!process.env.ANTHROPIC_API_KEY })
);

app.get('*', (_req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'index.html'))
);

app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(500).json({ success: false, message: 'Server error' });
});

app.listen(PORT, () => {
  const chatbot = process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY !== 'your_api_key_here';
  console.log(`\n🎓  TS Admission Predictor v4.0`);
  console.log(`🚀  http://localhost:${PORT}`);
  console.log(`🤖  AI Chatbot: ${chatbot ? '✅ ENABLED' : '❌ Add ANTHROPIC_API_KEY to .env'}\n`);
});
