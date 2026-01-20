require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const validator = require('validator');

const app = express();
const PORT = process.env.PORT || 5000;

// ==================== MIDDLEWARE ====================
app.use(helmet()); // Security headers
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rate limiting: 5 requests per 15 minutes for contact form
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  message: { error: 'Too many contact attempts, please try again later.' }
});

// ==================== DATABASE CONNECTION ====================
let db;
(async () => {
  try {
    db = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'portfolio_db',
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0
    });
    console.log('✅ MySQL connected successfully');
  } catch (err) {
    console.error('❌ Database connection failed:', err.message);
    process.exit(1);
  }
})();

// ==================== UTILITY FUNCTIONS ====================
const validateContactData = (data) => {
  const errors = [];
  
  if (!data.name || data.name.trim().length < 2) {
    errors.push('Name must be at least 2 characters');
  }
  
  if (!data.email || !validator.isEmail(data.email)) {
    errors.push('Valid email is required');
  }
  
  if (!data.message || data.message.trim().length < 10) {
    errors.push('Message must be at least 10 characters');
  }
  
  if (data.message && data.message.length > 5000) {
    errors.push('Message is too long (max 5000 characters)');
  }
  
  return errors;
};

// ==================== API ROUTES ====================

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    service: 'Portfolio Backend API'
  });
});

// CONTACT FORM ENDPOINT
app.post('/api/contact', contactLimiter, async (req, res) => {
  try {
    const { name, email, message } = req.body;
    
    // Validation
    const errors = validateContactData(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ 
        success: false, 
        errors 
      });
    }
    
    // Basic spam check (simple keyword filter)
    const spamKeywords = ['http://', 'https://', 'www.', 'buy now', 'click here', 'viagra'];
    const isSpam = spamKeywords.some(keyword => 
      message.toLowerCase().includes(keyword)
    );
    
    // Get client info (for moderation)
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'];
    
    // Insert into database
    const [result] = await db.execute(
      `INSERT INTO messages (name, email, message, ip_address, user_agent) 
       VALUES (?, ?, ?, ?, ?)`,
      [name.trim(), email.trim(), message.trim(), ip, userAgent]
    );
    
    // ===== OPTIONAL: Send email notification =====
    if (process.env.SENDGRID_API_KEY) {
      const sgMail = require('@sendgrid/mail');
      sgMail.setApiKey(process.env.SENDGRID_API_KEY);
      
      const msg = {
        to: process.env.ADMIN_EMAIL || 'your-email@example.com',
        from: process.env.FROM_EMAIL || 'noreply@yourportfolio.com',
        subject: `New Portfolio Message from ${name}`,
        html: `
          <h3>New Contact Form Submission</h3>
          <p><strong>Name:</strong> ${name}</p>
          <p><strong>Email:</strong> ${email}</p>
          <p><strong>Message:</strong></p>
          <p>${message}</p>
          <hr>
          <p><small>IP: ${ip} | Time: ${new Date().toLocaleString()}</small></p>
        `
      };
      
      try {
        await sgMail.send(msg);
        console.log('📧 Email notification sent');
      } catch (emailError) {
        console.warn('Email sending failed:', emailError.message);
      }
    }
    
    // Success response
    res.json({
      success: true,
      message: 'Thank you! Your message has been sent successfully.',
      messageId: result.insertId,
      isSpam: isSpam // You could flag spam messages in DB
    });
    
  } catch (error) {
    console.error('Contact form error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error. Please try again later.'
    });
  }
});

// ==================== ADMIN ENDPOINTS (Optional) ====================

// Get all messages (protected - add JWT/auth in production)
app.get('/api/admin/messages', async (req, res) => {
  try {
    // In production, add authentication here
    const [messages] = await db.execute(
      `SELECT id, name, email, message, created_at, is_read 
       FROM messages 
       ORDER BY created_at DESC 
       LIMIT 100`
    );
    
    res.json({ success: true, messages });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Mark message as read
app.patch('/api/admin/messages/:id/read', async (req, res) => {
  try {
    await db.execute(
      `UPDATE messages SET is_read = TRUE WHERE id = ?`,
      [req.params.id]
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================== ERROR HANDLING ====================
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ 
    error: 'Something went wrong. Please try again later.' 
  });
});

// ==================== START SERVER ====================
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📞 Contact endpoint: http://localhost:${PORT}/api/contact`);
  console.log(`❤️  Health check: http://localhost:${PORT}/api/health`);
});