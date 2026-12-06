const BASE = process.env.API_BASE || "http://127.0.0.1:3001/api";
let passed = 0, failed = 0;

function check(label, cond) {
  if (cond) {
    passed++;
    console.log("PASS:", label);
  } else {
    failed++;
    console.error("FAIL:", label);
  }
}

async function call(method, path, body) {
  const opts = { method, headers: { "Content-Type": "application/json" } };
  if (body !== undefined) {
    opts.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  const res = await fetch(BASE + path, opts);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function crud(name, label, create, changed, field) {
  const c = await call("POST", "/" + name, create);
  check(label + " CREATE (201)", c.status === 201);
  const id = c.data.id;

  const one = await call("GET", "/" + name + "/" + id);
  check(label + " READ matches", one.status === 200 && one.data[field] === create[field]);

  const upd = await call("PUT", "/" + name + "/" + id, changed);
  check(label + " UPDATE (200)", upd.status === 200 && upd.data[field] === changed[field]);

  const del = await call("DELETE", "/" + name + "/" + id);
  check(label + " DELETE (200)", del.status === 200 && del.data.deleted === true);

  const gone = await call("GET", "/" + name + "/" + id);
  check(label + " GONE (404)", gone.status === 404);
}

(async () => {
  const ts = Date.now();
  await crud(
    "shopper", "Shopper",
    { fullName: "Test Reader", email: `test${ts}@example.com`, username: `user${ts}`, phone: "(555) 123-4567", favoriteGenre: "Mystery" },
    { fullName: "Updated Reader", email: `test${ts}@example.com`, username: `user${ts}`, phone: "(555) 123-4567", favoriteGenre: "Fantasy" },
    "fullName"
  );
  await crud(
    "products", "Products",
    { productId: `P-${ts}`, productDescription: "Test Latte", productCategory: "Coffee & Espresso", productUnitOfMeasure: "Cup", productPrice: 4.5, productWeight: null },
    { productId: `P-${ts}`, productDescription: "Iced Latte", productCategory: "Coffee & Espresso", productUnitOfMeasure: "Cup", productPrice: 5.0, productWeight: null },
    "productDescription"
  );
  await crud(
    "shoppingcart", "ShoppingCart",
    { cartId: `CART-${ts}`, cartTotal: 9, items: [{ productId: "P100", quantity: 2, unitPrice: 4.5, lineTotal: 9 }] },
    { cartId: `CART-${ts}`, cartTotal: 13.5, items: [{ productId: "P100", quantity: 3, unitPrice: 4.5, lineTotal: 13.5 }] },
    "cartTotal"
  );
  await crud(
    "returns", "Returns",
    { returnId: `RET-${ts}`, items: [{ productId: "P100", quantity: 1, reason: "Wrong item" }] },
    { returnId: `RET-${ts}`, items: [{ productId: "P100", quantity: 2, reason: "Damaged" }] },
    "returnId"
  );

  // Bad data checks
  const badPrice = await call("POST", "/products", { productId: "BAD1", productDescription: "Bad", productCategory: "Books", productUnitOfMeasure: "Each", productPrice: -5 });
  check("Negative price rejected (400)", badPrice.status === 400);

  const badQty = await call("POST", "/shoppingcart", { cartId: "BAD-CART", cartTotal: 10, items: [{ productId: "P100", quantity: 100 }] });
  check("Quantity 100 rejected (400)", badQty.status === 400);

  const emptyCart = await call("POST", "/shoppingcart", { cartId: "EMPTY-CART", cartTotal: 0, items: [] });
  check("Empty cart rejected (400)", emptyCart.status === 400);

  const badEmail = await call("POST", "/shopper", { fullName: "Bad Email", email: "not-an-email", username: "bademail1" });
  check("Bad email rejected (400)", badEmail.status === 400);

  console.log(`\nFinished: ${passed} passed, ${failed} failed.`);
})();
