// backend/routes/auth.js
const express = require("express");
const bcrypt  = require("bcryptjs");
const jwt     = require("jsonwebtoken");
const db      = require("../db/database");

const router = express.Router();

// ── POST /api/auth/register ───────────────────────────────────────────────────
// Body: { name, email, password, role }
router.post("/register", (req, res) => {
  try {
    const { name, email, password, role } = req.body;

    // Validate
    if (!name || !email || !password || !role) {
      return res.status(400).json({ error: "All fields are required" });
    }
    if (!/\S+@\S+\.\S+/.test(email)) {
      return res.status(400).json({ error: "Invalid email address" });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    }

    // Check if email already exists
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
      return res.status(400).json({ error: "Email already registered" });
    }

    // Hash password
    const hashed = bcrypt.hashSync(password, 10);

    // Insert user
    const result = db.prepare(
      "INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)"
    ).run(name, email, hashed, role);

    // Generate JWT
    const token = jwt.sign(
      { userId: result.lastInsertRowid, email, name, role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || "24h" }
    );

    res.status(201).json({ token, email, name, role, userId: result.lastInsertRowid });

  } catch (err) {
    console.error("[Auth] Register error:", err.message);
    res.status(500).json({ error: "Registration failed: " + err.message });
  }
});

// ── POST /api/auth/login ──────────────────────────────────────────────────────
// Body: { email, password }
router.post("/login", (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }

    // Find user
    const user = db.prepare("SELECT * FROM users WHERE email = ? AND active = 1").get(email);
    if (!user) {
      return res.status(401).json({ error: "Email not found" });
    }

    // Check password
    const valid = bcrypt.compareSync(password, user.password);
    if (!valid) {
      return res.status(401).json({ error: "Incorrect password" });
    }

    // Generate JWT
    const token = jwt.sign(
      { userId: user.id, email: user.email, name: user.name, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || "24h" }
    );

    res.json({ token, email: user.email, name: user.name, role: user.role, userId: user.id });

  } catch (err) {
    console.error("[Auth] Login error:", err.message);
    res.status(500).json({ error: "Login failed: " + err.message });
  }
});

// ── POST /api/auth/change-password ───────────────────────────────────────────
router.post("/change-password", (req, res) => {
  try {
    const { email, oldPassword, newPassword } = req.body;
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (!bcrypt.compareSync(oldPassword, user.password)) {
      return res.status(401).json({ error: "Old password is incorrect" });
    }
    db.prepare("UPDATE users SET password = ? WHERE email = ?")
      .run(bcrypt.hashSync(newPassword, 10), email);
    res.json({ message: "Password updated successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;