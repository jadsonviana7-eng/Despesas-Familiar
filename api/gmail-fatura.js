// api/gmail-fatura.js
// Serverless API (Vercel / Vite Dev Proxy) para:
// 1) Receber e-mails de fatura fechada do Google Apps Script (Gmail 100% gratuito),
//    extrair dados com Gemini AI e salvar automaticamente no Firestore sem duplicar.
// 2) Analisar upload direto de PDF ou foto/print de fatura na tela Bancos & Faturas.

const FIRESTORE_PROJECT_ID = 'despesas-familiar-584c3'
const FIRESTORE_TX_BASE = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/transactions`

const BANK_KEYWORDS = [
  { key: 'bb', name: 'Banco do Brasil', patterns: ['banco do brasil', 'ourocard', '@bb.com.br', 'bb.com.br'] },
  { key: 'nubank', name: 'Nubank', patterns: ['nubank', 'nu pagamentos', 'todomundo@nubank', 'nubank.com.br', 'roxinho'] },
  { key: 'mercadopago', name: 'Mercado Pago', patterns: ['mercado pago', 'mercadopago', 'mercadolivre'] },
  { key: 'inter', name: 'Banco Inter', patterns: ['banco inter', 'inter.co', '@inter.co', 'bancointer', 'intermedium'] },
]

function detectBankFromText(text = '') {
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  for (const bank of BANK_KEYWORDS) {
    if (bank.patterns.some((p) => norm.includes(p))) {
      return { bankKey: bank.key, bankName: bank.name }
    }
  }
  return { bankKey: 'other', bankName: 'Cartão de Crédito' }
}

async function listarModelosGemini(apiKey) {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    )
    if (!res.ok) return []
    const data = await res.json()
    const models = (data?.models || [])
      .filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((name) => name.includes('gemini') && !name.includes('embedding') && !name.includes('tts'))

    models.sort((a, b) => {
      const score = (n) => {
        let s = 0
        if (n.includes('flash')) s += 50
        if (n.includes('2.5')) s += 30
        if (n.includes('2.0')) s += 20
        if (n.includes('lite')) s -= 5
        if (n.includes('exp') || n.includes('preview')) s -= 3
        return s
      }
      return score(b) - score(a)
    })
    return models
  } catch {
    return []
  }
}

async function extrairFaturaComGemini({ subject = '', from = '', bodyText = '', fileBase64 = '', mimeType = '', apiKey = '' }) {
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY não configurada no servidor (Vercel / .env).')
    err.statusCode = 503
    throw err
  }

  const prompt = `Você é um extrator de faturas de cartão de crédito brasileiro (Banco do Brasil, Nubank, Mercado Pago, Inter e outros).
Analise o conteúdo abaixo (e-mail e/ou PDF/imagem anexada) e responda APENAS com um JSON válido, sem markdown:
{
  "isFaturaFechada": true ou false (true somente se for uma fatura fechada/cobrança real de cartão com valor e vencimento; false se for propaganda, aviso de compra avulsa, código de verificação ou e-mail informativo sem fatura fechada),
  "bankName": "Banco do Brasil" | "Nubank" | "Mercado Pago" | "Banco Inter" | nome do banco encontrado,
  "totalAmount": número decimal em BRL (ex: 1245.90, use ponto decimal, 0 se não encontrado),
  "dueDate": "YYYY-MM-DD" (data de vencimento da fatura, ou "" se não encontrada),
  "closeDate": "YYYY-MM-DD" (data de fechamento da fatura, ou ""),
  "cardLast4": "últimos 4 dígitos do cartão, ex: 4821, ou \"\"",
  "paymentCode": "linha digitável do boleto (apenas dígitos) ou código PIX Copia e Cola completo, ou \"\""
}

Metadados do e-mail (se houver):
Remetente: ${from}
Assunto: ${subject}
Corpo:
${String(bodyText || '').slice(0, 12000)}`

  const parts = [{ text: prompt }]
  if (fileBase64) {
    const cleanBase64 = String(fileBase64).replace(/^data:[^;]+;base64,/, '').trim()
    if (cleanBase64) {
      parts.push({
        inline_data: {
          mime_type: mimeType || 'application/pdf',
          data: cleanBase64,
        },
      })
    }
  }

  const discovered = await listarModelosGemini(apiKey)
  const candidates = Array.from(
    new Set([
      ...discovered,
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-1.5-flash',
    ])
  ).slice(0, 5)

  let lastError = null
  for (const model of candidates) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
            },
          }),
        }
      )

      const data = await res.json()
      if (!res.ok) {
        lastError = new Error(data?.error?.message || `Gemini HTTP ${res.status}`)
        lastError.statusCode = res.status
        continue
      }

      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
      const jsonMatch = rawText.match(/\{[\s\S]*\}/)
      if (!jsonMatch) {
        lastError = new Error('Resposta da IA não retornou JSON válido.')
        continue
      }

      const parsed = JSON.parse(jsonMatch[0])
      const detected = detectBankFromText(`${parsed.bankName || ''} ${from} ${subject}`)
      const totalAmount = Number(String(parsed.totalAmount ?? 0).replace(',', '.'))

      return {
        isFaturaFechada: Boolean(parsed.isFaturaFechada) && Number.isFinite(totalAmount) && totalAmount > 0,
        bankKey: detected.bankKey,
        bankName: parsed.bankName && parsed.bankName !== 'Cartão de Crédito' ? parsed.bankName : detected.bankName,
        totalAmount: Number.isFinite(totalAmount) && totalAmount > 0 ? Number(totalAmount.toFixed(2)) : 0,
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.dueDate || '')) ? String(parsed.dueDate) : '',
        closeDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.closeDate || '')) ? String(parsed.closeDate) : '',
        cardLast4: String(parsed.cardLast4 || '').replace(/\D/g, '').slice(-4),
        paymentCode: String(parsed.paymentCode || '').trim(),
        modelUsed: model,
      }
    } catch (err) {
      lastError = err
    }
  }

  throw lastError || new Error('Não foi possível extrair os dados da fatura com a IA.')
}

const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

function formatMonthTag(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return ''
  const [y, m] = isoDate.split('-').map(Number)
  return `${MONTHS_SHORT[(m || 1) - 1]}/${y}`
}

async function salvarFaturaNoFirestore({ parsed, messageId, origem = 'gmail-fatura' }) {
  const safeId = String(messageId || Date.now())
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 60)
  const docId = `gmail_${safeId}`

  const dueIso = parsed.dueDate
    ? `${parsed.dueDate}T12:00:00.000Z`
    : new Date().toISOString()
  const nowIso = new Date().toISOString()
  const monthTag = formatMonthTag(parsed.dueDate)
  const description = `Fatura ${parsed.bankName}${monthTag ? ` — ${monthTag}` : ''}`.slice(0, 500)
  const last4Label = parsed.cardLast4 ? `•••• ${parsed.cardLast4}` : ''
  const shortPayCode = parsed.paymentCode && parsed.paymentCode.length <= 100 ? parsed.paymentCode : ''

  const fields = {
    account: { stringValue: 'pessoal' },
    type: { stringValue: 'despesa' },
    description: { stringValue: description },
    category: { stringValue: 'Cartão de Crédito' },
    value: { doubleValue: Number(parsed.totalAmount) },
    dueDate: { timestampValue: dueIso },
    paymentDate: { nullValue: null },
    status: { stringValue: 'pendente' },
    installments: { integerValue: '1' },
    origem: { stringValue: origem },
    storeName: { stringValue: String(parsed.bankName || 'Cartão').slice(0, 200) },
    receiptId: { stringValue: `of_bill_${docId}`.slice(0, 100) },
    createdBy: { stringValue: 'Gmail Automático' },
    createdAt: { timestampValue: nowIso },
  }

  if (last4Label) fields.numeroNota = { stringValue: last4Label }
  if (parsed.closeDate) fields.receiptDate = { stringValue: parsed.closeDate }
  if (shortPayCode) fields.chaveAcesso = { stringValue: shortPayCode }

  const res = await fetch(`${FIRESTORE_TX_BASE}?documentId=${encodeURIComponent(docId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  })

  if (res.status === 409) {
    return { status: 'already_exists', docId }
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Erro Firestore HTTP ${res.status}`)
    err.statusCode = res.status
    throw err
  }

  return { status: 'created', docId, description }
}

export async function handleGmailFaturaAction(body = {}, envSource = process.env) {
  const action = String(body?.action || 'ingest-email').trim()
  const apiKey = String(
    body?.apiKey ||
    envSource.GEMINI_API_KEY ||
    envSource.VITE_GEMINI_API_KEY ||
    ''
  ).trim()

  if (action === 'status') {
    return {
      ok: true,
      geminiConfigured: Boolean(apiKey),
      secretConfigured: Boolean(String(envSource.GMAIL_SYNC_SECRET || '').trim()),
    }
  }

  if (action === 'parse-upload') {
    const parsed = await extrairFaturaComGemini({
      subject: body?.fileName || '',
      bodyText: body?.textContent || '',
      fileBase64: body?.fileBase64 || '',
      mimeType: body?.mimeType || 'application/pdf',
      apiKey,
    })
    return { ok: true, parsed }
  }

  if (action === 'ingest-email') {
    const expectedSecret = String(envSource.GMAIL_SYNC_SECRET || '').trim()
    if (expectedSecret && String(body?.secret || '').trim() !== expectedSecret) {
      const err = new Error('Secret inválido para automação Gmail.')
      err.statusCode = 401
      throw err
    }

    const parsed = await extrairFaturaComGemini({
      subject: body?.subject || '',
      from: body?.from || '',
      bodyText: body?.bodyText || '',
      fileBase64: body?.pdfBase64 || '',
      mimeType: body?.pdfBase64 ? 'application/pdf' : '',
      apiKey,
    })

    if (!parsed.isFaturaFechada) {
      return {
        ok: true,
        status: 'ignored_not_bill',
        parsed,
      }
    }

    const saved = await salvarFaturaNoFirestore({
      parsed,
      messageId: body?.messageId || `${parsed.bankKey}_${parsed.dueDate}_${parsed.totalAmount}`,
      origem: 'gmail-fatura',
    })

    return {
      ok: true,
      ...saved,
      parsed,
    }
  }

  const err = new Error(`Ação desconhecida: "${action}".`)
  err.statusCode = 400
  throw err
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') {
    return res.status(200).end()
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido. Use POST.' })
  }

  try {
    const result = await handleGmailFaturaAction(req.body || {}, process.env)
    return res.status(200).json(result)
  } catch (err) {
    const status =
      err?.statusCode && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500
    return res.status(status).json({
      error: err?.message || 'Erro ao processar fatura.',
    })
  }
}
