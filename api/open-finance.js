// api/open-finance.js
// Serverless API (Vercel / Vite Dev Proxy) para integração segura com Pluggy (Open Finance Brasil).
// As credenciais PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET permanecem APENAS no servidor.

const PLUGGY_BASE_URL = 'https://api.pluggy.ai'

async function pluggyFetch(path, { method = 'GET', apiKey, body } = {}) {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
  if (apiKey) {
    headers['X-API-KEY'] = apiKey
  }

  const res = await fetch(`${PLUGGY_BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })

  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text }
  }

  if (!res.ok) {
    const err = new Error(
      data?.message || data?.error || `Erro na API Pluggy (HTTP ${res.status})`
    )
    err.statusCode = res.status
    err.details = data
    throw err
  }

  return data
}

async function authenticatePluggy(clientId, clientSecret) {
  const data = await pluggyFetch('/auth', {
    method: 'POST',
    body: { clientId, clientSecret },
  })
  if (!data?.apiKey) {
    const err = new Error('Pluggy não retornou apiKey na autenticação.')
    err.statusCode = 502
    throw err
  }
  return data.apiKey
}

function getPluggyEnv(envSource = process.env) {
  const clientId = String(envSource.PLUGGY_CLIENT_ID || '').trim()
  const clientSecret = String(envSource.PLUGGY_CLIENT_SECRET || '').trim()
  const sandbox = String(envSource.PLUGGY_SANDBOX || 'true').toLowerCase() !== 'false'
  const paymentsEnabled = String(envSource.PLUGGY_PAYMENTS_ENABLED || 'false').toLowerCase() === 'true'
  return { clientId, clientSecret, sandbox, paymentsEnabled }
}

export async function handleOpenFinanceAction(body = {}, envSource = process.env) {
  const action = String(body?.action || '').trim()
  const { clientId, clientSecret, sandbox, paymentsEnabled } = getPluggyEnv(envSource)
  const configured = Boolean(clientId && clientSecret)

  if (action === 'status') {
    return {
      configured,
      sandbox,
      paymentsEnabled,
      provider: 'pluggy',
    }
  }

  if (!configured) {
    const err = new Error(
      'Credenciais da Pluggy não configuradas no servidor (PLUGGY_CLIENT_ID / PLUGGY_CLIENT_SECRET). Use o Modo Simulação ou configure o .env / Vercel.'
    )
    err.statusCode = 503
    throw err
  }

  const apiKey = await authenticatePluggy(clientId, clientSecret)

  if (action === 'connect-token') {
    const payload = {
      options: {
        avoidDuplicates: true,
        ...(body.clientUserId ? { clientUserId: String(body.clientUserId) } : {}),
        ...(body.webhookUrl ? { webhookUrl: String(body.webhookUrl) } : {}),
      },
    }
    if (body.itemId) {
      payload.itemId = String(body.itemId)
    }

    const tokenRes = await pluggyFetch('/connect_token', {
      method: 'POST',
      apiKey,
      body: payload,
    })

    return {
      accessToken: tokenRes.accessToken,
      sandbox,
    }
  }

  if (action === 'sync-item') {
    const itemId = String(body.itemId || '').trim()
    if (!itemId) {
      const err = new Error('itemId é obrigatório para sincronização.')
      err.statusCode = 400
      throw err
    }

    const [item, accountsRes] = await Promise.all([
      pluggyFetch(`/items/${encodeURIComponent(itemId)}`, { apiKey }),
      pluggyFetch(`/accounts?itemId=${encodeURIComponent(itemId)}`, { apiKey }),
    ])

    const accounts = Array.isArray(accountsRes?.results) ? accountsRes.results : []
    const creditAccounts = accounts.filter((acc) => acc.type === 'CREDIT')

    const bills = []
    for (const acc of creditAccounts) {
      try {
        const billsRes = await pluggyFetch(
          `/bills?accountId=${encodeURIComponent(acc.id)}`,
          { apiKey }
        )
        const accBills = Array.isArray(billsRes?.results) ? billsRes.results : []
        for (const bill of accBills) {
          bills.push({
            id: bill.id,
            accountId: acc.id,
            accountName: acc.name || acc.marketingName || 'Cartão de Crédito',
            cardNumber: acc.number || '',
            dueDate: bill.dueDate,
            totalAmount: Number(bill.totalAmount || 0),
            minimumPaymentAmount: Number(bill.minimumPaymentAmount || 0),
            allowsInstallments: Boolean(bill.allowsInstallments),
            currencyCode: bill.totalAmountCurrencyCode || acc.currencyCode || 'BRL',
            isClosed: true,
          })
        }
      } catch (billErr) {
        // Alguns bancos retornam a fatura atual apenas via creditData quando ainda não há histórico /bills
        console.warn(`Aviso ao buscar /bills da conta ${acc.id}:`, billErr.message)
      }

      // Se a conta tem creditData com fatura atual e não veio na lista de /bills, inclui como fatura atual
      if (acc.creditData?.balanceDueDate && Number(acc.balance) > 0) {
        const dueIso = String(acc.creditData.balanceDueDate).slice(0, 10)
        const alreadyHas = bills.some(
          (b) => b.accountId === acc.id && String(b.dueDate || '').slice(0, 10) === dueIso
        )
        if (!alreadyHas) {
          bills.push({
            id: `current_${acc.id}_${dueIso}`,
            accountId: acc.id,
            accountName: acc.name || acc.marketingName || 'Cartão de Crédito',
            cardNumber: acc.number || '',
            dueDate: acc.creditData.balanceDueDate,
            closeDate: acc.creditData.balanceCloseDate || null,
            totalAmount: Math.abs(Number(acc.balance || 0)),
            minimumPaymentAmount: Number(acc.creditData.minimumPayment || 0),
            currencyCode: acc.currencyCode || 'BRL',
            isClosed: acc.creditData.status === 'CLOSED',
          })
        }
      }
    }

    return {
      item: {
        id: item.id,
        connectorId: item.connector?.id || null,
        connectorName: item.connector?.name || 'Banco Conectado',
        connectorImageUrl: item.connector?.imageUrl || '',
        connectorPrimaryColor: item.connector?.primaryColor || '',
        status: item.status || 'UPDATED',
        executionStatus: item.executionStatus || 'SUCCESS',
        lastUpdatedAt: item.lastUpdatedAt || new Date().toISOString(),
      },
      accounts: accounts.map((acc) => ({
        id: acc.id,
        type: acc.type,
        subtype: acc.subtype,
        name: acc.name || acc.marketingName || 'Conta',
        number: acc.number || '',
        balance: Number(acc.balance || 0),
        currencyCode: acc.currencyCode || 'BRL',
        creditData: acc.creditData
          ? {
              level: acc.creditData.level || '',
              brand: acc.creditData.brand || '',
              creditLimit: Number(acc.creditData.creditLimit || 0),
              availableCreditLimit: Number(acc.creditData.availableCreditLimit || 0),
              balanceCloseDate: acc.creditData.balanceCloseDate || null,
              balanceDueDate: acc.creditData.balanceDueDate || null,
              minimumPayment: Number(acc.creditData.minimumPayment || 0),
            }
          : null,
      })),
      bills,
    }
  }

  if (action === 'create-payment') {
    if (!paymentsEnabled) {
      const err = new Error(
        'Iniciação de Pagamento (ITP) não está habilitada no servidor (PLUGGY_PAYMENTS_ENABLED=true).'
      )
      err.statusCode = 403
      throw err
    }

    const amount = Number(body.amount || 0)
    if (!Number.isFinite(amount) || amount <= 0) {
      const err = new Error('Valor do pagamento inválido.')
      err.statusCode = 400
      throw err
    }

    const paymentPayload = {
      amount: Number(amount.toFixed(2)),
      description: String(body.description || 'Pagamento de Fatura').slice(0, 140),
      ...(body.recipientId ? { recipientId: String(body.recipientId) } : {}),
      ...(body.callbackUrl ? { callbackUrls: { success: String(body.callbackUrl) } } : {}),
    }

    const payment = await pluggyFetch('/payments/requests', {
      method: 'POST',
      apiKey,
      body: paymentPayload,
    })

    return {
      id: payment.id,
      paymentUrl: payment.paymentUrl,
      status: payment.status,
    }
  }

  if (action === 'delete-item') {
    const itemId = String(body.itemId || '').trim()
    if (!itemId) {
      const err = new Error('itemId é obrigatório.')
      err.statusCode = 400
      throw err
    }
    await pluggyFetch(`/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
      apiKey,
    })
    return { deleted: true, itemId }
  }

  const err = new Error(`Ação Open Finance desconhecida: "${action}".`)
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
    const result = await handleOpenFinanceAction(req.body || {}, process.env)
    return res.status(200).json(result)
  } catch (err) {
    const status =
      err?.statusCode && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500
    return res.status(status).json({
      error: err?.message || 'Erro interno na integração Open Finance.',
    })
  }
}
