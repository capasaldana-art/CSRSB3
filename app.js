const STORAGE_KEY = "csr-stockbot-v1";
const CENTRAL_KEY = "csr-stockbot-central-v1";
const INVENTORY_SESSION_KEY = "csr-stockbot-inventory-session-v1";
const BOT_WEBHOOK_URL = "";

const fallbackRefs = [
  { ref: "P800", name: "Poche", type: "unitaire", mode: "DEBIT_MOINS_1", unit: "poche", entryQty: 50, stock: 32, lowStockAlert: 5 },
  { ref: "06304", name: "Eponge 06304", type: "unitaire", mode: "DEBIT_MOINS_1", unit: "piece", entryQty: 50, stock: 80, lowStockAlert: 5 },
  { ref: "UNIVPS200-190", name: "Poches UNIVPS200-190", type: "conditionnement", mode: "CREDIT_QTE_DEFAUT", unit: "poches", entryQty: 50, stock: 0, lowStockAlert: 5 },
  { ref: "CERAMIQUE800", name: "Disques ceramique 800", type: "conditionnement", mode: "CREDIT_QTE_DEFAUT", unit: "disques", entryQty: 100, stock: 0, lowStockAlert: 5 },
  { ref: "120DS691", name: "Base 120DS691", type: "liquide", mode: "INVENTAIRE_POIDS", unit: "g", entryQty: 0, stock: 0, lowStockAlert: 0 }
];

let state = { refs: [], log: [] };
let currentScreen = "debit";
let pendingEntry = null;
let pendingInventory = null;
let duplicateRef = null;
let editingRef = null;
let lastQrItem = null;
let selectedSheetItem = null;
let editMode = false;
let inventorySession = null;
let qrScanner = null;
let scanLocked = false;

const els = {
  lastAction: document.querySelector("#lastAction"),
  scanState: document.querySelector("#scanState"),
  debitLog: document.querySelector("#debitLog"),
  manualCode: document.querySelector("#manualCode"),
  manualScan: document.querySelector("#manualScan"),
  unknownPanel: document.querySelector("#unknownPanel"),
  unknownRef: document.querySelector("#unknownRef"),
  createUnknownRef: document.querySelector("#createUnknownRef"),
  cancelUnknownRef: document.querySelector("#cancelUnknownRef"),
  entryPending: document.querySelector("#entryPending"),
  entryRef: document.querySelector("#entryRef"),
  entryStock: document.querySelector("#entryStock"),
  entryAmount: document.querySelector("#entryAmount"),
  entryQtyInput: document.querySelector("#entryQtyInput"),
  confirmEntry: document.querySelector("#confirmEntry"),
  inventoryPending: document.querySelector("#inventoryPending"),
  inventoryRef: document.querySelector("#inventoryRef"),
  scalePhoto: document.querySelector("#scalePhoto"),
  weightInput: document.querySelector("#weightInput"),
  confirmWeight: document.querySelector("#confirmWeight"),
  sessionRecovery: document.querySelector("#sessionRecovery"),
  sessionRecoveryText: document.querySelector("#sessionRecoveryText"),
  resumeSession: document.querySelector("#resumeSession"),
  finishRecoveredSession: document.querySelector("#finishRecoveredSession"),
  cancelRecoveredSession: document.querySelector("#cancelRecoveredSession"),
  inventorySessionPanel: document.querySelector("#inventorySessionPanel"),
  inventorySessionStatus: document.querySelector("#inventorySessionStatus"),
  viewInventorySession: document.querySelector("#viewInventorySession"),
  finishInventorySession: document.querySelector("#finishInventorySession"),
  cancelInventorySession: document.querySelector("#cancelInventorySession"),
  inventorySessionList: document.querySelector("#inventorySessionList"),
  refForm: document.querySelector("#refForm"),
  qrOutput: document.querySelector("#qrOutput"),
  qrCanvas: document.querySelector("#qrCanvas"),
  qrText: document.querySelector("#qrText"),
  generateQrBand: document.querySelector("#generateQrBand"),
  duplicatePanel: document.querySelector("#duplicatePanel"),
  duplicateText: document.querySelector("#duplicateText"),
  showExistingQr: document.querySelector("#showExistingQr"),
  editExisting: document.querySelector("#editExisting"),
  cancelDuplicate: document.querySelector("#cancelDuplicate"),
  toggleSettings: document.querySelector("#toggleSettings"),
  settingsPanel: document.querySelector("#settingsPanel"),
  referenceSearch: document.querySelector("#referenceSearch"),
  searchResults: document.querySelector("#searchResults"),
  productSheet: document.querySelector("#productSheet"),
  sheetRef: document.querySelector("#sheetRef"),
  sheetName: document.querySelector("#sheetName"),
  sheetMode: document.querySelector("#sheetMode"),
  sheetUnit: document.querySelector("#sheetUnit"),
  sheetStock: document.querySelector("#sheetStock"),
  sheetShowQr: document.querySelector("#sheetShowQr"),
  sheetPrintQr: document.querySelector("#sheetPrintQr"),
  sheetEdit: document.querySelector("#sheetEdit"),
  testTelegram: document.querySelector("#testTelegram"),
  toggleEditMode: document.querySelector("#toggleEditMode"),
  sendSummary: document.querySelector("#sendSummary"),
  newReference: document.querySelector("#newReference"),
  resetStocks: document.querySelector("#resetStocks"),
  deleteAllRefs: document.querySelector("#deleteAllRefs")
};

const typeField = els.refForm.elements.type;
const modeField = els.refForm.elements.mode;
const unitField = els.refForm.elements.unit;
const entryQtyField = els.refForm.elements.entryQty;
const stockField = els.refForm.elements.stock;

async function loadProducts() {
  try {
    const response = await fetch("products.json");
    if (!response.ok) throw new Error("products.json unavailable");
    return await response.json();
  } catch {
    return fallbackRefs;
  }
}

function loadState(defaultRefs) {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) return JSON.parse(saved);
  return { refs: defaultRefs.map((item) => ({ ...item })), log: [] };
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function loadCentral(defaultRefs) {
  const saved = localStorage.getItem(CENTRAL_KEY);
  if (saved) return JSON.parse(saved);
  const central = { refs: defaultRefs.map((item) => ({ ...item })), events: [] };
  saveCentral(central);
  return central;
}

function saveCentral(central) {
  localStorage.setItem(CENTRAL_KEY, JSON.stringify(central));
}

function loadInventorySession() {
  const saved = localStorage.getItem(INVENTORY_SESSION_KEY);
  return saved ? JSON.parse(saved) : null;
}

function saveInventorySession() {
  if (!inventorySession) return;
  localStorage.setItem(INVENTORY_SESSION_KEY, JSON.stringify(inventorySession));
  renderInventorySession();
}

function clearInventorySession() {
  inventorySession = null;
  localStorage.removeItem(INVENTORY_SESSION_KEY);
  renderInventorySession();
}

function ensureInventorySession() {
  if (!inventorySession) {
    inventorySession = {
      startedAt: new Date().toISOString(),
      items: {}
    };
    saveInventorySession();
  }
  renderInventorySession();
  return inventorySession;
}

function sessionItems() {
  return Object.values(inventorySession?.items || {});
}

function renderInventorySession() {
  const count = sessionItems().length;
  const total = sessionItems().reduce((sum, item) => sum + Number(item.weight || 0), 0);
  if (els.inventorySessionStatus) {
    els.inventorySessionStatus.textContent = count ? `Session : ${count} ref / ${total} g` : "Session prete";
  }
  if (els.sessionRecoveryText) {
    els.sessionRecoveryText.textContent = count ? `${count} ref / ${total} g` : "";
  }
  if (els.inventorySessionList) {
    els.inventorySessionList.innerHTML = sessionItems().map((item) => `
      <div class="session-row">
        <strong>${item.ref}</strong>
        <span>${item.weight} g</span>
      </div>
    `).join("");
  }
}

function addInventoryWeight(item, weight) {
  ensureInventorySession();
  const ref = item.ref.toUpperCase();
  const existing = inventorySession.items[ref] || { ref: item.ref, name: item.name, unit: "g", weight: 0 };
  existing.weight = Number(existing.weight || 0) + Number(weight || 0);
  inventorySession.items[ref] = existing;
  saveInventorySession();
}

async function finishInventorySession() {
  ensureInventorySession();
  const items = sessionItems();
  if (!items.length) {
    setLast("Session vide", "Inventaire");
    return { ok: false };
  }
  const central = loadCentral(fallbackRefs);
  items.forEach((sessionItem) => {
    const ref = sessionItem.ref.toUpperCase();
    const item = central.refs.find((entry) => entry.ref.toUpperCase() === ref);
    if (item) {
      item.stock = Number(sessionItem.weight || 0);
      item.unit = "g";
    }
  });
  central.events.unshift({
    type: "INVENTAIRE",
    refs: items.map((item) => ({ ref: item.ref, weight: item.weight })),
    at: new Date().toISOString(),
    user: "terrain"
  });
  central.events = central.events.slice(0, 80);
  saveCentral(central);
  await sendTelegram(`⚖️ Inventaire terminé\n${items.map((item) => `${item.ref} : ${item.weight} g`).join("\n")}`);
  clearInventorySession();
  setLast("Inventaire termine", "OK");
  return { ok: true };
}

function normalizeInventoryRefs(central) {
  let changed = false;
  central.refs.forEach((item) => {
    const type = String(item.type || "").toLowerCase();
    if ((type === "liquide" || type === "produit") && modeOf(item) !== "INVENTAIRE_POIDS") {
      item.mode = "INVENTAIRE_POIDS";
      item.unit = item.unit || "g";
      item.entryQty = Number(item.entryQty || 0);
      changed = true;
    }
    if ((type === "consommable" || type === "unitaire") && modeOf(item) !== "DEBIT_MOINS_1") {
      item.type = "unitaire";
      item.mode = "DEBIT_MOINS_1";
      changed = true;
    }
    if (type === "conditionnement" && (modeOf(item) === "ENTREE_QTE_DEFAUT" || modeOf(item) === "")) {
      item.mode = "CREDIT_QTE_DEFAUT";
      changed = true;
    }
  });
  if (changed) saveCentral(central);
}

function stockLine(item) {
  if (!item) return "Stock inconnu";
  return `Stock restant : ${Number(item.stock || 0)} ${item.unit || ""}`.trim();
}

function allReferences() {
  return loadCentral(fallbackRefs).refs || [];
}

function lowStockLimit(item) {
  const limit = Number(item?.lowStockAlert);
  return Number.isFinite(limit) ? limit : 5;
}

function buildStockSummary(refs) {
  const lines = ["📊 SYNTHESE STOCK CSR"];
  const sorted = refs.slice().sort((a, b) => String(a.ref).localeCompare(String(b.ref)));
  sorted.forEach((item) => {
    const alert = Number(item.stock || 0) <= lowStockLimit(item) ? " 🚨" : "";
    lines.push(`${item.ref} - ${item.name}`);
    lines.push(`${stockLine(item)}${alert}`);
  });
  return lines.join("\n");
}

async function sendTelegram(message) {
  try {
    if (!window.TELEGRAM_BOT_TOKEN || !window.TELEGRAM_CHAT_ID) {
      throw new Error("Configuration Telegram manquante");
    }
    const response = await fetch(`https://api.telegram.org/bot${window.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: window.TELEGRAM_CHAT_ID,
        text: message
      })
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      throw new Error(result.description || "Erreur Telegram");
    }
    return { ok: true };
  } catch (error) {
    console.error(error);
    setLast("Telegram erreur", "Erreur");
    return { ok: false, error };
  }
}

async function botRequest(action, payload = {}) {
  if (BOT_WEBHOOK_URL) {
    const response = await fetch(BOT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload })
    });
    if (!response.ok) throw new Error("Bot indisponible");
    return response.json();
  }
  return localBot(action, payload);
}

async function localBot(action, payload) {
  const central = loadCentral(fallbackRefs);
  const now = new Date().toISOString();
  const pushEvent = (type, data) => {
    central.events.unshift({ type, ...data, at: now, user: "terrain" });
    central.events = central.events.slice(0, 80);
  };

  if (action === "getReference") {
    return { ok: true, item: central.refs.find((item) => item.ref.toUpperCase() === payload.ref.toUpperCase()) || null };
  }

  if (action === "createReference") {
    const exists = central.refs.find((item) => item.ref.toUpperCase() === payload.item.ref.toUpperCase());
    if (exists) return { ok: true, exists: true, item: exists, qr: `CSR:${exists.ref}` };
    central.refs.push({ ...payload.item, stock: Number(payload.item.stock || 0) });
    pushEvent("CREATE_REF", { ref: payload.item.ref });
    pushEvent("QR_GENERATED", { ref: payload.item.ref, qr: `CSR:${payload.item.ref}` });
    saveCentral(central);
    await sendTelegram(`➕ Référence créée : ${payload.item.ref} - ${payload.item.name} - ${payload.item.mode}`);
    return { ok: true, exists: false, item: payload.item, qr: `CSR:${payload.item.ref}` };
  }

  if (action === "updateReference") {
    const originalRef = String(payload.originalRef || payload.item.ref).toUpperCase();
    const index = central.refs.findIndex((item) => item.ref.toUpperCase() === originalRef);
    if (index === -1) return { ok: false, item: null };
    central.refs[index] = { ...central.refs[index], ...payload.item };
    pushEvent("EDIT_REF", { ref: payload.item.ref });
    saveCentral(central);
    await sendTelegram(`✏️ Correction : ${payload.item.ref}`);
    return { ok: true, item: central.refs[index], qr: `CSR:${payload.item.ref}` };
  }

  if (action === "event") {
    const ref = payload.ref;
    const item = central.refs.find((entry) => entry.ref.toUpperCase() === ref.toUpperCase());
    if (item && payload.type === "debit") item.stock = Number(item.stock || 0) - 1;
    if (item && payload.type === "credit") item.stock = Number(item.stock || 0) + Number(payload.quantity || 0);
    pushEvent(payload.type, payload);
    saveCentral(central);
    if (payload.type === "debit") {
      await sendTelegram(`📦 ${payload.ref} -1`);
      if (item && Number(item.stock || 0) <= lowStockLimit(item)) {
        await sendTelegram(`🚨 FIN DE STOCK\n${item.ref} - ${item.name}\n${stockLine(item)}`);
      }
    }
    if (payload.type === "credit") await sendTelegram(`💰 ${payload.ref} +${payload.quantity} ${payload.unit || item?.unit || ""}`.trim());
    if (payload.type === "inventaire") await sendTelegram(`⚖️ ${payload.ref} +${payload.weight} g (session)`);
    if (payload.type === "correction") await sendTelegram(`✏️ Correction : ${payload.ref}`);
    return { ok: true, item };
  }

  if (action === "summary") {
    await sendTelegram(buildStockSummary(central.refs));
    return { ok: true };
  }

  if (action === "resetStocks") {
    central.refs.forEach((item) => { item.stock = 0; });
    pushEvent("RESET_STOCK", { ref: "ALL" });
    saveCentral(central);
    await sendTelegram("♻️ Stock remis à zéro\nRéférentiel conservé");
    return { ok: true };
  }

  if (action === "deleteAllReferences") {
    central.refs = [];
    pushEvent("DELETE_REFERENTIEL", { ref: "ALL" });
    saveCentral(central);
    await sendTelegram("🗑️ Référentiel supprimé");
    return { ok: true };
  }

  return { ok: false };
}

function normalizeCode(value) {
  return value.trim().toUpperCase().replace(/^CSR:/, "").replace(/\s+/g, "");
}

async function findRef(code) {
  const ref = normalizeCode(code);
  const result = await botRequest("getReference", { ref });
  return result.item;
}

function setLast(text, tone = "scan") {
  els.lastAction.textContent = text;
  els.scanState.textContent = tone;
}

function modeOf(item) {
  const mode = String(item.mode || "").toUpperCase();
  if (mode === "DEBIT") return "DEBIT_MOINS_1";
  if (mode === "ENTREE") return "CREDIT_QTE_DEFAUT";
  if (mode === "ENTREE_QTE_DEFAUT") return "CREDIT_QTE_DEFAUT";
  if (mode === "CREDIT") return "CREDIT_MANUEL";
  if (mode === "INVENTAIRE") return "INVENTAIRE_POIDS";
  if (mode === "DEBIT_MOINS_1" || mode === "CREDIT_MANUEL" || mode === "CREDIT_QTE_DEFAUT" || mode === "INVENTAIRE_POIDS") return mode;
  return mode;
}

function isInventoryItem(item) {
  const type = String(item.type || "").toLowerCase();
  return modeOf(item) === "INVENTAIRE_POIDS" || type === "liquide";
}

function isDebitItem(item) {
  const type = String(item.type || "").toLowerCase();
  return modeOf(item) === "DEBIT_MOINS_1" && type === "unitaire";
}

function isEntryItem(item) {
  const type = String(item.type || "").toLowerCase();
  return modeOf(item) === "CREDIT_QTE_DEFAUT" || modeOf(item) === "CREDIT_MANUEL" || type === "conditionnement";
}

function syncModeFromType() {
  if (typeField.value === "liquide") {
    modeField.value = "INVENTAIRE_POIDS";
    unitField.value = "g";
    entryQtyField.value = "0";
  }
  if (typeField.value === "unitaire") {
    modeField.value = "DEBIT_MOINS_1";
    if (!unitField.value || unitField.value === "g") unitField.value = "piece";
  }
  if (typeField.value === "conditionnement") {
    modeField.value = "CREDIT_QTE_DEFAUT";
    if (!entryQtyField.value || entryQtyField.value === "0") entryQtyField.value = "50";
  }
}

function clearReferenceForm() {
  editingRef = null;
  duplicateRef = null;
  lastQrItem = null;
  els.refForm.reset();
  syncModeFromType();
  stockField.value = "0";
  els.duplicatePanel.classList.add("hidden");
  els.qrOutput.classList.add("hidden");
  setLast("Nouvelle ref", "Ref");
}

function openProductSheet(item) {
  selectedSheetItem = item;
  lastQrItem = item;
  els.productSheet.classList.remove("hidden");
  els.sheetRef.textContent = item.ref;
  els.sheetName.textContent = item.name || "";
  els.sheetMode.textContent = `Mode : ${modeOf(item)}`;
  els.sheetUnit.textContent = `Unite : ${item.unit || ""}`;
  els.sheetStock.textContent = stockLine(item);
  showQrForItem(item);
  setLast(`${item.ref} fiche`, "Ref");
}

function renderSearchResults(query) {
  const value = normalizeCode(query || "");
  const raw = String(query || "").trim().toLowerCase();
  if (!value && raw.length < 2) {
    els.searchResults.innerHTML = "";
    return;
  }
  const results = allReferences()
    .filter((item) => item.ref.toUpperCase().includes(value) || String(item.name || "").toLowerCase().includes(raw))
    .slice(0, 5);
  els.searchResults.innerHTML = results.map((item) => `
    <button class="search-result" type="button" data-ref="${item.ref}">
      <strong>${item.ref}</strong>
      <span>${item.name || ""}</span>
    </button>
  `).join("");
}

function fillFormForEdit(item) {
  const rawType = String(item.type || "unitaire").toLowerCase();
  const formType = rawType === "consommable" ? "unitaire" : rawType === "produit" ? "liquide" : rawType;
  switchScreen("inventaire");
  duplicateRef = item;
  editingRef = item.ref;
  els.refForm.elements.ref.value = item.ref;
  els.refForm.elements.name.value = item.name || "";
  els.refForm.elements.type.value = formType;
  els.refForm.elements.mode.value = modeOf(item);
  els.refForm.elements.unit.value = item.unit || "";
  els.refForm.elements.entryQty.value = item.entryQty || 0;
  els.refForm.elements.stock.value = Number(item.stock || 0);
  lastQrItem = item;
  els.qrOutput.classList.remove("hidden");
  els.qrText.textContent = `CSR:${item.ref}`;
  drawQr(els.qrCanvas, `CSR:${item.ref}`);
  els.duplicatePanel.classList.add("hidden");
  setLast(`${item.ref} modif`, "Modif");
}

function logAction(text, detail = "") {
  state.log.unshift({ text, detail, at: new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) });
  state.log = state.log.slice(0, 6);
  saveState();
  renderLog();
}

function renderLog() {
  els.debitLog.innerHTML = state.log.map((row) => `
    <div class="log-row">
      <span><strong>${row.text}</strong> ${row.detail}</span>
      <span>${row.at}</span>
    </div>
  `).join("");
}

function switchScreen(screen) {
  currentScreen = screen;
  document.querySelectorAll(".screen").forEach((node) => node.classList.toggle("active", node.dataset.screen === screen));
  document.querySelectorAll(".bottom-nav button").forEach((node) => node.classList.toggle("active", node.dataset.target === screen));
  if (screen === "inventaire") ensureInventorySession();
  setLast(screen === "debit" ? "Pret debit" : "Pret scan");
}

function showCredit(item) {
  switchScreen("credit");
  pendingEntry = item;
  els.entryPending.classList.remove("hidden");
  els.entryRef.textContent = `${item.ref} - ${item.name}`;
  els.entryStock.textContent = stockLine(item);
  els.entryAmount.textContent = `+${item.entryQty || 1} ${item.unit}`;
  els.entryQtyInput.value = Number(item.entryQty || 1);
  setLast(`${item.ref} credit`, "Credit");
}

function showInventory(item) {
  switchScreen("inventaire");
  pendingInventory = item;
  els.inventoryPending.classList.remove("hidden");
  els.inventoryRef.textContent = `${item.ref} - ${item.name}`;
  els.weightInput.value = "";
  els.scalePhoto.value = "";
  setLast(`${item.ref} balance`, "Photo");
}

async function runDebit(item) {
  await botRequest("event", { type: "debit", ref: item.ref, quantity: -1, date: new Date().toISOString(), user: "terrain" });
  setLast(`${item.ref} -1`, "OK");
  logAction(`${item.ref} -1`, item.name);
}

async function handleScan(rawCode) {
  if (scanLocked) return;
  scanLocked = true;
  setTimeout(() => { scanLocked = false; }, 900);

  const item = await findRef(rawCode);
  if (!item) {
    const ref = normalizeCode(rawCode);
    if (els.unknownPanel) {
      els.unknownPanel.classList.remove("hidden");
      els.unknownRef.textContent = ref ? `CSR:${ref}` : String(rawCode || "");
      els.unknownPanel.dataset.ref = ref;
    }
    setLast("Reference inconnue", "QR");
    return;
  }

  if (editMode) {
    fillFormForEdit(item);
    editMode = false;
    els.toggleEditMode.classList.remove("active-action");
    await sendTelegram(`✏️ Mode modification : ${item.ref}`);
    return;
  }

  if (modeOf(item) === "DEBIT_MOINS_1") {
    await runDebit(item);
    return;
  }

  if (modeOf(item) === "INVENTAIRE_POIDS") {
    showInventory(item);
    return;
  }

  showCredit(item);
}

async function startScanner() {
  if (!window.Html5Qrcode) {
    setLast("Scan manuel", "Local");
    return;
  }
  try {
    qrScanner = new Html5Qrcode("qrReader");
    await qrScanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 220, height: 220 } },
      (decodedText) => handleScan(decodedText)
    );
    setLast("Pret scan");
  } catch {
    setLast("Scan manuel", "Camera");
  }
}

async function readWeightFromPhoto(file) {
  if (!file || !window.Tesseract) return "";
  setLast("OCR...", "Photo");
  const result = await Tesseract.recognize(file, "eng");
  const text = String(result.data.text || "").replace(",", ".");
  const match = text.match(/\d+(?:\.\d+)?/);
  return match ? match[0] : "";
}

function drawQr(canvas, text) {
  const matrix = makeQrMatrixSafe(text);
  const modules = matrix.length;
  const size = 240;
  const margin = 4;
  const cell = size / (modules + margin * 2);
  const context = canvas.getContext("2d");
  canvas.width = size;
  canvas.height = size;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size, size);
  context.fillStyle = "#111";
  for (let row = 0; row < modules; row += 1) {
    for (let col = 0; col < modules; col += 1) {
      if (matrix[row][col]) {
        context.fillRect((col + margin) * cell, (row + margin) * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }
}

function makeQrMatrixSafe(text) {
  if (window.qrcode) {
    const qr = window.qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    return Array.from({ length: count }, (_, row) => (
      Array.from({ length: count }, (_, col) => qr.isDark(row, col))
    ));
  }
  return makeQrMatrix(text);
}

function qrDataUrl(text) {
  const canvas = document.createElement("canvas");
  drawQr(canvas, text);
  return canvas.toDataURL("image/png");
}

function showQrForItem(item) {
  try {
    const qrText = `CSR:${item.ref}`;
    lastQrItem = item;
    els.qrOutput.classList.remove("hidden");
    els.qrText.textContent = qrText;
    drawQr(els.qrCanvas, qrText);
    setLast(`${item.ref} QR`, "OK");
  } catch (error) {
    console.error(error);
    setLast("QR erreur", "QR");
  }
}

async function generateQrBandPdf(item) {
  if (!item) {
    setLast("QR manquant", "QR");
    return;
  }
  if (!window.jspdf?.jsPDF) {
    setLast("PDF indisponible", "QR");
    return;
  }
  try {
    const doc = new window.jspdf.jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const qrText = `CSR:${item.ref}`;
    const qrImage = qrDataUrl(qrText);
    const startX = 8;
    const topY = 8;
    const blockW = 48;
    const qrSize = 20;
    const shortName = String(item.name || "").slice(0, 26);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    for (let i = 0; i < 4; i += 1) {
      const x = startX + i * (blockW + 3);
      doc.addImage(qrImage, "PNG", x + 14, topY, qrSize, qrSize);
      doc.text(item.ref, x + blockW / 2, topY + 25, { align: "center", maxWidth: blockW - 2 });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(shortName, x + blockW / 2, topY + 30, { align: "center", maxWidth: blockW - 2 });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
    }
    doc.save(`CSR-${item.ref}-bande-qr.pdf`);
    await sendTelegram(`📄 QR généré : ${item.ref}`);
    setLast(`${item.ref} bande QR`, "PDF");
  } catch (error) {
    console.error(error);
    setLast("QR erreur", "PDF");
  }
}

function makeQrMatrix(text) {
  const version = 2;
  const size = 17 + version * 4;
  const dataCodewords = 34;
  const eccCodewords = 10;
  const bytes = [...text].map((char) => char.charCodeAt(0));
  const bits = [0, 1, 0, 0];
  appendBits(bits, bytes.length, 8);
  bytes.forEach((byte) => appendBits(bits, byte, 8));
  const capacityBits = dataCodewords * 8;
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  }
  for (let pad = 0; data.length < dataCodewords; pad += 1) {
    data.push(pad % 2 ? 0x11 : 0xec);
  }

  const codewords = data.concat(reedSolomon(data, eccCodewords));
  const matrix = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));

  placeFinder(matrix, reserved, 0, 0);
  placeFinder(matrix, reserved, size - 7, 0);
  placeFinder(matrix, reserved, 0, size - 7);
  placeAlignment(matrix, reserved, 18, 18);
  placeTiming(matrix, reserved);
  reserveFormat(reserved);
  matrix[4 * version + 9][8] = true;
  reserved[4 * version + 9][8] = true;

  const dataBits = codewords.flatMap((byte) => {
    const out = [];
    appendBits(out, byte, 8);
    return out;
  });
  let bitIndex = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset += 1) {
        const x = col - offset;
        if (reserved[row][x]) continue;
        const dark = dataBits[bitIndex] === 1;
        matrix[row][x] = dark !== ((row + x) % 2 === 0);
        bitIndex += 1;
      }
    }
    upward = !upward;
  }

  placeFormat(matrix, reserved, 0);
  return matrix;
}

function appendBits(target, value, length) {
  for (let i = length - 1; i >= 0; i -= 1) {
    target.push((value >>> i) & 1);
  }
}

function setModule(matrix, reserved, row, col, dark) {
  if (row < 0 || col < 0 || row >= matrix.length || col >= matrix.length) return;
  matrix[row][col] = dark;
  reserved[row][col] = true;
}

function placeFinder(matrix, reserved, x, y) {
  for (let row = -1; row <= 7; row += 1) {
    for (let col = -1; col <= 7; col += 1) {
      const yy = y + row;
      const xx = x + col;
      const dark = row >= 0 && row <= 6 && col >= 0 && col <= 6 && (row === 0 || row === 6 || col === 0 || col === 6 || (row >= 2 && row <= 4 && col >= 2 && col <= 4));
      setModule(matrix, reserved, yy, xx, dark);
    }
  }
}

function placeAlignment(matrix, reserved, centerX, centerY) {
  for (let row = -2; row <= 2; row += 1) {
    for (let col = -2; col <= 2; col += 1) {
      const dark = Math.max(Math.abs(row), Math.abs(col)) !== 1;
      setModule(matrix, reserved, centerY + row, centerX + col, dark);
    }
  }
}

function placeTiming(matrix, reserved) {
  for (let i = 8; i < matrix.length - 8; i += 1) {
    setModule(matrix, reserved, 6, i, i % 2 === 0);
    setModule(matrix, reserved, i, 6, i % 2 === 0);
  }
}

function reserveFormat(reserved) {
  const size = reserved.length;
  for (let i = 0; i < 9; i += 1) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }
}

function placeFormat(matrix, reserved, mask) {
  const size = matrix.length;
  const format = formatBits(1, mask);
  for (let i = 0; i <= 5; i += 1) setModule(matrix, reserved, 8, i, ((format >>> i) & 1) === 1);
  setModule(matrix, reserved, 8, 7, ((format >>> 6) & 1) === 1);
  setModule(matrix, reserved, 8, 8, ((format >>> 7) & 1) === 1);
  setModule(matrix, reserved, 7, 8, ((format >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i += 1) setModule(matrix, reserved, 14 - i, 8, ((format >>> i) & 1) === 1);
  for (let i = 0; i < 8; i += 1) setModule(matrix, reserved, size - 1 - i, 8, ((format >>> i) & 1) === 1);
  for (let i = 8; i < 15; i += 1) setModule(matrix, reserved, 8, size - 15 + i, ((format >>> i) & 1) === 1);
}

function formatBits(level, mask) {
  let data = (level << 3) | mask;
  let value = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if (((value >>> i) & 1) === 1) value ^= 0x537 << (i - 10);
  }
  return (((data << 10) | value) ^ 0x5412) & 0x7fff;
}

function reedSolomon(data, degree) {
  const gen = rsGenerator(degree);
  const result = Array(degree).fill(0);
  data.forEach((byte) => {
    const factor = byte ^ result.shift();
    result.push(0);
    gen.slice(1).forEach((coefficient, index) => {
      result[index] ^= gfMultiply(coefficient, factor);
    });
  });
  return result;
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = Array(poly.length + 1).fill(0);
    poly.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= gfMultiply(coefficient, gfPow(i));
    });
    poly = next;
  }
  return poly;
}

function gfPow(power) {
  let value = 1;
  for (let i = 0; i < power; i += 1) value = gfMultiply(value, 2);
  return value;
}

function gfMultiply(left, right) {
  let result = 0;
  for (; right > 0; right >>>= 1) {
    if (right & 1) result ^= left;
    left <<= 1;
    if (left & 0x100) left ^= 0x11d;
  }
  return result;
}

document.querySelectorAll(".bottom-nav button").forEach((button) => {
  button.addEventListener("click", () => switchScreen(button.dataset.target));
});

els.toggleSettings.addEventListener("click", () => {
  els.settingsPanel.classList.toggle("hidden");
});

typeField.addEventListener("change", syncModeFromType);

els.referenceSearch.addEventListener("input", () => {
  renderSearchResults(els.referenceSearch.value);
});

els.searchResults.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-ref]");
  if (!button) return;
  const result = await botRequest("getReference", { ref: button.dataset.ref });
  if (result.item) openProductSheet(result.item);
});

els.manualScan.addEventListener("click", () => {
  handleScan(els.manualCode.value);
  els.manualCode.value = "";
  els.manualCode.focus();
});

els.manualCode.addEventListener("keydown", (event) => {
  if (event.key === "Enter") els.manualScan.click();
});

els.createUnknownRef.addEventListener("click", () => {
  const ref = els.unknownPanel.dataset.ref || "";
  switchScreen("inventaire");
  clearReferenceForm();
  els.refForm.elements.ref.value = ref;
  els.unknownPanel.classList.add("hidden");
  setLast("Creer reference", "Ref");
});

els.cancelUnknownRef.addEventListener("click", () => {
  els.unknownPanel.classList.add("hidden");
  delete els.unknownPanel.dataset.ref;
  setLast("Annule", "QR");
});

els.testTelegram.addEventListener("click", async () => {
  const result = await sendTelegram("✅ CSR StockBot connecté");
  setLast(result.ok ? "Telegram OK" : "Telegram erreur", result.ok ? "OK" : "Erreur");
});

els.toggleEditMode.addEventListener("click", () => {
  editMode = !editMode;
  els.toggleEditMode.classList.toggle("active-action", editMode);
  setLast(editMode ? "Scan pour modif" : "Modif off", editMode ? "Modif" : "Scan");
});

els.sendSummary.addEventListener("click", async () => {
  const result = await botRequest("summary");
  setLast(result.ok ? "Synthese envoyee" : "Erreur synthese", result.ok ? "OK" : "Erreur");
});

els.sheetShowQr.addEventListener("click", () => {
  if (selectedSheetItem) showQrForItem(selectedSheetItem);
});

els.sheetPrintQr.addEventListener("click", () => {
  generateQrBandPdf(selectedSheetItem);
});

els.sheetEdit.addEventListener("click", () => {
  if (selectedSheetItem) fillFormForEdit(selectedSheetItem);
});

els.viewInventorySession.addEventListener("click", () => {
  renderInventorySession();
  els.inventorySessionList.classList.toggle("hidden");
});

els.finishInventorySession.addEventListener("click", async () => {
  await finishInventorySession();
});

els.cancelInventorySession.addEventListener("click", () => {
  clearInventorySession();
  setLast("Session annulee", "Inventaire");
});

els.resumeSession.addEventListener("click", () => {
  els.sessionRecovery.classList.add("hidden");
  switchScreen("inventaire");
  renderInventorySession();
  setLast("Session reprise", "Inventaire");
});

els.finishRecoveredSession.addEventListener("click", async () => {
  els.sessionRecovery.classList.add("hidden");
  await finishInventorySession();
});

els.cancelRecoveredSession.addEventListener("click", () => {
  clearInventorySession();
  els.sessionRecovery.classList.add("hidden");
  setLast("Session annulee", "Inventaire");
});

document.querySelectorAll("[data-credit]").forEach((button) => {
  button.addEventListener("click", () => {
    els.entryQtyInput.value = button.dataset.credit;
    if (pendingEntry) setLast(`${pendingEntry.ref} +${button.dataset.credit}`, "Credit");
  });
});

els.confirmEntry.addEventListener("click", async () => {
  if (!pendingEntry) return;
  const quantity = Number(els.entryQtyInput.value);
  if (!Number.isFinite(quantity) || quantity < 0) {
    setLast("Quantite ?", "Erreur");
    return;
  }
  await botRequest("event", {
    type: "credit",
    ref: pendingEntry.ref,
    quantity,
    unit: pendingEntry.unit,
    date: new Date().toISOString(),
    user: "terrain"
  });
  setLast(`${pendingEntry.ref} +${quantity}`, "OK");
  logAction(`${pendingEntry.ref} +${quantity}`, pendingEntry.name);
  pendingEntry = null;
  els.entryPending.classList.add("hidden");
});

els.scalePhoto.addEventListener("change", async (event) => {
  const weight = await readWeightFromPhoto(event.target.files[0]);
  els.weightInput.value = weight;
  setLast(weight ? `${weight} g ?` : "OCR non reconnu", "OCR");
});

els.confirmWeight.addEventListener("click", async () => {
  if (!pendingInventory) return;
  const weight = Number(els.weightInput.value);
  if (!Number.isFinite(weight) || weight < 0) {
    setLast("Poids ?", "Erreur");
    return;
  }
  addInventoryWeight(pendingInventory, weight);
  await botRequest("event", {
    type: "inventaire",
    ref: pendingInventory.ref,
    weight,
    unit: "g",
    date: new Date().toISOString(),
    user: "terrain"
  });
  setLast(`${pendingInventory.ref} +${weight} g`, "Session");
  logAction(`${pendingInventory.ref}`, `+${weight} g session`);
  pendingInventory = null;
  els.inventoryPending.classList.add("hidden");
  renderInventorySession();
});

els.refForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(els.refForm);
  const ref = normalizeCode(data.get("ref"));
  const existing = await botRequest("getReference", { ref });
  const isEditing = Boolean(editingRef);
  const existingIsOtherRef = existing.item && existing.item.ref.toUpperCase() !== String(editingRef || "").toUpperCase();

  const item = {
    ref,
    name: data.get("name").trim(),
    type: data.get("type"),
    mode: data.get("mode"),
    unit: data.get("unit").trim(),
    entryQty: Number(data.get("entryQty")),
    stock: Number(data.get("stock"))
  };

  if (modeOf(item) === "INVENTAIRE_POIDS") {
    item.unit = "g";
    item.entryQty = 0;
  }

  if (!Number.isFinite(item.stock) || item.stock < 0) {
    setLast("Stock ?", "Erreur");
    return;
  }

  if (existing.item && (!isEditing || existingIsOtherRef)) {
    duplicateRef = existing.item;
    els.duplicatePanel.classList.remove("hidden");
    els.duplicateText.textContent = `${existing.item.ref} - ${existing.item.name}`;
    setLast("Reference deja existante", "Bot");
    return;
  }

  if (isEditing) {
    const updated = await botRequest("updateReference", { originalRef: editingRef, item });
    lastQrItem = updated.item || item;
    editingRef = null;
    duplicateRef = null;
    els.duplicatePanel.classList.add("hidden");
    showQrForItem(lastQrItem);
    setLast(`${ref} modifie`, "QR");
    return;
  }

  const created = await botRequest("createReference", { item });
  lastQrItem = created.item || item;
  showQrForItem(lastQrItem);
  setLast(`${ref} cree`, "QR");
});

els.showExistingQr.addEventListener("click", () => {
  if (!duplicateRef) return;
  showQrForItem(duplicateRef);
});

els.editExisting.addEventListener("click", () => {
  if (!duplicateRef) return;
  fillFormForEdit(duplicateRef);
});

els.cancelDuplicate.addEventListener("click", () => {
  duplicateRef = null;
  editingRef = null;
  els.duplicatePanel.classList.add("hidden");
  setLast("Annule", "Bot");
});

els.generateQrBand.addEventListener("click", () => {
  generateQrBandPdf(lastQrItem);
});

els.newReference.addEventListener("click", () => {
  clearReferenceForm();
});

els.resetStocks.addEventListener("click", async () => {
  const result = await botRequest("resetStocks");
  setLast(result.ok ? "Stocks a zero" : "Reset erreur", result.ok ? "OK" : "Erreur");
});

els.deleteAllRefs.addEventListener("click", async () => {
  const confirmation = prompt('Tape SUPPRIMER pour supprimer tout le referentiel');
  if (confirmation !== "SUPPRIMER") {
    setLast("Annule", "Ref");
    return;
  }
  const result = await botRequest("deleteAllReferences");
  setLast(result.ok ? "Referentiel vide" : "Erreur", result.ok ? "OK" : "Erreur");
  clearReferenceForm();
});

async function init() {
  const products = await loadProducts();
  loadCentral(products);
  state = loadState(products);
  inventorySession = loadInventorySession();
  syncModeFromType();
  renderLog();
  switchScreen("debit");
  renderInventorySession();
  if (inventorySession && sessionItems().length) {
    els.sessionRecovery.classList.remove("hidden");
    setLast("Session inventaire retrouvee", "Inventaire");
  }
  startScanner();
}

init();
