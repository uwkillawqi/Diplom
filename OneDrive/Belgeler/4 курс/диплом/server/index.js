const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");
require("dotenv").config();

const { getPool, sql } = require("./db");

const JWT_SECRET = process.env.JWT_SECRET || "dev-meal-planner-secret-change-me";
const JWT_EXPIRES = process.env.JWT_EXPIRES || "7d";

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(cors());

// Раздаём фронтенд на том же порту, что и API.
// Это позволяет открыть сайт по http://localhost:3001/ .
const frontendDir = path.join(__dirname, "..");
app.use(express.static(frontendDir));
app.get("/", (_req, res) => {
  res.sendFile(path.join(frontendDir, "index.html"));
});

function signUserToken(userId) {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

function authMiddleware(req, res, next) {
  const h = req.headers.authorization || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) {
    return res.status(401).json({ error: "Требуется авторизация" });
  }
  try {
    const payload = jwt.verify(m[1], JWT_SECRET);
    const id = Number(payload.sub);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(401).json({ error: "Сессия недействительна" });
    }
    req.userId = id;
    next();
  } catch {
    return res.status(401).json({ error: "Сессия недействительна" });
  }
}

function isUniqueConstraintError(err) {
  const n = err && (err.number ?? err.originalError?.number);
  return n === 2627 || n === 2601;
}

app.get("/api/health", async (_req, res) => {
  try {
    const pool = await getPool();
    await pool.request().query("SELECT 1 as ok");
    res.json({ ok: true, db: "connected" });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/bootstrap", async (_req, res) => {
  try {
    const pool = await getPool();
    const [ingredientsRs, profilesRs, dishesRs, emojisRs] = await Promise.all([
      pool
        .request()
        .query(
          "SELECT id, name, unit, [group], nutritionPer100g FROM dbo.Ingredients ORDER BY id",
        ),
      pool.request().query(
        "SELECT id, name, description, suitableFor FROM dbo.NutritionProfiles ORDER BY id",
      ),
      pool
        .request()
        .query(
          "SELECT id, name, category, rating, emoji, profileTags, nutrition, recipe, ingredientIds, isCustom, isDeleted FROM dbo.Dishes WHERE isDeleted = 0 ORDER BY id",
        ),
      pool
        .request()
        .query(
          "SELECT DISTINCT emoji FROM dbo.Dishes WHERE isDeleted = 0 AND emoji IS NOT NULL AND LTRIM(RTRIM(emoji)) <> N'' ORDER BY emoji",
        ),
    ]);

    const dishes = dishesRs.recordset.map((d) => ({
      id: d.id,
      name: d.name,
      category: d.category,
      rating: d.rating,
      emoji: d.emoji,
      recipe: d.recipe || "",
      profileTags: safeJsonParse(d.profileTags, []),
      nutrition: safeJsonParse(d.nutrition, null),
      ingredients: safeJsonParse(d.ingredientIds, []),
      isFavorite: false,
      isCustom: !!d.isCustom,
    }));

    const ingredients = ingredientsRs.recordset.map((row) => ({
      id: row.id,
      name: row.name,
      unit: row.unit,
      group: row.group,
      per100g: safeJsonParse(row.nutritionPer100g, null),
    }));

    res.json({
      ingredients,
      nutritionProfiles: profilesRs.recordset,
      dishes,
      dishEmojis: emojisRs.recordset.map((r) => r.emoji).filter(Boolean),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/dishes/:id/delete", async (req, res) => {
  try {
    const dishId = Number(req.params.id);
    const pool = await getPool();
    await pool
      .request()
      .input("id", sql.Int, dishId)
      .query("UPDATE dbo.Dishes SET isDeleted = 1 WHERE id = @id");
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/dishes/:id/restore", async (req, res) => {
  try {
    const dishId = Number(req.params.id);
    const pool = await getPool();
    await pool
      .request()
      .input("id", sql.Int, dishId)
      .query("UPDATE dbo.Dishes SET isDeleted = 0 WHERE id = @id");
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const login = normalizeLogin(req.body && req.body.login);
    const email = normalizeEmail(req.body && req.body.email);
    const password = String((req.body && req.body.password) || "");
    const errMsg = validateAuthFields(login, email, password);
    if (errMsg) return res.status(400).json({ error: errMsg });

    const hash = await bcrypt.hash(password, 10);
    const pool = await getPool();
    const ins = await pool
      .request()
      .input("login", sql.NVarChar(64), login)
      .input("email", sql.NVarChar(255), email)
      .input("hash", sql.NVarChar(255), hash)
      .query(
        `INSERT INTO dbo.Users (login, email, passwordHash)
         OUTPUT INSERTED.id AS id, INSERTED.login AS login, INSERTED.email AS email
         VALUES (@login, @email, @hash)`,
      );
    const row = ins.recordset[0];
    const token = signUserToken(row.id);
    res.status(201).json({
      token,
      user: { id: row.id, login: row.login, email: row.email },
    });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return res.status(409).json({ error: "Логин или почта уже заняты" });
    }
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const login = normalizeLogin(req.body && req.body.login);
    const password = String((req.body && req.body.password) || "");
    if (!login || password.length < 1) {
      return res.status(400).json({ error: "Введите логин и пароль" });
    }
    const pool = await getPool();
    const rs = await pool
      .request()
      .input("login", sql.NVarChar(64), login)
      .query(
        "SELECT id, login, email, passwordHash FROM dbo.Users WHERE login = @login",
      );
    if (!rs.recordset.length) {
      return res.status(401).json({ error: "Неверный логин или пароль" });
    }
    const row = rs.recordset[0];
    const ok = await bcrypt.compare(password, row.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: "Неверный логин или пароль" });
    }
    const token = signUserToken(row.id);
    res.json({
      token,
      user: { id: row.id, login: row.login, email: row.email },
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/auth/me", authMiddleware, async (req, res) => {
  try {
    const pool = await getPool();
    const rs = await pool
      .request()
      .input("id", sql.Int, req.userId)
      .query("SELECT id, login, email FROM dbo.Users WHERE id = @id");
    if (!rs.recordset.length) {
      return res.status(401).json({ error: "Пользователь не найден" });
    }
    const row = rs.recordset[0];
    res.json({ user: { id: row.id, login: row.login, email: row.email } });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/user/menu", authMiddleware, async (req, res) => {
  try {
    const pool = await getPool();
    const rs = await pool
      .request()
      .input("userId", sql.Int, req.userId)
      .query("SELECT menuJson FROM dbo.UserMenus WHERE userId = @userId");
    if (!rs.recordset.length) {
      return res.json({ menu: null });
    }
    const raw = rs.recordset[0].menuJson;
    try {
      const menu = typeof raw === "string" ? JSON.parse(raw) : raw;
      res.json({ menu: Array.isArray(menu) ? menu : null });
    } catch {
      res.json({ menu: null });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put("/api/user/menu", authMiddleware, async (req, res) => {
  try {
    const menu = req.body && req.body.menu;
    if (!Array.isArray(menu)) {
      return res.status(400).json({ error: "Ожидался массив menu" });
    }
    const json = JSON.stringify(menu);
    const pool = await getPool();
    await pool
      .request()
      .input("userId", sql.Int, req.userId)
      .input("menuJson", sql.NVarChar(sql.MAX), json)
      .query(`
        IF EXISTS (SELECT 1 FROM dbo.UserMenus WHERE userId = @userId)
          UPDATE dbo.UserMenus SET menuJson = @menuJson, updatedAt = SYSUTCDATETIME() WHERE userId = @userId
        ELSE
          INSERT INTO dbo.UserMenus (userId, menuJson) VALUES (@userId, @menuJson)
      `);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, () => {
  console.log(`API started: http://localhost:${PORT}`);
});

function safeJsonParse(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function normalizeLogin(s) {
  return String(s || "")
    .trim()
    .slice(0, 64);
}

function normalizeEmail(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .slice(0, 255);
}

function validateAuthFields(login, email, password) {
  if (!login || login.length < 3) {
    return "Логин: минимум 3 символа";
  }
  if (!/^[a-zA-Zа-яА-ЯёЁ0-9._-]+$/.test(login)) {
    return "Логин: только буквы, цифры, «.», «_», «-»";
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Укажите корректную почту";
  }
  if (password.length < 6) {
    return "Пароль: минимум 6 символов";
  }
  return "";
}
