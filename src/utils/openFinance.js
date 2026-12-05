// src/utils/openFinance.js
// Cliente Open Finance Brasil (Pluggy) + Motor de Simulação para testes locais.

import { Timestamp } from 'firebase/firestore'

const API_URL_STORAGE_KEY = 'fin_openfinance_api_url'
const CONNECTIONS_STORAGE_KEY = 'fin_openfinance_connections_v1'
const PAYCODES_STORAGE_KEY = 'fin_openfinance_paycodes_v1'
const PLUGGY_WIDGET_CDN = 'https://cdn.pluggy.ai/pluggy-connect/v2.8.2/pluggy-connect.js'

export const SUPPORTED_BANKS = [
  {
    key: 'bb',
    name: 'Banco do Brasil',
    short: 'BB',
    color: '#0038A8',
    accent: '#F9D000',
    textOnColor: '#FFFFFF',
    brand: 'Visa / Elo',
    appUrl: 'https://www.bb.com.br',
    androidIntent: 'intent://#Intent;package=br.com.bb.android;end',
    defaultCloseDay: 25,
    defaultDueDay: 5,
    simLimit: 8500,
    simLast4: '4821',
  },
  {
    key: 'nubank',
    name: 'Nubank',
    short: 'Nu',
    color: '#820AD1',
    accent: '#A855F7',
    textOnColor: '#FFFFFF',
    brand: 'Mastercard',
    appUrl: 'https://app.nubank.com.br',
    androidIntent: 'intent://#Intent;package=com.nu.production;end',
    defaultCloseDay: 3,
    defaultDueDay: 10,
    simLimit: 6200,
    simLast4: '9104',
  },
  {
    key: 'mercadopago',
    name: 'Mercado Pago',
    short: 'MP',
    color: '#009EE3',
    accent: '#38BDF8',
    textOnColor: '#FFFFFF',
    brand: 'Visa',
    appUrl: 'https://www.mercadopago.com.br',
    androidIntent: 'intent://#Intent;package=com.mercadopago.wallet;end',
    defaultCloseDay: 8,
    defaultDueDay: 15,
    simLimit: 4500,
    simLast4: '3376',
  },
  {
    key: 'inter',
    name: 'Banco Inter',
    short: 'Inter',
    color: '#FF7A00',
    accent: '#FB923C',
    textOnColor: '#FFFFFF',
    brand: 'Mastercard',
    appUrl: 'https://www.inter.co',
    androidIntent: 'intent://#Intent;package=br.com.intermedium;end',
    defaultCloseDay: 12,
    defaultDueDay: 20,
    simLimit: 7000,
    simLast4: '6519',
  },
]

export function detectBankProfile(nameOrKey = '') {
  const norm = String(nameOrKey || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

  if (norm === 'bb' || norm.includes('banco do brasil') || norm.includes('ourocard')) {
    return SUPPORTED_BANKS[0]
  }
  if (norm === 'nubank' || norm.includes('nubank') || norm.includes('nu pagamentos') || norm.includes('roxinho')) {
    return SUPPORTED_BANKS[1]
  }
  if (norm === 'mercadopago' || norm.includes('mercado pago') || norm.includes('mercadopago')) {
    return SUPPORTED_BANKS[2]
  }
  if (norm === 'inter' || norm.includes('inter')) {
    return SUPPORTED_BANKS[3]
  }

  return {
    key: 'other',
    name: nameOrKey || 'Banco Open Finance',
    short: (nameOrKey || 'OF').slice(0, 2).toUpperCase(),
    color: '#0F766E',
    accent: '#14B8A6',
    textOnColor: '#FFFFFF',
    brand: 'Cartão',
    appUrl: '',
    androidIntent: '',
    defaultCloseDay: 1,
    defaultDueDay: 10,
    simLimit: 5000,
    simLast4: '0000',
  }
}

export function getOpenFinanceApiBase() {
  try {
    const saved = (localStorage.getItem(API_URL_STORAGE_KEY) || '').trim()
    return saved.replace(/\/+$/, '')
  } catch {
    return ''
  }
}

export function setOpenFinanceApiBase(url = '') {
  try {
    const clean = String(url || '').trim().replace(/\/+$/, '')
    if (clean) {
      localStorage.setItem(API_URL_STORAGE_KEY, clean)
    } else {
      localStorage.removeItem(API_URL_STORAGE_KEY)
    }
  } catch {
    // ignore storage quota errors
  }
}

export async function callOpenFinanceApi(payload) {
  const base = getOpenFinanceApiBase()
  const endpoint = `${base}/api/open-finance`

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }

  if (!res.ok) {
    const msg =
      data?.error ||
      (res.status === 404
        ? 'Endpoint /api/open-finance não encontrado neste servidor (configure a URL do backend Vercel ou rode localmente).'
        : `Erro HTTP ${res.status} na API Open Finance.`)
    const err = new Error(msg)
    err.statusCode = res.status
    throw err
  }

  return data
}

export async function checkOpenFinanceStatus() {
  try {
    const data = await callOpenFinanceApi({ action: 'status' })
    return {
      apiReachable: true,
      configured: Boolean(data?.configured),
      sandbox: data?.sandbox !== false,
      paymentsEnabled: Boolean(data?.paymentsEnabled),
      provider: data?.provider || 'pluggy',
    }
  } catch (err) {
    return {
      apiReachable: false,
      configured: false,
      sandbox: true,
      paymentsEnabled: false,
      provider: 'pluggy',
      error: err?.message || 'Backend indisponível',
    }
  }
}

export async function requestPluggyConnectToken({ itemId, clientUserId } = {}) {
  return callOpenFinanceApi({
    action: 'connect-token',
    itemId,
    clientUserId,
  })
}

export async function syncPluggyItem(itemId) {
  return callOpenFinanceApi({
    action: 'sync-item',
    itemId,
  })
}

export async function createPluggyPayment({ amount, description, recipientId, callbackUrl }) {
  return callOpenFinanceApi({
    action: 'create-payment',
    amount,
    description,
    recipientId,
    callbackUrl,
  })
}

export async function deletePluggyItem(itemId) {
  return callOpenFinanceApi({
    action: 'delete-item',
    itemId,
  })
}

let pluggyScriptPromise = null

function loadPluggyConnectScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Ambiente sem janela.'))
  if (window.PluggyConnect) return Promise.resolve(window.PluggyConnect)
  if (pluggyScriptPromise) return pluggyScriptPromise

  pluggyScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = PLUGGY_WIDGET_CDN
    script.async = true
    script.onload = () => {
      if (window.PluggyConnect) {
        resolve(window.PluggyConnect)
      } else {
        reject(new Error('Widget Pluggy Connect carregou sem exportar PluggyConnect.'))
      }
    }
    script.onerror = () => {
      pluggyScriptPromise = null
      reject(new Error('Não foi possível carregar o widget oficial da Pluggy.'))
    }
    document.head.appendChild(script)
  })

  return pluggyScriptPromise
}

export async function openPluggyConnectWidget({
  connectToken,
  includeSandbox = true,
  onSuccess,
  onError,
  onClose,
}) {
  try {
    const PluggyConnect = await loadPluggyConnectScript()
    const instance = new PluggyConnect({
      connectToken,
      includeSandbox,
      onSuccess: (itemData) => {
        if (onSuccess) onSuccess(itemData)
      },
      onError: (error) => {
        if (onError) onError(error)
      },
      onClose: () => {
        if (onClose) onClose()
      },
    })
    instance.init()
    return instance
  } catch (err) {
    // Fallback: abre o Connect hospedado em nova aba se o CDN for bloqueado
    const hostedUrl = `https://connect.pluggy.ai/?connect_token=${encodeURIComponent(connectToken)}`
    window.open(hostedUrl, '_blank', 'noopener,noreferrer')
    if (onError) onError(err)
    return null
  }
}

// ─── Persistência Local (Fallback quando Firestore rules ainda não liberam bank_connections) ───

export function loadLocalConnections() {
  try {
    const raw = localStorage.getItem(CONNECTIONS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveLocalConnections(list) {
  try {
    localStorage.setItem(CONNECTIONS_STORAGE_KEY, JSON.stringify(list || []))
  } catch {
    // ignore
  }
}

export function getSavedPaymentCode(billKey) {
  if (!billKey) return ''
  try {
    const map = JSON.parse(localStorage.getItem(PAYCODES_STORAGE_KEY) || '{}')
    return map[billKey] || ''
  } catch {
    return ''
  }
}

export function savePaymentCode(billKey, code) {
  if (!billKey) return
  try {
    const map = JSON.parse(localStorage.getItem(PAYCODES_STORAGE_KEY) || '{}')
    if (code && String(code).trim()) {
      map[billKey] = String(code).trim()
    } else {
      delete map[billKey]
    }
    localStorage.setItem(PAYCODES_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore
  }
}

// ─── Motor de Simulação Realista (BB, Nubank, Mercado Pago, Inter) ───

export function createSimulatedConnection(bankKey) {
  const bank = detectBankProfile(bankKey)
  const now = new Date()
  const dueDate = new Date(now.getFullYear(), now.getMonth(), bank.defaultDueDay, 12, 0, 0)
  if (dueDate < new Date(now.getFullYear(), now.getMonth(), now.getDate() - 5)) {
    dueDate.setMonth(dueDate.getMonth() + 1)
  }

  const closeDate = new Date(dueDate.getFullYear(), dueDate.getMonth(), bank.defaultCloseDay, 12, 0, 0)
  if (bank.defaultCloseDay > bank.defaultDueDay) {
    closeDate.setMonth(closeDate.getMonth() - 1)
  }

  const usedAmount = Number((480 + Math.random() * 1450).toFixed(2))
  const available = Math.max(0, Number((bank.simLimit - usedAmount).toFixed(2)))
  const billMonthTag = `${dueDate.getFullYear()}-${String(dueDate.getMonth() + 1).padStart(2, '0')}`

  const billId = `sim_${bank.key}_${billMonthTag}`

  return {
    id: `sim_item_${bank.key}`,
    itemId: `sim_item_${bank.key}`,
    bankKey: bank.key,
    bankName: bank.name,
    color: bank.color,
    isSimulated: true,
    status: 'UPDATED',
    lastUpdatedAt: new Date().toISOString(),
    card: {
      accountId: `sim_acc_${bank.key}`,
      name: `Cartão ${bank.name}`,
      brand: bank.brand,
      last4: bank.simLast4,
      creditLimit: bank.simLimit,
      availableCreditLimit: available,
      closeDay: bank.defaultCloseDay,
      dueDay: bank.defaultDueDay,
    },
    bills: [
      {
        id: billId,
        accountId: `sim_acc_${bank.key}`,
        accountName: `Cartão ${bank.name}`,
        cardNumber: `•••• ${bank.simLast4}`,
        dueDate: dueDate.toISOString(),
        closeDate: closeDate.toISOString(),
        totalAmount: usedAmount,
        minimumPaymentAmount: Number((usedAmount * 0.15).toFixed(2)),
        currencyCode: 'BRL',
        isClosed: true,
      },
    ],
  }
}

export function generateSimulatedNextBill(connection) {
  const bank = detectBankProfile(connection.bankKey || connection.bankName)
  const existingBills = Array.isArray(connection.bills) ? connection.bills : []
  let nextDue = new Date()

  if (existingBills.length > 0) {
    const latest = existingBills
      .map((b) => new Date(b.dueDate))
      .sort((a, b) => b.getTime() - a.getTime())[0]
    nextDue = new Date(latest.getFullYear(), latest.getMonth() + 1, bank.defaultDueDay, 12, 0, 0)
  } else {
    nextDue = new Date(nextDue.getFullYear(), nextDue.getMonth(), bank.defaultDueDay, 12, 0, 0)
  }

  const closeDate = new Date(nextDue.getFullYear(), nextDue.getMonth(), bank.defaultCloseDay, 12, 0, 0)
  if (bank.defaultCloseDay > bank.defaultDueDay) {
    closeDate.setMonth(closeDate.getMonth() - 1)
  }

  const amount = Number((350 + Math.random() * 1900).toFixed(2))
  const tag = `${nextDue.getFullYear()}-${String(nextDue.getMonth() + 1).padStart(2, '0')}`
  const billId = `sim_${bank.key}_${tag}_${Date.now().toString().slice(-4)}`

  return {
    id: billId,
    accountId: connection.card?.accountId || `sim_acc_${bank.key}`,
    accountName: connection.card?.name || `Cartão ${bank.name}`,
    cardNumber: connection.card?.last4 ? `•••• ${connection.card.last4}` : '',
    dueDate: nextDue.toISOString(),
    closeDate: closeDate.toISOString(),
    totalAmount: amount,
    minimumPaymentAmount: Number((amount * 0.15).toFixed(2)),
    currencyCode: 'BRL',
    isClosed: true,
  }
}

// ─── Conversão Fatura Fechada → Lançamento Firestore (compatível com firestore.rules) ───

const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

export function formatBillMonthLabel(dateLike) {
  const d = dateLike?.toDate ? dateLike.toDate() : new Date(dateLike)
  if (Number.isNaN(d.getTime())) return ''
  return `${MONTHS_SHORT[d.getMonth()]}/${d.getFullYear()}`
}

export function getBillDedupId(billId) {
  const clean = String(billId || '').trim()
  return clean.startsWith('of_bill_') ? clean.slice(0, 100) : `of_bill_${clean}`.slice(0, 100)
}

export function buildTransactionFromBill(bill, connection, { createdBy = 'Open Finance', category = 'Cartão de Crédito' } = {}) {
  const due = new Date(bill.dueDate)
  const safeDue = Number.isNaN(due.getTime()) ? new Date() : new Date(due.getFullYear(), due.getMonth(), due.getDate(), 12, 0, 0)
  const monthLabel = formatBillMonthLabel(safeDue)
  const bankName = String(connection?.bankName || bill.accountName || 'Cartão').slice(0, 120)
  const last4 = String(bill.cardNumber || (connection?.card?.last4 ? `•••• ${connection.card.last4}` : '')).slice(0, 50)
  const closeStr = bill.closeDate ? String(bill.closeDate).slice(0, 10) : ''

  return {
    account: 'pessoal',
    type: 'despesa',
    description: `Fatura ${bankName}${monthLabel ? ` — ${monthLabel}` : ''}`.slice(0, 500),
    category: String(category || 'Cartão de Crédito').slice(0, 100),
    value: Math.max(0, Number(Number(bill.totalAmount || 0).toFixed(2))),
    dueDate: Timestamp.fromDate(safeDue),
    paymentDate: null,
    status: 'pendente',
    installments: 1,
    origem: connection?.isSimulated ? 'open-finance-sim' : 'open-finance',
    storeName: bankName,
    numeroNota: last4,
    receiptId: getBillDedupId(bill.id),
    receiptDate: closeStr,
    createdBy: String(createdBy || 'Open Finance').slice(0, 100),
    createdAt: Timestamp.now(),
  }
}

export function isOpenFinanceTransaction(tx) {
  if (!tx) return false
  return (
    tx.origem === 'open-finance' ||
    tx.origem === 'open-finance-sim' ||
    tx.origem === 'gmail-fatura' ||
    tx.origem === 'fatura-ia' ||
    String(tx.receiptId || '').startsWith('of_bill_')
  )
}

export async function parseUploadedBillFile(file) {
  if (!file) throw new Error('Selecione um arquivo PDF ou imagem da fatura.')

  const fileBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'))
    reader.readAsDataURL(file)
  })

  const base = getOpenFinanceApiBase()
  let localGeminiKey = ''
  try {
    localGeminiKey = (localStorage.getItem('fin_gemini_api_key') || '').trim()
  } catch {
    localGeminiKey = ''
  }

  const res = await fetch(`${base}/api/gmail-fatura`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'parse-upload',
      fileName: file.name,
      mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
      fileBase64,
      ...(localGeminiKey ? { apiKey: localGeminiKey } : {}),
    }),
  })

  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(data?.error || `Erro HTTP ${res.status} ao ler fatura.`)
  }
  return data?.parsed
}

export function generateGmailAppsScript({ endpointUrl, secret = '' } = {}) {
  const safeUrl = String(endpointUrl || 'https://despesas-familiar.vercel.app/api/gmail-fatura').trim()
  const safeSecret = String(secret || '').trim()

  return `// Automação Gratuita de Faturas — Finanças Familiar
// Lê e-mails de fatura fechada (BB, Nubank, Mercado Pago, Inter) e envia ao seu app.

const APP_ENDPOINT = '${safeUrl}';
const SYNC_SECRET = '${safeSecret}';
const LABEL_IMPORTADO = 'FinanceApp/Importado';

function verificarFaturasNoGmail() {
  const label = getOrCreateLabel_(LABEL_IMPORTADO);

  // Busca e-mails dos últimos 20 dias dos seus 4 bancos com palavra "fatura" ainda não importados
  const query = [
    'newer_than:20d',
    '-label:"' + LABEL_IMPORTADO + '"',
    '(fatura OR vencimento OR "fatura fechou" OR "fatura fechada")',
    '(nubank OR "banco do brasil" OR bb.com.br OR ourocard OR "mercado pago" OR mercadopago OR "banco inter" OR inter.co)'
  ].join(' ');

  const threads = GmailApp.search(query, 0, 20);
  Logger.log('Threads encontradas: ' + threads.length);

  for (let i = 0; i < threads.length; i++) {
    const thread = threads[i];
    const messages = thread.getMessages();
    let threadProcessada = false;

    for (let j = 0; j < messages.length; j++) {
      const msg = messages[j];
      const payload = {
        action: 'ingest-email',
        secret: SYNC_SECRET,
        messageId: msg.getId(),
        subject: msg.getSubject() || '',
        from: msg.getFrom() || '',
        date: msg.getDate().toISOString(),
        bodyText: (msg.getPlainBody() || '').slice(0, 12000),
        pdfBase64: extrairPrimeiroPdfBase64_(msg)
      };

      const res = UrlFetchApp.fetch(APP_ENDPOINT, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      });

      const code = res.getResponseCode();
      const body = res.getContentText();
      Logger.log('Msg ' + msg.getId() + ' -> HTTP ' + code + ': ' + body);

      if (code >= 200 && code < 300) {
        threadProcessada = true;
      }
    }

    if (threadProcessada) {
      thread.addLabel(label);
    }
  }
}

function extrairPrimeiroPdfBase64_(msg) {
  const anexos = msg.getAttachments({ includeInlineImages: false });
  for (let k = 0; k < anexos.length; k++) {
    const att = anexos[k];
    const ct = String(att.getContentType() || '').toLowerCase();
    const nome = String(att.getName() || '').toLowerCase();
    if ((ct.indexOf('pdf') !== -1 || nome.endsWith('.pdf')) && att.getSize() < 4 * 1024 * 1024) {
      return Utilities.base64Encode(att.getBytes());
    }
  }
  return '';
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}
`
}
