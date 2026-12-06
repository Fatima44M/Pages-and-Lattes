const express = require("express");
const cors = require("cors");
const { MongoClient, ObjectId } = require("mongodb");

const app = express();
const PORT = process.env.PORT || 3001;
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017";
const DB_NAME = process.env.DB_NAME || "pages_and_lattes";

app.use(cors());
app.use(express.json());

// Catch malformed JSON bodies cleanly
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Malformed JSON body." });
  }
  next();
});

function pick(obj, keys) {
  const out = {};
  if (!obj || typeof obj !== "object") return out;
  for (const k of keys) {
    if (obj[k] !== undefined) out[k] = obj[k];
  }
  return out;
}

const isStr = (v) => typeof v === "string" && v.trim().length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const err = (msg) => ({ error: msg });

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return "items must be a non-empty array.";
  }
  for (const it of items) {
    if (!it || !isStr(it.productId)) return "Each item requires a valid productId.";
    const q = Number(it.quantity);
    if (!Number.isInteger(q) || q < 1 || q > 99) {
      return "Item quantity must be a whole number from 1 to 99.";
    }
    it.quantity = q;
    if (it.unitPrice !== undefined) {
      it.unitPrice = Number(it.unitPrice);
      if (!isNum(it.unitPrice) || it.unitPrice < 0) return "unitPrice must be a valid non-negative number.";
    }
    if (it.lineTotal !== undefined) {
      it.lineTotal = Number(it.lineTotal);
    }
  }
  return null;
}

const RULES = {
  shopper: {
    uniqueFields: ["username", "email"],
    clean(b) {
      const d = pick(b, ["fullName", "email", "username", "phone", "favoriteGenre"]);
      for (const f of ["fullName", "email", "username"]) {
        if (!isStr(d[f])) return err(f + " is required.");
        d[f] = d[f].trim();
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) {
        return err("Invalid email address.");
      }
      if (d.username.length < 3) {
        return err("Username must be at least 3 characters.");
      }
      d.phone = typeof d.phone === "string" ? d.phone.trim() : "";
      d.favoriteGenre = typeof d.favoriteGenre === "string" ? d.favoriteGenre.trim() : "Mystery";
      return { doc: d };
    }
  },
  products: {
    uniqueFields: ["productId"],
    clean(b) {
      const d = pick(b, [
        "productId", "productDescription", "productCategory",
        "productUnitOfMeasure", "productPrice", "productWeight"
      ]);
      for (const f of ["productId", "productDescription", "productCategory", "productUnitOfMeasure"]) {
        if (!isStr(d[f])) return err(f + " is required.");
        d[f] = d[f].trim();
      }
      d.productPrice = Number(d.productPrice);
      if (!isNum(d.productPrice) || d.productPrice <= 0) {
        return err("productPrice must be above 0.");
      }
      if (d.productWeight === null || d.productWeight === undefined || d.productWeight === "") {
        d.productWeight = null;
      } else {
        d.productWeight = Number(d.productWeight);
        if (!isNum(d.productWeight) || d.productWeight < 0) {
          return err("productWeight cannot be negative.");
        }
      }
      return { doc: d };
    }
  },
  shoppingcart: {
    uniqueFields: ["cartId"],
    clean(b) {
      const d = pick(b, ["cartId", "cartTotal", "items"]);
      if (!isStr(d.cartId)) return err("cartId is required.");
      d.cartId = d.cartId.trim();
      const itemErr = validateItems(d.items);
      if (itemErr) return err(itemErr);
      d.cartTotal = Number(d.cartTotal || 0);
      if (!isNum(d.cartTotal) || d.cartTotal < 0) {
        return err("cartTotal must be a valid number.");
      }
      return { doc: d };
    }
  },
  returns: {
    uniqueFields: ["returnId"],
    clean(b) {
      const d = pick(b, ["returnId", "items"]);
      if (!isStr(d.returnId)) return err("returnId is required.");
      d.returnId = d.returnId.trim();
      const itemErr = validateItems(d.items);
      if (itemErr) return err(itemErr);
      for (const it of d.items) {
        if (!isStr(it.reason)) return err("Each returned item requires a reason.");
        it.reason = it.reason.trim();
      }
      return { doc: d };
    }
  },
  shipping_billing: {
    uniqueFields: [],
    clean(b) {
      if (!b || typeof b !== "object" || Array.isArray(b)) {
        return err("Invalid shipping/billing document.");
      }
      const d = Object.assign({}, b);
      delete d._id;
      return { doc: d };
    }
  }
};

let db;
const api = express.Router();

api.param("name", (req, res, next, name) => {
  if (!RULES[name]) {
    return res.status(404).json({ error: "Unknown collection: " + name });
  }
  req.rules = RULES[name];
  req.col = db.collection(name);
  next();
});

api.param("id", (req, res, next, id) => {
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid document _id." });
  }
  req.oid = new ObjectId(id);
  next();
});

async function findDuplicate(req, doc, excludeOid) {
  const fields = req.rules.uniqueFields || [];
  if (fields.length === 0) return null;
  const orClauses = fields.filter((f) => doc[f] !== undefined).map((f) => ({ [f]: doc[f] }));
  if (orClauses.length === 0) return null;
  const query = { $or: orClauses };
  if (excludeOid) query._id = { $ne: excludeOid };
  return req.col.findOne(query);
}

// CREATE
api.post("/:name", async (req, res) => {
  try {
    const r = req.rules.clean(req.body);
    if (r.error) return res.status(400).json({ error: r.error });

    const dup = await findDuplicate(req, r.doc);
    if (dup) return res.status(409).json({ error: "Duplicate record already exists." });

    const result = await req.col.insertOne(r.doc);
    res.status(201).json({ id: result.insertedId, _id: result.insertedId, ...r.doc });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// READ ALL (with optional query filter like ?productId=P100)
api.get("/:name", async (req, res) => {
  try {
    const filter = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === "string" && v.trim() !== "") filter[k] = v.trim();
    }
    const docs = await req.col.find(filter).toArray();
    res.json(docs);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// READ ONE
api.get("/:name/:id", async (req, res) => {
  try {
    const doc = await req.col.findOne({ _id: req.oid });
    if (!doc) return res.status(404).json({ error: "not found" });
    res.json(doc);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// UPDATE
api.put("/:name/:id", async (req, res) => {
  try {
    const r = req.rules.clean(req.body);
    if (r.error) return res.status(400).json({ error: r.error });

    const dup = await findDuplicate(req, r.doc, req.oid);
    if (dup) return res.status(409).json({ error: "Duplicate value conflicts with another record." });

    const result = await req.col.replaceOne({ _id: req.oid }, r.doc);
    if (!result.matchedCount) return res.status(404).json({ error: "not found" });
    res.json({ _id: req.oid, ...r.doc });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE
api.delete("/:name/:id", async (req, res) => {
  try {
    const result = await req.col.deleteOne({ _id: req.oid });
    if (!result.deletedCount) return res.status(404).json({ error: "not found" });
    res.json({ deleted: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.use("/api", api);

MongoClient.connect(MONGO_URI)
  .then((client) => {
    db = client.db(DB_NAME);
    console.log("Connected to MongoDB:", DB_NAME);
    app.listen(PORT, () => console.log("Pages & Lattes API listening on port", PORT));
  })
  .catch((e) => {
    console.error("MongoDB connection failed:", e);
    process.exit(1);
  });
